// Anonymises a real .fit file before it becomes a test fixture.
// Usage, from the repository root: node src/utils/__tests__/fixtures/fit/anonymise.mjs <in.fit> <out.fit>
import { randomInt } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { Decoder, Encoder, Profile, Stream } from '@garmin/fitsdk';

const [input, output] = process.argv.slice(2);
const { messages, errors } = new Decoder(Stream.fromBuffer(readFileSync(input))).read({ convertTypesToStrings: false, convertDateTimesToDates: true });
if (errors.length) throw new Error(String(errors[0]));

// Move the track far from where it was ridden (same offset for every point, so
// distances and shape stay), and drop the first and last kilometre. The offset
// is random on every run and never written anywhere, so it cannot be undone.
const randomDegrees = (min, max) => min + (randomInt(0, 1_000_000) / 1_000_000) * (max - min);
const sign = () => (randomInt(0, 2) ? 1 : -1);
const SHIFT_LAT = Math.round((sign() * randomDegrees(3, 8) * 2 ** 31) / 180);
const SHIFT_LONG = Math.round((sign() * randomDegrees(15, 40) * 2 ** 31) / 180);
const shift = (m, lat, lng) => {
  if (typeof m[lat] === 'number') m[lat] += SHIFT_LAT;
  if (typeof m[lng] === 'number') m[lng] += SHIFT_LONG;
};
const records = messages.recordMesgs ?? [];
const total = Math.max(0, ...records.map((r) => (typeof r.distance === 'number' ? r.distance : 0)));
for (const r of records) {
  shift(r, 'positionLat', 'positionLong');
  // A record without a distance cannot be placed on the ride: drop its position too.
  if (typeof r.distance !== 'number' || r.distance < 1000 || r.distance > total - 1000) {
    delete r.positionLat;
    delete r.positionLong;
  }
}
const PRIVATE_POINTS = ['startPositionLat', 'startPositionLong', 'endPositionLat', 'endPositionLong', 'necLat', 'necLong', 'swcLat', 'swcLong'];
for (const m of [...(messages.lapMesgs ?? []), ...(messages.sessionMesgs ?? [])]) for (const k of PRIVATE_POINTS) delete m[k];

const fileId = { ...messages.fileIdMesgs[0] };
delete fileId.serialNumber;
delete fileId.productName;
delete fileId.number;

const encoder = new Encoder();
encoder.onMesg(Profile.MesgNum.FILE_ID, fileId);
// Kept: what a ride is made of. Dropped: user profile, device info, file creator.
const keep = [
  ['eventMesgs', Profile.MesgNum.EVENT],
  ['recordMesgs', Profile.MesgNum.RECORD],
  ['lapMesgs', Profile.MesgNum.LAP],
  ['sessionMesgs', Profile.MesgNum.SESSION],
  ['activityMesgs', Profile.MesgNum.ACTIVITY],
];
// Write in time order, as the device did.
const all = keep.flatMap(([key, num]) => (messages[key] ?? []).map((m) => ({ num, m })));
all.sort((a, b) => (a.m.timestamp?.getTime?.() ?? 0) - (b.m.timestamp?.getTime?.() ?? 0));
// Arrays with invalid (null) entries cannot be written back: drop those fields.
for (const { m } of all) for (const [k, v] of Object.entries(m)) if (Array.isArray(v) && v.some((x) => x == null)) delete m[k];
for (const { num, m } of all) encoder.onMesg(num, m);
writeFileSync(output, encoder.close());
console.log(output, records.length, 'records');
