# 0001 - Activity streams live in Cloudflare R2, not Postgres

**Date:** 2026-11-29 (#66, migration 0004). **Status:** accepted.

## Context
Each activity has 1 Hz streams (power, heart rate, cadence, speed, altitude, GPS),
hundreds of kilobytes per ride. Kept as JSON in `activities.raw_data`, they would
have taken the database past the Supabase Free plan limits.

## Decision
Streams are stored gzipped in the R2 bucket `veloberg-streams` (EU jurisdiction), one
object per activity at `streams/{userId}/{provider}/{externalId}.json`. The app
compresses before upload; the Worker checks the user's JWT and passes bytes to and
from R2 without decoding them (`/api/streams/...`). Postgres keeps only the activity
summary.

## Consequences
- The database stays small; R2 has no egress fees.
- Every stream read goes through the Worker; deleting an account must delete its R2
  prefix too.
- Previews should not share the bucket with production: open, #218.
