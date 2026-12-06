import session from 'express-session'
import { resolveCookieExpiry } from './session-expiry.js'

export class PostgresSessionStore extends session.Store {
  constructor(pool) {
    super()
    this.pool = pool
  }

  get(sid, callback) {
    this.pool.query(
      'SELECT data FROM muna.sessions WHERE sid = $1 AND expires > $2',
      [sid, Date.now()],
    ).then(({ rows }) => {
      let data = null
      try {
        if (rows[0]) data = JSON.parse(rows[0].data)
      } catch {
        // Treat unreadable session data as signed out.
      }
      callback(null, data)
    }, callback)
  }

  set(sid, data, callback = () => {}) {
    this.pool.query(
      `INSERT INTO muna.sessions (sid, data, expires) VALUES ($1, $2, $3)
       ON CONFLICT (sid) DO UPDATE SET data = excluded.data, expires = excluded.expires`,
      [sid, JSON.stringify(data), resolveCookieExpiry(data)],
    ).then(() => callback(null), callback)
  }

  touch(sid, data, callback = () => {}) {
    this.pool.query(
      'UPDATE muna.sessions SET expires = $2 WHERE sid = $1 AND expires > $3 AND expires < $2 - $4::bigint',
      [sid, resolveCookieExpiry(data), Date.now(), 30 * 60 * 1000],
    ).then(() => callback(null), callback)
  }

  destroy(sid, callback = () => {}) {
    this.pool.query('DELETE FROM muna.sessions WHERE sid = $1', [sid])
      .then(() => callback(null), callback)
  }
}
