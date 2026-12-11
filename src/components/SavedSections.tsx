import { Bookmark, Check, ChevronDown, ChevronRight, Loader2, Trash2 } from 'lucide-react';
import { StravaWaitNote } from './StravaWaitNote';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAuth, useRiderSettings, useTrainingData } from '../context/AppContext';
import { useSectionStore } from '../hooks/useSectionStore';
import { t } from '../i18n';
import {
  createSection,
  deleteSection,
  FoundEffort,
  listSections,
  SavedSection,
  SearchContext,
  searchEfforts,
  SectionStore,
  sportOf,
  loadSearchHistory,
} from '../services/savedSections';
import { dedupeActivities } from '../services/localWorkouts';
import type { Activity } from '../types/intervals';
import { formatDateShort, formatDateShortYear } from '../utils/formatters';
import { LatLng, sectionShape } from '../utils/sectionMatching';
import { useChartZoom, ZoomFrame } from './charts/ChartZoom';
import { ChartReadout, NO_TOOLTIP, READOUT_CURSOR, useChartReadout } from './charts/ChartReadout';

const ACCENT = '#FC5200';

/** Stopwatch style: 9:05, or 1:02:30 past the hour. */
export function formatLap(totalSecs: number): string {
  const secs = Math.max(0, Math.round(totalSecs));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

const formatKm = (metres: number, useImperial: boolean) =>
  useImperial ? `${(metres / 1609.344).toFixed(2)} mi` : `${(metres / 1000).toFixed(2)} km`;

const formatSpeed = (metres: number, secs: number, useImperial: boolean) => {
  if (secs <= 0) return '--';
  const kmh = (metres / secs) * 3.6;
  return useImperial ? `${(kmh * 0.621371).toFixed(1)} mph` : `${kmh.toFixed(1)} km/h`;
};

export { useSectionStore } from '../hooks/useSectionStore';

/**
 * The whole history to search: the app loads only the newest activities (300 rows
 * from the account, 180 days from Intervals.icu), but a stretch can have been ridden
 * long before. Loaded once per account and kept for the session.
 */
const historyCache = new Map<string, Promise<Activity[]>>();

function useSearchHistory(): Activity[] | null {
  const { authUser, credentials } = useAuth();
  const { activities } = useTrainingData();
  const { store } = useSectionStore();
  const key =
    store.kind === 'account'
      ? `account:${store.userId}`
      : credentials?.apiKey && !credentials.isDemo
        ? `intervals:${credentials.athleteId || '0'}`
        : null;
  const [older, setOlder] = useState<Activity[] | null>(null);

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    let pending = historyCache.get(key);
    if (!pending) {
      pending = loadSearchHistory(store, credentials);
      pending.catch(() => historyCache.delete(key));
      historyCache.set(key, pending);
    }
    pending
      .then((list) => !cancelled && setOlder(list))
      // Offline or refused: search what the app has.
      .catch(() => !cancelled && setOlder([]));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key names the source
  }, [key, authUser?.id]);

  return useMemo(() => {
    if (!key) return activities;
    if (!older) return null;
    const seen = new Set(activities.map((a) => String(a.id)));
    const extra = older.filter((a) => !seen.has(String(a.id)));
    return extra.length > 0 ? dedupeActivities([...activities, ...extra]) : activities;
  }, [key, activities, older]);
}

// ---------------------------------------------------------------------------
// Under the charts of an activity: save the selected stretch
// ---------------------------------------------------------------------------

export const SaveSectionBar: React.FC<{
  activity: Activity;
  points: LatLng[];
  useImperial?: boolean;
}> = ({ activity, points, useImperial = false }) => {
  const { store } = useSectionStore();
  const shape = useMemo(() => sectionShape(points), [points]);
  const [name, setName] = useState('');
  const [state, setState] = useState<'idle' | 'naming' | 'saving' | 'saved' | 'error'>('idle');

  // A new selection starts over.
  useEffect(() => {
    setState('idle');
    setName('');
  }, [points]);

  if (shape.points.length < 2 || shape.distanceM < 100) return null;

  const save = async () => {
    setState('saving');
    try {
      await createSection(store, {
        name: name.trim() || activity.name || t('Saved stretches'),
        sport: sportOf(activity.type),
        points: shape.points,
        distanceM: shape.distanceM,
        sourceActivityId: activity.id ?? null,
      });
      setState('saved');
    } catch (err) {
      console.warn('Could not save the section:', err);
      setState('error');
    }
  };

  if (state === 'saved') {
    return (
      <div className="flex items-center gap-2 text-xs text-v-mint font-semibold py-1">
        <Check className="w-4 h-4" />
        <span>{t('Saved. You find it in Fitness, at the bottom.')}</span>
      </div>
    );
  }

  if (state === 'idle') {
    return (
      <button
        type="button"
        onClick={() => setState('naming')}
        className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border border-[#FC5200]/40 text-[#FC5200] hover:bg-[#FC5200]/10 text-xs font-bold transition-colors"
      >
        <Bookmark className="w-3.5 h-3.5" />
        <span>{t('Save this stretch')}</span>
        <span className="font-mono text-[11px] text-[#FC5200]/80">{formatKm(shape.distanceM, useImperial)}</span>
      </button>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="flex items-center gap-2 flex-wrap"
    >
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={120}
        placeholder={t('Name, e.g. Climb to the church')}
        className="flex-1 min-w-[180px] bg-v-panel border border-white/10 focus:border-[#FC5200]/60 outline-none rounded-full px-3.5 py-1.5 text-xs text-white placeholder:text-slate-500"
      />
      <button
        type="submit"
        disabled={state === 'saving'}
        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#FC5200] hover:bg-[#ff6a1f] text-ink text-xs font-bold disabled:opacity-60"
      >
        {state === 'saving' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
        <span>{t('Save')}</span>
      </button>
      <button
        type="button"
        onClick={() => setState('idle')}
        className="px-3 py-1.5 rounded-full text-xs font-semibold text-slate-400 hover:text-white"
      >
        {t('Cancel')}
      </button>
      {state === 'error' && (
        <span className="basis-full text-[11px] text-red-400">{t('Could not save. Try again later.')}</span>
      )}
    </form>
  );
};

// ---------------------------------------------------------------------------
// Fitness page: the saved stretches and the time of every pass
// ---------------------------------------------------------------------------

/** A pass to select when an activity is opened from the list of passes. */
export interface SectionFocus {
  points: LatLng[];
  distanceM: number;
  /** Which pass of that activity, counting from the start (a loop can pass twice). */
  passIndex: number;
}

// The stretch left open when an activity is opened from it: back on Fitness it is open again.
let returnToSectionId: string | null = null;

export const SavedSectionsPanel: React.FC<{
  onSelectActivity?: (activity: Activity, focus?: SectionFocus) => void;
}> = ({ onSelectActivity }) => {
  const { useImperial } = useRiderSettings();
  const activities = useSearchHistory();
  const { store, search } = useSectionStore();
  const [sections, setSections] = useState<SavedSection[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [openId, setOpenId] = useState<string | null>(() => returnToSectionId);
  const panelRef = useRef<HTMLDivElement>(null);

  // Back from an activity: bring the stretch it was opened from into view.
  useEffect(() => {
    if (!returnToSectionId || !sections) return;
    returnToSectionId = null;
    const el = panelRef.current?.querySelector(`[data-section-id="${openId}"]`);
    el?.scrollIntoView({ block: 'start' });
  }, [sections, openId]);

  const openActivity = useCallback(
    (sectionId: string, activity: Activity, focus: SectionFocus) => {
      if (!onSelectActivity) return;
      returnToSectionId = sectionId;
      onSelectActivity(activity, focus);
    },
    [onSelectActivity]
  );
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listSections(store)
      .then((list) => !cancelled && setSections(list))
      .catch((err) => {
        console.warn('Could not load the saved sections:', err);
        if (!cancelled) {
          setSections([]);
          setLoadError(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [store]);

  const remove = useCallback(
    async (id: string) => {
      setConfirmDelete(null);
      try {
        await deleteSection(store, id);
        setSections((prev) => (prev ? prev.filter((s) => s.id !== id) : prev));
        setOpenId((prev) => (prev === id ? null : prev));
      } catch (err) {
        console.warn('Could not delete the section:', err);
      }
    },
    [store]
  );

  return (
    <div ref={panelRef} className="py-5 border-t border-white/10">
      <h4 className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#FC5200] mb-1">
        {t('Saved stretches')}
      </h4>
      <p className="text-xs text-v-muted mb-4">
        {t('Select a stretch on the charts of an activity and save it: here you see the time of every pass.')}
      </p>

      {sections === null ? (
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>{t('Loading...')}</span>
        </div>
      ) : loadError ? (
        <p className="text-xs text-red-400">{t('Could not load the saved stretches.')}</p>
      ) : sections.length === 0 ? (
        <p className="text-xs text-slate-500">{t('No saved stretches yet.')}</p>
      ) : (
        <div className="border-t border-white/10">
          {sections.map((section) => {
            const isOpen = openId === section.id;
            return (
              <div key={section.id} data-section-id={section.id} className="border-b border-white/10 scroll-mt-32">
                <div className="flex items-center gap-3 py-3">
                  <button
                    type="button"
                    onClick={() => setOpenId(isOpen ? null : section.id)}
                    className="flex-1 min-w-0 flex items-center justify-between gap-3 text-left group"
                    aria-expanded={isOpen}
                  >
                    <div className="min-w-0 pl-3 border-l-2" style={{ borderLeftColor: `${ACCENT}99` }}>
                      <span className="block text-sm font-bold text-white truncate group-hover:text-[#FC5200] transition-colors">
                        {section.name}
                      </span>
                      <span className="block text-[11px] font-mono text-v-muted">
                        {formatKm(section.distanceM, useImperial)} · {t('saved')} {formatDateShort(section.createdAt)}
                      </span>
                    </div>
                    <ChevronDown
                      className={`w-4 h-4 shrink-0 transition-transform ${
                        isOpen ? 'rotate-180 text-[#FC5200]' : 'text-slate-500'
                      }`}
                    />
                  </button>
                  {confirmDelete === section.id ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void remove(section.id)}
                        className="px-2.5 py-1 rounded-full bg-red-500/15 text-red-400 text-[11px] font-bold"
                      >
                        {t('Delete')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(null)}
                        className="px-2 py-1 text-[11px] font-semibold text-slate-400"
                      >
                        {t('Cancel')}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(section.id)}
                      title={t('Delete')}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
                {isOpen && !activities && (
                  <div className="flex items-center gap-2 py-4 text-xs text-slate-400">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{t('Loading your activity history')}</span>
                  </div>
                )}
                {isOpen && activities && (
                  <SectionHistory
                    section={section}
                    activities={activities}
                    search={search}
                    store={store}
                    useImperial={useImperial}
                    onOpenActivity={
                      onSelectActivity
                        ? (activity, focus) => openActivity(section.id, activity, focus)
                        : undefined
                    }
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface EffortRow {
  ts: number;
  durationSecs: number;
  effort: FoundEffort;
  /** Which pass of its activity, counting from the start. */
  passIndex: number;
}

const SectionHistory: React.FC<{
  section: SavedSection;
  activities: Activity[];
  search: SearchContext;
  store: SectionStore;
  useImperial: boolean;
  onOpenActivity?: (activity: Activity, focus: SectionFocus) => void;
}> = ({ section, activities, search, store, useImperial, onOpenActivity }) => {
  const [efforts, setEfforts] = useState<FoundEffort[]>([]);
  const [progress, setProgress] = useState<{ checked: number; total: number } | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setDone(false);
    searchEfforts(
      section,
      activities,
      search,
      (found, checked, total) => {
        setEfforts(found);
        setProgress({ checked, total });
      },
      controller.signal,
      store
    )
      .catch((err) => console.warn('Could not search the passes:', err))
      .finally(() => {
        if (!controller.signal.aborted) setDone(true);
      });
    return () => controller.abort();
  }, [section, activities, search, store]);

  const rows = useMemo<EffortRow[]>(
    () =>
      efforts
        .map((effort) => ({
          ts: new Date(effort.activity.start_date_local).getTime() + effort.startSec * 1000,
          durationSecs: effort.durationSecs,
          effort,
          passIndex: efforts.filter(
            (other) => other.activity.id === effort.activity.id && other.startSec < effort.startSec
          ).length,
        }))
        .filter((row) => Number.isFinite(row.ts))
        .sort((a, b) => a.ts - b.ts),
    [efforts]
  );
  const zoom = useChartZoom(rows, { numericX: { value: (row) => row.ts } });
  const best = rows.length > 0 ? Math.min(...rows.map((r) => r.durationSecs)) : null;
  const readout = useChartReadout<EffortRow>(zoom.rows, rows[rows.length - 1] ?? null, zoom.tapped);
  const point = readout.point;

  const dateLabel = (ts: number) => formatDateShort(new Date(ts).toISOString());
  const dateYearLabel = (ts: number) => formatDateShortYear(new Date(ts).toISOString());
  // Fastest pass first; equal times keep the most recent on top.
  const byTime = useMemo(
    () => [...rows].sort((a, b) => a.durationSecs - b.durationSecs || b.ts - a.ts),
    [rows]
  );

  return (
    <div className="pb-5 pl-3 animate-fadeIn">
      {!done && progress && (
        <div className="flex items-center gap-2 text-[11px] text-slate-400 mb-3">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>
            {t('Searching your activities')} {progress.checked}/{progress.total}
          </span>
        </div>
      )}
      {!done && <StravaWaitNote className="-mt-1 mb-3" />}

      {rows.length === 0 ? (
        done && (
          <p className="text-xs text-slate-500">
            {t('No passes found. Only activities with a recorded GPS track can be checked.')}
          </p>
        )
      ) : (
        <>
          <ChartReadout
            className="mb-2"
            label={point ? dateYearLabel(point.ts) : undefined}
            items={
              point
                ? [
                    { label: t('Time'), value: formatLap(point.durationSecs), color: ACCENT },
                    { label: t('Speed'), value: formatSpeed(section.distanceM, point.durationSecs, useImperial) },
                  ]
                : []
            }
          />
          <div className="h-48 sm:h-56">
            <ZoomFrame zoom={zoom} className="w-full h-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={zoom.rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} {...readout.chartProps}>
                <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                <XAxis
                  dataKey="ts"
                  type="number"
                  scale="time"
                  domain={
                    rows.length === 1
                      ? [rows[0].ts - 86400000 * 3, rows[0].ts + 86400000 * 3]
                      : zoom.xDomain ?? ['dataMin', 'dataMax']
                  }
                  tickFormatter={dateLabel}
                  tick={{ fill: 'rgb(var(--c-muted-2))', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  minTickGap={24}
                />
                <YAxis
                  dataKey="durationSecs"
                  reversed
                  tickFormatter={formatLap}
                  tick={{ fill: 'rgb(var(--c-muted-2))', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  width={46}
                  domain={['dataMin - 30', 'dataMax + 30']}
                />
                <Tooltip content={NO_TOOLTIP} cursor={READOUT_CURSOR} />
                <Line
                  type="monotone"
                  dataKey="durationSecs"
                  stroke={ACCENT}
                  strokeWidth={2}
                  dot={{ r: 3.5, fill: ACCENT, strokeWidth: 0 }}
                  activeDot={{ r: 5, fill: 'rgb(var(--c-white))', stroke: ACCENT, strokeWidth: 2 }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
            </ZoomFrame>
          </div>

          <div className="mt-3 flex flex-col">
            {byTime.map((row) => (
              <button
                type="button"
                key={`${row.effort.activity.id}-${row.effort.startSec}`}
                disabled={!onOpenActivity}
                title={onOpenActivity ? t('Open the activity') : undefined}
                onClick={() =>
                  onOpenActivity?.(row.effort.activity, {
                    points: section.points,
                    distanceM: section.distanceM,
                    passIndex: row.passIndex,
                  })
                }
                className="group w-full text-left flex items-center justify-between gap-3 py-2 border-b border-white/[0.05] last:border-0 text-xs enabled:hover:bg-white/[0.03] enabled:cursor-pointer -mx-2 px-2 rounded-md transition-colors"
              >
                <div className="min-w-0 flex items-center gap-3">
                  <span className="font-mono text-v-muted shrink-0 w-20 whitespace-nowrap">{dateYearLabel(row.ts)}</span>
                  <span className="text-slate-300 truncate group-enabled:group-hover:text-[#FC5200] transition-colors">
                    {row.effort.activity.name}
                  </span>
                </div>
                <div className="flex items-center gap-3 shrink-0 font-mono">
                  <span className="text-v-muted hidden sm:inline">
                    {formatSpeed(section.distanceM, row.durationSecs, useImperial)}
                  </span>
                  <span className={`font-bold ${row.durationSecs === best ? 'text-[#FC5200]' : 'text-white'}`}>
                    {formatLap(row.durationSecs)}
                  </span>
                  {onOpenActivity && (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-[#FC5200] transition-colors" />
                  )}
                </div>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
