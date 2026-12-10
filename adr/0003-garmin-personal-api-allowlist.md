# 0003 - Garmin Personal API only for allowlisted users

**Date:** 2026-12-09 (#209, #210). **Status:** accepted.

## Context
Garmin's Personal API lets a rider create a key and read their own activities. Its
terms say the key is for personal use, not for commercial applications serving many
users, and may not be shared with third parties.

## Decision
The Worker's Garmin endpoints answer only users listed in the Worker variable
`GARMIN_ALLOWED_USER_IDS` (the people running the deployment): for everyone else the
status endpoint answers `allowed: false` and every other Garmin endpoint 403.
Imports from Garmin for other riders go through `.fit` files, Strava or Intervals.icu.

## Consequences
- Garmin Connect is not offered to all users. Opening it would need Garmin's
  commercial program, not the Personal API.
- The key follows decision 0002 (encrypted, server-only).
