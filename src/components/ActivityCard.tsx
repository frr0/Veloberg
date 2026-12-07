import { Activity as ActivityIcon, Bike, ChevronRight, Dumbbell, Footprints, Waves } from 'lucide-react';
import React from 'react';
import { ActivityMenu } from './ActivityMenu';
import { Activity } from '../types/intervals';
import {
  formatDateRelative,
  formatDistance,
  formatDuration,
  formatSpeed,
} from '../utils/formatters';

import { t } from '../i18n';
interface ActivityCardProps {
  activity: Activity;
  useImperial?: boolean;
  onSelect: (activity: Activity) => void;
  /** Removes the activity from Veloberg, from its three-dot menu. */
  onDelete?: (activity: Activity) => Promise<void>;
}

export const ActivityCard: React.FC<ActivityCardProps> = ({
  activity,
  useImperial = false,
  onSelect,
  onDelete,
}) => {
  const typeLower = (activity.type || '').toLowerCase();
  const isRun = typeLower.includes('run');
  const isRide = typeLower.includes('ride') || typeLower.includes('cycl');
  const isSwim = typeLower.includes('swim');
  const isGym = typeLower.includes('weight') || typeLower.includes('strength') || typeLower.includes('gym');

  let SportIcon = ActivityIcon;
  let sportColor = '#FC5200';
  let sportLabel = t('Workout');

  if (isRide) {
    SportIcon = Bike;
    sportColor = '#FC5200';
    sportLabel = t('Cycling');
  } else if (isRun) {
    SportIcon = Footprints;
    sportColor = '#00E5A3';
    sportLabel = t('Running');
  } else if (isSwim) {
    SportIcon = Waves;
    sportColor = '#00B4D8';
    sportLabel = t('Swimming');
  } else if (isGym) {
    SportIcon = Dumbbell;
    sportColor = '#8B5CF6';
    sportLabel = t('Strength');
  }

  return (
    <div
      onClick={() => onSelect(activity)}
      className="py-3.5 px-3 border-b border-white/10 border-l-2 border-l-transparent hover:border-l-v-mint hover:bg-white/[0.025] cursor-pointer transition-all duration-150 group flex flex-col gap-2"
    >
      {/* Top Row: Sport Pill + Title */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <span
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider shrink-0"
            style={{ backgroundColor: `${sportColor}18`, color: sportColor }}
          >
            <SportIcon className="w-3 h-3" />
            {sportLabel}
          </span>
          <h4 className="text-sm sm:text-base font-bold text-white truncate group-hover:text-v-mint transition-colors">
            {activity.name}
          </h4>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {onDelete && <ActivityMenu activity={activity} onDelete={onDelete} />}
          <ChevronRight className="w-4 h-4 text-slate-600 group-hover:text-v-mint group-hover:translate-x-0.5 transition-all" />
        </div>
      </div>

      {/* Bottom Row: date, distance, moving time and average speed only */}
      <div className="flex items-center gap-x-3 gap-y-1 sm:gap-x-7 flex-wrap text-[11px] sm:text-xs font-mono text-v-muted">
        <span>{formatDateRelative(activity.start_date_local)}</span>
        {activity.distance ? (
          <span>
            <span className="hidden sm:inline text-[10px] uppercase mr-1.5">{t('Dist')}</span>
            <strong className="text-white font-bold">{formatDistance(activity.distance, useImperial)}</strong>
          </span>
        ) : null}

        <span>
          <span className="hidden sm:inline text-[10px] uppercase mr-1.5">{t('Time')}</span>
          <strong className="text-white font-bold">
            {formatDuration(activity.moving_time || activity.elapsed_time)}
          </strong>
        </span>

        {activity.average_speed ? (
          <span>
            <span className="hidden sm:inline text-[10px] uppercase mr-1.5">{t('Speed')}</span>
            <strong className="text-white font-bold">{formatSpeed(activity.average_speed, useImperial)}</strong>
          </span>
        ) : null}
      </div>
    </div>
  );
};
