# Muna PostgreSQL migration

Muna currently uses SQLite via Turso. The archived Supabase schema was a separate implementation. Import the current records into a private PostgreSQL schema so that account IDs, memberships, quizzes, attempts, grades, and their relationships stay together.

## What PR #17 provides

PR #17 adds SQL migrations 005 and 006 to the archived Supabase Auth schema. These migrations rely on earlier tables and functions such as `public.profiles`, `public.attempts`, and `public.record_security_event`. A fresh project and an import into the private `muna` schema do not provide those dependencies. Applying the PR alone does not restore live sign-in because the deployed API still connects to Turso.

For the current app, use the private-schema import and the PostgreSQL runtime. Keep the archived Supabase Auth migrations separate until the team has chosen and tested a mapping for existing accounts, roles, and assessments.

## Rehearse the data import

Use a current, verified Turso export. From an authenticated Turso CLI, run `turso db export muna --output-file "$work_dir/source.db"` after creating the private work directory below, and keep any WAL sidecar beside the main file. A local development SQLite file is suitable for rehearsal only. The import contains password hashes, sessions, and assessment data, so keep it in a private directory outside the repository.

```sh
umask 077
work_dir="$(mktemp -d)"
turso db export muna --output-file "$work_dir/source.db"
python3 scripts/sqlite-backup.py "$work_dir/source.db" "$work_dir/muna.sqlite"
python3 scripts/supabase-import.py "$work_dir/muna.sqlite" "$work_dir/restore.sql"
PGDATABASE="$MUNA_STAGING_DATABASE_URL" psql -X -f "$work_dir/restore.sql"
```

The script creates a fresh `muna` schema in one transaction. It verifies source integrity and foreign keys and checks row counts after loading. If the schema exists, the import fails before writing to it. Use a staging database for the rehearsal. Leave the `muna` schema out of Supabase's exposed Data API schemas. The application backend will need its own server-side database credentials.

## Cutover requirements

- Set `MUNA_DATABASE_URL` on the staging API to the PostgreSQL 16+ Session pooler URL, using a server-only role with access to the private `muna` schema. The API selects PostgreSQL when this variable is set. Keep the current Muna password hashes, OAuth links, and session secret. Start on staging with a fresh import from an up-to-date SQLite snapshot. Run any newer SQLite migrations against the copy before exporting it.
- Verify the copy against the production export. Include organisations, roles, assessment ordering, assignments, in-progress drafts, grades, audit records, and media references. Verify the configured recording bucket separately because recording blobs may live outside the database.
- Exercise mentor sign-in, invitations, publishing, marks, email, and OAuth. Exercise concurrent learner starts, draft saves, recording access, expiry, and final submission. Check that a learner sees only their own assignments and records.
- Before the final export, prevent writes to the old database. Verify the restored data and app against a staging deployment before routing users to the new backend. Keep the original snapshot. If the new backend has accepted writes, reconcile them before rolling back to the old database.

The PostgreSQL bridge preserves the existing synchronous query interface and uses one database connection per API instance. Run the same test from the expected deployment region before opening a large live assessment. Local tests exercise 60 first-time learners against PostgreSQL but do not measure Supabase network latency.

To repeat the cohort test, import a fresh SQLite fixture created with `createDatabase(path, { seed: false })` into a disposable PostgreSQL database named `muna_test`. Set `MUNA_TEST_DATABASE_URL` for that database and run:

```sh
node --test --test-name-pattern='60\+' server/tests/workspace-join-and-concurrency.test.js
```

The Login and Signup components show the maintenance screen until the frontend is rebuilt with `VITE_AUTH_MAINTENANCE=false`. Reopen those pages after the restored staging API has passed both mentor and mentee sign-in.
