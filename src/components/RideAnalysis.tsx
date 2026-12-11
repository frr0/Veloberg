/**
 * Extra analysis of one ride, from its streams: climbs on a gradient-coloured
 * profile, the ride's power curve against your best, power against heart
 * rate, cadence distribution, and the weather Intervals.icu attached.
 */
import { Cloud, Gauge, Mountain, RotateCw, Sparkles, Wind } from 'lucide-react';
import React, { useMemo } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  ReferenceArea,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { useTrainingData } from '../context/AppContext';
import { getLocale, t } from '../i18n';
import type { Activity } from '../types/intervals';
import type { ActivitySeries, NumericSeries } from '../utils/activityAnalysis';
import { formatDuration } from '../utils/formatters';
import {
  cadenceDistribution,
  Climb,
  cumulativeDistance,
  detectClimbs,
  elevationProfile,
  GRADE_BANDS,
  gradeColor,
  meanMaxPower,
  ProfilePoint,
} from '../utils/trainingStats';
import { ChartReadout, NO_TOOLTIP, READOUT_CURSOR, useChartReadout } from './charts/ChartReadout';
import { formatDurationLabel } from './charts/PowerCurveChart';
import { TwoCurveChart } from './charts/TwoCurveChart';

const SectionTitle: React.FC<{ icon: React.ReactNode; color: string; children: React.ReactNode; note?: React.ReactNode }> = ({
  icon,
  color,
  children,
  note,
}) => (
  <div className="flex items-center justify-between gap-2 flex-wrap">
    <div className="flex items-center gap-2">
      {icon}
      <h3 className="text-[11px] font-bold uppercase tracking-[0.14em]" style={{ color }}>
        {children}
      </h3>
    </div>
    {note}
  </div>
);

const num = (v: number, d = 0) => v.toLocaleString(getLocale(), { minimumFractionDigits: d, maximumFractionDigits: d });

// ---------------------------------------------------------------------------
// Climbs and gradient profile
// ---------------------------------------------------------------------------

interface ProfileRow {
  km: number;
  altitude: number;
  grade: number;
}

export const ClimbsSection: React.FC<{
  series: ActivitySeries;
  latlng: ([number, number] | null)[] | null;
  useImperial: boolean;
  onSelectRange: (range: [number, number]) => void;
}> = React.memo(({ series, latlng, useImperial, onSelectRange }) => {
  const { profile, climbs } = useMemo(() => {
    if (!series.altitude) return { profile: [] as ProfilePoint[], climbs: [] as Climb[] };
    const distance = cumulativeDistance(series.timeSecs, latlng, series.speed);
    if (!distance) return { profile: [] as ProfilePoint[], climbs: [] as Climb[] };
    const prof = elevationProfile(distance, series.altitude, 50);
    return { profile: prof, climbs: detectClimbs(prof, series.timeSecs) };
  }, [series, latlng]);

  const toDist = (m: number) => (useImperial ? m / 1609.34 : m / 1000);
  const distUnit = useImperial ? 'mi' : 'km';
  const toAlt = (m: number) => (useImperial ? m * 3.28084 : m);
  const altUnit = useImperial ? 'ft' : 'm';

  const rows = useMemo<ProfileRow[]>(
    () => profile.map((p) => ({ km: toDist(p.distanceM), altitude: toAlt(p.altitude), grade: p.grade })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [profile, useImperial]
  );

  // Horizontal gradient: one colour band per run of points with the same gradient class.
  const stops = useMemo(() => {
    if (rows.length < 2) return [];
    const total = rows[rows.length - 1].km - rows[0].km || 1;
    const out: { offset: number; color: string }[] = [];
    let prev: string | null = null;
    rows.forEach((r) => {
      const color = gradeColor(r.grade);
      const offset = (r.km - rows[0].km) / total;
      if (color !== prev) {
        if (prev) out.push({ offset, color: prev });
        out.push({ offset, color });
        prev = color;
      }
    });
    if (prev) out.push({ offset: 1, color: prev });
    return out;
  }, [rows]);

  const { point, chartProps } = useChartReadout<ProfileRow>(rows, null);

  if (rows.length < 3) return null;

  return (
    <section className="pt-6 border-t border-white/10 space-y-3">
      <SectionTitle icon={<Mountain className="w-4 h-4 text-v-green" />} color="#6DD58C">
        {t('Climbs and gradient')}
      </SectionTitle>

      <ChartReadout
        label={point ? `${num(point.km, 1)} ${distUnit}` : t('Point at the profile to read it')}
        items={
          point
            ? [
                { label: t('Altitude'), value: `${num(point.altitude)} ${altUnit}`, color: '#6DD58C' },
                { label: t('Gradient'), value: `${num(point.grade, 1)}%`, color: gradeColor(point.grade) },
              ]
            : []
        }
      />
      <div className="w-full h-[170px]">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 6, right: 6, left: 0, bottom: 0 }} {...chartProps}>
            <defs>
              <linearGradient id="gradeFill" x1="0" y1="0" x2="1" y2="0">
                {stops.map((s, i) => (
                  <stop key={i} offset={s.offset} stopColor={s.color} stopOpacity={0.85} />
                ))}
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--c-grid))" vertical={false} />
            <XAxis
              dataKey="km"
              type="number"
              domain={['dataMin', 'dataMax']}
              tickFormatter={(v: number) => num(v, 0)}
              stroke="#64748B"
              fontSize={10}
              tickLine={false}
              axisLine={{ stroke: 'rgb(var(--c-grid))' }}
              unit={` ${distUnit}`}
            />
            <YAxis domain={['dataMin - 20', 'auto']} stroke="#64748B" tick={{ fill: 'rgb(var(--c-muted-2))', fontSize: 10 }} width={40} tickLine={false} axisLine={false} tickFormatter={(v: number) => num(v)} />
            {climbs.map((c, i) => (
              <ReferenceArea
                key={i}
                x1={toDist(c.startDistanceM)}
                x2={toDist(c.startDistanceM + c.lengthM)}
                fill="rgba(255,255,255,0.05)"
                strokeOpacity={0}
                label={{ value: String(i + 1), fill: 'rgb(var(--c-slate-200))', fontSize: 10, position: 'insideTop' }}
              />
            ))}
            <Tooltip content={NO_TOOLTIP} cursor={READOUT_CURSOR} isAnimationActive={false} />
            <Area type="monotone" dataKey="altitude" stroke="rgb(var(--c-slate-200))" strokeWidth={1} fill="url(#gradeFill)" isAnimationActive={false} activeDot={{ r: 3, fill: 'rgb(var(--c-white))', strokeWidth: 0 }} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="flex items-center gap-3 flex-wrap text-[10px] text-slate-400">
        {GRADE_BANDS.map((b) => (
          <span key={b.label} className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: b.color }} />
            {b.label}
          </span>
        ))}
      </div>

      {climbs.length === 0 ? (
        <p className="text-xs text-slate-500">{t('No climbs: none at least 500 m long, 25 m high and 3% on average.')}</p>
      ) : (
        <div className="divide-y divide-white/10 text-xs">
          {climbs.map((c, i) => (
            <button
              key={i}
              type="button"
              onClick={() => onSelectRange([series.timeSecs[c.startIndex], series.timeSecs[c.endIndex]])}
              className="w-full py-2.5 flex items-center gap-3 text-left hover:bg-white/[0.03] transition-colors"
              title={t('Zoom the charts on this climb')}
            >
              <span
                className="w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-[11px] font-black text-ink"
                style={{ backgroundColor: gradeColor(c.avgGrade) }}
              >
                {i + 1}
              </span>
              <div className="min-w-0 flex-1 grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-0.5 tabular-nums">
                <span className="text-white font-bold">
                  {num(toDist(c.lengthM), 1)} {distUnit} · {num(c.avgGrade, 1)}%
                </span>
                <span className="text-v-green font-bold">
                  +{num(toAlt(c.gainM))} {altUnit}
                  <span className="text-slate-500 font-normal"> · max {num(c.maxGrade, 0)}%</span>
                </span>
                <span className="text-slate-300">{formatDuration(Math.round(c.durationSecs))}</span>
                <span className="text-[#FACC15] font-bold">
                  {num(toAlt(c.vam))} <span className="text-slate-500 font-normal">VAM</span>
                </span>
              </div>
              <span className="hidden sm:inline text-[10px] text-slate-500">
                {t('from km {km}', { km: num(toDist(c.startDistanceM), 1) })}
              </span>
            </button>
          ))}
        </div>
      )}
      <p className="text-[11px] text-slate-500">
        {t('VAM: metres climbed per hour. Tap a climb to zoom every chart on it.')}
      </p>
    </section>
  );
});

// ---------------------------------------------------------------------------
// Ride power curve against the best
// ---------------------------------------------------------------------------

export const RidePowerCurveSection: React.FC<{ timeSecs: number[]; watts: NumericSeries }> = React.memo(({ timeSecs, watts }) => {
  const { powerCurve } = useTrainingData();
  const ride = useMemo(() => meanMaxPower(timeSecs, watts), [timeSecs, watts]);
  const best = powerCurve.season ?? powerCurve.recent;

  // Durations where this ride came within 3% of the best (or beat it).
  const highlights = useMemo(() => {
    if (!best) return [];
    const out: { secs: number; pct: number }[] = [];
    for (const r of ride) {
      if (r.secs < 5) continue;
      const ref = best.samples.find((s) => s.secs === r.secs);
      if (!ref || ref.watts <= 0) continue;
      const pct = (r.watts / ref.watts) * 100;
      if (pct >= 97) out.push({ secs: r.secs, pct });
    }
    return out;
  }, [ride, best]);

  if (ride.length < 3) return null;

  return (
    <section className="pt-6 border-t border-white/10 space-y-3">
      <SectionTitle icon={<Sparkles className="w-4 h-4 text-[#FC5200]" />} color="#FC5200">
        {t('Power curve of this ride')}
      </SectionTitle>
      {best ? (
        <>
          <TwoCurveChart
            a={{ label: t('This ride'), color: '#FC5200', samples: ride }}
            b={{ label: t(best.label), color: '#38BDF8', samples: best.samples.map((s) => ({ secs: s.secs, watts: s.watts })), dashed: true }}
            height="h-[200px]"
            focusSecs={300}
          />
          {highlights.length > 0 ? (
            <p className="text-xs text-v-mint font-semibold pl-3 border-l-2 border-v-mint py-1">
              {highlights.some((h) => h.pct >= 100) ? t('New best at') : t('Close to your best at')}{' '}
              {highlights
                .slice(0, 6)
                .map((h) => `${formatDurationLabel(h.secs)} (${Math.round(h.pct)}%)`)
                .join(', ')}
            </p>
          ) : (
            <p className="text-[11px] text-slate-500">{t('Best average power of this ride for every duration, against your curve.')}</p>
          )}
        </>
      ) : (
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs tabular-nums">
          {ride
            .filter((r) => [5, 60, 300, 1200, 3600].includes(r.secs))
            .map((r) => (
              <span key={r.secs}>
                <span className="text-slate-400">{formatDurationLabel(r.secs)}</span>{' '}
                <span className="font-bold text-white">{r.watts} W</span>
              </span>
            ))}
        </div>
      )}
    </section>
  );
});

// ---------------------------------------------------------------------------
// Power against heart rate
// ---------------------------------------------------------------------------

export const PowerHrSection: React.FC<{ timeSecs: number[]; watts: NumericSeries; heartrate: NumericSeries }> = React.memo(({
  timeSecs,
  watts,
  heartrate,
}) => {
  // 10-second averages on normal rides, scaling up on long rides to cap SVG nodes at ~600.
  const { first, second } = useMemo(() => {
    const pts: { hr: number; w: number; t: number }[] = [];
    const totalDuration = timeSecs.length > 1 ? timeSecs[timeSecs.length - 1] - timeSecs[0] : 0;
    const bucketSecs = Math.max(10, Math.ceil(totalDuration / 600));
    let start = 0;
    while (start < timeSecs.length) {
      let end = start;
      let sw = 0;
      let sh = 0;
      let n = 0;
      while (end < timeSecs.length && timeSecs[end] - timeSecs[start] < bucketSecs) {
        const w = watts[end];
        const h = heartrate[end];
        if (w !== null && h !== null && Number.isFinite(w) && Number.isFinite(h) && h > 60 && w > 0) {
          sw += w;
          sh += h;
          n++;
        }
        end++;
      }
      if (n >= 1) pts.push({ hr: sh / n, w: sw / n, t: timeSecs[start] });
      start = Math.max(end, start + 1);
    }
    const half = (timeSecs[timeSecs.length - 1] ?? 0) / 2;
    return { first: pts.filter((p) => p.t < half), second: pts.filter((p) => p.t >= half) };
  }, [timeSecs, watts, heartrate]);

  if (first.length + second.length < 30) return null;

  return (
    <section className="pt-6 border-t border-white/10 space-y-3">
      <SectionTitle icon={<Gauge className="w-4 h-4 text-v-coral" />} color="#F28B82">
        {t('Power against heart rate')}
      </SectionTitle>
      <div className="w-full h-[220px]">
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--c-grid))" />
            <XAxis type="number" dataKey="hr" domain={['dataMin - 5', 'dataMax + 5']} unit=" bpm" stroke="#64748B" fontSize={10} tickLine={false} axisLine={{ stroke: 'rgb(var(--c-grid))' }} tickFormatter={(v: number) => num(v)} />
            <YAxis type="number" dataKey="w" unit=" W" stroke="#64748B" tick={{ fill: 'rgb(var(--c-muted-2))', fontSize: 10 }} width={48} tickLine={false} axisLine={false} tickFormatter={(v: number) => num(v)} />
            <ZAxis range={[10, 10]} />
            <Scatter data={first} fill="#38BDF8" fillOpacity={0.45} isAnimationActive={false} />
            <Scatter data={second} fill="#FC5200" fillOpacity={0.45} isAnimationActive={false} />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      <div className="flex items-center gap-4 flex-wrap text-[10px] text-slate-400">
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-v-sky" />
          {t('First half')}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#FC5200]" />
          {t('Second half')}
        </span>
      </div>
      <p className="text-[11px] text-slate-500">
        {t('10-second averages. If the orange cloud sits to the right of the blue one, heart rate drifted up at the same power (cardiac drift).')}
      </p>
    </section>
  );
});

// ---------------------------------------------------------------------------
// Cadence distribution
// ---------------------------------------------------------------------------

export const CadenceSection: React.FC<{ timeSecs: number[]; cadence: NumericSeries }> = React.memo(({ timeSecs, cadence }) => {
  const dist = useMemo(() => cadenceDistribution(timeSecs, cadence), [timeSecs, cadence]);
  const rows = dist.bands.map((b) => ({
    label: b.from === 40 ? '<50' : b.from === 120 ? '120+' : `${b.from}`,
    pct: dist.pedallingSecs > 0 ? (b.secs / dist.pedallingSecs) * 100 : 0,
    secs: b.secs,
  }));
  if (dist.pedallingSecs < 300) return null;
  const moving = dist.pedallingSecs + dist.coastingSecs;
  const top = rows.reduce((a, b) => (b.pct > a.pct ? b : a), rows[0]);

  return (
    <section className="pt-6 border-t border-white/10 space-y-3">
      <SectionTitle
        icon={<RotateCw className="w-4 h-4 text-v-primary" />}
        color="#A8C7FA"
        note={
          <span className="text-[11px] text-slate-400">
            {t('Coasting {p}%', { p: moving > 0 ? Math.round((dist.coastingSecs / moving) * 100) : 0 })}
          </span>
        }
      >
        {t('Cadence distribution')}
      </SectionTitle>
      <div className="w-full h-[150px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 16, right: 6, left: 0, bottom: 0 }}>
            <XAxis dataKey="label" stroke="#64748B" fontSize={10} tickLine={false} axisLine={{ stroke: 'rgb(var(--c-grid))' }} />
            <YAxis unit="%" stroke="#64748B" tick={{ fill: 'rgb(var(--c-muted-2))', fontSize: 10 }} width={36} tickLine={false} axisLine={false} tickFormatter={(v: number) => num(v)} />
            <Bar dataKey="pct" radius={[3, 3, 0, 0]} isAnimationActive={false} label={{ position: 'top', fill: '#94A3B8', fontSize: 9, formatter: (v: unknown) => (Number(v) >= 1 ? `${Math.round(Number(v))}%` : '') }}>
              {rows.map((r) => (
                <Cell key={r.label} fill={r === top ? '#A8C7FA' : 'rgba(168,199,250,0.45)'} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="text-[11px] text-slate-500">
        {t('Share of the pedalling time in each 10 rpm band (coasting left out).')}
      </p>
    </section>
  );
});

// ---------------------------------------------------------------------------
// Weather
// ---------------------------------------------------------------------------

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

export const WeatherSection: React.FC<{ activity: Activity; useImperial: boolean }> = React.memo(({ activity, useImperial }) => {
  const a = activity;
  const has = [a.average_weather_temp, a.average_wind_speed, a.headwind_percent, a.average_clouds].some(
    (v) => typeof v === 'number'
  );
  if (!has) return null;
  const temp = (c: number) => (useImperial ? `${num(c * 1.8 + 32)}°F` : `${num(c)}°C`);
  const wind = (ms: number) => (useImperial ? `${num(ms * 2.23694)} mph` : `${num(ms * 3.6)} km/h`);
  // Intervals.icu gives where the wind comes from.
  const from = typeof a.prevailing_wind_deg === 'number' ? COMPASS[Math.round(a.prevailing_wind_deg / 45) % 8] : null;
  const items: { label: string; value: string; color: string }[] = [];
  if (typeof a.average_weather_temp === 'number')
    items.push({
      label: t('Temperature'),
      value: `${temp(a.average_weather_temp)}${typeof a.average_feels_like === 'number' ? ` (${t('feels')} ${temp(a.average_feels_like)})` : ''}`,
      color: '#FACC15',
    });
  if (typeof a.average_wind_speed === 'number')
    items.push({
      label: t('Wind'),
      value: `${wind(a.average_wind_speed)}${from ? ` ${t('from')} ${from}` : ''}${typeof a.average_wind_gust === 'number' ? ` · ${t('gusts')} ${wind(a.average_wind_gust)}` : ''}`,
      color: '#38BDF8',
    });
  if (typeof a.headwind_percent === 'number' || typeof a.tailwind_percent === 'number')
    items.push({
      label: t('Headwind / tailwind'),
      value: `${num(a.headwind_percent ?? 0)}% / ${num(a.tailwind_percent ?? 0)}%`,
      color: '#F472B6',
    });
  if (typeof a.average_clouds === 'number') items.push({ label: t('Clouds'), value: `${num(a.average_clouds)}%`, color: '#94A3B8' });
  if (typeof a.max_rain === 'number' && a.max_rain > 0)
    items.push({ label: t('Rain'), value: `${num(a.max_rain, 1)} mm/h`, color: '#818CF8' });

  return (
    <section className="pt-6 border-t border-white/10 space-y-3">
      <SectionTitle icon={<Cloud className="w-4 h-4 text-v-sky" />} color="#38BDF8">
        {t('Weather')}
      </SectionTitle>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-xs">
        {items.map((it) => (
          <div key={it.label} className="pl-3 border-l-2" style={{ borderColor: it.color }}>
            <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 block">{it.label}</span>
            <span className="font-bold text-white tabular-nums">{it.value}</span>
          </div>
        ))}
      </div>
      {typeof a.headwind_percent === 'number' && a.headwind_percent >= 40 && (
        <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
          <Wind className="w-3.5 h-3.5" />
          {t('Mostly into the wind: a slower average speed is expected.')}
        </p>
      )}
    </section>
  );
});
