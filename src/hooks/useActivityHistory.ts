import { useEffect, useMemo, useState } from 'react';
import { useSectionStore } from './useSectionStore';
import { useTrainingData } from '../context/AppContext';
import { loadActivityHistory } from '../services/records';
import type { Activity } from '../types/intervals';
import { withoutHidden } from '../utils/hiddenActivities';

/**
 * Every activity of the athlete (whole Intervals.icu history, as light
 * summaries, plus the loaded ones). Until it arrives, the loaded activities.
 */
export function useActivityHistory(): { activities: Activity[]; complete: boolean } {
  const { activities, hiddenActivityIds } = useTrainingData();
  const { search } = useSectionStore();
  const [history, setHistory] = useState<Activity[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    // loadActivityHistory never rejects: storage and network failures are caught inside.
    void loadActivityHistory(activities, search).then((list) => !cancelled && setHistory(list));
    return () => {
      cancelled = true;
    };
  }, [activities, search]);

  // The stored history still holds the rides removed from Veloberg only.
  const visible = useMemo(
    () => (history ? withoutHidden(history, hiddenActivityIds) : activities),
    [history, hiddenActivityIds, activities]
  );
  return { activities: visible, complete: history !== null };
}
