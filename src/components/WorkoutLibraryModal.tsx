import { ArrowLeft, CalendarPlus, Check, Clock, Flame, Loader2, X } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTrainingData } from '../context/AppContext';
import { getLang, t } from '../i18n';
import { estimateLoad } from '../services/plannedWorkouts';
import {
  findLibraryWorkout,
  LIBRARY_PLANS,
  LIBRARY_WORKOUTS,
  LibraryPlan,
  LibraryWorkout,
  textOf,
  workoutDuration,
  workoutToZwo,
} from '../services/workout/library';
import { parseZwoWorkout, WorkoutCategory } from '../services/workout/zwoParser';
import { formatDuration } from '../utils/formatters';
import { MiniWorkoutSparkline } from './WorkoutSparkline';

export type LibraryTab = 'workouts' | 'plans';

const CATEGORIES: WorkoutCategory[] = ['Recovery', 'Endurance', 'Sweet Spot', 'Threshold', 'VO2 Max', 'Sprint', 'Test'];

const pad = (n: number) => String(n).padStart(2, '0');
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => isoDay(new Date());
/** The next Monday (today if it is Monday): plans start on a Monday. */
const nextMonday = () => {
  const d = new Date();
  const shift = (8 - d.getDay()) % 7;
  d.setDate(d.getDate() + shift);
  return isoDay(d);
};
const addDays = (day: string, n: number) => {
  const [y, m, d] = day.split('-').map(Number);
  return isoDay(new Date(y, m - 1, d + n));
};
const DAY_NAMES = { en: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], it: ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'] };

const Sparkline: React.FC<{ workout: LibraryWorkout; ftp: number }> = ({ workout, ftp }) => {
  const parsed = useMemo(() => {
    try {
      return parseZwoWorkout(workoutToZwo(workout), ftp);
    } catch {
      return null;
    }
  }, [workout, ftp]);
  return parsed ? <MiniWorkoutSparkline workout={parsed} /> : null;
};

const WorkoutStats: React.FC<{ workout: LibraryWorkout }> = ({ workout }) => (
  <span className="flex items-center gap-3 text-[11px] font-mono text-slate-300">
    <span className="flex items-center gap-1">
      <Clock className="w-3 h-3 text-v-mint" />
      {formatDuration(workoutDuration(workout))}
    </span>
    <span className="flex items-center gap-1">
      <Flame className="w-3 h-3 text-amber-400" />~{estimateLoad(workout)} {t('TSS')}
    </span>
  </span>
);

export const WorkoutLibraryModal: React.FC<{
  initialTab: LibraryTab;
  onClose: () => void;
}> = ({ initialTab, onClose }) => {
  const { addPlannedWorkouts, athlete } = useTrainingData();
  const ftp = athlete?.ftp && athlete.ftp > 0 ? athlete.ftp : 250;
  const [tab, setTab] = useState<LibraryTab>(initialTab);
  const [category, setCategory] = useState<WorkoutCategory | 'All'>('All');
  const [workout, setWorkout] = useState<LibraryWorkout | null>(null);
  const [plan, setPlan] = useState<LibraryPlan | null>(null);
  const [date, setDate] = useState(today());
  const [state, setState] = useState<'idle' | 'saving' | 'done' | 'error'>('idle');
  const lang = getLang() === 'it' ? 'it' : 'en';

  const shown = category === 'All' ? LIBRARY_WORKOUTS : LIBRARY_WORKOUTS.filter((w) => w.category === category);

  const openWorkout = (w: LibraryWorkout) => {
    setWorkout(w);
    setDate(today());
    setState('idle');
  };
  const openPlan = (p: LibraryPlan) => {
    setPlan(p);
    setDate(nextMonday());
    setState('idle');
  };
  const back = () => {
    setWorkout(null);
    setPlan(null);
    setState('idle');
  };

  const add = async () => {
    setState('saving');
    try {
      if (workout) {
        await addPlannedWorkouts([{ date, workout }]);
      } else if (plan) {
        const name = textOf(plan.name);
        const drafts = plan.weeks.flatMap((week, w) =>
          week.days
            .map(([day, id]) => ({ day, found: findLibraryWorkout(id) }))
            .filter((d): d is { day: number; found: LibraryWorkout } => Boolean(d.found))
            .map(({ day, found }) => ({
              date: addDays(date, w * 7 + day),
              workout: found,
              planId: `${plan.id}-${date}`,
              planName: name,
              week: w + 1,
            }))
        );
        await addPlannedWorkouts(drafts);
      }
      setState('done');
    } catch (err) {
      console.warn('Could not add to the calendar:', err);
      setState('error');
    }
  };

  const planSessions = plan ? plan.weeks.reduce((n, w) => n + w.days.length, 0) : 0;

  // Portal: an animated (transformed) page would otherwise become the box of this fixed layer.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center sm:p-5 bg-black/80 backdrop-blur-md">
      <div className="w-full h-full sm:h-auto max-w-3xl sm:rounded-3xl bg-v-panel-3 sm:border border-v-line shadow-2xl overflow-hidden flex flex-col sm:max-h-[90vh]">
        {/* Header */}
        <div className="px-4 sm:px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-3 border-b border-v-line bg-v-panel-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              {(workout || plan) && (
                <button type="button" onClick={back} className="p-1.5 -ml-1.5 rounded-lg text-slate-400 hover:text-white" title={t('Back')}>
                  <ArrowLeft className="w-5 h-5" />
                </button>
              )}
              <h2 className="text-base font-black text-white truncate">
                {workout ? workout.name : plan ? textOf(plan.name) : t('Workout library')}
              </h2>
            </div>
            <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-white" title={t('Close')}>
              <X className="w-5 h-5" />
            </button>
          </div>
          {!workout && !plan && (
            <div className="flex items-center gap-1.5 mt-3">
              {(['workouts', 'plans'] as LibraryTab[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all ${
                    tab === key ? 'bg-v-mint/15 text-v-mint' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {key === 'workouts'
                    ? t('Workouts ({n})', { n: LIBRARY_WORKOUTS.length })
                    : t('Plans ({n})', { n: LIBRARY_PLANS.length })}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="overflow-y-auto flex-1 p-4 sm:p-5 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {/* Detail: one workout */}
          {workout && (
            <div className="space-y-4">
              <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-v-mint">{t(workout.category)}</span>
              <p className="text-sm text-slate-300 leading-relaxed">{textOf(workout.description)}</p>
              <div className="rounded-xl bg-v-panel-2 border border-white/5 px-2 pt-2 pb-1">
                <Sparkline workout={workout} ftp={ftp} />
              </div>
              <WorkoutStats workout={workout} />
              <AddBar
                label={t('Date')}
                date={date}
                setDate={setDate}
                state={state}
                onAdd={add}
                addLabel={t('Add to calendar')}
                doneLabel={t('Added to your plan.')}
              />
            </div>
          )}

          {/* Detail: one plan */}
          {plan && (
            <div className="space-y-4">
              <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-v-mint">{textOf(plan.level)}</span>
              <p className="text-sm text-slate-300 leading-relaxed">{textOf(plan.description)}</p>
              <p className="text-xs text-slate-400">
                {t('{weeks} weeks · {n} sessions', { weeks: plan.weeks.length, n: planSessions })}
              </p>
              <div className="space-y-3">
                {plan.weeks.map((week, w) => (
                  <div key={w} className="pl-3 border-l-2 border-v-mint/40">
                    <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-slate-300 mb-1">
                      {t('Week {n}', { n: w + 1 })} · <span className="text-v-mint">{textOf(week.focus)}</span>
                    </div>
                    {week.days.map(([day, id]) => {
                      const found = findLibraryWorkout(id);
                      return found ? (
                        <div key={day} className="flex items-center justify-between gap-3 text-xs py-0.5">
                          <span className="text-slate-400 font-mono w-9 shrink-0">{DAY_NAMES[lang][day]}</span>
                          <span className="flex-1 min-w-0 text-white truncate">{found.name}</span>
                          <span className="text-slate-500 font-mono shrink-0">{formatDuration(workoutDuration(found))}</span>
                        </div>
                      ) : null;
                    })}
                  </div>
                ))}
              </div>
              <AddBar
                label={t('Start (Monday)')}
                date={date}
                setDate={setDate}
                state={state}
                onAdd={add}
                addLabel={t('Add plan to calendar')}
                doneLabel={t('Plan added: {n} sessions in your calendar.', { n: planSessions })}
              />
            </div>
          )}

          {/* List: workouts */}
          {!workout && !plan && tab === 'workouts' && (
            <>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-3 -mx-1 px-1">
                {(['All', ...CATEGORIES] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`px-3 py-1 rounded-full text-[11px] font-bold whitespace-nowrap transition-all ${
                      category === cat ? 'bg-v-mint text-v-on-mint' : 'bg-v-raised-b text-slate-300 hover:text-white'
                    }`}
                  >
                    {cat === 'All' ? t('All') : t(cat)}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {shown.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => openWorkout(w)}
                    className="text-left p-3.5 rounded-2xl border bg-v-panel-5 border-v-raised-2c hover:border-v-mint/50 transition-all flex flex-col gap-2"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-black text-white truncate">{w.name}</span>
                      <span className="text-[10px] font-bold uppercase text-slate-500 shrink-0">{t(w.category)}</span>
                    </div>
                    <div className="rounded-lg bg-v-panel-2 px-1.5 pt-1.5">
                      <Sparkline workout={w} ftp={ftp} />
                    </div>
                    <WorkoutStats workout={w} />
                  </button>
                ))}
              </div>
            </>
          )}

          {/* List: plans */}
          {!workout && !plan && tab === 'plans' && (
            <div className="flex flex-col gap-3">
              {LIBRARY_PLANS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => openPlan(p)}
                  className="text-left p-4 rounded-2xl border bg-v-panel-5 border-v-raised-2c hover:border-v-mint/50 transition-all"
                >
                  <div className="text-sm font-black text-white">{textOf(p.name)}</div>
                  <div className="text-[11px] font-bold text-v-mint mt-0.5">{textOf(p.level)}</div>
                  <p className="text-xs text-slate-400 mt-1.5 leading-snug">{textOf(p.description)}</p>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

const AddBar: React.FC<{
  label: string;
  date: string;
  setDate: (d: string) => void;
  state: 'idle' | 'saving' | 'done' | 'error';
  onAdd: () => void;
  addLabel: string;
  doneLabel: string;
}> = ({ label, date, setDate, state, onAdd, addLabel, doneLabel }) => (
  <div className="pt-4 border-t border-white/10 space-y-2">
    {state === 'done' ? (
      <div className="flex items-center gap-2 text-sm font-semibold text-v-mint">
        <Check className="w-4 h-4" />
        <span>{doneLabel}</span>
      </div>
    ) : (
      <div className="flex items-end gap-3 flex-wrap">
        <label className="flex flex-col gap-1 text-[11px] font-bold uppercase tracking-[0.12em] text-slate-400">
          {label}
          <input
            type="date"
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            className="bg-v-panel border border-white/10 rounded-xl px-3 py-2 text-sm text-white normal-case tracking-normal [color-scheme:dark]"
          />
        </label>
        <button
          type="button"
          onClick={onAdd}
          disabled={state === 'saving'}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-v-mint hover:bg-v-mint-hi2 text-v-on-mint text-sm font-bold disabled:opacity-60"
        >
          {state === 'saving' ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarPlus className="w-4 h-4" />}
          <span>{addLabel}</span>
        </button>
      </div>
    )}
    {state === 'error' && <p className="text-xs text-red-400">{t('Could not save. Try again later.')}</p>}
  </div>
);
