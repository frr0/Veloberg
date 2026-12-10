# Glossary

One name per concept, in English (code and English UI) and Italian (`src/i18n/it.ts`).
Use these words in code, UI strings, documentation, issues and pull requests. The UI
columns are the strings the app shows today; where today's strings disagree with each
other, the term here is the target and the mismatch is tracked in #257. When a term here
and the code disagree, open an issue instead of adding a third name.

## Training load

| Concept | EN (UI) | IT (UI) | In code | Avoid |
|---|---|---|---|---|
| Chronic training load: exponentially weighted average of daily load, 42-day time constant | Fitness (CTL) | Fitness (CTL) | `ctl` | "forma" for CTL |
| Acute training load: same, 7-day time constant | Fatigue (ATL) | Fatica (ATL) | `atl` | |
| Fitness minus fatigue | Form (TSB) | Forma (TSB) | `tsb` / `form` | "freshness" |
| Load of one activity (TSS scale) | Training load, Load | Carico di allenamento, Carico | `icu_training_load` | "stress" for the number |
| Load of a planned workout | Planned load | Carico pianificato | | |

"Fitness" stays untranslated in Italian when it means CTL; "Forma" is only TSB.

## Power

| Concept | EN (UI) | IT (UI) | In code | Avoid |
|---|---|---|---|---|
| Functional threshold power | FTP | FTP (femminile: "la FTP") | `ftp` | "soglia" alone |
| FTP estimated by Intervals.icu | eFTP | eFTP | `eftp` | |
| Best average power for each duration | Power curve | Curva di potenza | `power_curves` | "MMP curve" in UI text |
| Two-parameter model P = CP + W'/t | Critical power (CP) | Potenza critica (CP) | `cpWatts` (`criticalPower.ts`) | |
| Work capacity above CP | W′ | W′ | `wPrimeJoules` | "W prime" in UI |
| W′ left during a ride | W′bal (W′bal reserve) | W′bal (Riserva W′bal) | `wbal` / `SessionWbal` | "W′ residuo" |
| 30 s rolling, fourth-power average | NP | NP | `weighted_average_watts` | "weighted power" in UI |
| NP / FTP | Intensity factor (IF) | Intensity Factor (IF) | `icu_intensity` (x100) | |
| Mechanical work | Work | Lavoro | `icu_joules` | "energy" for kJ |
| Power zones, 1-7 | Zone {n} | Zona {n} | `PowerZoneNumber` | |

## Activities and analysis

| Concept | EN (UI) | IT (UI) | In code | Avoid |
|---|---|---|---|---|
| A recorded ride or session | Activity | Attività | `Activity` | "ride" in code names |
| Time series of one activity (1 Hz) | Streams | Dati registrati | `streams` (stored in R2) | |
| Part of an activity chosen on the charts | Stretch | Tratto | `highlightedSegment` | "segment", "section" in UI |
| A stretch saved to compare every pass | Saved stretch | Tratto salvato | `saved_sections` | "segment" (Strava's term) |
| Total ascent | Elevation gain | Dislivello positivo | `total_elevation_gain` | |
| A detected climb in an activity | Climb | Salita | | |
| Metres climbed per hour | VAM | VAM | | |
| Heart rate drift against power | Decoupling | Disaccoppiamento | | "drift" |
| Best values over time or distance | Records | Record | | "PR", "PB" in UI |

## Indoor

| Concept | EN (UI) | IT (UI) | In code | Avoid |
|---|---|---|---|---|
| Indoor riding screen | Studio | Studio | `RideStudioView` | "Ride Studio" in UI |
| Structured session with intervals | Workout | Allenamento | `ParsedWorkout` | |
| Calendar of planned workouts and events | Training plan ("Plan" in navigation) | Piano di allenamento ("Piano") | `plan` tab | "Allenamento" for the plan |
| One block of a workout | Interval | Intervallo | `WorkoutInterval` | "step" |
| Trainer holds the target power | ERG | ERG | `setTargetPower` | |
| Trainer follows the road grade | Simulation mode | Modalità simulazione | `setSimulationGrade` | |
| Riding without a workout | Free ride | Pedalata libera | `FreeRideControl` (`FreeRide` is the .zwo block) | |
| Percentage applied to every target | ERG bias | Bias ERG | `ergBiasPercent` | |
| Smart trainer | Trainer | Rulli | `TrainerBluetoothService` | |

## Wellness

| Concept | EN (UI) | IT (UI) | In code | Avoid |
|---|---|---|---|---|
| Daily health data (HRV, sleep, weight, resting HR) | Wellness | Benessere | `wellness` | "biometrics" |
| Heart rate variability, rMSSD | HRV | HRV | `hrv` | |
| Resting heart rate | Resting HR | FC a riposo | `restingHR` | "battito a riposo" |
| Readiness to train today | Readiness | Prontezza | `readiness` | |

## Sources and accounts

| Concept | EN (UI) | IT (UI) | In code |
|---|---|---|---|
| Where activities come from | Data sources | Fonti dati | `provider_connections` |
| Intervals.icu connection (API key) | Intervals.icu | Intervals.icu | `provider = 'intervals'` |
| Strava connection (OAuth) | Strava | Strava | `provider = 'strava'` |
| Garmin Personal API key | Garmin Connect | Garmin Connect | `provider = 'garmin'` |
| Imported `.fit` file | .FIT file | file .FIT | source `garmin`, id prefix `fit_` |
