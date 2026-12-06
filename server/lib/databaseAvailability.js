export const DATABASE_RETRY_SECONDS = 30
export const DATABASE_UNAVAILABLE_MESSAGE = 'Muna’s database is temporarily unavailable. Please try again later.'

export function isPostgresConnectionError(error) {
  const code = String(error?.code || '')
  return /^(08|57P0[123]$|PG_UNAVAILABLE$|PG_QUERY_FAILED$|E(?:CONNREFUSED|CONNRESET|PIPE|TIMEDOUT|NOTFOUND)$)/.test(code)
}

export function isDatabaseAccessBlocked(error) {
  if (isPostgresConnectionError(error)) return true
  return /Operation was blocked|SQL read operations are forbidden|SQL write operations are forbidden/i.test(error?.message || '')
}
