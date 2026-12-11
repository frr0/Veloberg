import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, CheckCircle2, Trophy, X, CloudUpload, Loader2, MapPin, AlertCircle, ArrowUpRight, Trash2 } from 'lucide-react';
import { SessionSummary } from '../types';
import { uploadActivityFitToIntervals } from '../services/intervals/api';
import { uploadActivityFitToStrava } from '../services/stravaUpload';
import { findDuplicateActivity, scopedStorageKey } from '../services/localWorkouts';
import { useAuth, useConnections, useTrainingData } from '../context/AppContext';
import { toWallClockString } from '../utils/activityTime';

import { t } from '../i18n';
/** Auto-upload skips accidental/test rides shorter than 60s (manual upload stays available). */
const MIN_AUTO_UPLOAD_SECONDS = 60;

const WORLD_MAP_LABELS: Record<string, string> = {
  valley: 'Valley',
  alps: 'Alpine Pass',
  coast: 'Coast',
  city: 'New York',
  paris: 'Paris',
};

interface SessionSummaryModalProps {
  isOpen: boolean;
  onClose: () => void;
  summary: SessionSummary | null;
  workoutTitle?: string;
  onViewActivity?: () => void;
  /** Whether the session is kept in Veloberg: saved, not saved on its own, deleted, or never saved (demo, simulator). */
  saveState?: 'saved' | 'skipped' | 'deleted' | 'none';
  skippedReason?: 'short' | 'no-power' | null;
  onSaveAnyway?: () => void;
  onDeleteSaved?: () => Promise<void>;
  /** Result of a 20-minute FTP test; `applied` when it is now the FTP (Veloberg FTP chosen). */
  ftpTest?: { kind: '20min' | 'ramp'; watts: number; effortWatts: number; applied: boolean; onUseIt: () => void } | null;
}

export const SessionSummaryModal: React.FC<SessionSummaryModalProps> = ({
  isOpen,
  onClose,
  summary,
  workoutTitle,
  onViewActivity,
  saveState = 'none',
  skippedReason = null,
  onSaveAnyway,
  onDeleteSaved,
  ftpTest = null,
}) => {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // A session not kept in Veloberg is not sent anywhere on its own either.
  const allowAutoUpload = saveState === 'saved' || saveState === 'none';
  const { credentials } = useAuth();
  const { providerConnections, connectStrava } = useConnections();
  const { activities, refreshData } = useTrainingData();
  const canUploadIntervals = Boolean(credentials && !credentials.isDemo && credentials.apiKey);
  const stravaConn = !credentials?.isDemo
    ? providerConnections.find((c) => c.provider === 'strava' && c.status === 'connected')
    : undefined;
  const canUploadStrava = Boolean(stravaConn);
  const hasStravaWriteScope = Boolean(
    stravaConn?.scope
      ?.split(',')
      .map((s) => s.trim())
      .includes('activity:write')
  );

  const [autoUpload, setAutoUpload] = useState<boolean>(() => {
    return localStorage.getItem(scopedStorageKey('velopulse_auto_upload_intervals')) === 'true';
  });
  const [uploadState, setUploadState] = useState<'idle' | 'uploading' | 'success' | 'duplicate' | 'error'>('idle');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const autoUploadedSummaryRef = useRef<SessionSummary | null>(null);

  const [autoUploadStrava, setAutoUploadStrava] = useState<boolean>(() => {
    return localStorage.getItem(scopedStorageKey('velopulse_auto_upload_strava')) === 'true';
  });
  const [stravaUploadState, setStravaUploadState] = useState<
    'idle' | 'uploading' | 'success' | 'duplicate' | 'needs_reconnect' | 'error'
  >('idle');
  const [stravaUploadError, setStravaUploadError] = useState<string | null>(null);
  const autoUploadedStravaSummaryRef = useRef<SessionSummary | null>(null);

  const handleToggleAutoUpload = (checked: boolean) => {
    setAutoUpload(checked);
    try {
      localStorage.setItem(scopedStorageKey('velopulse_auto_upload_intervals'), String(checked));
    } catch {
      // ignore
    }
  };

  const handleToggleAutoUploadStrava = (checked: boolean) => {
    setAutoUploadStrava(checked);
    try {
      localStorage.setItem(scopedStorageKey('velopulse_auto_upload_strava'), String(checked));
    } catch {
      // ignore
    }
  };

  const handleUploadStrava = async () => {
    if (!summary || !canUploadStrava) return;
    if (!hasStravaWriteScope) {
      setStravaUploadState('needs_reconnect');
      setStravaUploadError(
        t('Reconnect Strava once to grant upload permission (activity:write).')
      );
      return;
    }

    const startIso = toWallClockString(
      summary.startTime instanceof Date ? summary.startTime : new Date(summary.startTime || Date.now())
    );
    const existingStrava = findDuplicateActivity(
      activities.filter((a) => a.source === 'strava'),
      { start_date_local: startIso, moving_time: summary.totalTimerTimeSeconds },
      { ignoreLocalVeloberg: true }
    );
    if (existingStrava) {
      setStravaUploadState('duplicate');
      setStravaUploadError(
        t('Activity already on Strava ("{name}"): upload skipped to avoid a duplicate.', {
          name: existingStrava.name,
        })
      );
      return;
    }

    setStravaUploadState('uploading');
    setStravaUploadError(null);
    try {
      const { createFitFileInfo } = await import('../services/fit/fitGenerator');
      const fileInfo = createFitFileInfo(summary);
      const worldLabel = WORLD_MAP_LABELS[summary.virtualWorld || 'valley'] || 'Virtual Ride';
      await uploadActivityFitToStrava({
        fitBytes: fileInfo.bytes,
        filename: fileInfo.filename,
        name: workoutTitle ? `${workoutTitle} — ${worldLabel}` : `Veloberg Virtual Ride — ${worldLabel}`,
        description: `Recorded with Veloberg 3D Studio (${worldLabel}).`,
      });
      setStravaUploadState('success');
    } catch (err: any) {
      if (err?.status === 'missing_write_scope') {
        setStravaUploadState('needs_reconnect');
        setStravaUploadError(t('Reconnect Strava once to grant upload permission (activity:write).'));
      } else if (err?.status === 'duplicate' || err?.httpStatus === 409) {
        setStravaUploadState('duplicate');
        setStravaUploadError(err?.message || t('Activity already on Strava.'));
      } else {
        setStravaUploadState('error');
        setStravaUploadError(err?.message || t('Upload failed'));
      }
    }
  };

  const handleUploadIntervals = async () => {
    if (!summary || !credentials || credentials.isDemo || !credentials.apiKey) return;

    // Prevent double upload if this ride already exists on Intervals.icu / Strava / Garmin
    const startIso = toWallClockString(
      summary.startTime instanceof Date ? summary.startTime : new Date(summary.startTime || Date.now())
    );
    const existingRemote = findDuplicateActivity(
      activities,
      { start_date_local: startIso, moving_time: summary.totalTimerTimeSeconds },
      { ignoreLocalVeloberg: true }
    );
    if (existingRemote) {
      setUploadState('duplicate');
      setUploadError(
        t('Activity already on Intervals.icu ("{name}"): upload skipped to avoid a duplicate.', { name: existingRemote.name })
      );
      return;
    }

    setUploadState('uploading');
    setUploadError(null);
    try {
      const { createFitFileInfo } = await import('../services/fit/fitGenerator');
      const fileInfo = createFitFileInfo(summary);
      const worldLabel = WORLD_MAP_LABELS[summary.virtualWorld || 'valley'] || 'Virtual Ride';
      await uploadActivityFitToIntervals({
        apiKey: credentials.apiKey,
        athleteId: credentials.athleteId,
        fitBytes: fileInfo.bytes,
        filename: fileInfo.filename,
        name: workoutTitle ? `${workoutTitle} — ${worldLabel}` : `Veloberg Virtual Ride — ${worldLabel}`,
        description: `Recorded with Veloberg 3D Studio (${worldLabel}).`,
      });
      setUploadState('success');
      // refreshData shows its own errors.
      void refreshData();
    } catch (err: any) {
      setUploadState('error');
      setUploadError(err?.message || t('Upload failed'));
    }
  };

  useEffect(() => {
    if (isOpen) {
      setUploadState('idle');
      setUploadError(null);
      setStravaUploadState('idle');
      setStravaUploadError(null);
      setConfirmDelete(false);
      setDeleting(false);
      setDeleteError(null);
      void import('canvas-confetti')
        .then(({ default: confetti }) => {
          return confetti({
            particleCount: 100,
            spread: 70,
            origin: { y: 0.6 },
            colors: ['#38bdf8', '#4ade80', '#facc15', '#fb923c', '#c084fc'],
          });
        })
        .catch(() => {
          // Confetti fallback
        });
    }
  }, [isOpen, summary]);

  // The upload handlers of the latest render, for the auto-upload effects below:
  // they run when the ride or the settings change, not on every new handler.
  const uploadIntervalsRef = useRef(handleUploadIntervals);
  uploadIntervalsRef.current = handleUploadIntervals;
  const uploadStravaRef = useRef(handleUploadStrava);
  uploadStravaRef.current = handleUploadStrava;

  // Trigger automatic upload to Intervals.icu if enabled by the user (only for rides >= 60s)
  useEffect(() => {
    if (
      isOpen &&
      summary &&
      summary.totalTimerTimeSeconds >= MIN_AUTO_UPLOAD_SECONDS &&
      allowAutoUpload &&
      autoUpload &&
      canUploadIntervals &&
      autoUploadedSummaryRef.current !== summary
    ) {
      autoUploadedSummaryRef.current = summary;
      // Errors end up in the upload state shown in the modal.
      void uploadIntervalsRef.current();
    }
  }, [isOpen, summary, autoUpload, canUploadIntervals, allowAutoUpload]);

  // Trigger automatic upload to Strava if enabled by the user (only for rides >= 60s)
  useEffect(() => {
    if (
      isOpen &&
      summary &&
      summary.totalTimerTimeSeconds >= MIN_AUTO_UPLOAD_SECONDS &&
      allowAutoUpload &&
      autoUploadStrava &&
      canUploadStrava &&
      hasStravaWriteScope &&
      autoUploadedStravaSummaryRef.current !== summary
    ) {
      autoUploadedStravaSummaryRef.current = summary;
      // Errors end up in the upload state shown in the modal.
      void uploadStravaRef.current();
    }
  }, [isOpen, summary, autoUploadStrava, canUploadStrava, hasStravaWriteScope, allowAutoUpload]);

  const powerPoints = useMemo(() => {
    if (!summary?.samples || summary.samples.length < 2) return '';
    const samples = summary.samples;
    const maxPower = Math.max(100, summary.maxPowerWatts);
    const width = 600;
    const height = 90;
    const maxVertices = 300;
    const step = samples.length > maxVertices ? (samples.length - 1) / (maxVertices - 1) : 1;
    const count = samples.length > maxVertices ? maxVertices : samples.length;
    const pts: string[] = [];

    for (let i = 0; i < count; i++) {
      const idx = i === count - 1 ? samples.length - 1 : Math.round(i * step);
      const x = (idx / (samples.length - 1)) * width;
      const y = height - (samples[idx].power / maxPower) * (height - 8);
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return pts.join(' ');
  }, [summary]);

  if (!isOpen || !summary) return null;

  const handleDownloadFit = () => {
    void import('../services/fit/fitGenerator').then(({ downloadFitFile }) => {
      downloadFitFile(summary);
    });
  };

  const formatTime = (totalSeconds: number) => {
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    if (hrs > 0) {
      return `${hrs}h ${mins}m ${secs}s`;
    }
    return `${mins}m ${secs}s`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center inset-safe bg-black/80 backdrop-blur-md animate-in fade-in">
      <div className="w-full max-w-2xl rounded-3xl bg-slate-900 border border-slate-800 shadow-2xl p-6 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header Banner */}
        <div className="flex items-center justify-between pb-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-3 rounded-2xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <Trophy className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-bold text-white">{t('Workout Finished!')}</h2>
                <span className="text-xs font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
                  {t('COMPLETED')}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {workoutTitle ? t(workoutTitle) : t('Indoor Cycling Session')}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Summary Stats */}
        <div className="overflow-y-auto space-y-4 my-4 pr-1">
          {/* Key Metrics Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {/* 1. Time */}
            <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800/80 text-center">
              <div className="text-[11px] font-bold uppercase text-slate-400">{t('Duration')}</div>
              <div className="text-xl font-black font-mono text-cyan-400 mt-1">
                {formatTime(summary.totalTimerTimeSeconds)}
              </div>
            </div>

            {/* 2. Distance */}
            <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800/80 text-center">
              <div className="text-[11px] font-bold uppercase text-slate-400">{t('Distance')}</div>
              <div className="text-xl font-black font-mono text-cyan-400 mt-1">
                {(summary.totalDistanceMeters / 1000).toFixed(2)} <span className="text-xs">{t('km')}</span>
              </div>
            </div>

            {/* 3. Avg Power */}
            <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800/80 text-center">
              <div className="text-[11px] font-bold uppercase text-slate-400">{t('Avg Power')}</div>
              <div className="text-xl font-black font-mono text-amber-400 mt-1">
                {summary.avgPowerWatts} <span className="text-xs">W</span>
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {t('NP:')} {summary.normalizedPowerWatts} W
              </div>
            </div>

            {/* 4. Calories */}
            <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800/80 text-center">
              <div className="text-[11px] font-bold uppercase text-slate-400">{t('Calories')}</div>
              <div className="text-xl font-black font-mono text-orange-400 mt-1">
                {summary.totalCaloriesKcal} <span className="text-xs">{t('kcal')}</span>
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {t('Work:')} {summary.totalWorkKj} {t('kJ')}
              </div>
            </div>
          </div>

          {/* Secondary Details Grid */}
          <div className="grid grid-cols-3 gap-3">
            {/* Speed */}
            <div className="p-3 rounded-xl bg-slate-950/40 border border-slate-800/70">
              <div className="text-[10px] uppercase font-bold text-slate-400">{t('Speed (km/h)')}</div>
              <div className="text-sm font-bold text-slate-200 mt-1 font-mono">
                {t('Avg:')} {summary.avgSpeedKmh.toFixed(1)} {t('/ Max:')} {summary.maxSpeedKmh.toFixed(1)}
              </div>
            </div>

            {/* Cadence */}
            <div className="p-3 rounded-xl bg-slate-950/40 border border-slate-800/70">
              <div className="text-[10px] uppercase font-bold text-slate-400">{t('Cadence (RPM)')}</div>
              <div className="text-sm font-bold text-slate-200 mt-1 font-mono">
                {t('Avg:')} {summary.avgCadenceRpm} {t('/ Max:')} {summary.maxCadenceRpm}
              </div>
            </div>

            {/* Heart Rate */}
            <div className="p-3 rounded-xl bg-slate-950/40 border border-slate-800/70">
              <div className="text-[10px] uppercase font-bold text-slate-400">{t('Heart Rate (BPM)')}</div>
              <div className="text-sm font-bold text-slate-200 mt-1 font-mono">
                {t('Avg:')} {summary.avgHeartRateBpm || '--'} {t('/ Max:')} {summary.maxHeartRateBpm || '--'}
              </div>
            </div>
          </div>

          {/* Training Load */}
          <div className="p-3.5 rounded-2xl bg-slate-950/50 border border-slate-800/80 flex items-center justify-between text-xs">
            <span className="text-slate-400">{t('Training Stress & Intensity:')}</span>
            <div className="flex items-center gap-4 font-bold font-mono">
              <span className="text-cyan-400">{t('TSS:')} {summary.trainingStressScore}</span>
              <span className="text-amber-400">{t('IF:')} {summary.intensityFactor}</span>
            </div>
          </div>

          {/* Lowest W'bal of the session. Missing when the session ran without
              an estimate of CP and W': then there is nothing to report. */}
          {summary.wbal && (
            <div className="p-3.5 rounded-2xl bg-slate-950/50 border border-slate-800/80 flex items-center justify-between gap-3 text-xs">
              <span className="text-slate-400">{t('Lowest W′bal reserve:')}</span>
              <div className="flex items-center gap-4 font-bold font-mono">
                <span className="text-sky-400">
                  {(summary.wbal.lowestJoules / 1000).toFixed(1)} {t('kJ')}
                </span>
                <span className="text-slate-300">
                  {Math.round((summary.wbal.lowestJoules / summary.wbal.wPrimeJoules) * 100)}{t('% of')}{' '}
                  {(summary.wbal.wPrimeJoules / 1000).toFixed(1)} {t('kJ')}
                </span>
              </div>
            </div>
          )}

          {/* Power Curve Sparkline */}
          {powerPoints && (
            <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800">
              <div className="flex justify-between items-center text-xs font-bold text-slate-400 mb-2">
                <span>{t('Power Trace (Watts)')}</span>
                <span className="font-mono text-slate-500">{t('Max:')} {summary.maxPowerWatts}W</span>
              </div>
              <div className="w-full h-24 overflow-hidden rounded-lg bg-slate-900/60 p-1">
                <svg viewBox="0 0 600 90" className="w-full h-full" preserveAspectRatio="none">
                  <polyline
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth="2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={powerPoints}
                  />
                </svg>
              </div>
            </div>
          )}
        </div>

        {/* FTP test result */}
        {ftpTest && (
          <div className="mb-4 p-4 rounded-2xl border border-[#FC5200]/40 bg-[#FC5200]/[0.07] space-y-2">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-xs font-bold uppercase tracking-[0.12em] text-[#FC5200]">{t('FTP test result')}</span>
              <span className="text-2xl font-black font-mono text-white tabular-nums">{ftpTest.watts} W</span>
            </div>
            <p className="text-xs text-slate-300">
              {ftpTest.kind === 'ramp'
                ? t('75% of your best minute ({watts} W), the last step you held.', { watts: ftpTest.effortWatts })
                : t('95% of your best 20 minutes ({watts} W).', { watts: ftpTest.effortWatts })}{' '}
              {ftpTest.applied
                ? t('It is now your FTP: zones, targets and TSS use it. A later ride that beats it raises it again.')
                : t('Saved in your profile. Your FTP comes from another source: choose the Veloberg FTP to use it.')}
            </p>
            {!ftpTest.applied && (
              <button
                type="button"
                onClick={ftpTest.onUseIt}
                className="px-3 py-1.5 rounded-lg bg-[#FC5200]/20 hover:bg-[#FC5200]/30 text-[#FFB38A] font-bold text-[11px] transition-colors"
              >
                {t('Use the Veloberg FTP')}
              </button>
            )}
          </div>
        )}

        {/* Footer Actions */}
        <div className="pt-4 border-t border-slate-800 space-y-3">
          {/* Kept in Veloberg or not: save a skipped session anyway, or delete a saved one. */}
          {saveState === 'skipped' && (
            <div className="p-3 rounded-xl text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border bg-amber-500/10 border-amber-500/30 text-amber-200">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>
                  {skippedReason === 'no-power'
                    ? t('Not saved: almost no power was recorded (average below 20 W).')
                    : t('Not saved: the session lasted less than a minute.')}
                </span>
              </div>
              {onSaveAnyway && (
                <button
                  onClick={onSaveAnyway}
                  className="shrink-0 px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 font-bold text-[11px] transition-colors"
                >
                  {t('Save anyway')}
                </button>
              )}
            </div>
          )}
          {saveState === 'deleted' && (
            <div className="p-3 rounded-xl text-xs flex items-center gap-2 border bg-white/[0.03] border-white/10 text-slate-300">
              <Trash2 className="w-4 h-4 shrink-0" />
              <span>{t('Ride deleted from Veloberg. Copies already uploaded to Intervals.icu or Strava stay there.')}</span>
            </div>
          )}
          {saveState === 'saved' && onDeleteSaved && (
            <div className="flex flex-wrap items-center justify-end gap-2 text-xs">
              {deleteError && <span className="text-rose-300 mr-auto">{deleteError}</span>}
              {confirmDelete ? (
                <>
                  <span className="text-slate-300">{t('Delete this ride from Veloberg?')}</span>
                  <button
                    onClick={async () => {
                      setDeleting(true);
                      setDeleteError(null);
                      try {
                        await onDeleteSaved();
                        setConfirmDelete(false);
                      } catch {
                        setDeleteError(t('Could not delete the ride. Try again.'));
                      } finally {
                        setDeleting(false);
                      }
                    }}
                    disabled={deleting}
                    className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-bold transition-colors disabled:opacity-50"
                  >
                    {deleting ? t('Deleting...') : t('Delete')}
                  </button>
                  <button
                    onClick={() => setConfirmDelete(false)}
                    disabled={deleting}
                    className="px-3 py-1.5 rounded-lg text-slate-400 hover:text-white font-bold transition-colors"
                  >
                    {t('Cancel')}
                  </button>
                </>
              ) : (
                <button
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-slate-400 hover:text-rose-300 font-bold transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {t('Delete ride')}
                </button>
              )}
            </div>
          )}
          {/* Virtual GPS Map + Auto-upload option */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 text-emerald-300 font-semibold">
              <MapPin className="w-3.5 h-3.5" />
              {t('Virtual GPS Map:')} {t(WORLD_MAP_LABELS[summary.virtualWorld || 'valley'] || 'Valley')}
            </span>

            <div className="flex flex-wrap items-center gap-4">
              {canUploadIntervals && (
                <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoUpload}
                    onChange={(e) => handleToggleAutoUpload(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-800 text-v-mint focus:ring-v-mint"
                  />
                  <span>{t('Auto-upload to Intervals.icu')}</span>
                </label>
              )}

              {canUploadStrava && (
                <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoUploadStrava}
                    onChange={(e) => handleToggleAutoUploadStrava(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-800 text-[#FC5200] focus:ring-[#FC5200]"
                  />
                  <span>{t('Auto-upload to Strava')}</span>
                </label>
              )}
            </div>
          </div>

          {(uploadState === 'error' || uploadState === 'duplicate') && uploadError && (
            <div
              className={`p-2.5 rounded-xl text-xs flex items-center gap-2 border ${
                uploadState === 'duplicate'
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{uploadError}</span>
            </div>
          )}

          {(stravaUploadState === 'error' ||
            stravaUploadState === 'duplicate' ||
            stravaUploadState === 'needs_reconnect') &&
            stravaUploadError && (
              <div
                className={`p-2.5 rounded-xl text-xs flex items-center justify-between gap-2 border ${
                  stravaUploadState === 'duplicate' || stravaUploadState === 'needs_reconnect'
                    ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                }`}
              >
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{stravaUploadError}</span>
                </div>
                {stravaUploadState === 'needs_reconnect' && (
                  <button
                    onClick={() => void connectStrava()}
                    className="shrink-0 px-2.5 py-1 rounded-lg bg-[#FC5200] hover:bg-[#e54b00] text-on-accent font-bold text-[11px] transition-colors"
                  >
                    {t('Reconnect Strava')}
                  </button>
                )}
              </div>
            )}

          <div className="flex flex-col sm:flex-row flex-wrap items-center gap-2.5">
            {canUploadIntervals && (
              <button
                onClick={handleUploadIntervals}
                disabled={uploadState === 'uploading' || uploadState === 'success' || uploadState === 'duplicate'}
                className={`w-full sm:flex-1 py-3 px-5 rounded-2xl font-bold text-sm transition-all flex items-center justify-center gap-2 ${
                  uploadState === 'success'
                    ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300'
                    : uploadState === 'duplicate'
                    ? 'bg-amber-500/20 border border-amber-500/40 text-amber-200'
                    : 'bg-v-mint hover:bg-v-mint-hi text-v-on-mint shadow-lg shadow-v-mint/20 active:scale-95'
                }`}
              >
                {uploadState === 'uploading' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{t('UPLOADING...')}</span>
                  </>
                ) : uploadState === 'success' ? (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{t('UPLOADED TO INTERVALS.ICU')}</span>
                  </>
                ) : uploadState === 'duplicate' ? (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{t('ALREADY THERE')}</span>
                  </>
                ) : (
                  <>
                    <CloudUpload className="w-4 h-4" />
                    <span>{t('UPLOAD INTERVALS.ICU')}</span>
                  </>
                )}
              </button>
            )}

            {canUploadStrava && (
              <button
                onClick={handleUploadStrava}
                disabled={
                  stravaUploadState === 'uploading' ||
                  stravaUploadState === 'success' ||
                  stravaUploadState === 'duplicate'
                }
                className={`w-full sm:flex-1 py-3 px-5 rounded-2xl font-bold text-sm transition-all flex items-center justify-center gap-2 ${
                  stravaUploadState === 'success'
                    ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300'
                    : stravaUploadState === 'duplicate'
                    ? 'bg-amber-500/20 border border-amber-500/40 text-amber-200'
                    : 'bg-[#FC5200] hover:bg-[#ff661a] text-on-accent shadow-lg shadow-[#FC5200]/20 active:scale-95'
                }`}
              >
                {stravaUploadState === 'uploading' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{t('UPLOADING...')}</span>
                  </>
                ) : stravaUploadState === 'success' ? (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{t('UPLOADED TO STRAVA')}</span>
                  </>
                ) : stravaUploadState === 'duplicate' ? (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{t('ALREADY ON STRAVA')}</span>
                  </>
                ) : (
                  <>
                    <CloudUpload className="w-4 h-4" />
                    <span>{t('UPLOAD STRAVA')}</span>
                  </>
                )}
              </button>
            )}

            <button
              onClick={handleDownloadFit}
              className="w-full sm:flex-1 py-3 px-5 rounded-2xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-ink font-bold text-sm shadow-xl shadow-cyan-500/25 transition-all flex items-center justify-center gap-2 transform active:scale-95"
            >
              <Download className="w-4 h-4 stroke-[2.5]" />
              {t('DOWNLOAD .FIT')}
            </button>

            {onViewActivity && (
              <button
                onClick={onViewActivity}
                className="w-full sm:w-auto py-3 px-5 rounded-2xl bg-v-mint/15 hover:bg-v-mint/25 border border-v-mint/40 text-v-mint font-bold text-sm transition-colors flex items-center justify-center gap-1.5"
              >
                <span>{t('View Activity')}</span>
                <ArrowUpRight className="w-4 h-4" />
              </button>
            )}

            <button
              onClick={onClose}
              className="w-full sm:w-auto py-3 px-5 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-sm transition-colors"
            >
              {t('Done')}
            </button>
          </div>
        </div>

        <p className="text-[11px] text-center text-slate-500 mt-2">
          {canUploadIntervals
            ? t('The .FIT file includes the virtual GPS track and is ready for Intervals.icu, Strava and Garmin Connect.')
            : t('The .FIT file includes the virtual GPS track (ready for Strava, Garmin and Intervals.icu). Sign in with your Intervals.icu API key to upload it directly.')}
        </p>
      </div>
    </div>
  );
};

