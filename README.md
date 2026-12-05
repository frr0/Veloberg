# Veloberg | Smart Cycling Studio & Athletic Analytics

[![React 19](https://img.shields.io/badge/React-19.0-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-3.4-38B2AC?logo=tailwind-css&logoColor=white)](https://tailwindcss.com/)
[![Capacitor](https://img.shields.io/badge/Capacitor-8.5-119EFF?logo=capacitor&logoColor=white)](https://capacitorjs.com/)
[![Leaflet](https://img.shields.io/badge/Leaflet-1.9-199900?logo=leaflet&logoColor=white)](https://leafletjs.com/)
[![Three.js](https://img.shields.io/badge/Three.js-3D_Road-000000?logo=threedotjs&logoColor=white)](https://threejs.org/)
[![Garmin FIT SDK](https://img.shields.io/badge/Garmin_FIT_SDK-21.2-00508F)](https://developer.garmin.com/fit/overview/)

**Veloberg** studies your training and rides it with you. Fitness, fatigue and form, daily recovery,
records, every activity with its map and charts, the stretches you ride again and again, and training
plans, from **Intervals.icu**, **Strava** and **Garmin `.fit`** files. When it is time to ride indoors,
the studio runs structured workouts on your smart trainer with automatic ERG control.

**[Open the web app](https://app.veloberg.cc/)** · [Try the demo](https://app.veloberg.cc/demo) · [Website](https://veloberg.cc/) · [Install the app from your browser](#install-the-app-from-your-browser-recommended) · [Download the phone app](https://github.com/frr0/Veloberg/releases/latest)

<p align="center">
  <img src="docs/screenshots/web-today.jpg" alt="Veloberg web app - Today: recovery ring, fitness, fatigue and form, 7-day load, daily wellness, 30-day volume and power bests" width="100%" />
</p>

## Contents

- [Apps](#apps)
- [Getting started](#getting-started)
- [Features](#features)
- [Install the app from your browser (recommended)](#install-the-app-from-your-browser-recommended)
- [Install the phone app](#install-the-phone-app)
- [Development](#development)
- [Repository structure](#repository-structure)
- [License](#license)

---

## Apps

| App | Runs on | What it does |
| :--- | :--- | :--- |
| **Web app** | Any computer or phone, in Chrome, Edge or Chromium; installable as an app | Everything: Today, Fitness, records, activities, saved stretches, training plan and the 3D studio. On a phone held upright it has the same layout as the phone app |
| **Phone app** | Android (`.apk`) and iPhone (`.ipa`) | Today, all the Fitness charts, records and saved stretches, your activities with map and charts, the training plan, and a data-only cockpit to pair the trainer over Bluetooth and ride |

Both use the same account, so activities and settings are the same everywhere. Strava and Google
sign-in work in both (through the system browser on the phone). The interface is in English and
Italian: the IT / EN switch in the header changes the language with one click.

<p align="center">
  <img src="docs/screenshots/mobile-today.jpg" width="19%" alt="Phone app - Today: recovery ring beside fitness, fatigue and form, then the daily wellness numbers" />
  <img src="docs/screenshots/mobile-fitness.jpg" width="19%" alt="Phone app - Fitness: the Fitness and Form chart" />
  <img src="docs/screenshots/mobile-records.jpg" width="19%" alt="Phone app - Records: longest ride, most climbing and power records" />
  <img src="docs/screenshots/mobile-activity-map.jpg" width="19%" alt="Phone app - an activity with its route on the map and the summary numbers" />
  <img src="docs/screenshots/mobile-ride.jpg" width="19%" alt="Phone app - the data cockpit during a workout" />
</p>

## Getting started

1. Open the [web app](https://app.veloberg.cc/) and sign up with email or Google, or look around in the
   [demo](https://app.veloberg.cc/demo) first.
2. Under **Profile > Data Sources**, connect Intervals.icu or Strava, or import `.fit` files.
3. To ride, open **Studio**, pair the trainer with **Sensors**, and pick a workout. Without a trainer,
   **Simulate** generates power, cadence and heart rate so you can try everything.

On Linux, Chrome needs Web Bluetooth enabled at `chrome://flags/#enable-web-bluetooth` to reach sensors.

---

## Features

### Today and Fitness

<p align="center">
  <img src="docs/screenshots/web-fitness.jpg" alt="Fitness - Charts, Records and Stretches, then the Fitness and Form chart over 180 days" width="100%" />
</p>
<p align="center">
  <img src="docs/screenshots/web-form-forecast.jpg" alt="Form forecast - the last 4 weeks and the next 4 with the planned workouts" width="32%" />
  <img src="docs/screenshots/web-power-curve.jpg" alt="Power duration curve with the critical power model" width="32%" />
  <img src="docs/screenshots/web-hrv.jpg" alt="HRV with the 7-day average and the normal range" width="32%" />
</p>

Today shows the daily readiness from HRV, resting heart rate and sleep, with fitness, fatigue and form
(CTL / ATL / TSB), the weekly load and your power bests. Fitness puts every chart on one page: fitness
and form, the form forecast from the planned workouts, the power curve with critical power, HRV,
resting heart rate, sleep, VO2 max, weekly volume, time in zones, a training calendar and efficiency.
Pick the charts you want, and drag across any of them to zoom on a period.

<details>
<summary>All analytics features</summary>

* **Multi-Source Sync**:
  * Connect **Intervals.icu**, link **Strava** via OAuth, or import **Garmin `.fit`** files directly.
* **Customizable Heart Rate & Power Zones**:
  * Configure custom HR zones (min/max BPM, names, colors) and FTP in Settings.
* **Daily Readiness & Recovery Ring**:
  * Daily recovery score computed from real recorded HRV ($rMSSD$), resting heart rate, sleep metrics, and readiness.
* **Fitness & Form Modeling (CTL / ATL / TSB)**:
  * **Fitness (CTL)**: 42-day rolling chronic training load.
  * **Fatigue (ATL)**: 7-day rolling acute training load.
  * **Form (TSB)**: $CTL - ATL$ with highlighted optimal performance zones.
* **Power Duration Curve & Critical Power**:
  * Mean maximal power curve across Sprint (5s/15s), Anaerobic (30s/1m), VO2 Max (2m/5m), Threshold (10m/20m), and Endurance (1h), with 2-parameter Critical Power (CP) and W' estimation.
* **Biometrics & Wellness Trends**:
  * Longitudinal tracking for VO2max, HRV ($rMSSD$), Resting Heart Rate, and Sleep Duration/Quality—displaying only recorded values with zero fabricated fallbacks.
* **Calendar & Workout Planner**:
  * View scheduled workouts with planned TSS and targets.
  * Add workouts and whole training plans from the built-in library.
  * **"Ride in Studio"** button (on Plan and on Today): loads the scheduled workout as ERG intervals directly into the Smart Trainer HUD.
* **Zoom on every chart**: drag across any Fitness chart (double-tap and drag on the phone) to zoom on a period.
* **Fitness in three parts**: a bar at the top switches between *Charts*, *Records* and *Stretches*. In Charts every chart is on the page, one under the other, on the web and on the phone; a menu narrows it to the charts you pick (tick a box, *Only* for a single one, *All charts* to tick or clear them all), and the choice is remembered. A number on Today (sleep, HRV, resting HR, VO2 Max, fitness, fatigue and form) opens Fitness filtered on its chart. The numbers above each chart are compact rows, like on Today. The daily charts open on 90 days (Fitness & Form on 180), and HRV, resting HR, sleep duration and sleep score show their 7-day average as a line.
* **Records**, for all time or for one year (menu at the top): power records from 5 s to 1 h (from the Intervals.icu power curve of the period), best time over 10, 20, 30, 40, 50, 80, 100, 160 and 200 km (read from the GPS track of every outdoor ride, then remembered), the longest ride, the most climbing, the distance of the period and of every year, over your whole Intervals.icu history. Each record opens its activity.
* **More Fitness charts**: *Form forecast* (fitness, fatigue and form of the coming weeks from today's values and the load of the planned workouts), *Weekly volume* (hours, distance, climbing or load per week, with a 4-week average), *Time in zones by week* (power or heart rate zones), *Training calendar* (one square per day coloured by load; tap a day for its activities), *Power curve: period against period* (any two of the last 42 or 90 days, a year, all time) and *Efficiency and decoupling* (efficiency factor and aerobic decoupling of every ride of 45 minutes or more, with a trend line).
* **More on each ride**: climbs found on the track (length, gradient, gain, steepest 200 m, time and VAM; tap one to zoom every chart on it) on a profile coloured by gradient, the ride's power curve against your best (with the durations where you came close or set a best), power against heart rate (first and second half, to see cardiac drift), cadence distribution with coasting share, efficiency factor, the weather Intervals.icu attaches, and the intervals Intervals.icu finds (tap one to zoom the charts on it). Zooming a segment also shows its distance, climbing, descent and average grade.
* **Power bests link to their ride**: on Today and on the power curve, a best opens the activity that set it (Intervals.icu reports it with the curve).

</details>

### Indoor studio and smart trainer control

<p align="center">
  <img src="docs/screenshots/web-ride.jpg" alt="Studio - Alpine Pass: race day in a breakaway of six, fans and flags along the climb, frameless HUD during a structured workout" width="49%" />
  <img src="docs/screenshots/web-ride-new-york.jpg" alt="Studio - New York: towers, taxis and parked cars along the avenue, frameless HUD during a structured workout" width="49%" />
</p>

Automatic FTMS ERG control, built-in workouts plus any Zwift `.zwo` file, pedal-to-start, and a `.fit`
export with a virtual GPS route. On the web the workout runs on a light 3D road with a frameless HUD;
on the phone, on a data-only cockpit.

<details>
<summary>All studio features</summary>

* **Lightweight Procedural 3D Graphics (Three.js)**:
  * **6 Stylized Low-Poly Worlds**: ride through **Valley** (farms and fences), **Alpine Pass** (rock and snow slopes, guard rail, and race day: a breakaway of six, fans along the climb, the mountain prize arch at the summit), **Coast** (islands in the sea), **New York** (towers at the sidewalk, parked cars and oncoming traffic), **Paris** (stone buildings with slate roofs, plane trees, the Eiffel Tower), and **Cyclocross** (a short twisting lap with steep ramps, mud and snow, fans in winter coats behind the course tape, team tents and falling snow).
  * **4 Instant Lighting Themes**: switch between **Day**, **Golden Hour**, **Mist**, and **Night** (complete with glowing illuminated building windows, streetlamps, and bike headlight).
  * **Articulated 3D Cyclist & Live Peloton**: ride in a steady third-person chase view behind a road cyclist with realistic 2-segment inverse-kinematics pedaling and spinning spoked wheels, synchronized 1:1 with your real speed (stopping cleanly at 0 km/h), while overtaking and being overtaken by NPC riders.
  * **Ultra-Light Eco Mode**: zero heavy external texture downloads—all geometry is instanced (< 15 draw calls) with **Eco (30fps, DPR 1×)** and **60fps** toggles so it runs smoothly even on integrated laptop GPUs.
* **Frameless Full-Screen HUD & Classic Cockpit Toggle**:
  * Edge-to-edge full-screen road canvas with **borderless, high-contrast floating telemetry** on the sides (large live Power, prominent amber Target Watts, Cadence, Heart Rate, Speed, Time, and live W'bal), a transparent bottom-left workout interval silhouette, and compact bottom-right session controls.
  * Press **`H`** to toggle a clean distraction-free view, click **Fullscreen** for monitor-wide immersion, or switch back to the **Classic** card cockpit anytime.
* **Bluetooth Sensor Connectivity & Trainer Auto-Start**:
  * **Smart Trainer (FTMS & Cycling Power)**: connects via Bluetooth FTMS (`0x1826`) or Cycling Power (`0x1818`). Live instantaneous power (W), 3-second smoothing, cadence (RPM), and hardware flywheel speed.
  * **Pedal-to-Start**: simply start pedaling on your trainer to launch the session automatically—no need to reach for the Start button. Stopping pedaling never auto-stops your workout; Pause, Resume, and Finish remain strictly manual.
  * **Dedicated Sensors**: Bluetooth Cadence (`0x1816`) and Heart Rate (`0x180D`).
* **36 Built-In Structured Workouts & Zwift `.zwo` Runner**:
  * Redesigned **Workout Library** with category filters (*Recovery*, *Endurance*, *Sweet Spot*, *Threshold*, *VO2 Max*, *Sprint*, *Test*), live SVG power-profile sparklines, duration/TSS/IF badges, and drag-and-drop `.zwo` upload.
  * Automatic FTMS ERG wattage control (`0x2AD9`), live ERG Bias (±5%), and interval skip.
* **Virtual GPS `.FIT` Export, Permanent Storage & Direct Upload**:
  * Every `.fit` file embeds a real-world scenic **virtual GPS route** matching the world you rode in, and identifies the device as a Garmin Edge 1050 so Strava, Garmin Connect, and Intervals.icu display a full route map and metrics.
  * Real trainer sessions are saved **permanently inside Veloberg** (local storage + Supabase DB) with full telemetry streams and cross-provider duplicate detection—and can be uploaded directly or automatically to **Intervals.icu** and **Strava**.

</details>

### Records

<p align="center">
  <img src="docs/screenshots/web-records.jpg" alt="Records - longest ride, most climbing, power records from 5 s to 1 h, best times by distance, distance per year" width="70%" />
</p>

Power records from 5 seconds to an hour, the best time over 10 to 200 km read from the GPS track of
every ride, the longest ride, the most climbing and the distance of every year, for all time or for one
year. Each record opens its activity.

### Activities, maps and ride analysis

<p align="center">
  <img src="docs/screenshots/web-activity-map.jpg" alt="Activity page - route map, summary numbers, altitude and heart rate charts" width="49%" />
  <img src="docs/screenshots/web-activity-analytics.jpg" alt="Activity page - heart rate and power zones next to power, cadence and speed" width="49%" />
</p>
<p align="center">
  <img src="docs/screenshots/mobile-activity-charts.jpg" width="23%" alt="Phone app - altitude, heart rate and power charts of a ride" />
  &nbsp;
  <img src="docs/screenshots/mobile-activity-climbs.jpg" width="23%" alt="Phone app - climbs on a profile coloured by gradient, and the ride's power curve" />
</p>

Every activity opens with its route map and synchronized altitude, power, heart rate, speed and cadence
charts, zone histograms, W'bal and aerobic decoupling, the climbs found on the track with gradient and
VAM, the ride's power curve against your best, power against heart rate, and the weather.

<details>
<summary>All activity features</summary>

* **Dedicated Two-Column Activity View**:
  * Opening any activity from the Dashboard or Activities list opens a clean dark-mode analytics canvas (`ActivityDetailView`) with persistent local & database stream caching so charts and maps remain available offline.
  * **Left column**: interactive Leaflet GPS route map (Street, Satellite, and OSM tiles with fullscreen expand), compact summary cards, and **Coggan 7-zone Power & Heart Rate histograms**.
  * **Right column**: crisp synchronized telemetry charts over time (**Altitude**, **Power**, **Speed** with elevation backdrop & hover tooltips, **Heart Rate**, **Cadence**, and **W'bal anaerobic reserve**), each expandable to fullscreen, plus aerobic decoupling (`Pw:Hr`).
* **Interactive Leaflet Route Map**:
  * Decodes GPS tracks from `.fit` files (including Veloberg virtual routes), Strava polylines, and Intervals.icu streams.
  * Custom **START** and **FINISH** markers plus a live cursor synced with every telemetry chart.
* **Comprehensive Metrics**:
  * Distance, duration, elevation gain, TSS, average/normalized power (NP), Intensity Factor (IF), work (kJ), speed, cadence, and heart rate.
  * **Power Zones & Heart Rate Zones**: color-coded distribution histograms and exact time-in-zone breakdowns.
  * **W'bal Reserve**: real-time and post-ride anaerobic reserve tracking computed from your estimated Critical Power (CP) and W'.

</details>

### Saved stretches

<p align="center">
  <img src="docs/screenshots/web-stretch-select.jpg" alt="Activity page - a climb selected on the charts, drawn in orange on the map, with a name to save it" width="49%" />
  <img src="docs/screenshots/web-stretch-history.jpg" alt="Fitness, Stretches - a saved climb with the time of every pass by date" width="49%" />
</p>

Drag across any activity chart (on the phone: double-tap and drag) and the stretch turns orange on
the map and the charts, with its power, heart rate and speed. Save it with a name: Veloberg looks for
it in all your GPS rides and, under **Stretches** in Fitness, charts the time of every pass by date,
with the best one highlighted. Click a pass to open that activity with the stretch already selected.

<p align="center">
  <img src="docs/screenshots/mobile-stretch-history.jpg" width="23%" alt="Phone app - a saved climb with the time of every pass" />
</p>

### Workout library and training plans

<p align="center">
  <img src="docs/screenshots/web-workout-library.jpg" alt="Workout library - category filters and cards with power profile, duration and estimated TSS" width="49%" />
  <img src="docs/screenshots/web-training-plan.jpg" alt="Training plan - FTP Builder, 8 weeks, with every session week by week" width="49%" />
</p>

In **Plan**, *Add workout* and *Add training plan* open a library of 24 structured workouts (recovery,
endurance, sweet spot, threshold, VO2 max, sprint, FTP tests) and 4 plans: Aerobic Base (4 weeks),
Sweet Spot Build (6), FTP Builder (8) and VO2 Max Block (3). A workout goes on the day you pick, a
plan from the Monday you pick; *Ride in Studio*, on Plan or on Today, loads its exact structure with
ERG control. Sessions can be removed one by one or with the rest of their plan.

<p align="center">
  <img src="docs/screenshots/mobile-plan.jpg" width="23%" alt="Phone app - training plan with the upcoming sessions and Ride in Studio" />
  &nbsp;
  <img src="docs/screenshots/mobile-workout-library.jpg" width="23%" alt="Phone app - workout library with power profiles, duration and TSS" />
</p>

---

## Install the app from your browser (recommended)

The best way to get Veloberg is to install the web app from the browser. It takes a few seconds,
opens full screen with its own icon like any other app, updates itself with every release, and has no
7-day limit on iPhone. It works in Chrome and in the browsers built on Chromium, such as Edge, Brave
and Samsung Internet.

**Android (Chrome)**

1. Open [app.veloberg.cc](https://app.veloberg.cc/) in Chrome.
2. Tap **Install app** at the top of the page, or open the three-dot menu and choose **Install app**.
3. Confirm: Veloberg appears among your apps and opens full screen.

**iPhone and iPad (Safari or Chrome)**

1. Open [app.veloberg.cc](https://app.veloberg.cc/) in Safari or Chrome.
2. Tap **Share**, then **Add to Home Screen** (scroll down the list if you do not see it).
3. Tap **Add**: Veloberg appears on the Home Screen and opens full screen.

**Computer (Chrome or Edge)**

1. Open [app.veloberg.cc](https://app.veloberg.cc/) in Chrome or Edge.
2. Click **Install app** at the top of the page, or the install icon at the right end of the address bar.
3. Confirm: Veloberg opens in its own window and appears in the Start menu, the Launchpad or the app list.

Bluetooth sensors (trainer, heart rate) work from the browser in Chrome and Edge on Android and on
computers. On iPhone the browser cannot reach them: to ride on the trainer from an iPhone, use the
[iPhone app](#install-the-phone-app).

---

## Install the phone app

The native apps are still available, for example to ride on the trainer from an iPhone.

Both files are attached to every [release](https://github.com/frr0/Veloberg/releases/latest).

<details>
<summary><b>Android</b>: Veloberg.apk</summary>

1. Download `Veloberg.apk` on the phone and open it, allowing installs from that source when asked.
   From a computer you can also use `adb install -r Veloberg.apk`.
2. Grant Bluetooth and Location permissions when prompted.

</details>

<details>
<summary><b>iPhone</b>: Veloberg.ipa</summary>

The iPhone app is not on the App Store. The release has an unsigned `Veloberg.ipa`, built on
GitHub's macOS runners:

1. Install [Sideloadly](https://sideloadly.io/) (Windows/macOS) or AltStore on a computer.
2. Connect the iPhone, drop `Veloberg.ipa` into Sideloadly, and sign in with your Apple ID: it signs
   and installs the app.
3. On the iPhone, trust your Apple ID under Settings > General > VPN & Device Management.

With a free Apple ID the app expires after 7 days; install it again to renew it.
To build it yourself instead, `Veloberg-iOS.zip` holds the Xcode project: open
`ios/App/App.xcodeproj` on a Mac, choose your team under Signing & Capabilities, and run it.

</details>

---

## Development

<details>
<summary>Prerequisites, local server, Docker and native builds</summary>

### Prerequisites
* **Node.js** 22+ (required by the Capacitor 8 CLI) and npm
* **JDK 21** for the Android APK (`JAVA_HOME=~/.local/jdk21`)
* **Xcode 16+** for the iOS app (macOS only)

### Install and run
```bash
git clone https://github.com/frr0/Veloberg.git
cd Veloberg
npm install
npm run dev
```
Open [http://localhost:5173](http://localhost:5173) in Chrome, Edge, or Chromium. Without
`VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` the app runs locally with an Intervals.icu API key or demo data.
Backend setup (Supabase, Cloudflare Worker, Strava): [docs/SUPABASE_CLOUDFLARE_SETUP.md](docs/SUPABASE_CLOUDFLARE_SETUP.md).

### Real data in previews and local dev
* **Locally.** With the Supabase values in `.env.local`, `npm run dev` sends every
  `/api/*` call to the deployed Worker (app.veloberg.cc), so sign-in, Intervals.icu,
  Strava data and saved recordings work as in production, with hot reload. To try
  Worker changes too, run `npx wrangler dev` (secrets in `.dev.vars`) and set
  `VITE_DEV_API_TARGET=http://localhost:8787`.
* **Online.** Every pull request gets its own copy of the app, Worker included,
  at `https://pr-<number>-velopulse.velopulse-app.workers.dev`
  ([preview.yml](.github/workflows/preview.yml)): the link is commented on the pull
  request and the copy is deleted when it closes. It needs the Worker secrets once,
  as Preview base secrets:
  `npx wrangler preview base-config secret put SUPABASE_URL` (and the same for
  `SUPABASE_SERVICE_ROLE_KEY`, `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`,
  `STRAVA_STATE_SECRET`, `STRAVA_TOKEN_KEY`).

Both use the production data: try changes with your own account. Connecting Strava
works only on app.veloberg.cc, the address registered with Strava.

### Run with Docker (Recommended for Local Dev)
Copy `.env.example` to `.env.local` (add your `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`), then:
```bash
# Start local dev server with hot-reload (http://localhost:5173)
make up        # or: docker compose up

# Rebuild image and start dev server (e.g. after package.json changes)
make build     # or: docker compose up --build

# Build and preview production bundle via nginx (http://localhost:8080)
make prod      # or: docker compose --profile prod up --build

# Stop containers
make down      # or: docker compose --profile prod down
```

### Build
```bash
npm run build           # production web assets
npm test                # unit tests
npm run android:build   # Veloberg.apk
npm run ios:sync        # copy the web app into the Xcode project
npm run ios:open        # open it in Xcode
```

### Releases
The release APK needs a signing key, kept in the repository's Actions secrets:
`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and
`ANDROID_KEY_PASSWORD`. Create the keystore once and keep a backup, since updates
must be signed with the same key:

```bash
keytool -genkeypair -v -keystore velopulse-release.jks -alias velopulse \
  -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 velopulse-release.jks | gh secret set ANDROID_KEYSTORE_BASE64
gh secret set ANDROID_KEYSTORE_PASSWORD
gh secret set ANDROID_KEY_ALIAS --body velopulse
gh secret set ANDROID_KEY_PASSWORD
```

Pushing a `v*` tag runs `.github/workflows/release.yml`, which builds the APK, the unsigned IPA and
the Xcode project zip and attaches them to a GitHub release.

</details>

---

## Repository structure

<details>
<summary>Folders and main files</summary>

```
Veloberg/
├── android/                     # Capacitor Android project (Gradle, BLE permissions)
├── ios/                         # Capacitor iOS project (Xcode, BLE background capability)
├── docs/                        # Landing page (GitHub Pages), screenshots, setup guides
├── src/
│   ├── components/
│   │   ├── charts/              # Recharts components (power curve, HRV, sleep, VO2 max, resting HR)
│   │   ├── views/               # App views (Today, Studio, Fitness, Activities, Activity detail, Plan, Profile)
│   │   ├── ActivityMap.tsx      # Leaflet GPS map
│   │   ├── Navbar.tsx           # Header and navigation
│   │   └── ...                  # Modals (Bluetooth, Settings, Session summary)
│   ├── context/                 # AppContext (authentication, multi-provider sync, app state)
│   ├── i18n/                    # English / Italian switch and the Italian dictionary
│   ├── services/
│   │   ├── bluetooth/           # FTMS, Cycling Power, Cadence, HR BLE clients and simulator
│   │   ├── physics/             # Cycling physics (aero drag, rolling resistance, slope)
│   │   ├── workout/             # Zwift .zwo parser and ERG workout runner
│   │   ├── fit/                 # Garmin .FIT encoder and parser (@garmin/fitsdk)
│   │   └── intervals/           # Intervals.icu integration and demo data
│   └── utils/                   # Zones, critical power, polyline decoder, formatters
├── worker/                      # Cloudflare Worker: serves the app and the Strava backend (/api/*)
├── supabase/                    # Database migrations
├── Dockerfile                   # Dev (Vite HMR) and prod (nginx) images
├── docker-compose.yml           # Local dev and production preview
└── Makefile                     # make up, make build, make prod, make down
```

</details>

---

## License

This project is licensed under the MIT License.
