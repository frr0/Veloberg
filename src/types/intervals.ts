export interface SportSettings {
  id?: string;
  types?: string[];
  hr_zones?: number[];
  hr_zone_names?: string[];
  power_zones?: number[];
  power_zone_names?: string[];
  max_hr?: number;
  lthr?: number;
  ftp?: number;
  indoor_ftp?: number;
}

export interface Athlete {
  id: string;
  name: string;
  firstname?: string;
  lastname?: string;
  profile_medium?: string;
  city?: string;
  country?: string;
  weight?: number;
  restingHR?: number;
  maxHR?: number;
  ftp?: number;
  vo2max?: number;
  /** "M" or "F" as Intervals.icu reports it; picks the power profile table. */
  sex?: string;
  sportSettings?: SportSettings[];
}

/** One point of a mean maximal power curve, exactly as Intervals.icu reports it. */
export interface PowerCurveSample {
  secs: number;
  watts: number;
  /** W/kg from the API (watts_per_kg) or from the athlete weight. null when the weight is unknown. */
  wkg: number | null;
  /** Intervals.icu id of the activity that set this best, when the curve reports it. */
  activityId?: string | null;
}

/** A single curve (for example the last 42 days, or the current season). */
export interface PowerCurveSeries {
  /** Value of the `curves` parameter that produced this series, for example `42d` or `s0`. */
  id: string;
  /** Label shown to the user, for example `Recent 42D`. */
  label: string;
  /** Samples sorted by ascending duration. */
  samples: PowerCurveSample[];
}

/** Power curves of an athlete, plus the reason why they are missing. */
export interface PowerCurveData {
  recent: PowerCurveSeries | null;
  season: PowerCurveSeries | null;
  /** Weight used for the W/kg fallback, in kg. null when Intervals.icu has no weight. */
  weightKg: number | null;
  /** true only for the demo login: the numbers are simulated, not measured. */
  simulated: boolean;
  /** Why the curves are empty, in plain English. null when there is data. */
  error: string | null;
}

/** A reading at one requested duration: exact value, or interpolated between two samples. */
export interface PowerCurveReading {
  secs: number;
  watts: number;
  wkg: number | null;
  interpolated: boolean;
  /** Activity that set the best; only for an exact (not interpolated) reading. */
  activityId?: string | null;
}

export const EMPTY_POWER_CURVE: PowerCurveData = {
  recent: null,
  season: null,
  weightKg: null,
  simulated: false,
  error: null,
};

export interface Wellness {
  id: string; // "YYYY-MM-DD"
  ctl?: number; // Chronic Training Load (Fitness)
  atl?: number; // Acute Training Load (Fatigue)
  rampRate?: number;
  ctlLoad?: number;
  atlLoad?: number;
  restingHR?: number;
  hrv?: number; // rMSSD in ms
  hrvSDNN?: number;
  sleepSecs?: number;
  sleepScore?: number;
  sleepQuality?: number; // 1-5
  deepSleepSecs?: number;
  remSleepSecs?: number;
  lightSleepSecs?: number;
  awakeSleepSecs?: number;
  sleepStartLocal?: string; // "HH:MM" local wall-clock bedtime
  sleepEndLocal?: string; // "HH:MM" local wall-clock wake time
  awakeCount?: number;
  avgSleepingHR?: number;
  soreness?: number; // 1-5
  fatigue?: number; // 1-5
  stress?: number; // 1-5
  mood?: number; // 1-5
  motivation?: number;
  weight?: number;
  readiness?: number;
  comments?: string;
  tsb?: number; // Form = CTL - ATL
  vo2max?: number;
  // Other daily fields Intervals.icu returns when a device or the athlete records them.
  steps?: number;
  floorsClimbed?: number;
  spO2?: number; // %
  respiration?: number; // breaths per minute
  systolic?: number; // mmHg
  diastolic?: number; // mmHg
  bodyFat?: number; // %
  kcalConsumed?: number;
  /** Per-sport model estimates for the day (eFTP, W', Pmax). */
  sportInfo?: WellnessSportInfo[];
}

export interface WellnessSportInfo {
  type: string; // e.g. "Ride"
  eftp?: number; // W
  wPrime?: number; // J
  pMax?: number; // W
}

export interface ActivityInterval {
  id: number;
  type?: string;
  start_time?: number;
  end_time?: number;
  moving_time?: number;
  elapsed_time?: number;
  average_watts?: number;
  average_heartrate?: number;
  max_heartrate?: number;
  average_speed?: number;
  intensity?: number;
  /** Sample indices of the start and end in the activity streams. */
  start_index?: number;
  end_index?: number;
  label?: string;
  distance?: number;
  group_id?: string;
}

export interface Activity {
  id: string;
  name: string;
  type: string;
  start_date_local: string;
  distance?: number; // meters
  moving_time?: number; // seconds
  elapsed_time?: number;
  total_elevation_gain?: number; // meters
  average_speed?: number; // m/s
  max_speed?: number;
  average_heartrate?: number;
  max_heartrate?: number;
  average_watts?: number;
  weighted_average_watts?: number; // NP
  icu_training_load?: number; // TSS
  icu_intensity?: number; // IF
  icu_ftp?: number;
  icu_joules?: number;
  icu_average_cadence?: number;
  icu_hr_zones?: number[];
  icu_hr_zone_times?: number[];
  /** Seconds in each power zone: plain numbers, or `{ id: 'Z1', secs }` as Intervals.icu sends them. */
  icu_zone_times?: Array<number | { id?: string; secs?: number }>;
  /** Aerobic decoupling of the ride, %, as Intervals.icu computes it. */
  decoupling?: number;
  /** Normalized power / average heart rate, as Intervals.icu computes it. */
  icu_efficiency_factor?: number;
  /** Intervals found by Intervals.icu (detail call with `intervals=true`). */
  icu_intervals?: ActivityInterval[];
  // Weather along the ride, when the weather option is on in Intervals.icu.
  average_weather_temp?: number;
  average_feels_like?: number;
  average_wind_speed?: number; // m/s
  average_wind_gust?: number; // m/s
  prevailing_wind_deg?: number;
  headwind_percent?: number;
  tailwind_percent?: number;
  average_clouds?: number; // %
  max_rain?: number; // mm/h
  feel?: number;
  rpe?: number;
  description?: string;
  intervals?: ActivityInterval[];
  polyline?: string;
  summary_polyline?: string;
  map?: {
    id?: string;
    summary_polyline?: string;
    polyline?: string;
  };
  start_latlng?: [number, number];
  end_latlng?: [number, number];
  icu_latlng?: [number, number][];
  indoor?: boolean;
  trainer?: boolean;
  /** Where this record comes from (Supabase `provider`, or 'velopulse' for local sessions). */
  source?: 'intervals' | 'strava' | 'garmin' | 'manual' | 'velopulse' | 'strava_archive';
  /** All sources that reported this same ride, after de-duplication. */
  sources?: string[];
  /** The records merged into this one: their streams are stored under their own ids. */
  records?: Array<{ source: string; id: string }>;
  velopulse_streams?: Array<{
    type: string;
    name?: string;
    data?: unknown[];
    data2?: unknown[];
  }>;
}

export interface CalendarEvent {
  id: number | string;
  start_date_local: string;
  name: string;
  type?: string;
  category?: 'WORKOUT' | 'TARGET' | 'NOTE' | 'RACE';
  moving_time?: number;
  load?: number;
  description?: string;
  completed?: boolean;
  /** Set on workouts added from the Veloberg library: the workout to ride in the Studio. */
  workout_id?: string;
  /** Set when the workout belongs to a plan added from the library. */
  plan_id?: string;
  plan_name?: string;
}

export interface AuthCredentials {
  apiKey: string;
  athleteId: string;
  isDemo?: boolean;
}
