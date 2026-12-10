# Database backup and restore

`.github/workflows/db-backup.yml` dumps the production database every Monday and
stores it, encrypted, in the R2 bucket `veloberg-db-backups` (EU jurisdiction).
There are eight slots, `db/week-0` to `db/week-7` (weeks since the Unix epoch, modulo 8), so the
bucket always holds the last eight weeks. R2 activity streams are not backed up.

Each file is a `tar.gz` with `schema.sql` (the whole schema) and `data.sql`
(the rows of `public`, `auth` and `supabase_migrations`), encrypted with
[age](https://age-encryption.org) to the public key in the repository variable
`BACKUP_AGE_RECIPIENT`. Only the private key, kept offline by the maintainer,
can read it.

## One-time setup (maintainer)

1. `age-keygen -o veloberg-backup.key`: keep the file offline (password manager,
   USB key). Put the printed public key (`age1...`) in the repository variable
   `BACKUP_AGE_RECIPIENT`.
2. Supabase dashboard > project > Connect > *Session pooler*: copy the connection
   string, put the database password in it, and store it as `SUPABASE_DB_URL` in
   the `production` environment. The pooler answers over IPv4; the direct
   database host is IPv6 only, which GitHub runners do not have.
3. Cloudflare dashboard > API Tokens: create a token with only
   *Workers R2 Storage: Edit* and store it as `BACKUP_CLOUDFLARE_API_TOKEN` in the
   `production` environment.
4. Actions > Database backup > Run workflow, and check that the object appears.

## Restore

Tested on 2026-12-10 with a dump of production restored into a local Supabase
(row counts of users, identities, activities, wellness and saved stretches
matched production).

1. Download and decrypt:
   ```bash
   npx wrangler r2 object get veloberg-db-backups/db/week-<n>.tar.gz.age \
     --file backup.tar.gz.age --jurisdiction eu --remote
   age -d -i veloberg-backup.key backup.tar.gz.age | tar -xzf -
   ```
2. Create a new Supabase project (same region) and apply the repository's
   migrations to it: `npx supabase db push --remote=<new-ref>`.
3. Load the rows, skipping triggers, in one transaction. Step 2 has already
   filled the migration history, and `data.sql` holds it too, so empty it first:
   ```bash
   psql "<new project connection string>" -v ON_ERROR_STOP=1 --single-transaction \
     -c 'set session_replication_role = replica' \
     -c 'truncate supabase_migrations.schema_migrations' -f data.sql
   ```
   If the new project's Auth version differs, some `auth` tables may not
   match the dump (seen locally with `auth.custom_oauth_providers`). Users
   only need `auth.users` and `auth.identities`; sessions and refresh tokens
   can be dropped (everyone signs in again). Keep the `COPY` blocks of those
   two tables and of `public.*`.
4. Point the app and the Worker at the new project (`VITE_SUPABASE_URL`,
   `VITE_SUPABASE_ANON_KEY`, Worker `SUPABASE_URL` and service key), add the
   Auth settings (redirect URLs, SMTP, password rules) and redeploy.
