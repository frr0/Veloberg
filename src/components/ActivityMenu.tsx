import { Loader2, MoreVertical, Trash2 } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { canDeleteActivity } from '../services/localWorkouts';
import type { Activity } from '../types/intervals';

interface ActivityMenuProps {
  activity: Activity;
  onDelete: (activity: Activity) => Promise<void>;
  /** Called once the activity is gone, e.g. to leave its page. */
  onDeleted?: () => void;
  className?: string;
}

/**
 * The three-dot menu of an activity. Deleting takes two clicks (the dots, then
 * Delete) so it never happens by accident, and the menu says what stays where.
 */
export const ActivityMenu: React.FC<ActivityMenuProps> = ({ activity, onDelete, onDeleted, className = '' }) => {
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const ownedByVeloberg = canDeleteActivity(activity);

  return (
    <div ref={rootRef} className={`relative ${className}`} onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          setFailed(false);
        }}
        aria-label={t('Activity options')}
        aria-expanded={open}
        title={t('Activity options')}
        className={`p-1.5 rounded-full transition-colors ${
          open ? 'bg-white/10 text-white' : 'text-slate-500 hover:text-white hover:bg-white/[0.06]'
        }`}
      >
        <MoreVertical className="w-4 h-4" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-1.5 z-30 w-64 p-3 rounded-xl bg-slate-900 border border-white/10 shadow-2xl shadow-black/50 space-y-2.5 text-left"
        >
          <p className="text-[11px] leading-relaxed text-slate-400">
            {ownedByVeloberg
              ? t('Deletes this activity from Veloberg. Copies already uploaded to Intervals.icu or Strava stay there.')
              : t('Removes this activity from Veloberg only: it stays on Intervals.icu and Strava.')}
          </p>
          {failed && <p className="text-[11px] text-rose-300">{t('Could not delete the activity. Try again.')}</p>}
          <button
            type="button"
            role="menuitem"
            disabled={deleting}
            onClick={async () => {
              setDeleting(true);
              setFailed(false);
              try {
                await onDelete(activity);
                setOpen(false);
                onDeleted?.();
              } catch {
                setFailed(true);
              } finally {
                setDeleting(false);
              }
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 text-xs font-bold transition-colors disabled:opacity-50"
          >
            {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            {deleting ? t('Deleting...') : t('Delete activity')}
          </button>
        </div>
      )}
    </div>
  );
};
