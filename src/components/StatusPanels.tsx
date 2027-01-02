/**
 * The three status blocks of Today and Fitness: training status with the
 * weekly load, HRV status with a comment, and the power levels radar.
 * The numbers come from utils/statusInsights.
 */
import { ChevronRight, Clock, Flame, Heart, Zap } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer } from 'recharts';
import { useTrainingData } from '../context/AppContext';
import { useActivityHistory } from '../hooks/useActivityHistory';
import { usePowerCurveFor } from '../hooks/usePowerCurveFor';
import { powerCurveIdFor } from '../services/records';
import { isRide } from '../utils/rideRecords';
import { formatDateShort } from '../utils/formatters';
import {
  HRV_COLORS,
  hrvStatus,
  LEVEL_NAMES,
  powerGroups,
  thresholdLevel,
  powerLevels,
  recoveryHours,
  shortDuration,
  trainingStatus,
  weeklyLoads,
  type LoadState,
  type WeekLoad,
} from '../utils/statusInsights';
import { t, getLang, getLocale } from '../i18n';
import { StatRow } from './StatRow';

const LOAD_STATE_COLORS: Record<LoadState, string> = {
  low: '#64748B',
  optimal: '#00E5A3',
  high: '#F59E0B',
  very_high: '#EF4444',
};

const LOAD_STATE_LABELS: Record<LoadState, string> = {
  low: 'Below range',
  optimal: 'In range',
  high: 'Above range',
  very_high: 'Well above range',
};

/** Title row of a block: small coloured caps, with an arrow when it opens a chart. */
const BlockHeader: React.FC<{ icon: React.ReactNode; title: string; color: string; onOpen?: () => void; extra?: React.ReactNode }> = ({
  icon,
  title,
  color,
  onOpen,
  extra,
}) => (
  <div className={`flex items-center justify-between gap-x-3 gap-y-2 mb-4 ${extra ? 'flex-wrap' : ''}`}>
    <div className="flex items-center gap-2 min-w-0">
      <span style={{ color }} className="shrink-0 [&>svg]:w-4 [&>svg]:h-4">{icon}</span>
      <span className="text-[11px] font-bold uppercase tracking-[0.14em] truncate" style={{ color }}>
        {title}
      </span>
    </div>
    {extra}
    {onOpen && !extra && <ChevronRight className="w-4 h-4 text-v-muted shrink-0" />}
  </div>
);

/** A block that opens a Fitness chart when tapped. */
const Clickable: React.FC<{ onOpen?: () => void; className?: string; children: React.ReactNode }> = ({ onOpen, className = '', children }) =>
  onOpen ? (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
      className={`cursor-pointer rounded-lg hover:bg-white/[0.02] transition-colors ${className}`}
    >
      {children}
    </div>
  ) : (
    <div className={className}>{children}</div>
  );

const Figure: React.FC<{ label: string; value: React.ReactNode; sub?: React.ReactNode; color: string }> = ({ label, value, sub, color }) => (
  <div className="pl-2.5 border-l-2 min-w-0" style={{ borderLeftColor: `${color}99` }}>
    <span className="text-[10px] font-bold text-v-muted uppercase tracking-[0.12em] block truncate">{label}</span>
    <span className="text-lg font-black font-mono text-white leading-tight block tabular-nums">{value}</span>
    {sub && <span className="text-[10px] text-v-muted block truncate">{sub}</span>}
  </div>
);

const CompactFigure: React.FC<React.ComponentProps<typeof Figure>> = (props) => <StatRow layout="stacked" {...props} />;

// ---------------------------------------------------------------------------
// Weekly load against the optimal range
// ---------------------------------------------------------------------------

export const WeeklyLoadChart: React.FC<{ weeks: WeekLoad[]; tall?: boolean; compact?: boolean }> = ({
  weeks,
  tall = false,
  compact = false,
}) => {
  const top = Math.max(1, ...weeks.map((w) => Math.max(w.load, w.range?.high ?? 0))) * 1.1;
  const pct = (v: number) => `${Math.min(100, (v / top) * 100)}%`;
  return (
    <div>
      <div className={`flex items-end gap-1.5 sm:gap-2.5 border-b border-white/10 ${tall ? 'h-48' : compact ? 'h-20' : 'h-28'}`}>
        {weeks.map((w) => {
          const color = w.partial ? '#38BDF8' : w.state ? LOAD_STATE_COLORS[w.state] : '#64748B';
          return (
            <div
              key={w.week}
              className="relative flex-1 h-full"
              title={
                w.range
                  ? t('Week of {d}: {load} (optimal {low}-{high})', { d: formatDateShort(w.week), load: w.load, ...w.range })
                  : t('Week of {d}: {load}', { d: formatDateShort(w.week), load: w.load })
              }
            >
              {w.range && (
                <div
                  className="absolute left-1/2 -translate-x-1/2 w-3/4 max-w-[40px] border-y border-dashed border-[#00E5A3]/45 bg-[#00E5A3]/[0.05]"
                  style={{ bottom: pct(w.range.low), height: `calc(${pct(w.range.high)} - ${pct(w.range.low)})` }}
                />
              )}
              {w.load > 0 && (
                <div
                  className="absolute bottom-0 left-1/2 -translate-x-1/2 w-2/5 max-w-[18px] rounded-t-sm transition-all duration-500"
                  style={{
                    height: pct(w.load),
                    backgroundColor: color,
                    opacity: w.partial ? 0.55 : 1,
                  }}
                />
              )}
            </div>
          );
        })}
      </div>
      <div className="flex gap-1.5 sm:gap-2.5 mt-1.5">
        {weeks.map((w) => (
          <div key={w.week} className="flex-1 text-center min-w-0">
            <span className={`block text-[10px] font-semibold font-mono tabular-nums ${w.load ? 'text-slate-300' : 'text-v-muted opacity-50'}`}>{w.load || '-'}</span>
            <span className={`block text-[9px] text-v-muted ${compact ? 'leading-tight' : 'truncate'}`}>
              {w.partial ? t('This wk') : formatDateShort(w.week)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Training status
// ---------------------------------------------------------------------------

export const TrainingStatusBlock: React.FC<{ full?: boolean; compact?: boolean; onOpen?: () => void }> = ({
  full = false,
  compact = false,
  onOpen,
}) => {
  const { wellness, activities } = useTrainingData();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- getLang(): recomputed when the language changes
  const status = useMemo(() => trainingStatus(wellness, activities), [wellness, activities, getLang()]);
  const weeks = useMemo(() => weeklyLoads(activities, wellness, full ? 12 : compact ? 4 : 6), [activities, wellness, full, compact]);
  const rampText = status.ramp7 === null ? '--' : `${status.ramp7 > 0 ? '+' : ''}${status.ramp7.toFixed(1)}`;
  const formText = status.tsb === null ? '--' : `${status.tsb > 0 ? '+' : ''}${Math.round(status.tsb)}`;
  // Half a phone row is too narrow for three columns: one row per number there.
  const Value = compact ? CompactFigure : Figure;

  return (
    <Clickable onOpen={onOpen}>
      <BlockHeader icon={<Flame />} title={compact ? t('Training') : t('Training status')} color="#FC5200" onOpen={onOpen} />
      <div className="flex items-center gap-2.5 mb-2">
        <span className="w-3.5 h-3.5 rounded-sm shrink-0" style={{ backgroundColor: status.color }} />
        <span className={`${compact ? 'text-xl' : 'text-2xl'} font-black text-white leading-none`}>{status.label}</span>
      </div>
      {compact ? (
        <div className="mb-4" />
      ) : (
        <p className={`text-xs text-v-muted leading-relaxed mb-5 ${full ? 'max-w-3xl' : ''}`}>{status.comment}</p>
      )}

      <div className={`grid mb-5 ${full ? 'gap-3 grid-cols-2 sm:grid-cols-4' : compact ? 'gap-2.5 grid-cols-1' : 'gap-3 grid-cols-3'}`}>
        <Value label={t('Fitness 7d')} value={rampText} sub={status.ctl !== null ? t('CTL {n}', { n: Math.round(status.ctl) }) : undefined} color="#5B8CFF" />
        <Value
          label={t('Load 7d')}
          value={status.load7}
          sub={status.range7 ? `${status.range7.low}-${status.range7.high}` : undefined}
          color={status.load7State ? LOAD_STATE_COLORS[status.load7State] : '#64748B'}
        />
        <Value label={t('Form')} value={formText} sub={status.atl !== null ? t('ATL {n}', { n: Math.round(status.atl) }) : undefined} color="#FBBF24" />
        {full && (
          <Figure
            label={t('Fitness 28d')}
            value={status.ramp28 === null ? '--' : `${status.ramp28 > 0 ? '+' : ''}${status.ramp28.toFixed(1)}`}
            sub={t('CTL change')}
            color="#5B8CFF"
          />
        )}
      </div>

      <div className="flex items-center justify-between gap-3 mb-2">
        <span className="text-[10px] font-bold text-v-muted uppercase tracking-[0.12em]">
          {full ? t('Weekly load, last 12 weeks') : t('Weekly load')}
        </span>
        <span className="flex items-center gap-1.5 text-[10px] text-v-muted" title={t('Optimal range')}>
          <span className="inline-block w-3 h-2 rounded-sm border border-dashed border-[#00E5A3]/60 bg-[#00E5A3]/10" />
          {!compact && t('Optimal range')}
        </span>
      </div>
      <WeeklyLoadChart weeks={weeks} tall={full} compact={compact} />
      {full && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-3 text-[10px] text-v-muted">
          {(Object.keys(LOAD_STATE_COLORS) as LoadState[]).map((k) => (
            <span key={k} className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-sm" style={{ backgroundColor: LOAD_STATE_COLORS[k] }} />
              {t(LOAD_STATE_LABELS[k])}
            </span>
          ))}
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-sm bg-[#38BDF8] opacity-60" />
            {t('Week in progress')}
          </span>
        </div>
      )}
    </Clickable>
  );
};

// ---------------------------------------------------------------------------
// HRV status
// ---------------------------------------------------------------------------

export const HrvStatusBlock: React.FC<{ full?: boolean; compact?: boolean; onOpen?: () => void }> = ({
  full = false,
  compact = false,
  onOpen,
}) => {
  const { wellness, latestWellness } = useTrainingData();
  const tsb =
    typeof latestWellness?.tsb === 'number'
      ? latestWellness.tsb
      : typeof latestWellness?.ctl === 'number' && typeof latestWellness?.atl === 'number'
      ? latestWellness.ctl - latestWellness.atl
      : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- getLang(): recomputed when the language changes
  const status = useMemo(() => hrvStatus(wellness, { tsb }), [wellness, tsb, getLang()]);
  const base = status.baseline;

  // The range bar: very low | below | normal | above, with the 7-day average marked.
  const bar = useMemo(() => {
    if (!base || status.avg7 === null) return null;
    const width = Math.max(1, base.high - base.low);
    const min = Math.min(base.lowCut - width * 0.6, status.avg7 - 2);
    const max = Math.max(base.high + width * 1.2, status.avg7 + 2);
    const at = (v: number) => ((v - min) / (max - min)) * 100;
    return {
      segments: [
        { from: 0, to: at(base.lowCut), color: HRV_COLORS.low },
        { from: at(base.lowCut), to: at(base.low), color: HRV_COLORS.below },
        { from: at(base.low), to: at(base.high), color: HRV_COLORS.in },
        { from: at(base.high), to: 100, color: HRV_COLORS.above },
      ],
      marker: at(status.avg7),
    };
  }, [base, status.avg7]);

  return (
    <Clickable onOpen={onOpen}>
      <BlockHeader icon={<Heart />} title={t('HRV status')} color="#00E5A3" onOpen={onOpen} />
      <div className="flex items-center gap-2.5 mb-3">
        <span className="w-3.5 h-3.5 rounded-sm shrink-0" style={{ backgroundColor: status.color }} />
        <span className={`${compact ? 'text-xl' : 'text-2xl'} font-black text-white leading-none`}>{status.label}</span>
      </div>

      <div className={`flex items-end mb-3 ${compact ? 'flex-wrap gap-x-4 gap-y-2' : 'gap-6'}`}>
        <div>
          <span className={`${compact ? 'text-2xl' : 'text-3xl'} font-black font-mono text-white leading-none tabular-nums`}>
            {status.avg7 ?? '--'}
          </span>
          <span className="text-xs font-bold text-v-muted ml-1">ms</span>
          <span className="block text-[10px] text-v-muted mt-1">{t('7-day average')}</span>
        </div>
        {status.last && (
          <div>
            <span className="text-lg font-black font-mono text-slate-300 leading-none tabular-nums">{status.last.value}</span>
            <span className="text-[10px] font-bold text-v-muted ml-1">ms</span>
            <span className="block text-[10px] text-v-muted mt-1">{t('Last reading')}</span>
          </div>
        )}
        {base && (
          <div>
            <span className="text-lg font-black font-mono text-slate-300 leading-none tabular-nums">
              {base.low}-{base.high}
            </span>
            <span className="text-[10px] font-bold text-v-muted ml-1">ms</span>
            <span className="block text-[10px] text-v-muted mt-1">{t('Normal range')}</span>
          </div>
        )}
      </div>

      {bar && (
        <div className="relative h-2.5 mb-4 mt-2">
          {bar.segments.map((s, i) => (
            <div
              key={i}
              className="absolute top-0 bottom-0 rounded-full"
              style={{ left: `calc(${s.from}% + 1px)`, width: `calc(${Math.max(0, s.to - s.from)}% - 2px)`, backgroundColor: s.color, opacity: 0.85 }}
            />
          ))}
          <div
            className="absolute -top-1 -bottom-1 w-1 rounded-full bg-white shadow"
            style={{ left: `calc(${bar.marker}% - 2px)` }}
          />
        </div>
      )}

      {/* The last four weeks, one mark per night. */}
      {status.key !== 'none' && (
        <div className="mb-4">
          <div className="flex items-center justify-between gap-[3px] h-4">
            {status.days.map((d) => (
              <span
                key={d.day}
                title={d.value !== null ? `${formatDateShort(d.day)}: ${d.value} ms` : formatDateShort(d.day)}
                className={`flex-1 rounded-sm ${d.value === null ? 'h-1 bg-white/10' : 'h-full'}`}
                style={d.value !== null ? { backgroundColor: d.state ? HRV_COLORS[d.state] : '#64748B' } : undefined}
              />
            ))}
          </div>
          <div className={`justify-between text-[9px] text-v-muted mt-1 ${compact ? 'hidden' : 'flex'}`}>
            <span>{t('Last 4 weeks')}</span>
            <span>{t('Today')}</span>
          </div>
        </div>
      )}

      {!compact && <p className={`text-xs text-v-muted leading-relaxed ${full ? 'max-w-3xl' : ''}`}>{status.comment}</p>}
    </Clickable>
  );
};

// ---------------------------------------------------------------------------
// Power levels radar
// ---------------------------------------------------------------------------

type CurveKey = 'recent' | 'season' | 'year';
const CURVE_COLORS: Record<CurveKey, string> = { recent: '#FC5200', season: '#A855F7', year: '#38BDF8' };

/** Years with rides, this one included, newest first, to pick one on the radar (Fitness only). */
export const YearSelect: React.FC<{ value: number | null; onChange: (year: number | null) => void }> = ({ value, onChange }) => {
  const { activities } = useActivityHistory();
  const thisYear = new Date().getFullYear();
  const years = useMemo(() => {
    const found = new Set<number>();
    for (const act of activities) {
      const y = Number(act.start_date_local?.slice(0, 4));
      if (isRide(act.type) && y > 1990 && y <= thisYear) found.add(y);
    }
    return [...found].sort((a, b) => b - a);
  }, [activities, thisYear]);
  if (years.length === 0) return null;
  return (
    <select
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
      onClick={(e) => e.stopPropagation()}
      aria-label={t('Other years')}
      className={`rounded-full border bg-v-panel px-2.5 py-1 text-[10px] font-bold outline-none cursor-pointer ${
        value !== null ? 'border-[#38BDF8]/60 text-white' : 'border-white/10 text-v-muted hover:text-white'
      }`}
    >
      <option value="">{t('Other years')}</option>
      {years.map((y) => (
        <option key={y} value={y}>
          {y}
        </option>
      ))}
    </select>
  );
};

export const PowerLevelsRadar: React.FC<{ full?: boolean; compact?: boolean; onOpen?: () => void }> = ({
  full = false,
  compact = false,
  onOpen,
}) => {
  const { powerCurve, athlete } = useTrainingData();
  // 'recent', 'season' or a year (years on Fitness only). Opens on the season.
  const [shown, setShown] = useState<'recent' | 'season' | number>('season');
  const raw = athlete?.sex;
  const sex = raw === 'M' || raw === 'F' ? raw : null;
  const shownYear = typeof shown === 'number' ? shown : null;
  const yearCurve = usePowerCurveFor(shownYear !== null ? powerCurveIdFor(shownYear) : null);
  const yearPoints = useMemo(() => powerLevels(yearCurve.series?.samples, sex), [yearCurve.series, sex]);

  const recent = useMemo(() => powerLevels(powerCurve.recent?.samples, sex), [powerCurve.recent, sex]);
  const season = useMemo(() => powerLevels(powerCurve.season?.samples, sex), [powerCurve.season, sex]);
  const hasRecent = recent.some((p) => p.watts !== null);
  const hasSeason = season.some((p) => p.watts !== null);
  const active: CurveKey =
    shownYear !== null ? 'year' : shown === 'recent' ? (hasRecent ? 'recent' : 'season') : hasSeason ? 'season' : 'recent';
  const points = active === 'year' ? yearPoints : active === 'recent' ? recent : season;
  const yearWaiting = active === 'year' && (yearCurve.loading || !yearPoints.some((p) => p.watts !== null));
  const scored = points.some((p) => p.score !== null);
  // The threshold of the curve shown: 95% of its own best 20 minutes.
  const activeSamples =
    active === 'year' ? yearCurve.series?.samples : active === 'recent' ? powerCurve.recent?.samples : powerCurve.season?.samples;
  const threshold = useMemo(() => thresholdLevel(activeSamples, sex), [activeSamples, sex]);
  const groups = useMemo(() => powerGroups(points, threshold), [points, threshold]);

  const rows = useMemo(
    () =>
      points.map((p, i) => ({
        name: shortDuration(p.secs),
        watts: p.watts,
        recent: recent[i].score ?? 0,
        season: season[i].score ?? 0,
        year: yearPoints[i]?.score ?? 0,
      })),
    [points, recent, season, yearPoints]
  );

  const toggle = (
    <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
    <div className="flex rounded-full bg-white/5 p-0.5 text-[10px] font-bold">
      {(['recent', 'season'] as const).map((k) => (
        <button
          key={k}
          type="button"
          disabled={k === 'recent' ? !hasRecent : !hasSeason}
          onClick={() => setShown(k)}
          className={`px-2.5 py-1 rounded-full transition-colors disabled:opacity-40 ${
            active === k ? 'bg-white/10 text-white' : 'text-v-muted hover:text-white'
          }`}
        >
          {k === 'recent' ? t('42 days') : t('Season')}
        </button>
      ))}
    </div>
    {full && <YearSelect value={shownYear} onChange={(y) => setShown(y ?? 'season')} />}
    </div>
  );

  if (!hasRecent && !hasSeason) {
    return (
      <Clickable onOpen={onOpen}>
        <BlockHeader icon={<Zap />} title={t('Power levels')} color="#FC5200" onOpen={onOpen} />
        <p className="text-xs text-v-muted leading-relaxed">
          {t('No power curve yet: rides with a power meter or a smart trainer build it.')}
        </p>
      </Clickable>
    );
  }

  // Scaled to the rider's own best score, so a low level still shows its shape;
  // the level bars below keep the absolute reading.
  const radarTop = Math.min(100, Math.max(10, ...rows.flatMap((r) => [r.recent, r.season, r.year])) * 1.15);

  const size = full ? 400 : compact ? 190 : 300;
  const AxisTick = (props: { x?: number | string; y?: number | string; cx?: number; cy?: number; payload?: { value: string; index?: number }; index?: number }) => {
    const x = Number(props.x ?? 0);
    const y = Number(props.y ?? 0);
    const i = props.payload?.index ?? props.index ?? 0;
    const cx = props.cx ?? x;
    const cy = props.cy ?? y;
    const dx = x - cx;
    const dy = y - cy;
    const anchor = Math.abs(dx) < 8 ? 'middle' : dx > 0 ? 'start' : 'end';
    const shiftY = Math.abs(dy) < 8 ? 0 : dy > 0 ? 8 : -6;
    const watts = rows[i]?.watts;
    return (
      <g transform={`translate(${x},${y + shiftY})`}>
        <text textAnchor={anchor} fill="rgb(var(--c-muted-2))" fontSize={full ? 10 : compact ? 8 : 9} dy={-2}>
          {props.payload?.value}
        </text>
        <text textAnchor={anchor} fill="rgb(var(--c-fg))" fontSize={full ? 12 : compact ? 9 : 10} fontWeight={800} dy={full ? 11 : compact ? 8 : 9}>
          {watts !== null && watts !== undefined ? `${watts} W` : '--'}
        </text>
      </g>
    );
  };

  return (
    <Clickable onOpen={onOpen}>
      <BlockHeader icon={<Zap />} title={t('Power levels')} color="#FC5200" onOpen={onOpen} extra={toggle} />

      {yearWaiting ? (
        <p className="text-xs text-v-muted leading-relaxed mb-4" style={{ minHeight: size / 2 }}>
          {yearCurve.loading
            ? t('Loading the {year} power curve...', { year: shownYear ?? '' })
            : yearCurve.failed
            ? t('Could not load the {year} power curve.', { year: shownYear ?? '' })
            : t('No power data in {year}.', { year: shownYear ?? '' })}
        </p>
      ) : scored ? (
        <div className="mx-auto" style={{ height: size, maxWidth: size + 120 }}>
          <ResponsiveContainer width="100%" height="100%">
            <RadarChart data={rows} outerRadius={full ? '70%' : compact ? '52%' : '66%'} startAngle={90} endAngle={-270}>
              <PolarGrid stroke="rgb(var(--c-line-2))" strokeOpacity={0.6} />
              <PolarAngleAxis dataKey="name" tick={AxisTick} />
              <PolarRadiusAxis domain={[0, radarTop]} tick={false} axisLine={false} tickCount={5} />
              {hasSeason && active !== 'season' && (
                <Radar dataKey="season" stroke={CURVE_COLORS.season} strokeOpacity={0.6} strokeDasharray="4 3" fill="none" isAnimationActive={false} />
              )}
              <Radar
                dataKey={active}
                stroke={CURVE_COLORS[active]}
                fill={CURVE_COLORS[active]}
                fillOpacity={0.45}
                strokeWidth={2}
                isAnimationActive={false}
              />
            </RadarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <p className="text-xs text-v-muted leading-relaxed mb-4">
          {t('Add your weight to the profile to see the power levels: they are measured in W/kg.')}
        </p>
      )}

      {scored && !yearWaiting && (
        <div className={`grid gap-3 mt-2 ${full ? 'sm:grid-cols-3' : ''}`}>
          {groups.map((g) => (
            <div key={g.key} className="min-w-0">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-bold text-white">{t(g.label)}</span>
                <span className="text-[10px] text-v-muted truncate">
                  {g.level ? `${t(g.level)} · ${t('Level {n}', { n: LEVEL_NAMES.indexOf(g.level) + 1 })}` : '--'}
                </span>
              </div>
              <div className="flex gap-[3px] mt-1.5">
                {LEVEL_NAMES.map((_, i) => {
                  const fill = g.score === null ? 0 : Math.max(0, Math.min(1, g.score / 12.5 - i));
                  return (
                    <div key={i} className="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div className="h-full rounded-full" style={{ width: `${fill * 100}%`, backgroundColor: g.color }} />
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {scored && !yearWaiting && !compact && threshold && (
        <p className="text-[10px] text-v-muted leading-relaxed mt-3">
          {t('Threshold: 95% of the best 20 minutes ({watts} W), the FTP of this curve, against the FTP column of the table.', {
            watts: threshold.watts,
          })}
        </p>
      )}

      {scored && !yearWaiting && hasSeason && active !== 'season' && (
        <div className="flex items-center gap-4 mt-3 text-[10px] text-v-muted">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: CURVE_COLORS[active] }} />
            {active === 'year' ? String(shownYear) : t('42 days')}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 border-t-2 border-dashed" style={{ borderColor: CURVE_COLORS.season }} />
            {t('Season')}
          </span>
        </div>
      )}
    </Clickable>
  );
};

// ---------------------------------------------------------------------------
// Recovery time, under the recovery ring
// ---------------------------------------------------------------------------

export const RecoveryTime: React.FC<{ className?: string }> = ({ className = '' }) => {
  const { latestWellness, recoveryScore } = useTrainingData();
  const hours = recoveryHours(latestWellness?.ctl, latestWellness?.atl, recoveryScore);
  if (hours === null) return null;
  const readyAt = new Date(Date.now() + hours * 3600000);
  readyAt.setMinutes(0, 0, 0);
  const when = new Intl.DateTimeFormat(getLocale(), { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(readyAt);
  const color = hours === 0 ? '#00E5A3' : hours <= 24 ? '#38BDF8' : hours <= 48 ? '#F59E0B' : '#EF4444';
  return (
    <div className={`flex items-center justify-center gap-3 ${className}`}>
      <Clock className="w-4 h-4 shrink-0" style={{ color }} />
      <div className="text-left">
        <span className="text-[10px] font-bold text-v-muted uppercase tracking-[0.12em] block">{t('Recovery time')}</span>
        {hours === 0 ? (
          <span className="text-sm font-bold" style={{ color }}>{t('Recovered: ready for intensity')}</span>
        ) : (
          <span className="text-sm text-v-muted">
            <span className="text-xl font-black font-mono tabular-nums" style={{ color }}>{hours}</span>
            <span className="text-xs font-bold ml-0.5 mr-2" style={{ color }}>h</span>
            {t('fresh around {when}', { when })}
          </span>
        )}
      </div>
    </div>
  );
};
