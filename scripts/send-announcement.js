#!/usr/bin/env node
// Send the maintenance notice (server/lib/emailTemplates.js maintenanceEmail) to a list of addresses.
// One personal email per recipient ("Hi <first name>,"), so nobody sees anyone else's address.
// Recipient lines: "Full Name <email>" or just "email".
// Usage: node --env-file=<secrets.env> scripts/send-announcement.js <recipients.txt>            # preview only
//        ... --preview-to=<address>   send one copy to that address to check the design
//        ... --send                   send to everyone
// Options: --no-assessment-note  drop the "no one is penalised" sentence.
import { readFileSync } from 'node:fs'
import nodemailer from 'nodemailer'
import { maintenanceEmail } from '../server/lib/emailTemplates.js'

const args = process.argv.slice(2)
const file = args.find((a) => !a.startsWith('--'))
if (!file || !process.env.SMTP_URL) throw new Error('Usage: node --env-file=<secrets> scripts/send-announcement.js <recipients.txt> [--preview-to=addr|--send]')
const previewTo = args.find((a) => a.startsWith('--preview-to='))?.split('=')[1]
const appBaseUrl = (process.env.APP_ORIGIN && !process.env.APP_ORIGIN.includes('your-domain')) ? process.env.APP_ORIGIN : 'https://muna-pi.vercel.app'
const from = process.env.SMTP_FROM
const byEmail = new Map()
for (const line of readFileSync(file, 'utf8').split('\n')) {
  const email = line.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/)?.[0]?.toLowerCase()
  const name = line.replace(/<?[\w.+-]+@[\w-]+(?:\.[\w-]+)+>?/, '').replace(/["']/g, '').trim()
  if (email && (!byEmail.has(email) || (!byEmail.get(email) && name))) byEmail.set(email, name)
}
const recipients = [...byEmail].map(([email, name]) => ({ email, name, first: name.split(/\s+/)[0] || '' }))
const build = (first) => maintenanceEmail({ appBaseUrl, name: first, includeAssessmentNote: !args.includes('--no-assessment-note') })
const mail = build('')

console.log(`${recipients.length} recipients (${recipients.filter((r) => r.first).length} with names); subject: "${mail.subject}"; logo from ${appBaseUrl}/apple-touch-icon.png`)
if (!previewTo && !args.includes('--send')) {
  console.log('Preview only. Use --preview-to=<address> or --send.')
  process.exit(0)
}
const transport = nodemailer.createTransport(process.env.SMTP_URL)
const send = ({ email, name, first }) => {
  const m = build(first)
  return transport.sendMail({ from, to: name ? { name, address: email } : email, subject: m.subject, text: m.text, html: m.html })
}
if (previewTo) {
  await send({ email: previewTo, name: 'Preview', first: recipients.find((r) => r.first)?.first || '' })
  console.log(`Preview sent to ${previewTo}.`)
} else {
  let sent = 0
  for (const r of recipients) {
    try { await send(r); sent++ } catch (error) { console.error(`Failed: ${r.email}: ${error.message}`) }
    await new Promise((done) => setTimeout(done, 1500))
  }
  console.log(`Sent ${sent}/${recipients.length}.`)
}
