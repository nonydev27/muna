#!/usr/bin/env node
// One-time merge of the old Turso database into the live PostgreSQL (Supabase) database.
// Runs on a schedule (.github/workflows/turso-import.yml). Each run:
//   - exits quietly if the import already happened, or if Turso is still blocking reads;
//   - otherwise copies every Turso row into schema "muna" in one transaction, without clashing:
//       * rows whose id already exists are left as they are;
//       * a row that collides on a unique field (e.g. a user who signed up again with the same email)
//         is matched to the existing row, and the old records that pointed at it are re-pointed;
//   - records completion in muna._turso_import so it never runs twice.
// Env: TURSO_DATABASE_URL, TURSO_AUTH_TOKEN, MUNA_DATABASE_URL. Add --dry-run to roll back at the end.
import pg from 'pg'

const { TURSO_DATABASE_URL, TURSO_AUTH_TOKEN, MUNA_DATABASE_URL } = process.env
if (!TURSO_DATABASE_URL || !TURSO_AUTH_TOKEN || !MUNA_DATABASE_URL) {
  throw new Error('Set TURSO_DATABASE_URL, TURSO_AUTH_TOKEN and MUNA_DATABASE_URL')
}
const dryRun = process.argv.includes('--dry-run')
// Short-lived records that are useless after the move (logins, one-time links).
const SKIP = new Set(['sessions', 'oauth_states', 'password_reset_tokens', 'email_verification_tokens', 'sqlite_sequence'])

const tursoHttp = TURSO_DATABASE_URL.replace(/^libsql:\/\//, 'https://').replace(/\/$/, '')
async function turso(sql) {
  const response = await fetch(`${tursoHttp}/v2/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TURSO_AUTH_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: [{ type: 'execute', stmt: { sql } }, { type: 'close' }] }),
  })
  const body = await response.json().catch(() => ({}))
  const result = body.results?.[0]
  if (!response.ok || result?.type !== 'ok') {
    const message = result?.error?.message || body.error || response.statusText
    const error = new Error(`Turso: ${message}`)
    error.blocked = /blocked|forbidden|upgrade your plan|quota/i.test(message)
    throw error
  }
  const { cols, rows } = result.response.result
  const value = (v) => (v.type === 'null' ? null : v.type === 'blob' ? Buffer.from(v.base64, 'base64') : v.value)
  return rows.map((row) => Object.fromEntries(cols.map((c, i) => [c.name, value(row[i])])))
}

const db = new pg.Client({ connectionString: MUNA_DATABASE_URL, ssl: { rejectUnauthorized: false } })
await db.connect()
try {
  await db.query('CREATE TABLE IF NOT EXISTS muna._turso_import (done_at timestamptz NOT NULL DEFAULT now(), summary jsonb)')
  if ((await db.query('SELECT 1 FROM muna._turso_import')).rowCount) {
    console.log('Turso data was already imported. Nothing to do.')
    process.exit(0)
  }

  let tables
  try {
    tables = (await turso("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_%' ESCAPE '\\'")).map((t) => t.name)
  } catch (error) {
    if (error.blocked) {
      console.log(`Turso is still blocking reads; will try again next run. (${error.message})`)
      process.exit(0)
    }
    throw error
  }

  // Foreign keys from Turso decide the import order and which columns to re-point.
  const fks = {}
  for (const table of tables) {
    fks[table] = (await turso(`PRAGMA foreign_key_list("${table}")`)).map((fk) => ({ column: fk.from, parent: fk.table, parentColumn: fk.to || 'id' }))
  }
  const pgColumns = {}
  for (const { table_name: t, column_name: c } of (await db.query("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'muna'")).rows) {
    (pgColumns[t] ??= new Set()).add(c)
  }
  // Unique column sets per table (primary key excluded), used to find the existing row after a clash.
  const uniques = {}
  for (const { t, cols } of (await db.query(`
    SELECT c.conrelid::regclass::text AS t, array_agg(a.attname::text ORDER BY k.ord) AS cols
    FROM pg_constraint c CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY k(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
    WHERE c.connamespace = 'muna'::regnamespace AND c.contype = 'u' GROUP BY c.oid, c.conrelid`)).rows) {
    (uniques[t.replace(/^muna\./, '').replace(/"/g, '')] ??= []).push(cols)
  }
  for (const { tablename, indexdef } of (await db.query("SELECT tablename, indexdef FROM pg_indexes WHERE schemaname = 'muna' AND indexdef LIKE 'CREATE UNIQUE%' AND indexdef NOT LIKE '%WHERE%'")).rows) {
    const cols = indexdef.match(/\(([^)]*)\)\s*$/)?.[1].split(',').map((c) => c.trim().replace(/"/g, '').split(' ')[0])
    if (cols && !(uniques[tablename] ?? []).some((u) => u.join() === cols.join())) (uniques[tablename] ??= []).push(cols)
  }

  const order = []
  const pending = tables.filter((t) => !SKIP.has(t) && pgColumns[t])
  while (pending.length) {
    const i = pending.findIndex((t) => fks[t].every((fk) => fk.parent === t || !pending.includes(fk.parent)))
    if (i < 0) throw new Error('Could not order foreign-key dependencies')
    order.push(pending.splice(i, 1)[0])
  }

  await db.query('BEGIN')
  await db.query('SET LOCAL search_path = muna, pg_catalog')
  const remap = {} // remap[table][oldKey] = keyInPostgres
  const summary = {}
  for (const table of order) {
    const rows = await turso(`SELECT * FROM "${table}"`)
    const stats = { source: rows.length, inserted: 0, matched: 0, skipped: 0 }
    for (const row of rows) {
      const cols = Object.keys(row).filter((c) => pgColumns[table].has(c))
      for (const fk of fks[table]) {
        const mapped = remap[fk.parent]?.[row[fk.column]]
        if (mapped !== undefined) row[fk.column] = mapped
      }
      await db.query('SAVEPOINT r')
      const inserted = await db.query(
        `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) ON CONFLICT DO NOTHING`,
        cols.map((c) => row[c]),
      ).then((r) => r.rowCount, async (error) => {
        await db.query('ROLLBACK TO SAVEPOINT r')
        console.warn(`Skipped a ${table} row: ${error.message}`)
        return -1
      })
      await db.query('RELEASE SAVEPOINT r')
      if (inserted === 1) { stats.inserted++; continue }
      if (inserted < 0) { stats.skipped++; continue }
      // Clash: find the row already in Postgres via a unique field and re-point children to it.
      let existing
      for (const u of uniques[table] ?? []) {
        if (u.includes('id') || u.some((c) => row[c] == null)) continue
        const r = await db.query(`SELECT id FROM "${table}" WHERE ${u.map((c, i) => `"${c}" = $${i + 1}`).join(' AND ')}`, u.map((c) => row[c]))
        if (r.rowCount) { existing = r.rows[0].id; break }
      }
      if (existing !== undefined && 'id' in row && String(existing) !== String(row.id)) {
        (remap[table] ??= {})[row.id] = existing
        stats.matched++
      } else {
        stats.skipped++ // identical id already present (e.g. imported earlier or the singleton admin row)
      }
    }
    summary[table] = stats
    console.log(table, stats)
  }
  await db.query('INSERT INTO _turso_import (summary) VALUES ($1)', [JSON.stringify(summary)])
  await db.query(dryRun ? 'ROLLBACK' : 'COMMIT')
  console.log(dryRun ? 'Dry run: rolled back.' : 'Turso data merged into PostgreSQL.')
} catch (error) {
  await db.query('ROLLBACK').catch(() => {})
  throw error
} finally {
  await db.end()
}
