import React from 'react';

interface StatRowProps {
  label: string;
  value: React.ReactNode;
  unit?: string;
  sub?: React.ReactNode;
  icon?: React.ReactNode;
  color: string;
  /** Colour of the number; white when omitted. */
  valueColor?: string;
  /** Colour of the sub line; grey when omitted. */
  subColor?: string;
  onClick?: () => void;
  /** 'stacked' is the narrow phone variant: smaller type, number still on the right. */
  layout?: 'row' | 'stacked';
}

// One metric on a single thin row: label and note on the left, the number on the right.
export const StatRow: React.FC<StatRowProps> = ({
  label,
  value,
  unit,
  sub,
  icon,
  color,
  valueColor,
  subColor,
  onClick,
  layout = 'row',
}) => {
  const unitEl = unit && (
    <span className="text-xs font-bold text-v-muted ml-1 tracking-normal">{unit}</span>
  );
  if (layout === 'stacked') {
    return (
      <div
        onClick={onClick}
        className={`pl-2.5 border-l-2 min-w-0 flex items-center justify-between gap-2 ${onClick ? 'cursor-pointer group' : ''}`}
        style={{ borderLeftColor: `${color}99` }}
      >
        <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          {icon && (
            <span className="shrink-0 [&>svg]:w-3.5 [&>svg]:h-3.5" style={{ color }}>
              {icon}
            </span>
          )}
          <span className="text-[10px] leading-tight font-bold text-v-muted uppercase tracking-wide">
            {label}
          </span>
        </div>
        {sub && (
          <span className="block text-[10px] leading-tight mt-0.5 line-clamp-2" style={{ color: subColor ?? '#7c8191' }}>
            {sub}
          </span>
        )}
        </div>
        <div
          className="shrink-0 text-lg font-black font-mono tracking-tight leading-none tabular-nums"
          style={{ color: valueColor ?? 'rgb(var(--c-white))' }}
        >
          {value}
          {unit && <span className="text-[10px] font-bold text-v-muted ml-0.5 tracking-normal">{unit}</span>}
        </div>
      </div>
    );
  }
  return (
    <div
      onClick={onClick}
      className={`pl-3 pr-1 border-l-2 flex items-center justify-between gap-3 ${
        onClick ? 'cursor-pointer group hover:bg-white/[0.03] rounded-r-lg' : ''
      }`}
      style={{ borderLeftColor: `${color}99` }}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          {icon && (
            <span className="shrink-0 [&>svg]:w-3.5 [&>svg]:h-3.5" style={{ color }}>
              {icon}
            </span>
          )}
          <span className="text-[10px] font-bold text-v-muted uppercase tracking-[0.12em] truncate group-hover:text-white transition-colors">
            {label}
          </span>
        </div>
        {sub && (
          <span
            className="block text-[11px] leading-tight mt-0.5 truncate"
            style={{ color: subColor ?? '#7c8191' }}
          >
            {sub}
          </span>
        )}
      </div>
      <span
        className="shrink-0 text-2xl font-black font-mono tracking-tight leading-none tabular-nums"
        style={{ color: valueColor ?? 'rgb(var(--c-white))' }}
      >
        {value}
        {unitEl}
      </span>
    </div>
  );
};
