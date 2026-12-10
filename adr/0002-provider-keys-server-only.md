# 0002 - Provider tokens and API keys are readable by the Worker only

**Date:** 2026-11-28 and 2026-11-30 (#21, #95; migrations 0002 and 0012). **Status:** accepted.

## Context
Strava OAuth tokens and the Intervals.icu API key give full access to a rider's
account on those services. Stored in a column the browser can read, an XSS or a stolen
session would expose them.

## Decision
- Tokens and keys are stored AES-GCM encrypted by the Worker, with the user id as
  additional data so a ciphertext opens only for its own user.
- The columns are revoked from `anon` and `authenticated`: the browser sends a key once
  (`/api/intervals/connect`, `/api/garmin/connect`) and never reads it back.
- Calls to the providers go through Worker proxies.

## Consequences
- A new provider follows the same pattern; never add a token column the browser can
  select.
- Old app builds that read the column lose the connection: migrations that revoke a
  column wait until those builds are updated.
