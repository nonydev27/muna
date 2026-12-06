import { workerData } from 'node:worker_threads'
import pg from 'pg'

const { connectionString, port } = workerData
pg.types.setTypeParser(20, (value) => {
  const number = Number(value)
  if (!Number.isSafeInteger(number)) throw new RangeError('Database integer exceeds the safe range.')
  return number
})

const client = new pg.Client({
  connectionString,
  connectionTimeoutMillis: 4_000,
  query_timeout: 5_000,
  application_name: 'muna',
})
// Report connection interruptions through the next query rather than crashing the worker.
client.on('error', () => {})
const connected = client.connect()
  .then(() => client.query("SET search_path TO pg_catalog, muna; SET statement_timeout TO '4s'"))
  .then(() => null, (error) => error)

port.on('message', async ({ sql, args, state }) => {
  let result
  try {
    const connectionError = await connected
    if (connectionError) throw connectionError
    const { rows, rowCount } = await client.query(sql, args)
    result = { rows, changes: rowCount }
  } catch (error) {
    result = { error: { code: error.code || 'PG_QUERY_FAILED', message: 'PostgreSQL query failed.' } }
  }
  port.postMessage(result)
  Atomics.store(state, 0, 1)
  Atomics.notify(state, 0)
})
