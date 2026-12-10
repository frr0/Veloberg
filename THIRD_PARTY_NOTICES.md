# Third-party notices

Veloberg is licensed under the GNU AGPL-3.0-or-later (see `LICENSE` and `NOTICE`). It ships
or uses the third-party software and data below. Everything else in the
production dependency tree is under MIT, ISC, BSD-2-Clause, BSD-3-Clause or
0BSD; each package keeps its own license file in `node_modules`.

## Garmin FIT SDK (`@garmin/fitsdk`)

- License: Flexible and Interoperable Data Transfer (FIT) Protocol License
  Agreement, Garmin International, Inc. Full text:
  `node_modules/@garmin/fitsdk/LICENSE.txt` and
  https://developer.garmin.com/fit/download/
- Used to read and write `.fit` activity files (`src/services/fit/`,
  `src/services/stravaArchive/tracks.ts`).
- Not covered by Veloberg's AGPL license: `NOTICE` grants an additional
  permission under AGPL section 7 to combine Veloberg with it, and the SDK stays
  under Garmin's terms.
- Open point: the web app bundle and the Android and iOS apps ship the SDK's
  compiled code to every user. The agreement grants use "for Licensee's
  internal business purposes" (section 1), forbids making the Licensed
  Technology available to third parties (section 2(c)) and treats it as
  Confidential Information (section 4), although Garmin itself publishes it on
  npm. Whether shipping it inside Veloberg is within the grant has not been
  confirmed with Garmin. Replacing it with a permissively licensed library is
  tracked in #247.
- Do not remove its notices, and keep files written by Veloberg compliant with
  the FIT protocol (sections 2(a), 2(h) and 3).

## Map tiles and data

Shown in `src/components/ActivityMap.tsx`, with the attribution visible on
every map:

- OpenStreetMap: map data (c) OpenStreetMap contributors, available under the
  Open Database License (ODbL). Tiles from tile.openstreetmap.org, subject to
  the OSM Tile Usage Policy: https://operations.osmfoundation.org/policies/tiles/
- Esri World Street Map and World Imagery: tiles (c) Esri and its data
  providers (Maxar, Earthstar Geographics and others), subject to the Esri
  terms of use: https://www.esri.com/en-us/legal/terms/full-master-agreement

## Dependencies with combined licenses

- `victory-vendor` (via `recharts`): MIT AND ISC AND BSD-3-Clause, bundling
  parts of d3.
