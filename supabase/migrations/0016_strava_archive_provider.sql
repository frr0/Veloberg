-- Activities of the rider's own Strava archive (the .zip Strava sends on
-- request) are kept as rows of their own, provider 'strava_archive'. Unlike
-- Strava API data (rows with provider 'strava'), they are the rider's data and
-- are not removed by the Strava disconnect or by the 7-day limit of the
-- Strava API Policy (#274).
--
-- Only the allowed values of activities.provider change: the table already has
-- RLS and its policies (0001, 0008), which apply to the new rows as they are.
alter table public.activities drop constraint if exists activities_provider_check;
alter table public.activities
  add constraint activities_provider_check
  check (provider in ('intervals', 'strava', 'garmin', 'manual', 'strava_archive'));
