# Architecture decisions

Decisions already taken, so they are not reopened by accident. One file each: context,
decision, consequences. To change one, add a new record that supersedes it.

Kept outside `docs/`, which is published as the website.

| # | Decision | Date |
|---|---|---|
| [0001](0001-activity-streams-in-r2.md) | Activity streams live in Cloudflare R2, not Postgres | 2026-11-29 |
| [0002](0002-provider-keys-server-only.md) | Provider tokens and API keys are readable by the Worker only | 2026-11-28 |
| [0003](0003-garmin-personal-api-allowlist.md) | Garmin Personal API only for allowlisted users | 2026-12-09 |
