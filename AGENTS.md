# Working on Veloberg (`AGENTS.md`)

Rules for anyone changing this repository, human or AI agent. Read it in full before starting; it is short on purpose.

## 1. What this is
React 19 + TypeScript web app (Vite, Tailwind), a Cloudflare Worker (`worker/`), Supabase (Postgres + Auth, `supabase/migrations/`), R2 for activity streams, and Capacitor apps for Android and iOS. Production is `app.veloberg.cc`, deployed on every push to `master`.

Words for training concepts (fitness, form, FTP, saved stretch...) are fixed in `CONTEXT.md`: use them in code, UI strings and issues.

## 2. Workflow
1. Every change starts from an Issue (templates *Bug* or *Feature*). One Issue, one branch, one focused PR.
2. Branch from an up-to-date `master`: `feat/<short-name>`, `fix/<short-name>`, `chore/<short-name>`.
3. Before pushing, run what CI runs:
   ```bash
   npx tsc --noEmit && npm run typecheck:worker && npm run lint && npm test && npm run build
   ```
4. Open the PR with `Closes #<issue>` and fill in the template. Conventional Commits in titles (`feat:`, `fix:`, `chore:`…).
5. CI must be green. The PR gets a preview URL in a comment: open it and try the change.
6. Merge with squash. A human merges every PR, except PRs that only touch `src/utils/__tests__/`, `worker/__tests__/` or `e2e/`: those merge themselves after CI and the independent review.

## 3. Tests
- **Bug fix:** first write a test that fails on `master` and reproduces the bug, then fix it. Say in the PR that you saw it fail. If finding the cause cost time, add an entry to `LESSONS.md` in the same PR.
- **New logic** in `src/utils`, `src/services` or `worker/`: add unit tests next to the existing ones (`__tests__/`).
- Never change an existing test's expected value just to make it pass. If the old expectation was wrong, explain why in the PR.
- Never skip, delete or weaken a test to get CI green.

## 4. Ask before changing (no auto-merge, human review required)
- `supabase/migrations/`: only **add** a new numbered migration, never edit an existing one. Every new table gets RLS and policies in the same migration.
- Authentication, sessions, OAuth (Strava, Google), JWT handling in `worker/`.
- `wrangler.toml`, `csp.ts`, `worker/securityHeaders.ts`, `public/_headers`.
- `.github/workflows/`, signing and release configuration, `capacitor.config.ts`.
- Anything that deletes or rewrites user data, or moves data between Supabase and R2.

## 5. Never
- Commit secrets, tokens or `.env` files (gitleaks runs in CI).
- Run migrations, deploys or `wrangler` commands against production.
- Add a dependency without saying why in the PR; prefer the platform and what is already installed.
- Mix refactors into a feature or fix PR.

## 6. Budget
Keep each PR small (as a guide: under ~400 changed lines excluding lockfiles and assets). If the Issue turns out bigger, stop, write what you found in the Issue, and propose how to split it. Stopping with a clear note is a good outcome.
No receipts, hashes, status reports or audits of audits: the product is the code and its tests.

## 7. Review
Every PR gets an independent review (a different person or a fresh agent session that sees only the Issue and the diff) after CI is green. The reviewer checks: does the diff do what the Issue asks and nothing else, are the tests meaningful, does it touch anything in section 4, and does the preview work.
The reviewer is of another model family than the author: Claude reviews a change written by Gemini (Antigravity, `agy`) and the other way round. Everything else in this file is the same whichever model writes the change.
An agent working on a PR starts this review itself, without asking, as soon as CI is green: a fresh agent session given only the Issue and the diff. It fixes the findings or lists them, and states the outcome in the PR before handing it over for merge.
