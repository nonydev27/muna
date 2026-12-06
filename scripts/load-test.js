#!/usr/bin/env node
// Simulate many mentees at once against a deployment (use a preview URL, not production during class).
// Usage: node scripts/load-test.js https://<preview>.vercel.app [concurrentUsers=100] [seconds=60]
const [base, users = '100', seconds = '60'] = process.argv.slice(2)
if (!base) throw new Error('Usage: node scripts/load-test.js <base-url> [users] [seconds]')
const paths = ['/api/health', '/api/auth/me', '/login']
const end = Date.now() + Number(seconds) * 1000
const times = []
const failures = {}

async function user() {
  while (Date.now() < end) {
    const path = paths[Math.floor(Math.random() * paths.length)]
    const start = performance.now()
    try {
      const res = await fetch(base + path, { signal: AbortSignal.timeout(15_000) })
      await res.arrayBuffer()
      // 401 from /api/auth/me is expected for a logged-out visitor; 5xx and timeouts are server trouble.
      if (res.status >= 500) failures[res.status] = (failures[res.status] || 0) + 1
    } catch (error) {
      failures[error.name] = (failures[error.name] || 0) + 1
    }
    times.push(performance.now() - start)
    await new Promise((r) => setTimeout(r, 500 + Math.random() * 1500)) // think time between clicks
  }
}

await Promise.all(Array.from({ length: Number(users) }, user))
times.sort((a, b) => a - b)
const pct = (p) => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * p))])
const failed = Object.values(failures).reduce((a, b) => a + b, 0)
console.log(`${times.length} requests, ${users} users, ${seconds}s`)
console.log(`p50 ${pct(0.5)}ms  p95 ${pct(0.95)}ms  p99 ${pct(0.99)}ms`)
console.log(`server errors/timeouts: ${failed} (${((failed / times.length) * 100).toFixed(2)}%)`, failures)
process.exitCode = failed / times.length > 0.01 ? 1 : 0
