# Contributing to Veloberg

Thank you for helping. This file covers what is specific to outside contributions;
the rules for every change are in [AGENTS.md](AGENTS.md), and they apply to people and
AI agents alike. Read it before you start: it is short.

## License and sign-off

Veloberg is licensed under the GNU AGPL-3.0-or-later ([LICENSE](LICENSE),
[NOTICE](NOTICE)). Contributions are accepted under the same license; there is no CLA.

Every commit must carry a `Signed-off-by` line, added with `git commit -s`. With it you
certify the [Developer Certificate of Origin 1.1](https://developercertificate.org/):
in short, you wrote the change or have the right to submit it under the project's
license, and you agree that the contribution and your sign-off are kept public. This
project also asks you to sign off with your real name. Do not copy code whose license you do not know, and never copy source
from the Garmin FIT SDK into this repository (see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).

## Layout

- `src/`: the React app (views in `src/components/`, logic in `src/utils/` and
  `src/services/`, translations in `src/i18n/`).
- `worker/`: the Cloudflare Worker (API, OAuth, rate limits, R2 streams).
- `supabase/migrations/`: the database schema, append-only. Migrations reach production only with
  `npx supabase db push`, never through the SQL editor, so the recorded history stays the same as
  the files (checked weekly by `.github/workflows/db-drift.yml`).
- `android/`, `ios/`: the Capacitor apps.
- `docs/`: the landing page at veloberg.cc and setup guides.
- `e2e/`: Playwright smoke tests.

## Setting up

Node 22 (`.nvmrc`), then `npm install` and `npm run dev`; details in the README,
section *Development*.

For anything that reads or writes data, use **your own** Supabase project and Worker
secrets, created as in [docs/SUPABASE_CLOUDFLARE_SETUP.md](docs/SUPABASE_CLOUDFLARE_SETUP.md),
and put their values in `.env.local` and `.dev.vars` (both ignored by git). Never point
a local build at the production project, and never commit `.env*` or `.dev.vars` files.

## Before you open a pull request

1. Open or pick an Issue first, and say in it that you are working on it.
2. Run what CI runs:
   ```bash
   npx tsc --noEmit && npm run typecheck:worker && npm run lint && npm test && npm run build
   ```
3. Bug fixes start with a test that fails without the fix (AGENTS.md, section 3).
4. Fill in the pull request template, link the Issue with `Closes #<n>`, and say what you
   ran and what you did not.

The changes listed in AGENTS.md section 4 always need the maintainer's review, for
example migrations, auth, security headers, workflows, `wrangler.toml`, release and
Capacitor configuration, and anything that deletes user data or moves it between
Supabase and R2. It helps to discuss them in the Issue first.

## Security problems

Do not open a public Issue or pull request for a vulnerability: follow
[SECURITY.md](SECURITY.md).
