import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, X } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from 'recharts';
import { formatElapsed } from '../../utils/activityAnalysis';

import { t } from '../../i18n';
/** One drawn sample. `low` carries the value only where the chart must mark it. */
export interface StreamChartRow {
  /** Elapsed seconds. */
  t: number;
  /** Recorded value, or null where the device recorded nothing. */
  v: number | null;
  /** Same value, repeated only on the stretch to mark. */
  low?: number | null;
  /** Background altitude in meters, if available. */
  alt?: number | null;
  /** Latitude and Longitude [lat, lng] at this moment in time. */
  latlng?: [number, number] | null;
}

export interface StreamChartHighlight {
  color: string;
  label: string;
}

export interface StreamChartReference {
  y: number;
  label: string;
  color: string;
}

interface ActivityStreamChartProps {
  /** Name of the metric, for example `Power`. */
  title: string;
  /** Unit shown next to the value, for example `W`. */
  unit: string;
  /** Colour of the line, from the palette of the app. */
  color: string;
  /** Unique id of the gradient: two charts on the same page must not share it. */
  gradientId: string;
  rows: StreamChartRow[];
  icon?: React.ReactNode;
  /** Decimals of the value in the tooltip. 0 by default. */
  decimals?: number;
  /** Style of the marked stretch, when the rows carry `low`. */
  highlight?: StreamChartHighlight;
  /** Dashed horizontal line, for example the quarter of a full reserve. */
  reference?: StreamChartReference;
  /** Short line under the chart. */
  footnote?: string;
  /** Callback fired when the pointer hovers over a point with coordinates. */
  onHoverPoint?: (coord: [number, number] | null) => void;
  /** Callback fired when the user selects a [startSec, endSec] range: click and drag with a mouse, double-tap and drag on a phone. */
  onSelectRange?: (range: [number, number]) => void;
  /** Callback fired when the user double-clicks the chart to reset zoom. */
  onResetRange?: () => void;
}

/** Ticks of the time axis: about six round marks over the whole activity. */
function timeTicks(rows: StreamChartRow[]): number[] {
  if (rows.length < 2) return [];
  const start = rows[0].t;
  const end = rows[rows.length - 1].t;
  const span = end - start;
  if (span <= 0) return [];

  const steps = [60, 120, 300, 600, 900, 1800, 3600, 7200, 10800];
  const step = steps.find((candidate) => span / candidate <= 6) ?? steps[steps.length - 1];

  const ticks: number[] = [];
  for (let tick = Math.ceil(start / step) * step; tick <= end; tick += step) {
    ticks.push(tick);
  }
  return ticks;
}

/**
 * One metric of an activity over time, with the value and the time under the
 * pointer or finger. Gaps stay gaps (`connectNulls={false}`), and an expand
 * button opens a full-size modal view.
 */
const ActivityStreamChartView: React.FC<ActivityStreamChartProps> = ({
  title,
  unit,
  color,
  gradientId,
  rows,
  icon,
  decimals = 0,
  highlight,
  reference,
  footnote,
  onHoverPoint,
  onSelectRange,
  onResetRange,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  // Selection band and cursor line, in pixels of the chart box (the same box for mouse and touch).
  const [dragBox, setDragBox] = useState<{ left: number; width: number; top: number; height: number; expanded: boolean } | null>(null);
  const [cursor, setCursor] = useState<{ x: number; top: number; height: number; expanded: boolean } | null>(null);
  const [hoverRow, setHoverRow] = useState<StreamChartRow | null>(null);
  const inlineBoxRef = useRef<HTMLDivElement | null>(null);
  const expandedBoxRef = useRef<HTMLDivElement | null>(null);
  // Time of the last touch: the mouse events a phone emulates after a tap must not start a drag.
  const lastTouchRef = useRef(0);
  const isRecentTouch = () => Date.now() - lastTouchRef.current < 800;

  const ticks = useMemo(() => timeTicks(rows), [rows]);
  const formatValue = (value: number): string => value.toFixed(decimals);
  // Extra room for the value labels past three characters (e.g. 1250 m), so they are not cut.
  const yExtra = useMemo(() => {
    let longest = 0;
    for (const row of rows) {
      if (row.v !== null && Number.isFinite(row.v)) {
        longest = Math.max(longest, row.v.toFixed(decimals).length);
      }
    }
    return Math.max(0, longest - 3) * 7;
  }, [rows, decimals]);
  const hasAltitudeBackground =
    title !== 'Altitude' && rows.some((r) => r.alt !== null && r.alt !== undefined);

  // Latest values for listeners attached once per element.
  const live = useRef({ rows, onSelectRange, onResetRange, onHoverPoint });
  live.current = { rows, onSelectRange, onResetRange, onHoverPoint };

  /** The plot rectangle inside a chart box, read from the chart's own clip path. */
  const plotOf = (el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    const svg = el.querySelector('svg.recharts-surface');
    const clip = svg?.querySelector('defs clipPath rect');
    if (!svg || !clip) return { left: 0, top: 0, width: Math.max(1, box.width), height: box.height, box };
    const svgRect = svg.getBoundingClientRect();
    const num = (name: string) => Number(clip.getAttribute(name)) || 0;
    return {
      left: svgRect.left - box.left + num('x'),
      top: svgRect.top - box.top + num('y'),
      width: Math.max(1, num('width')),
      height: Math.max(1, num('height')),
      box,
    };
  };
  /** x in the box (clamped to the plot) and the time there; the x axis runs linearly from the first to the last row. */
  const pointAt = (el: HTMLElement, clientX: number) => {
    const p = plotOf(el);
    const x = Math.max(p.left, Math.min(p.left + p.width, clientX - p.box.left));
    const list = live.current.rows;
    const t0 = list[0]?.t ?? 0;
    const t1 = list[list.length - 1]?.t ?? 0;
    return { x, t: t0 + ((x - p.left) / p.width) * (t1 - t0), plot: p };
  };
  /** The row nearest to a time (rows are sorted by time). */
  const rowAt = (time: number): StreamChartRow | null => {
    const list = live.current.rows;
    if (list.length === 0) return null;
    let lo = 0;
    let hi = list.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (list[mid].t <= time) lo = mid;
      else hi = mid;
    }
    return Math.abs(list[lo].t - time) <= Math.abs(list[hi].t - time) ? list[lo] : list[hi];
  };

  // The row last sent to the page: the page (map marker) is told only when it changes,
  // not on every pixel, since each call re-renders the whole activity page.
  const sentRowRef = useRef<StreamChartRow | null | undefined>(undefined);
  const showHover = (el: HTMLElement, clientX: number) => {
    const { x, t: time, plot } = pointAt(el, clientX);
    setCursor({ x, top: plot.top, height: plot.height, expanded: el === expandedBoxRef.current });
    const row = rowAt(time);
    setHoverRow((prev) => (prev === row ? prev : row));
    if (sentRowRef.current === row) return;
    sentRowRef.current = row;
    const hover = live.current.onHoverPoint;
    if (hover) hover(row?.latlng && row.latlng[0] && row.latlng[1] ? row.latlng : null);
  };
  const clearHover = () => {
    setCursor(null);
    setHoverRow(null);
    if (sentRowRef.current === null) return;
    sentRowRef.current = null;
    live.current.onHoverPoint?.(null);
  };

  // One drag at a time, from mouse or finger: start and current x and time, with cached plot geometry.
  const dragRef = useRef<{
    el: HTMLElement;
    plot: ReturnType<typeof plotOf>;
    expanded: boolean;
    startX: number;
    startT: number;
    x: number;
    t: number;
  } | null>(null);
  const pointInPlot = (plot: ReturnType<typeof plotOf>, clientX: number) => {
    const x = Math.max(plot.left, Math.min(plot.left + plot.width, clientX - plot.box.left));
    const list = live.current.rows;
    const t0 = list[0]?.t ?? 0;
    const t1 = list[list.length - 1]?.t ?? 0;
    return { x, t: t0 + ((x - plot.left) / plot.width) * (t1 - t0) };
  };
  const beginDrag = (el: HTMLElement, clientX: number) => {
    const plot = plotOf(el);
    const { x, t: time } = pointInPlot(plot, clientX);
    const expanded = el === expandedBoxRef.current;
    dragRef.current = { el, plot, expanded, startX: x, startT: time, x, t: time };
    setDragBox({ left: x, width: 0, top: plot.top, height: plot.height, expanded });
  };
  const moveDrag = (clientX: number) => {
    const d = dragRef.current;
    if (!d) return;
    const { x, t: time } = pointInPlot(d.plot, clientX);
    d.x = x;
    d.t = time;
    setDragBox({ left: Math.min(d.startX, x), width: Math.abs(x - d.startX), top: d.plot.top, height: d.plot.height, expanded: d.expanded });
  };
  /** Ends the drag; true when it selected a stretch. */
  const endDrag = (): boolean => {
    const d = dragRef.current;
    dragRef.current = null;
    setDragBox(null);
    if (!d) return false;
    const lo = Math.min(d.startT, d.t);
    const hi = Math.max(d.startT, d.t);
    if (Math.abs(d.x - d.startX) >= 6 && hi - lo >= 2) {
      clearHover();
      live.current.onSelectRange?.([lo, hi]);
      return true;
    }
    return false;
  };

  // Mouse: press and drag to select; the drag goes on outside the chart until the button is released.
  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || rows.length < 2 || isRecentTouch()) return;
    e.preventDefault();
    beginDrag(e.currentTarget, e.clientX);
    const onMove = (ev: MouseEvent) => moveDrag(ev.clientX);
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      endDrag();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };
  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isRecentTouch() || rows.length < 2 || dragRef.current) return;
    showHover(e.currentTarget, e.clientX);
  };
  const handleMouseLeave = () => {
    if (!isRecentTouch()) clearHover();
  };
  const handleDoubleClick = () => {
    if (isRecentTouch()) return;
    dragRef.current = null;
    setDragBox(null);
    live.current.onResetRange?.();
  };

  // Phone gesture: a tap shows the values there; tap, then touch again and drag to
  // select a stretch; a double-tap without dragging resets.
  // Kept outside the effect: a re-render that re-attaches the listeners must not forget the first tap.
  const gestureRef = useRef<{
    lastTap: { time: number; x: number; y: number } | null;
    touchStart: { time: number; x: number; y: number } | null;
    selecting: boolean;
  }>({ lastTap: null, touchStart: null, selecting: false });

  useEffect(() => {
    if (rows.length < 2) return;
    const DOUBLE_TAP_MS = 400;
    const DOUBLE_TAP_PX = 36;

    const attach = (el: HTMLDivElement | null) => {
      if (!el) return () => {};
      const g = gestureRef.current;

      const onStart = (e: TouchEvent) => {
        lastTouchRef.current = Date.now();
        if (e.touches.length !== 1) {
          g.selecting = false;
          dragRef.current = null;
          setDragBox(null);
          return;
        }
        const touch = e.touches[0];
        const now = Date.now();
        g.touchStart = { time: now, x: touch.clientX, y: touch.clientY };
        if (
          g.lastTap &&
          now - g.lastTap.time < DOUBLE_TAP_MS &&
          Math.hypot(touch.clientX - g.lastTap.x, touch.clientY - g.lastTap.y) < DOUBLE_TAP_PX
        ) {
          e.preventDefault();
          g.lastTap = null;
          g.selecting = true;
          beginDrag(el, touch.clientX);
        }
      };

      const onMove = (e: TouchEvent) => {
        lastTouchRef.current = Date.now();
        if (e.touches.length !== 1) return;
        if (!g.selecting) {
          // A finger sliding over the chart shows the line and the values there;
          // the page still scrolls (no preventDefault).
          showHover(el, e.touches[0].clientX);
          return;
        }
        e.preventDefault();
        moveDrag(e.touches[0].clientX);
      };

      const onEnd = (e: TouchEvent) => {
        lastTouchRef.current = Date.now();
        if (g.selecting) {
          e.preventDefault();
          g.selecting = false;
          if (!endDrag()) live.current.onResetRange?.();
          return;
        }
        const touch = e.changedTouches[0];
        if (
          g.touchStart &&
          touch &&
          Date.now() - g.touchStart.time < 250 &&
          Math.hypot(touch.clientX - g.touchStart.x, touch.clientY - g.touchStart.y) < 10
        ) {
          g.lastTap = { time: Date.now(), x: touch.clientX, y: touch.clientY };
          showHover(el, touch.clientX);
        } else {
          g.lastTap = null;
        }
        g.touchStart = null;
      };

      const onCancel = () => {
        if (g.selecting) {
          g.selecting = false;
          dragRef.current = null;
          setDragBox(null);
        }
        g.touchStart = null;
      };

      el.addEventListener('touchstart', onStart, { passive: false });
      el.addEventListener('touchmove', onMove, { passive: false });
      el.addEventListener('touchend', onEnd, { passive: false });
      el.addEventListener('touchcancel', onCancel);
      return () => {
        el.removeEventListener('touchstart', onStart);
        el.removeEventListener('touchmove', onMove);
        el.removeEventListener('touchend', onEnd);
        el.removeEventListener('touchcancel', onCancel);
      };
    };

    const detachInline = attach(inlineBoxRef.current);
    const detachExpanded = attach(expandedBoxRef.current);
    return () => {
      detachInline();
      detachExpanded();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the handlers read the latest values through refs
  }, [rows.length > 1, isExpanded]);

  // The rows change on a zoom: the old cursor would point at another moment.
  useEffect(() => {
    setCursor((prev) => (prev === null ? prev : null));
    setHoverRow((prev) => (prev === null ? prev : null));
  }, [rows]);

  useEffect(() => {
    if (!isExpanded) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setIsExpanded(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isExpanded]);

  // Value under the pointer, shown in the header instead of a floating card.
  const hoverReadout =
    hoverRow && hoverRow.v !== null && hoverRow.v !== undefined ? (
      <span className="font-mono text-[11px] tabular-nums text-v-muted whitespace-nowrap">
        {formatElapsed(hoverRow.t)}
        <span className="mx-1.5 text-white/20">·</span>
        <strong className="font-bold" style={{ color }}>
          {formatValue(hoverRow.v)} {unit}
        </strong>
        {hasAltitudeBackground && hoverRow.alt !== null && hoverRow.alt !== undefined && (
          <>
            <span className="mx-1.5 text-white/20">·</span>
            {Math.round(hoverRow.alt)} m
          </>
        )}
      </span>
    ) : null;

  /** The cursor line and the selection band, over the chart. */
  const overlays = (expanded: boolean) => (
    <>
      {cursor && cursor.expanded === expanded && !dragBox && (
        <div
          className="pointer-events-none absolute w-px bg-white/35 z-10"
          style={{ left: `${cursor.x}px`, top: `${cursor.top}px`, height: `${cursor.height}px` }}
        />
      )}
      {dragBox && dragBox.expanded === expanded && dragBox.width > 2 && (
        <div
          className="pointer-events-none absolute bg-[#FC5200]/20 border-x-2 border-[#FC5200] rounded-[2px] z-10"
          style={{ left: `${dragBox.left}px`, width: `${dragBox.width}px`, top: `${dragBox.top}px`, height: `${dragBox.height}px` }}
        />
      )}
    </>
  );

  const renderAreaChart = (expanded: boolean) => {
    const activeGradientId = expanded ? `${gradientId}-expanded` : gradientId;

    return (
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart
          data={rows}
          margin={{ top: 6, right: 8, left: -22, bottom: 0 }}
        >
          <defs>
            <linearGradient id={activeGradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={color} stopOpacity={0.35} />
              <stop offset="95%" stopColor={color} stopOpacity={0} />
            </linearGradient>
            {hasAltitudeBackground && (
              <linearGradient id={`${activeGradientId}-alt`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#64748B" stopOpacity={0.25} />
                <stop offset="95%" stopColor="#64748B" stopOpacity={0.03} />
              </linearGradient>
            )}
          </defs>

          <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--c-line))" vertical={false} />

          <XAxis
            dataKey="t"
            type="number"
            domain={['dataMin', 'dataMax']}
            ticks={ticks.length > 0 ? ticks : undefined}
            tickFormatter={formatElapsed}
            stroke="#64748B"
            fontSize={expanded ? 11 : 10}
            tickLine={false}
            axisLine={{ stroke: 'rgb(var(--c-line))' }}
            minTickGap={16}
          />
          <YAxis
            domain={['auto', 'auto']}
            stroke="#64748B"
            fontSize={expanded ? 11 : 10}
            width={46 + yExtra}
            tickLine={false}
            axisLine={{ stroke: 'rgb(var(--c-line))' }}
            tickFormatter={formatValue}
          />

          {/* Altitude background axis (hidden scale) */}
          {hasAltitudeBackground && (
            <YAxis
              yAxisId="alt"
              hide
              domain={[(dataMin: number) => Math.max(0, Math.floor(dataMin * 0.9)), 'auto']}
            />
          )}

          {reference && (
            <ReferenceLine
              y={reference.y}
              stroke={reference.color}
              strokeDasharray="4 4"
              label={{
                value: reference.label,
                fill: reference.color,
                fontSize: expanded ? 11 : 10,
                position: 'insideTopRight',
              }}
            />
          )}

          {/* Subtle background altitude silhouette */}
          {hasAltitudeBackground && (
            <Area
              yAxisId="alt"
              type="monotone"
              dataKey="alt"
              name="Altitude"
              stroke="#64748B"
              strokeWidth={1}
              strokeOpacity={0.35}
              fill={`url(#${activeGradientId}-alt)`}
              dot={false}
              activeDot={false}
              isAnimationActive={false}
              connectNulls={true}
            />
          )}

          <Area
            type="monotone"
            dataKey="v"
            name={title}
            stroke={color}
            strokeWidth={2}
            fill={`url(#${activeGradientId})`}
            dot={false}
            activeDot={false}
            isAnimationActive={false}
            connectNulls={false}
          />

          {highlight && (
            <Area
              type="monotone"
              dataKey="low"
              name={highlight.label}
              stroke={highlight.color}
              strokeWidth={2.5}
              fill="none"
              dot={false}
              activeDot={false}
              isAnimationActive={false}
              connectNulls={false}
            />
          )}

        </AreaChart>
      </ResponsiveContainer>
    );
  };

  // The Recharts drawing depends only on the data and the style, never on the cursor
  // or the selection band: kept as is while the pointer moves, so a move costs a
  // small overlay update instead of redrawing hundreds of points.
  const chartKey = [
    rows,
    color,
    gradientId,
    ticks,
    yExtra,
    decimals,
    title,
    hasAltitudeBackground,
    highlight?.color,
    highlight?.label,
    reference?.y,
    reference?.color,
    reference?.label,
  ];
  // eslint-disable-next-line react-hooks/exhaustive-deps -- chartKey lists what the drawing reads
  const inlineChart = useMemo(() => renderAreaChart(false), chartKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- as above, plus whether the modal is open
  const expandedChart = useMemo(() => (isExpanded ? renderAreaChart(true) : null), [...chartKey, isExpanded]);

  return (
    <>
      <div className="py-5 border-b border-white/10 last:border-b-0">
        <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            {icon}
            <h4 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-200 truncate">
              {title}
            </h4>
            <span className="text-[10px] font-bold text-slate-400 shrink-0">({unit})</span>
            {hasAltitudeBackground && (
              <span className="hidden sm:inline-block text-[10px] font-semibold text-slate-400/80 px-2 py-0.5 rounded-full bg-white/[0.04]">
                {t('Elevation Bg')}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {hoverReadout}
            {highlight && !hoverReadout && (
              <span className="hidden sm:flex items-center gap-1.5 text-[10px] font-bold text-slate-400">
                <span
                  className="w-2.5 h-2.5 rounded-full"
                  style={{ backgroundColor: highlight.color }}
                />
                {highlight.label}
              </span>
            )}
            <button
              type="button"
              onClick={() => setIsExpanded(true)}
              title={t('Expand chart')}
              aria-label={`Expand ${title} chart`}
              className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/[0.04] hover:bg-white/[0.1] text-[10px] font-bold text-slate-300 hover:text-white transition-colors"
            >
              <Maximize2 className="w-3 h-3 text-v-mint" />
              <span className="hidden sm:inline">{t('Expand')}</span>
            </button>
          </div>
        </div>

        <div
          ref={inlineBoxRef}
          className="relative w-full h-[180px] sm:h-[200px] select-none cursor-crosshair"
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseLeave={handleMouseLeave}
          onDoubleClick={handleDoubleClick}
        >
          {inlineChart}
          {overlays(false)}
        </div>

        {footnote && <p className="mt-2 text-[11px] text-slate-500">{footnote}</p>}
      </div>

      {/* Expanded Full-Screen Modal */}
      {isExpanded && (
        <div
          data-chart-modal="true"
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center inset-safe"
          onClick={() => setIsExpanded(false)}
        >
          <div
            className="w-full max-w-6xl bg-v-panel/95 border border-white/15 rounded-3xl p-4 sm:p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                {icon}
                <h3 className="text-sm sm:text-base font-black uppercase tracking-wider text-white truncate">
                  {title}
                </h3>
                <span className="text-xs font-bold text-slate-400 shrink-0">({unit})</span>
              </div>

              <button
                type="button"
                onClick={() => setIsExpanded(false)}
                aria-label={t('Close expanded chart')}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-bold text-slate-300 hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
                <span>{t('Close')}</span>
              </button>
            </div>

            {highlight && (
              <div className="flex items-center gap-2 text-xs text-slate-300">
                <span
                  className="w-2.5 h-2.5 rounded-full"
                  style={{ backgroundColor: highlight.color }}
                />
                <span>{highlight.label}</span>
              </div>
            )}

            <div
              ref={expandedBoxRef}
              className="relative w-full h-[65vh] min-h-[360px] select-none cursor-crosshair"
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseLeave={handleMouseLeave}
              onDoubleClick={handleDoubleClick}
            >
              {expandedChart}
              {overlays(true)}
            </div>

            {footnote && <p className="text-xs text-slate-400">{footnote}</p>}
          </div>
        </div>
      )}
    </>
  );
};

/**
 * Re-rendered only when what it shows changes. The page passes new `icon`,
 * `highlight`, `reference` and callbacks on every render (for example when the map
 * marker moves); the callbacks are read through a ref, so they are not compared.
 */
export const ActivityStreamChart = React.memo(
  ActivityStreamChartView,
  (a, b) =>
    a.rows === b.rows &&
    a.title === b.title &&
    a.unit === b.unit &&
    a.color === b.color &&
    a.gradientId === b.gradientId &&
    a.decimals === b.decimals &&
    a.footnote === b.footnote &&
    a.highlight?.color === b.highlight?.color &&
    a.highlight?.label === b.highlight?.label &&
    a.reference?.y === b.reference?.y &&
    a.reference?.color === b.reference?.color &&
    a.reference?.label === b.reference?.label &&
    Boolean(a.onSelectRange) === Boolean(b.onSelectRange) &&
    Boolean(a.onResetRange) === Boolean(b.onResetRange) &&
    Boolean(a.onHoverPoint) === Boolean(b.onHoverPoint)
);
