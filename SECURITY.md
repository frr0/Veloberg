# Security

Veloberg stores health and training data (heart rate, HRV, sleep, weight, power) and
OAuth tokens for Strava and other services. Reports that help protect them are very
welcome.

## Reporting a vulnerability

**Do not open a public issue, pull request or discussion for a security problem.**

Use GitHub's private vulnerability reporting: the **Security** tab of this repository,
then **Report a vulnerability**. Only you and the maintainer can read the advisory it
creates.

What helps, roughly in order:

- what an attacker gets (another rider's activities or health data, their tokens, a way
  to act as them, code running in the app or the Worker);
- the smallest reproduction: one request, the route, the steps;
- the app version or commit you tested;
- whether you accessed anything that is not yours, so it can be checked in the logs.

Test only with accounts you own. Do not run automated scanners or load tests against
`app.veloberg.cc`, do not read or change other riders' data, and do not test denial of
service. One proof-of-concept request is enough.

## What to expect

Veloberg is maintained by one person, so these are times that can be kept:

| | |
|---|---|
| First reply | within 7 days |
| Assessment (confirmed, not a vulnerability, need more information) | within 14 days |
| Fix of a confirmed critical issue | as soon as possible, without waiting for the next release |
| Disclosure | after the fix is deployed, crediting you unless you prefer not |

If you hear nothing within 14 days, write in the advisory again: assume it was missed.
There is no bug bounty.

## Scope

**In scope**

- Access across accounts of any kind: reading or writing another rider's rows through
  the API or around row-level security, or another rider's activity streams in R2.
- Any `/api/` endpoint of the Worker (`worker/`): JWT verification, the Strava OAuth
  flow and webhook, the Intervals.icu proxy, Garmin and `.fit` imports, account
  deletion (data that survives it, or deleting the wrong account).
- Sign-in, Google sign-in, password reset and session handling in the app (Supabase
  Auth).
- Stored provider tokens and API keys: anything that reveals them, decrypted or not.
- Secrets reachable from the browser or the app builds: the Supabase service-role key,
  OAuth client secrets, encryption keys.
- Code injection in the web app or the Android and iOS apps, for example through an
  imported `.fit`, `.zwo` or Strava archive file.
- The database schema and policies in `supabase/migrations/`.

**Out of scope**

- The Supabase anon (publishable) key in the client bundle: it is public by design,
  row-level security is what protects the data. A way around it is in scope.
- Vulnerabilities in Strava, Garmin, Intervals.icu, Supabase or Cloudflare themselves:
  report them to those services, and report here if Veloberg's integration makes
  them exploitable.
- Missing headers, rate limits or best-practice warnings without a demonstrated impact,
  scanner output without a reproduction, social engineering, physical access to a
  device.
- Rate-limit exhaustion and other denial of service.
