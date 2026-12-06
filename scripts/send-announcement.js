#!/usr/bin/env node
// Send the maintenance notice (server/lib/emailTemplates.js maintenanceEmail) to a list of addresses.
// Recipients go in BCC, in small batches, so nobody sees anyone else's address.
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
const recipients = [...new Set(readFileSync(file, 'utf8').match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)?.map((e) => e.toLowerCase()) ?? [])]
const mail = maintenanceEmail({ appBaseUrl, includeAssessmentNote: !args.includes('--no-assessment-note') })
const BATCH = 40

console.log(`${recipients.length} recipients; subject: "${mail.subject}"; logo from ${appBaseUrl}/apple-touch-icon.png`)
if (!previewTo && !args.includes('--send')) {
  console.log('Preview only. Use --preview-to=<address> or --send.')
  process.exit(0)
}
const transport = nodemailer.createTransport(process.env.SMTP_URL)
const send = (bcc) => transport.sendMail({ from, to: from, bcc, subject: mail.subject, text: mail.text, html: mail.html })
if (previewTo) {
  await send([previewTo])
  console.log(`Preview sent to ${previewTo}.`)
} else {
  for (let i = 0; i < recipients.length; i += BATCH) {
    await send(recipients.slice(i, i + BATCH))
    console.log(`Sent batch ${i / BATCH + 1} (${Math.min(i + BATCH, recipients.length)}/${recipients.length})`)
    await new Promise((r) => setTimeout(r, 2000))
  }
}
