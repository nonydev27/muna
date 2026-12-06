const DEFAULT_SESSION_TTL_MS = 8 * 60 * 60 * 1000
export function resolveCookieExpiry(sessionData) {
  const expires = sessionData?.cookie?.expires
  if (expires) {
    const ms = new Date(expires).getTime()
    if (Number.isFinite(ms)) return ms
  }
  const maxAge = Number(sessionData?.cookie?.maxAge)
  return Date.now() + (Number.isFinite(maxAge) && maxAge > 0 ? maxAge : DEFAULT_SESSION_TTL_MS)
}
