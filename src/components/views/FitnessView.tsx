import {
  Activity,
  Award,
  Bookmark,
  Check,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Droplet,
  Flame,
  Footprints,
  Heart,
  Info,
  Layers,
  RotateCcw,
  Moon,
  TrendingUp,
  Trophy,
  Zap,
  BarChart3,
  CalendarClock,
  CalendarDays,
  Gauge,
  HeartPulse,
  Scale,
  Wind,
} from 'lucide-react';
import { latestEftp, profileValues } from '../../utils/athleteProfile';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTrainingData } from '../../context/AppContext';
import { EfficiencyChart } from '../charts/EfficiencyChart';
import { FormForecastChart } from '../charts/FormForecastChart';
import { PowerCurveCompareChart } from '../charts/PowerCurveCompareChart';
import { TrainingCalendar } from '../charts/TrainingCalendar';
import { WeeklyVolumeChart, WeeklyZonesChart } from '../charts/WeeklyCharts';
import type { Activity as ActivityItem } from '../../types/intervals';
import { formatDateShort, getFormStatus } from '../../utils/formatters';
import { FitnessChart } from '../FitnessChart';
import { LazyMount } from '../LazyMount';
import { SavedSectionsPanel, SectionFocus } from '../SavedSections';
import { StatStrip } from '../StatStrip';
import { RecordsPanel } from '../RecordsPanel';
import { HrvChart } from '../charts/HrvChart';
import { availableBodyTrends, BodyTrendChart, BodyTrendKey, EftpTrendChart } from '../charts/HealthTrends';
import { PowerCurveChart } from '../charts/PowerCurveChart';
import { RestingHrChart } from '../charts/RestingHrChart';
import { SleepChart } from '../charts/SleepChart';
import { Vo2MaxChart } from '../charts/Vo2MaxChart';
import { useIsMobile } from '../../hooks/useIsMobile';
import { HrvStatusBlock, PowerLevelsRadar, TrainingStatusBlock } from '../StatusPanels';
import { FtpByYear } from '../charts/FtpByYear';

import { t } from '../../i18n';

/** One block of the Fitness page. 'all' means no filter. */
export type AnalyticsTab =
  | 'all'
  | 'fitness'
  | 'load'
  | 'forecast'
  | 'volume'
  | 'zones'
  | 'calendar'
  | 'power'
  | 'efficiency'
  | 'hrv'
  | 'resting_hr'
  | 'sleep'
  | 'vo2max'
  | BodyTrendKey
  | 'records'
  | 'stretches';

/** The three parts of the page: the charts (with their filter), the records, the saved stretches. */
type FitnessPart = 'charts' | 'records' | 'stretches';
type SectionId = Exclude<AnalyticsTab, 'all' | 'records' | 'stretches'>;

const FILTER_KEY = 'velopulse_fitness_filter';
const PART_KEY = 'velopulse_fitness_part';
const ORDER_KEY = 'velopulse_fitness_order';
const LEGACY_BODY: BodyTrendKey[] = ['weight', 'spo2', 'steps', 'ramp', 'respiration', 'pressure'];

/** Menu entry of each body chart, in the order they appear. */
const BODY_SECTIONS: { id: BodyTrendKey; label: string; icon: React.ElementType; color: string }[] = [
  { id: 'weight', label: 'Weight', icon: Scale, color: '#FBBF24' },
  { id: 'spo2', label: 'Blood oxygen (SpO2)', icon: Droplet, color: '#38BDF8' },
  { id: 'steps', label: 'Steps', icon: Footprints, color: '#00E5A3' },
  { id: 'ramp', label: 'Ramp rate', icon: Flame, color: '#5B8CFF' },
  { id: 'respiration', label: 'Respiration rate', icon: Wind, color: '#A855F7' },
  { id: 'pressure', label: 'Blood pressure', icon: HeartPulse, color: '#EF4444' },
];

/** null: every chart; an empty list: none. */
function loadFilter(): SectionId[] | null {
  try {
    const raw = localStorage.getItem(FILTER_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!Array.isArray(parsed)) return null;
    // The body charts used to share one entry, 'body': a saved filter with it keeps all of them.
    return (parsed as string[]).flatMap((id) => (id === 'body' ? LEGACY_BODY : [id])) as SectionId[];
  } catch {
    return null;
  }
}

function saveFilter(filter: SectionId[] | null) {
  try {
    if (filter) localStorage.setItem(FILTER_KEY, JSON.stringify(filter));
    else localStorage.removeItem(FILTER_KEY);
  } catch {
    // storage unavailable: the filter just lasts for this visit
  }
}

/** The chart order the athlete picked; null: the default order. */
function loadOrder(): SectionId[] | null {
  try {
    const raw = localStorage.getItem(ORDER_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? (parsed as SectionId[]) : null;
  } catch {
    return null;
  }
}

function saveOrder(order: SectionId[] | null) {
  try {
    if (order) localStorage.setItem(ORDER_KEY, JSON.stringify(order));
    else localStorage.removeItem(ORDER_KEY);
  } catch {
    // storage unavailable: the order just lasts for this visit
  }
}

function loadPart(): FitnessPart {
  try {
    const raw = localStorage.getItem(PART_KEY);
    return raw === 'records' || raw === 'stretches' ? raw : 'charts';
  } catch {
    return 'charts';
  }
}

/** A collapsible explanation under a chart. */
const Guide: React.FC<{ title: string; color: string; bordered?: boolean; children: React.ReactNode }> = ({
  title,
  color,
  bordered = false,
  children,
}) => {
  const [open, setOpen] = useState(false);
  return (
    <div className={`py-4 ${bordered ? 'border-t border-white/10' : ''}`}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="w-full flex items-center justify-between text-left group transition-colors"
        aria-expanded={open}
      >
        <div className="flex items-center gap-2">
          <Info className="w-4 h-4" style={{ color }} />
          <h4 className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-300 group-hover:text-white transition-colors">
            {title}
          </h4>
        </div>
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-400 group-hover:text-white transition-colors">
          <span className="hidden sm:inline">{open ? t('Collapse') : t('Expand')}</span>
          <ChevronDown
            className="w-4 h-4 transition-transform duration-200"
            style={{ color: open ? color : '#94A3B8', transform: open ? 'rotate(180deg)' : undefined }}
          />
        </div>
      </button>
      {open && <div className="mt-4 pt-4 border-t border-white/10 animate-fadeIn">{children}</div>}
    </div>
  );
};

interface FitnessViewProps {
  /** Show only this block, e.g. when coming from a number on the dashboard. */
  focus?: AnalyticsTab | null;
  onSelectActivity?: (activity: ActivityItem, focus?: SectionFocus) => void;
}

export const FitnessView: React.FC<FitnessViewProps> = ({ focus = null, onSelectActivity }) => {
  const { wellness, athlete, powerCurve, isPowerCurveLoading } = useTrainingData();
  const phoneLayout = useIsMobile();
  const focusPart: FitnessPart | null =
    focus === 'records' || focus === 'stretches' ? focus : focus ? 'charts' : null;
  const [view, setView] = useState<FitnessPart>(() => focusPart ?? loadPart());
  // null: every chart is shown; an empty list: none.
  const [filter, setFilter] = useState<SectionId[] | null>(() =>
    focusPart === 'charts' && focus !== 'all' ? [focus as SectionId] : focus === 'all' ? null : loadFilter()
  );

  // null: the default order.
  const [order, setOrder] = useState<SectionId[] | null>(loadOrder);

  // A selection opened from elsewhere (a figure on Home) is shown, not saved:
  // the athlete's own choice is saved again only once they change it here.
  const filterChosen = useRef(focus === null);
  const viewChosen = useRef(focus === null);
  const chooseFilter: typeof setFilter = (next) => {
    filterChosen.current = true;
    setFilter(next);
  };
  const chooseView = (next: FitnessPart) => {
    viewChosen.current = true;
    setView(next);
  };

  useEffect(() => {
    if (filterChosen.current) saveFilter(filter);
  }, [filter]);
  useEffect(() => {
    saveOrder(order);
  }, [order]);
  useEffect(() => {
    if (!viewChosen.current) return;
    try {
      localStorage.setItem(PART_KEY, view);
    } catch {
      // storage unavailable
    }
  }, [view]);

  useEffect(() => {
    if (focus) window.scrollTo({ top: 0 });
  }, [focus]);

  const sortedWellness = useMemo(() => {
    return [...wellness].sort(
      (a, b) => new Date(b.id).getTime() - new Date(a.id).getTime()
    );
  }, [wellness]);

  const latest = sortedWellness[0];
  const ctl = typeof latest?.ctl === 'number' ? latest.ctl : null;
  const atl = typeof latest?.atl === 'number' ? latest.atl : null;
  const tsb =
    typeof latest?.tsb === 'number'
      ? latest.tsb
      : ctl !== null && atl !== null
      ? ctl - atl
      : null;
  const formStatus = tsb !== null ? getFormStatus(tsb) : null;
  // FTP of the profile: no fallback value, the chart shows `--` when the profile has no FTP.
  const profile = useMemo(() => profileValues(athlete, wellness), [athlete, wellness]);
  const ftp = profile.ftp;
  // The VO2 max stays the last one measured: watches do not send it every day.
  const vo2max = profile.vo2max?.value ?? null;
  // eFTP is the estimate of Intervals.icu from the rides, not the FTP typed in the profile.
  const eftp = useMemo(() => latestEftp(wellness), [wellness]);

  const bodyKeys = useMemo(() => availableBodyTrends(wellness), [wellness]);
  const bodySections = BODY_SECTIONS.filter((s) => bodyKeys.includes(s.id));

  const sections: { id: SectionId; label: string; icon: React.ElementType; color: string }[] = [
    { id: 'fitness', label: t('Fitness & Form'), icon: TrendingUp, color: '#38BDF8' },
    { id: 'load', label: t('Training status & weekly load'), icon: Flame, color: '#FC5200' },
    { id: 'forecast', label: t('Form forecast'), icon: CalendarClock, color: '#FACC15' },
    { id: 'volume', label: t('Weekly volume'), icon: BarChart3, color: '#38BDF8' },
    { id: 'zones', label: t('Time in zones'), icon: Layers, color: '#FACC15' },
    { id: 'calendar', label: t('Training calendar'), icon: CalendarDays, color: '#00E5A3' },
    { id: 'power', label: t('Power Curve'), icon: Zap, color: '#FC5200' },
    { id: 'efficiency', label: t('Efficiency and decoupling'), icon: Gauge, color: '#00E5A3' },
    { id: 'hrv', label: t('HRV Recovery'), icon: Heart, color: '#00E5A3' },
    { id: 'resting_hr', label: t('Resting HR'), icon: Activity, color: '#00B4D8' },
    { id: 'sleep', label: t('Sleep & Debt'), icon: Moon, color: '#818CF8' },
    { id: 'vo2max', label: t('VO2 Max'), icon: Award, color: '#A855F7' },
    ...bodySections.map((s) => ({ ...s, label: t(s.label) })),
  ];

  // Picked order first; charts not in it (new, or with data only now) keep their default place at the end.
  const orderedSections = order
    ? [
        ...order.flatMap((id) => sections.filter((s) => s.id === id)),
        ...sections.filter((s) => !order.includes(s.id)),
      ]
    : sections;

  // Moves a chart one place up or down among the ones on the page. Charts with no data now keep their saved place.
  const move = (id: SectionId, step: -1 | 1) => {
    const ids = orderedSections.map((s) => s.id);
    const from = ids.indexOf(id);
    const to = from + step;
    if (from < 0 || to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to], ids[from]];
    setOrder([...ids, ...(order ?? []).filter((x) => !ids.includes(x))]);
  };

  // A remembered filter may name a block that is not there any more (no body data).
  const available = sections.map((s) => s.id);
  const activeFilter = filter ? filter.filter((id) => available.includes(id)) : null;
  const isAll = !activeFilter || activeFilter.length === available.length;
  const isNone = !isAll && activeFilter!.length === 0;
  const shows = (id: SectionId) => view === 'charts' && (isAll || activeFilter!.includes(id));
  const ticked = (id: SectionId) => isAll || activeFilter!.includes(id);

  // Ticking a box adds or removes a chart; "Only" keeps just that one; "All charts" ticks or clears all.
  const toggle = (id: SectionId) => {
    chooseFilter(() => {
      const current = isAll ? available : activeFilter!;
      const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
      return next.length === available.length ? null : next;
    });
  };
  const toggleAll = () => chooseFilter(isAll ? [] : null);

  const parts: { id: FitnessPart; label: string; icon: React.ElementType; color: string }[] = [
    { id: 'charts', label: t('Charts'), icon: TrendingUp, color: '#00E5A3' },
    { id: 'records', label: t('Records'), icon: Trophy, color: '#F59E0B' },
    { id: 'stretches', label: t('Stretches'), icon: Bookmark, color: '#FC5200' },
  ];

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent | TouchEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('touchstart', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('touchstart', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const shown = sections.filter((s) => ticked(s.id));
  const filterLabel = isAll
    ? t('All charts')
    : isNone
    ? t('No charts')
    : shown.length === 1
    ? shown[0].label
    : t('{n} of {total} shown', { n: shown.length, total: sections.length });
  const FilterIcon = !isAll && shown.length === 1 ? shown[0].icon : Layers;
  const filterColor = !isAll && shown.length === 1 ? shown[0].color : '#00E5A3';

  // Every chart block, by id: the page lays them out in the order the athlete picked.
  const chartBlocks: Partial<Record<SectionId, React.ReactNode>> = {
    fitness: (
      <section className="space-y-8">
        <FitnessChart data={wellness} />

        <StatStrip
          items={[
            {
              label: t('Fitness (CTL)'),
              value: ctl !== null ? Math.round(ctl) : '--',
              sub: t('42-day rolling base'),
              icon: <TrendingUp className="w-4 h-4" />,
              valueColor: '#38BDF8',
              color: '#38BDF8',
            },
            {
              label: t('Fatigue (ATL)'),
              value: atl !== null ? Math.round(atl) : '--',
              sub: t('7-day acute stress'),
              icon: <Flame className="w-4 h-4" />,
              valueColor: '#A855F7',
              color: '#A855F7',
            },
            {
              label: t('Form (TSB)'),
              value: tsb === null ? '--' : tsb > 0 ? `+${tsb.toFixed(1)}` : tsb.toFixed(1),
              sub: formStatus?.label ?? t('No data'),
              icon: <Zap className="w-4 h-4" />,
              valueColor: formStatus?.color ?? '#94A3B8',
              color: formStatus?.color ?? '#94A3B8',
            },
            {
              label: eftp ? t('eFTP') : t('FTP'),
              value: eftp ? Math.round(eftp.value) : ftp ?? '--',
              unit: eftp || ftp ? 'W' : undefined,
              sub: eftp
                ? ftp
                  ? t('Profile FTP {n} W', { n: Math.round(ftp) })
                  : formatDateShort(eftp.day)
                : t('Profile threshold'),
              icon: <Activity className="w-4 h-4" />,
              valueColor: '#FC5200',
              color: '#FC5200',
            },
          ]}
        />

        <Guide title={t('Form Zones Reference (TSB = CTL − ATL)')} color="#00B4D8" bordered>
        <p className="text-xs text-slate-400 mb-5 leading-relaxed max-w-3xl">
          {t('Form measures the balance between chronic fitness and acute fatigue. It guides training volume and peaking for races:')}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 text-xs">
          <div className="pl-3.5 border-l-2 border-v-mint/70">
            <span className="inline-block text-[10px] font-black text-v-mint uppercase tracking-wider mb-1">
              {t('+5 to +25 TSB')}
            </span>
            <strong className="text-white block font-bold">{t('Fresh & Race Ready')}</strong>
            <span className="text-slate-400 text-[11px] block mt-1">
              {t('Supercompensation peak. Ideal for target events and races.')}
            </span>
          </div>

          <div className="pl-3.5 border-l-2 border-v-sky/70">
            <span className="inline-block text-[10px] font-black text-v-sky uppercase tracking-wider mb-1">
              {t('-10 to -30 TSB')}
            </span>
            <strong className="text-white block font-bold">{t('Optimal Training')}</strong>
            <span className="text-slate-400 text-[11px] block mt-1">
              {t('Productive training stimulus building durable fitness base.')}
            </span>
          </div>

          <div className="pl-3.5 border-l-2 border-v-amber/70">
            <span className="inline-block text-[10px] font-black text-v-amber uppercase tracking-wider mb-1">
              {t('-30 to -40 TSB')}
            </span>
            <strong className="text-white block font-bold">{t('High Fatigue')}</strong>
            <span className="text-slate-400 text-[11px] block mt-1">
              {t('Heavy stress on capacity. Plan recovery days and nutrition.')}
            </span>
          </div>

          <div className="pl-3.5 border-l-2 border-[#EF4444]/70">
            <span className="inline-block text-[10px] font-black text-[#EF4444] uppercase tracking-wider mb-1">
              {t('< -40 TSB')}
            </span>
            <strong className="text-white block font-bold">{t('Overreaching Risk')}</strong>
            <span className="text-slate-400 text-[11px] block mt-1">
              {t('Danger of illness or burnout. Rest days strongly advised.')}
            </span>
          </div>
        </div>
        </Guide>
      </section>
    ),

    load: (
      <section className={`${phoneLayout ? 'py-4' : 'py-6'} border-y border-white/10 space-y-2`}>
        <TrainingStatusBlock full />
        <Guide title={t('How the training status works')} color="#FC5200" bordered>
          <div className="space-y-3 text-xs text-slate-400 leading-relaxed max-w-3xl">
            <p>{t('The status comes from your fitness (CTL, 42-day load), fatigue (ATL, 7-day load) and form (TSB = CTL - ATL), not from a watch model.')}</p>
            <p>{t('The optimal weekly range goes from the load that holds your fitness (7 x CTL) to the load that raises it by about 5 CTL points in a week. Each extra CTL point a week costs about 45 load points.')}</p>
            <p>{t('Productive: fitness rising. Maintaining: steady. Recovery: fitness easing while fatigue clears. Peaking: fresh with fitness still high. Overreaching: form below -30 or fitness rising more than 8 points a week. Detraining: fitness down more than 15% in four weeks.')}</p>
          </div>
        </Guide>
      </section>
    ),
    forecast: <LazyMount minHeight={420}><FormForecastChart /></LazyMount>,
    volume: <LazyMount minHeight={420}><WeeklyVolumeChart /></LazyMount>,
    zones: <LazyMount minHeight={420}><WeeklyZonesChart /></LazyMount>,
    calendar: <LazyMount minHeight={300}><TrainingCalendar onSelectActivity={onSelectActivity} /></LazyMount>,

    power: (
      <LazyMount minHeight={520}>
      <section className="space-y-8">
        <PowerCurveChart
          data={powerCurve}
          ftp={ftp}
          isLoading={isPowerCurveLoading}
          onSelectActivity={onSelectActivity}
        />

        <div className={`${phoneLayout ? 'py-4' : 'py-6'} border-y border-white/10`}>
          <PowerLevelsRadar full />
          <p className="text-[11px] text-v-muted leading-relaxed mt-4 max-w-3xl">
            {t('Each axis places your best power at that duration, in W/kg, between the bottom of the untrained level (centre) and the top of the world class level (edge) of Coggan\'s power profile table.')}
          </p>
        </div>
        <PowerCurveCompareChart />
        <EftpTrendChart wellness={wellness} />
        <FtpByYear />
        <Guide title={t('Power Profiling & Energy Systems Guide')} color="#FC5200">
        <p className="text-xs text-slate-400 mb-5 leading-relaxed max-w-3xl">
          {t('Your Mean Maximal Power (MMP) curve reveals physiological strengths and opportunities across metabolic systems:')}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 text-xs">
          <div className="pl-3.5 border-l-2 border-[#FC5200]/70">
            <strong className="text-[#FC5200] block font-bold">{t('5s - 15s Neuromuscular')}</strong>
            <span className="text-slate-400 text-[11px] block mt-1">
              {t('Phosphocreatine system for maximum sprinting, attacks, and town-sign sprints.')}
            </span>
          </div>

          <div className="pl-3.5 border-l-2 border-v-sky/70">
            <strong className="text-v-sky block font-bold">{t('30s - 2m Anaerobic Capacity')}</strong>
            <span className="text-slate-400 text-[11px] block mt-1">
              {t('Glycolytic capacity for punching up short steep bergs and closing race gaps.')}
            </span>
          </div>

          <div className="pl-3.5 border-l-2 border-v-purple/70">
            <strong className="text-v-purple block font-bold">{t('3m - 8m Maximal Aerobic (VO2)')}</strong>
            <span className="text-slate-400 text-[11px] block mt-1">
              {t('Cardiac stroke volume and oxygen uptake limit. Prime benchmark of pure aerobic engine.')}
            </span>
          </div>

          <div className="pl-3.5 border-l-2 border-v-mint/70">
            <strong className="text-v-mint block font-bold">{t('20m - 60m Functional Threshold')}</strong>
            <span className="text-slate-400 text-[11px] block mt-1">
              {t('Maximal lactate steady state (MLSS). The critical benchmark for TT and long climbs.')}
            </span>
          </div>
        </div>
        </Guide>
      </section>
      </LazyMount>
    ),

    efficiency: <LazyMount minHeight={420}><EfficiencyChart onSelectActivity={onSelectActivity} /></LazyMount>,

    hrv: (
      <LazyMount minHeight={520}>
      <section className="space-y-8">
        <div className={`${phoneLayout ? 'py-4' : 'py-6'} border-y border-white/10`}>
          <div className="max-w-3xl"><HrvStatusBlock full /></div>
        </div>
        <HrvChart data={wellness} />
        <Guide title={t('Interpreting Heart Rate Variability (rMSSD)')} color="#00E5A3">
        <p className="text-xs text-slate-400 mb-5 leading-relaxed max-w-3xl">
          {t('HRV measures time micro-variations between heartbeats. Higher variability reflects healthy parasympathetic (rest & digest) dominance, while lower values reflect sympathetic (fight or flight) stress:')}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 text-xs">
          <div className="pl-3.5 border-l-2 border-v-mint/70">
            <strong className="text-v-mint block font-bold">{t('Balanced Inside Baseline')}</strong>
            <span className="text-slate-400 text-[11px] block mt-1">
              {t('Nervous system is responsive and recovered. Full capacity for hard intervals or heavy volume.')}
            </span>
          </div>

          <div className="pl-3.5 border-l-2 border-v-amber/70">
            <strong className="text-v-amber block font-bold">{t('Suppressed Below Baseline')}</strong>
            <span className="text-slate-400 text-[11px] block mt-1">
              {t('Accumulated fatigue, poor sleep, travel, or immune defense. Scale back intensity to Zone 1/2.')}
            </span>
          </div>

          <div className="pl-3.5 border-l-2 border-v-sky/70">
            <strong className="text-v-sky block font-bold">{t('Atypically Elevated')}</strong>
            <span className="text-slate-400 text-[11px] block mt-1">
              {t('Hyper-recovery response often following extreme strain or taper. Pair with subjective feel.')}
            </span>
          </div>
        </div>
        </Guide>
      </section>
      </LazyMount>
    ),

    resting_hr: (
      <LazyMount minHeight={520}>
      <section className="space-y-8">
        <RestingHrChart data={wellness} defaultRHR={athlete?.restingHR ?? null} />
        <Guide title={t('Resting HR as a Biomarker')} color="#00B4D8">
        <p className="text-xs text-slate-400 leading-relaxed pl-3.5 border-l-2 border-v-cyan/60 max-w-3xl">
          {t('Your resting heart rate reflects cardiac chamber volume and stroke efficiency. A steady or downward trend confirms positive cardiovascular adaptations from training volume, whereas an acute spike of +4 bpm or more is the earliest indicator of systemic fatigue or impending illness.')}
        </p>
        </Guide>
      </section>
      </LazyMount>
    ),

    sleep: (
      <LazyMount minHeight={520}>
      <section className="space-y-8">
        <SleepChart data={wellness} />
        <Guide title={t('Sleep Debt & Athletic Restoration')} color="#818CF8">
        <p className="text-xs text-slate-400 mb-5 leading-relaxed max-w-3xl">
          {t('During deep slow-wave sleep, human growth hormone (HGH) releases to rebuild muscle fibers and clear neural metabolic waste:')}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 text-xs">
          <div className="pl-3.5 border-l-2 border-v-indigo/70">
            <strong className="text-white block font-bold">7h 30m - 9h 00m</strong>
            <span className="text-slate-400 text-[11px] block mt-1">
              {t('Target duration for endurance athletes maintaining high training loads.')}
            </span>
          </div>

          <div className="pl-3.5 border-l-2 border-v-mint/70">
            <strong className="text-white block font-bold">{t('Consistent Bedtimes')}</strong>
            <span className="text-slate-400 text-[11px] block mt-1">
              {t('Regular circadian rhythm improves sleep efficiency by up to 18%.')}
            </span>
          </div>

          <div className="pl-3.5 border-l-2 border-v-sky/70">
            <strong className="text-white block font-bold">{t('Sleep Debt Elimination')}</strong>
            <span className="text-slate-400 text-[11px] block mt-1">
              {t('Keep weekly deficit under 60 minutes to maintain peak cognitive and physical reaction time.')}
            </span>
          </div>
        </div>
        </Guide>
      </section>
      </LazyMount>
    ),

    vo2max: (
      <section className="space-y-8">
        <Vo2MaxChart data={wellness} currentVo2Max={vo2max} />
        <Guide title={t('Aerobic Capacity Classification (ml/kg/min)')} color="#A855F7">
        <p className="text-xs text-slate-400 mb-5 leading-relaxed max-w-3xl">
          {t('VO2 Max measures the maximum milliliters of oxygen your body can utilize per kilogram of body weight per minute:')}
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 text-xs">
          <div className="pl-3.5 border-l-2 border-v-purple/70">
            <span className="text-v-purple font-black block">{t('56+ ml/kg/min')}</span>
            <strong className="text-white block font-bold mt-1">{t('Superior')}</strong>
            <span className="text-slate-400 text-[10px] block mt-0.5">{t('Top 5% competitive tier')}</span>
          </div>

          <div className="pl-3.5 border-l-2 border-v-mint/70">
            <span className="text-v-mint font-black block">{t('50 - 55 ml/kg/min')}</span>
            <strong className="text-white block font-bold mt-1">{t('Excellent')}</strong>
            <span className="text-slate-400 text-[10px] block mt-0.5">{t('High amateur endurance')}</span>
          </div>

          <div className="pl-3.5 border-l-2 border-v-sky/70">
            <span className="text-v-sky font-black block">{t('44 - 49 ml/kg/min')}</span>
            <strong className="text-white block font-bold mt-1">{t('Good')}</strong>
            <span className="text-slate-400 text-[10px] block mt-0.5">{t('Above average athlete')}</span>
          </div>

          <div className="pl-3.5 border-l-2 border-v-amber/70">
            <span className="text-v-amber font-black block">{t('< 44 ml/kg/min')}</span>
            <strong className="text-white block font-bold mt-1">{t('Fair')}</strong>
            <span className="text-slate-400 text-[10px] block mt-0.5">{t('Baseline aerobic fitness')}</span>
          </div>
        </div>
        </Guide>
      </section>
    ),

    ...Object.fromEntries(
      bodySections.map((s) => [
        s.id,
        <section className="space-y-8">
          <BodyTrendChart wellness={wellness} trend={s.id} />
        </section>,
      ])
    ),
  };

  return (
    <div className="space-y-8 animate-fadeIn">
      {/* Filter: every block is on the page; the menu narrows it down. */}
      <div className="sticky top-[var(--header-h)] z-20 -mx-page px-page py-2.5 bg-v-page/90 backdrop-blur-md border-b border-white/10">
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 min-w-0">
          {view === 'charts' && (
          <div ref={menuRef} className="relative min-w-0 max-w-full">
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-haspopup="true"
              aria-expanded={menuOpen}
              className="flex items-center gap-2 max-w-full pl-3 pr-2.5 py-1.5 rounded-full border border-white/10 bg-v-panel hover:border-white/25 text-xs font-bold text-white transition-colors"
            >
              <FilterIcon className="w-3.5 h-3.5 shrink-0" style={{ color: filterColor }} />
              <span className="truncate">{filterLabel}</span>
              <ChevronDown
                className={`w-4 h-4 shrink-0 text-slate-400 transition-transform ${menuOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {menuOpen && (
              <div className="absolute left-0 top-full mt-2 w-[min(20rem,calc(100vw-2rem))] max-h-[70vh] overflow-y-auto rounded-2xl border border-white/10 bg-v-panel shadow-2xl shadow-black/60 p-1.5 animate-fadeIn">
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={isAll}
                  onClick={toggleAll}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left text-xs font-bold hover:bg-white/[0.05]"
                >
                  <span
                    className={`w-4 h-4 rounded flex items-center justify-center border ${
                      isAll ? 'bg-v-mint border-v-mint' : 'border-white/25'
                    }`}
                  >
                    {isAll && <Check className="w-3 h-3 text-v-on-mint" strokeWidth={3} />}
                  </span>
                  <Layers className="w-3.5 h-3.5 text-white" />
                  <span className="text-white">{t('All charts')}</span>
                </button>
                <div className="my-1 border-t border-white/10" />
                {orderedSections.map((section, index) => {
                  const Icon = section.icon;
                  const on = ticked(section.id);
                  const first = index === 0;
                  const last = index === orderedSections.length - 1;
                  return (
                    <div key={section.id} className="flex items-center rounded-xl hover:bg-white/[0.05] group">
                      <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={on}
                        onClick={() => toggle(section.id)}
                        className="flex-1 min-w-0 flex items-center gap-2.5 px-2.5 py-2 text-left text-xs font-semibold"
                      >
                        <span
                          className={`w-4 h-4 shrink-0 rounded flex items-center justify-center border ${
                            on ? 'border-transparent' : 'border-white/25'
                          }`}
                          style={on ? { backgroundColor: section.color } : undefined}
                        >
                          {on && <Check className="w-3 h-3 text-ink" strokeWidth={3} />}
                        </span>
                        <Icon className="w-3.5 h-3.5 shrink-0" style={{ color: section.color }} />
                        <span className={`sm:truncate ${on ? 'text-white' : 'text-slate-400'}`}>{section.label}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          chooseFilter([section.id]);
                          setMenuOpen(false);
                        }}
                        className="shrink-0 px-2.5 py-2 text-[11px] font-bold text-slate-500 hover:text-v-mint"
                      >
                        {t('Only')}
                      </button>
                      <button
                        type="button"
                        onClick={() => move(section.id, -1)}
                        disabled={first}
                        aria-label={t('Move {name} up', { name: section.label })}
                        title={t('Move up')}
                        className="shrink-0 p-1.5 text-slate-500 hover:text-white disabled:opacity-25 disabled:hover:text-slate-500"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => move(section.id, 1)}
                        disabled={last}
                        aria-label={t('Move {name} down', { name: section.label })}
                        title={t('Move down')}
                        className="shrink-0 p-1.5 pr-2 text-slate-500 hover:text-white disabled:opacity-25 disabled:hover:text-slate-500"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
                {order && (
                  <>
                    <div className="my-1 border-t border-white/10" />
                    <button
                      type="button"
                      onClick={() => setOrder(null)}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left text-xs font-semibold text-slate-400 hover:text-white hover:bg-white/[0.05]"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{t('Reset order')}</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          )}
          <div className="flex items-center shrink-0 p-0.5 rounded-full border border-white/10 bg-v-panel" role="tablist">
            {parts.map((part) => {
              const Icon = part.icon;
              const active = view === part.id;
              return (
                <button
                  key={part.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    chooseView(part.id);
                    setMenuOpen(false);
                  }}
                  className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap transition-colors ${
                    active ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 max-sm:hidden" style={{ color: active ? part.color : undefined }} />
                  <span>{part.label}</span>
                </button>
              );
            })}
          </div>
          </div>
          <p className={`hidden ${view === 'charts' ? 'lg:block' : ''} text-[11px] text-slate-500 text-right`}>
            {phoneLayout
              ? t('Double-tap and drag on any chart to zoom a stretch')
              : t('Click & drag on any chart to zoom a stretch')}
          </p>
        </div>
      </div>

      {orderedSections
        .filter((s) => shows(s.id))
        .map((s) => (
          <React.Fragment key={s.id}>{chartBlocks[s.id]}</React.Fragment>
        ))}

      {view === 'charts' && isNone && (
        <p className="py-10 text-center text-sm text-slate-400">
          {t('No chart selected. Pick some from the menu above.')}
        </p>
      )}

      {view === 'records' && <RecordsPanel onSelectActivity={onSelectActivity} />}

      {view === 'stretches' && <SavedSectionsPanel onSelectActivity={onSelectActivity} />}
    </div>
  );
};
