# Muna on Oracle Cloud Always Free

Run Muna and Caddy on one Ubuntu Ampere A1 VM. Muna stores SQLite and any disk recordings on a persistent host volume. Caddy is the public HTTPS entry point. The application and database ports are private to the Compose network.

## Prepare the VM and database

1. Create an Always Free-eligible Ubuntu VM with a public IP. Install Docker Engine with the Compose plugin and Python 3. Point a hostname you control to the VM and allow inbound TCP 80 and 443 in the Oracle network and VM firewall. Limit SSH access to the IPs that administer the VM.
2. Export the live `muna` database once Turso permits reads, or obtain a current production backup. Keep the snapshot and any exported `-wal` sidecar together with their original names. A development database is not a production backup.
3. Copy the project and the export to the VM over SSH. Mount persistent storage at `/srv/muna` before restoring. The container writes as UID 1000.

   ```sh
   sudo install -d -m 0700 -o 1000 -g 1000 /srv/muna/data
   sudo python3 scripts/sqlite-backup.py /path/to/production.db /srv/muna/data/muna.sqlite
   sudo chown 1000:1000 /srv/muna/data/muna.sqlite
   ```

4. Create a private `.env.production` on the VM. Use the existing production `SESSION_SECRET`, `SETUP_CODE`, SMTP credentials, and configured OAuth, AI and recording credentials. Keep the recording bucket and prefix if existing recordings are in object storage. Update each OAuth provider's callback URL to the new hostname and set `OAUTH_REDIRECT_ORIGIN` to the same HTTPS origin if it is explicitly configured. Set `MUNA_DOMAIN` to the hostname without a scheme. Set `MUNA_DATA_DIR` only if using a different persistent directory.

## Start and verify

```sh
docker compose --env-file .env.production -f compose.oracle.yaml up -d --build
curl -fsS "https://<hostname>/api/health"
```

Confirm admin login, a learner's access to an existing assessment, normal answer saving and submission in a test assessment, SMTP delivery, and any configured SSO and recording flows before directing users to the new deployment. If the old API can accept writes again, freeze writes there before taking the final export to avoid splitting data between hosts. Update the existing public hostname if its DNS is under your control, or share the new HTTPS URL. A Vercel-owned `.vercel.app` hostname can serve as a link to the new site.

## Backups and reminders

Schedule a daily SQLite snapshot using `scripts/sqlite-backup.py` and a unique destination filename. Copy verified snapshots to a private location off the VM. Back up disk recordings separately and regularly test a restore into an isolated environment. For a live restore, stop the app first and preserve the current database and its SQLite sidecar files in a separate directory before installing the restored copy.

If using assessment reminders, set `CRON_SECRET` in `.env.production` and schedule the existing reminder endpoint daily. This command reads the secret inside the container.

```sh
docker compose --env-file .env.production -f compose.oracle.yaml exec -T muna node -e '
  if (!process.env.CRON_SECRET) process.exit(1)
  const url = "http://127.0.0.1:3001/api/cron/reminders"
  fetch(url, { headers: { Authorization: "Bearer " + process.env.CRON_SECRET } })
    .then(response => { if (!response.ok) throw new Error("Reminder request failed: " + response.status) })
'
```
