-- What a Strava sync no longer needs to ask Strava for.
--
-- history_complete: every activity older than the sync window has been
--   imported; later activities with old dates arrive through the webhook.
-- profile_synced_at: when weight and FTP were last read from Strava; a sync
--   reads them again at most once a day.
--
-- Written by the Worker only (service role); not granted to the browser.
alter table public.provider_connections
  add column if not exists history_complete boolean not null default false,
  add column if not exists profile_synced_at timestamptz;
