# Lessons

One entry per problem that cost time: how to recognise it, and what fixes it. Add the
entry in the same pull request as the fix. Newest first.

## Workflow that never starts on `pull_request_target` (#347)
- **Symptom:** every run ends in `startup_failure` with no job and no log; `gh run view`
  only suggests a workflow file issue.
- **Cause:** GitHub blocks `pull_request_target` on public repositories by default. The
  message is only in the annotations of the run's web page.
- **Fix:** do the work from a scheduled run on `master` instead of loosening the policy.

## A refused-key mark on a working Garmin connection (#214)
- **Symptom:** a connected Garmin key shows "expired or deleted" although it works.
- **Cause:** every non-200 from Garmin was read as a refused key, including 403 from
  Garmin's edge (it blocks some datacenter IPs), 429 and 5xx.
- **Fix:** only a 401 from the token endpoint means the key is refused; other errors are
  passed on without touching the connection, and the refused mark is a PATCH
  conditioned on the stored ciphertext.

## Strava's daily limit retried every 15 minutes (#147)
- **Symptom:** searches over old rides stop and fail again every quarter hour.
- **Cause:** a 429 was treated as the 15-minute limit; past the daily limit it cannot
  succeed before midnight UTC.
- **Fix:** read Strava's usage headers on 429 and wait until the window that is
  actually exhausted resets.

## Strava streams read as empty (#146)
- **Symptom:** Strava-only rides have no records, no stretch passes, no saved streams.
- **Cause:** Strava answers the streams call with an object keyed by type, whatever
  `key_by_type` says; the code expected a list.
- **Fix:** accept both shapes and always ask with `key_by_type=true`. When an
  external API's format is assumed, add a test with its real response.

## Black views after a deploy (#132)
- **Symptom:** Fitness or Activities stay black after a release, only in some browsers.
- **Cause:** a browser asked for a bundle the new version no longer had; the SPA
  fallback answered with `index.html`, cached as immutable for a year under the
  bundle's URL.
- **Fix:** missing files under `/assets/` get an uncached 404 (`not_found_handling =
  "none"`), and `public/recover.js` refetches bundles held as HTML and reloads once.

## Password form for the wrong account (#152)
- **Symptom:** a reset link opened in a browser signed in as someone else offers that
  account a new password.
- **Cause:** the form was shown from `?mode=reset-password` alone.
- **Fix:** show it only after Supabase's `PASSWORD_RECOVERY` event, for the user that
  event signed in. Never trust a URL parameter for an auth decision.

## Times one hour off (#106)
- **Symptom:** activity times shifted by an hour, rides a few minutes apart merged.
- **Cause:** `start_date_local` is wall-clock time without a zone; formatting it as UTC
  or local time shifts it.
- **Fix:** keep it as wall-clock text and format with `wallClockDate()`
  (`src/utils/activityTime.ts`).

## 500 on every Intervals.icu proxy call (#103)
- **Symptom:** every `/api/intervals/proxy/*` request fails with 500.
- **Cause:** the Workers runtime supports only `redirect: 'follow'` and `'manual'`;
  `'error'` throws.
- **Fix:** `redirect: 'manual'` and turn 3xx into 502. Check runtime differences from
  Node before using a `fetch` option in `worker/`.

## No .fit or .zwo file can be picked on Android (#72)
- **Symptom:** the file picker greys out every file.
- **Cause:** Android maps `accept` extensions to MIME types and drops unknown ones,
  and it knows neither `.fit` nor `.zwo`.
- **Fix:** in the native app the inputs accept every file and the parsers reject the
  wrong ones; the web keeps the filter.
