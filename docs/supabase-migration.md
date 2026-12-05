# Muna PostgreSQL migration

Muna currently uses SQLite via Turso. The archived Supabase schema was a separate implementation. Import the current records into a private PostgreSQL schema so that account IDs, memberships, quizzes, attempts, grades, and their relationships stay together.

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

- Port the backend queries, session store, transactions, and migrations to PostgreSQL. Keep the existing Muna password hashes and OAuth identity links so users can sign in with the same accounts. Preserve the production session secret if sessions are retained.
- Verify the copy against the production export. Include organisations, roles, assessment ordering, assignments, in-progress drafts, grades, audit records, and media references. Verify the configured recording bucket separately because recording blobs may live outside the database.
- Exercise mentor sign-in, invitations, publishing, marks, email, and OAuth. Exercise concurrent learner starts, draft saves, recording access, expiry, and final submission. Check that a learner sees only their own assignments and records.
- Before the final export, prevent writes to the old database. Verify the restored data and app against a staging deployment before routing users to the new backend. Keep the original snapshot. If the new backend has accepted writes, reconcile them before rolling back to the old database.

The import can prepare PostgreSQL data today. The current Vercel backend still requires Turso until the PostgreSQL application port and cutover are complete.
