# Setup Guide from Scratch: Supabase (Auth + DB) + Cloudflare

This guide walks through configuring the authenticated **Veloberg** webapp on **Supabase** + **Cloudflare**, keeping the landing page (`docs/` → `veloberg.cc`) and public demo (`/demo`) cleanly separated.

---

## 1. Create a Supabase Project (Free Tier)

1. Go to [supabase.com](https://supabase.com) and sign in.
2. Click **New Project**, choose a name (e.g. `velopulse`), set a Postgres password, and pick the closest region (e.g. `eu-central-1` / Frankfurt).
3. Wait 1–2 minutes for the database to provision.

### 1.1 Apply the Database Schema
1. In the Supabase dashboard, open **SQL Editor → New query**.
2. Paste the full contents of `supabase/migrations/0001_initial_schema.sql`.
3. Click **Run**.
4. Run the later files of `supabase/migrations/` the same way, in order. `0008_rls_initplan.sql`
   and `0009_wellness_raw_lite.sql` only make the startup queries faster; the app still works
   without them.
   `0010_privilege_hardening.sql` and `0011_abuse_limits.sql` remove privileges the app never
   uses and cap the size and number of rows per account.
   **`0012_intervals_key_server_only.sql` goes last, only after** the web app with the Intervals.icu
   proxy is deployed and the phone apps in use are updated: from then on only the Worker can read
   the Intervals.icu API key (stored encrypted with `STRAVA_TOKEN_KEY`, so that secret is needed
   even without Strava).
5. Verify in **Table Editor** that all 6 RLS-protected tables exist:
   - `profiles`
   - `provider_connections`
   - `activities`
   - `wellness`
   - `calendar_events`
   - `power_curves`

### 1.2 Retrieve Project URL and API Keys
1. Go to **Project Settings → API**.
2. Copy:
   - **Project URL** (`https://xxxxx.supabase.co`) → `VITE_SUPABASE_URL`
   - **Publishable / anon key** (`sb_publishable_...`) → `VITE_SUPABASE_ANON_KEY`
   - *(Optional, for server-side Strava OAuth)* **Secret / service_role key** → `SUPABASE_SERVICE_ROLE_KEY` (server-side only, never expose in frontend!)

### 1.3 Configure Authentication
1. Go to **Authentication → Providers**:
   - **Email** is enabled by default (Email + Password).
   - *(Optional)* Enable **Google** by adding your Client ID/Secret from Google Cloud Console.
     In Google Cloud the OAuth client is a **Web application** whose only authorized redirect URI
     is `https://<project-ref>.supabase.co/auth/v1/callback` (the web app and the phone app share it).
2. Go to **Authentication → URL Configuration**:
   - **Site URL**: `https://<your-cloudflare-domain>`
   - **Redirect URLs**: add `https://<your-cloudflare-domain>/**`, `http://localhost:5173/**`, and
     `com.velopulse.app://auth-callback` (Google sign-in in the Android/iOS app returns through this link;
     without it Supabase sends the phone back to the Site URL and the app never signs in).

---

## 2. Local Development

1. Copy `.env.example` to `.env.local`:
   ```bash
   cp .env.example .env.local
   ```
2. Add your Supabase values to `.env.local`:
   ```env
   VITE_SUPABASE_URL=https://xxxxx.supabase.co
   VITE_SUPABASE_ANON_KEY=sb_publishable_...
   ```
3. Start the webapp:
   ```bash
   npm run dev
   ```
4. Open `http://localhost:5173` to sign up / sign in, then go to **Profile → Data Sources (Supabase DB)** to connect **Intervals.icu** or import **Garmin `.FIT`** files.

---

## 3. Deploy to Cloudflare

1. Go to [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** → **Create** → connect your GitHub repository (`frr0/Veloberg`).
2. Configure build settings:
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
3. Add **Build variables**:
   - `VITE_SUPABASE_URL` = `https://xxxxx.supabase.co`
   - `VITE_SUPABASE_ANON_KEY` = `sb_publishable_...`
4. Save and deploy, then make sure your Cloudflare URL is listed in **Supabase → Authentication → URL Configuration**.

---

## 4. Activity streams (Cloudflare R2)

The 1 Hz telemetry of each activity is not stored in Postgres: it is kept
gzip-compressed in the R2 bucket `veloberg-streams`, one object per activity
(`streams/{userId}/{provider}/{externalId}.json`). The app compresses before
uploading and the Worker passes the bytes to R2 without decoding them, to stay
within the CPU limit of the Workers Free plan. Apps without `CompressionStream`
(iOS older than 16.4) upload plain JSON.

1. Enable **R2** in the Cloudflare dashboard (Cloudflare asks for a payment
   method even within the free allowance of 10 GB).
2. Create the bucket **before** deploying (a deploy with a missing bucket fails):
   ```bash
   npx wrangler r2 bucket create veloberg-streams --jurisdiction eu
   ```
   The EU jurisdiction cannot be changed later and must match `jurisdiction` in
   `wrangler.toml`.
3. Set the two secrets the routes need, if Strava did not already set them:
   ```bash
   npx wrangler secret put SUPABASE_URL
   npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
   ```

| Endpoint (session JWT required) | Purpose |
| :--- | :--- |
| `PUT /api/streams/{provider}/{externalId}` | Stores the streams of an existing activity: gzipped or plain JSON (body max 5 MB) |
| `GET /api/streams/{provider}/{externalId}` | Returns them, or 404 |
| `DELETE /api/streams?provider=x` | Deletes all of the user's streams for one source |

Disconnecting Intervals.icu or Garmin deletes what was imported from it:
activities, streams, wellness, calendar and power curve (Strava deletes its data
through its own endpoint). Profile values copied from Intervals.icu stay.

### 4.1 Move the streams already in the database (once)

Deploy first, then from a checkout with Node 22.18+ and `npx wrangler login`:

```bash
export SUPABASE_URL=https://xxxxx.supabase.co
read -rs SUPABASE_SERVICE_ROLE_KEY && export SUPABASE_SERVICE_ROLE_KEY
node scripts/migrate-streams-to-r2.ts --dry-run   # counts and MB, changes nothing
node scripts/migrate-streams-to-r2.ts             # about 1 s per activity
unset SUPABASE_SERVICE_ROLE_KEY
```

A row is cleared only after its upload succeeded, so the script can be run again.
Then run `supabase/migrations/0004_streams_moved_to_r2.sql` and see
`docs/database-monitoring.md` for the space checks.

---

## 5. (Optional) Enable Strava

The Worker in `worker/` serves the web app and the Strava backend (`wrangler.toml`
routes `/api/*` to it). Production runs on `app.veloberg.cc` (the custom domain in
`wrangler.toml`). The `velopulse.<your-account>.workers.dev` URL (from the `name` in
`wrangler.toml`) stays active because older phone app builds call it directly.

| Endpoint | Purpose |
| :--- | :--- |
| `POST /api/strava/authorize` | Returns the Strava consent URL (signed `state` + browser-bound cookie) |
| `GET /api/strava/callback` | OAuth redirect target; stores tokens server-side (web), or sends the phone back to the app through `com.velopulse.app://strava` |
| `POST /api/strava/exchange` | Phone app only: finishes the link with the code, the app session, and the nonce the app kept |
| `POST /api/account/delete` | Deletes the signed-in account and all its data, revoking Strava first |
| `POST /api/strava/sync` | Imports the last 60 days and up to 1000 older activities per call (going back until the whole history is stored); removes activities deleted on Strava in the last 60 days |
| `POST /api/strava/disconnect` | Revokes access on Strava and deletes all Strava data, returns a confirmation |
| `GET/POST /api/strava/webhook` | Strava push events: new/updated/deleted activities, deauthorization |

Steps:

1. Apply `supabase/migrations/0002_protect_oauth_tokens.sql` (tokens become unreadable from the browser)
   and `supabase/migrations/0003_unique_strava_athlete.sql` (one Strava athlete per account).
   `supabase/migrations/0007_profile_sources.sql` adds `athlete_profile` to the Strava connection
   (weight and FTP from the `profile:read_all` scope, deleted with the connection) and removes the
   made-up profile defaults (250 W, 75 kg, 190/55 bpm).
   Strava tokens are also encrypted (AES-256-GCM) by the Worker with `STRAVA_TOKEN_KEY`, which never
   reaches Supabase: the dashboard and database dumps only show `v1:…` ciphertext. Losing or rotating
   the key only means users have to press "Connect Strava" again.
2. Create an app at [strava.com/settings/api](https://www.strava.com/settings/api).
   **Authorization Callback Domain** = the host only, e.g. `app.veloberg.cc`
   (`localhost` is always allowed for local testing). When you switch to a custom domain, change it here.
3. Set the secrets:
   ```bash
   npx wrangler secret put STRAVA_CLIENT_ID
   npx wrangler secret put STRAVA_CLIENT_SECRET
   openssl rand -base64 32 | npx wrangler secret put STRAVA_STATE_SECRET
   openssl rand -base64 32 | npx wrangler secret put STRAVA_TOKEN_KEY   # encrypts Strava tokens and the Intervals.icu key in the DB
   openssl rand -hex 16    | npx wrangler secret put STRAVA_WEBHOOK_VERIFY_TOKEN   # note the value
   npx wrangler secret put SUPABASE_URL
   npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
   ```
4. Deploy: every push to `master` is deployed by `.github/workflows/deploy.yml`
   (tests, build, `wrangler deploy`). It needs, in GitHub -> Settings -> Secrets and variables -> Actions:
   - secret `CLOUDFLARE_API_TOKEN` (Cloudflare token from the "Edit Cloudflare Workers" template)
   - variables `CLOUDFLARE_ACCOUNT_ID`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (public values)

   Manual deploy from a local checkout is still possible with `npm run worker:deploy`.
5. Register the webhook once (one subscription per Strava app):
   ```bash
   curl -X POST https://www.strava.com/api/v3/push_subscriptions \
     -F client_id=$STRAVA_CLIENT_ID -F client_secret=$STRAVA_CLIENT_SECRET \
     -F callback_url=https://app.veloberg.cc/api/strava/webhook \
     -F verify_token=<the STRAVA_WEBHOOK_VERIFY_TOKEN value>
   ```
   Strava answers `{"id": N}`; store it with
   `npx wrangler secret put STRAVA_WEBHOOK_SUBSCRIPTION_ID`. It is required: without it
   the Worker ignores every webhook event, since a forged one could not be told apart.
   After a domain change: delete the subscription (`DELETE /push_subscriptions/N`) and create it again.
6. Local testing: put the same values in `.dev.vars` and run `npm run worker:dev`
   (the Vite dev server alone does not run `/api/*`).
