import assert from 'node:assert/strict'
import test from 'node:test'
import { promisify } from 'node:util'
import { PostgresSessionStore } from '../postgres-session-store.js'

test('PostgreSQL session store preserves imported JSON and handles missing or invalid sessions', async () => {
  let rows = [{ data: '{"userId":23}' }]
  const calls = []
  const store = new PostgresSessionStore({
    async query(sql, args) {
      calls.push({ sql, args })
      return { rows }
    },
  })
  const get = promisify(store.get.bind(store))
  assert.deepEqual(await get('existing-id'), { userId: 23 })
  assert.match(calls[0].sql, /expires > \$2/)
  rows = [{ data: 'invalid' }]
  assert.equal(await get('invalid-id'), null)
  rows = []
  assert.equal(await get('missing-id'), null)

  const data = { userId: 23, cookie: { expires: new Date(Date.now() + 60_000).toISOString() } }
  await promisify(store.set.bind(store))('existing-id', data)
  assert.deepEqual(calls.at(-1).args, ['existing-id', JSON.stringify(data), Date.parse(data.cookie.expires)])
  await promisify(store.touch.bind(store))('existing-id', data)
  assert.match(calls.at(-1).sql, /UPDATE muna\.sessions/)
  assert.equal(calls.at(-1).args[3], 30 * 60 * 1000)
  await promisify(store.destroy.bind(store))('existing-id')
  assert.match(calls.at(-1).sql, /DELETE FROM muna\.sessions/)
})

test('PostgreSQL session store passes database failures back to Express', async () => {
  const failure = new Error('database unavailable')
  const store = new PostgresSessionStore({ async query() { throw failure } })
  await assert.rejects(promisify(store.get.bind(store))('existing-id'), failure)
})
