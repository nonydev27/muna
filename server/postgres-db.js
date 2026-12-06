import { MessageChannel, Worker, receiveMessageOnPort } from 'node:worker_threads'
import { PostgresSessionStore } from './postgres-session-store.js'
import { isPostgresConnectionError } from './lib/databaseAvailability.js'

// shortcut: the routes use synchronous SQLite calls. Replace this bounded bridge with async queries
// before increasing production traffic so remote database round trips do not block an API instance.
export function createPostgresDatabase(connectionString) {
  const address = new URL(connectionString)
  if (!['localhost', '127.0.0.1', '[::1]'].includes(address.hostname)) {
    address.searchParams.set('sslmode', 'verify-full')
  }
  connectionString = address.toString()
  const { port1, port2 } = new MessageChannel()
  const worker = new Worker(new URL('./postgres-worker.js', import.meta.url), {
    workerData: { connectionString, port: port2 },
    transferList: [port2],
  })
  worker.on('error', () => { db.close() })
  worker.unref()
  port1.unref()

  let depth = 0

  const query = (sql, args = []) => {
    if (db.closed) throw Object.assign(new Error('PostgreSQL connection is closed.'), { code: 'PG_UNAVAILABLE' })
    const state = new Int32Array(new SharedArrayBuffer(4))
    port1.postMessage({ sql, args, state })
    if (Atomics.wait(state, 0, 0, 6_000) === 'timed-out') {
      db.close()
      throw Object.assign(new Error('PostgreSQL query timed out.'), { code: 'PG_UNAVAILABLE' })
    }
    const { message } = receiveMessageOnPort(port1)
    if (message.error) {
      if (isPostgresConnectionError(message.error)) db.close()
      throw Object.assign(new Error(message.error.message), { code: message.error.code })
    }
    return message
  }

  const db = {
    dialect: 'postgres',
    sessionStore: new PostgresSessionStore({ query: async (sql, args) => query(sql, args) }),
    closed: false,
    get inTransaction() { return depth > 0 },
    syncIfStale() { return false },
    prepare(sql) {
      let parameter = 0
      const statement = sql.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|\?/g, (token) =>
        token === '?' ? `$${++parameter}` : token,
      )
      return {
        get: (...args) => query(statement, args).rows[0],
        all: (...args) => query(statement, args).rows,
        run: (...args) => ({ changes: query(statement, args).changes }),
      }
    },
    transaction(fn) {
      const run = (...args) => {
        const outer = depth === 0
        const savepoint = `muna_tx_${depth}`
        query(outer ? 'BEGIN' : `SAVEPOINT ${savepoint}`)
        depth += 1
        try {
          // Keep read-modify-write transactions ordered across server instances.
          if (outer) query("SELECT pg_advisory_xact_lock(8520132965345001::bigint)")
          const result = fn(...args)
          query(outer ? 'COMMIT' : `RELEASE SAVEPOINT ${savepoint}`)
          return result
        } catch (error) {
          if (!db.closed) {
            try {
              query(outer ? 'ROLLBACK' : `ROLLBACK TO SAVEPOINT ${savepoint}`)
              if (!outer) query(`RELEASE SAVEPOINT ${savepoint}`)
            } catch { db.close() }
          }
          throw error
        } finally {
          depth -= 1
        }
      }
      return Object.assign(run, { immediate: run, deferred: run, exclusive: run })
    },
    close() {
      if (db.closed) return
      db.closed = true
      port1.close()
      void worker.terminate()
    },
  }

  try {
    // SQLite migrations are handled before the PostgreSQL import.
    db.prepare('SELECT 1 FROM muna.organisations LIMIT 1').get()
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
