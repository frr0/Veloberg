import { Archive, RefreshCw } from 'lucide-react';
import React, { useRef, useState } from 'react';
import { t } from '../i18n';
import { forgetAccountHistory } from '../services/records';
import { stravaStreamsImported } from '../services/savedSections';
import { useTrainingData } from '../context/AppContext';
import {
  ArchiveProgress,
  ArchiveResult,
  importStravaArchive,
  NotStravaArchiveError,
  stravaArchiveImported,
} from '../services/stravaArchive';
import { fileAccept } from '../utils/platform';

/**
 * Under Strava in the data sources: the invitation to import the Strava
 * archive, until it was imported on this device, then a short line to do it again.
 */
export const StravaArchiveImport: React.FC<{ userId: string }> = ({ userId }) => {
  const { refreshData } = useTrainingData();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [imported, setImported] = useState(() => stravaArchiveImported(userId));
  const [progress, setProgress] = useState<ArchiveProgress | null>(null);
  const [result, setResult] = useState<ArchiveResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = progress !== null;

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (inputRef.current) inputRef.current.value = '';
    if (!file) return;
    setError(null);
    setResult(null);
    setProgress({ phase: 'reading', done: 0, total: file.size });
    try {
      const outcome = await importStravaArchive(file, userId, setProgress);
      setResult(outcome);
      setImported(stravaArchiveImported(userId));
      forgetAccountHistory();
      stravaStreamsImported();
      // The archive activities are new rows: load them into the app.
      void refreshData().catch(() => {});
    } catch (err) {
      setError(
        err instanceof NotStravaArchiveError
          ? t('This file is not a Strava archive: it has no activities.csv. Choose the .zip Strava sent you.')
          : t('The archive could not be read: {reason}', { reason: (err as Error)?.message || String(err) })
      );
    } finally {
      setProgress(null);
    }
  };

  const percent = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <div className={`mt-3 space-y-2 ${imported ? '' : 'pl-3 border-l-2 border-[#FC5200]'}`}>
      <input
        ref={inputRef}
        type="file"
        accept={fileAccept('.zip,application/zip')}
        onChange={handleFile}
        className="hidden"
      />
      {!imported && !result && (
        <>
          <p className="text-xs font-bold text-white">{t('Import your Strava history')}</p>
          <p className="text-xs text-slate-400">
            {t(
              'Soon, under Strava’s rules for apps, activities synced from Strava will stay in Veloberg for 7 days only. Your Strava archive is your own data: its activities stay in your account, with their recordings. It is read here, on this device.'
            )}
          </p>
          <ol className="text-xs text-slate-400 list-decimal pl-4 space-y-0.5">
            <li>
              {t('On strava.com open Settings, My Account, Download or Delete Your Account, and press Request Your Archive.')}
            </li>
            <li>{t('Strava emails you a link to a .zip file, usually within a few hours. Download it.')}</li>
            <li>{t('Choose that .zip here, as it is: it does not need to be unpacked.')}</li>
          </ol>
        </>
      )}
      {imported && !result && !busy && (
        <p className="text-xs text-slate-400">
          {t('Strava archive imported on {date}: {n} activities.', {
            date: new Date(imported.at).toLocaleDateString(),
            n: imported.saved,
          })}
        </p>
      )}

      {busy ? (
        <div className="space-y-1">
          <div className="text-xs text-slate-300 flex items-center gap-2">
            <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#FC5200]" />
            {progress.phase === 'reading'
              ? t('Reading the archive... {p}%', { p: percent })
              : t('Saving the recordings: {done} of {total}', { done: progress.done, total: progress.total })}
          </div>
          <div className="h-1 rounded-full bg-white/10 overflow-hidden">
            <div className="h-full bg-[#FC5200] transition-all" style={{ width: `${percent}%` }} />
          </div>
          <p className="text-[11px] text-slate-500">{t('Keep this page open until it is done.')}</p>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full font-bold text-xs ${
            imported
              ? 'bg-white/[0.04] border border-white/10 text-slate-200 hover:bg-white/[0.09]'
              : 'bg-[#FC5200] text-on-accent hover:bg-[#e54b00]'
          }`}
        >
          <Archive className="w-3.5 h-3.5" />
          <span>{imported ? t('Import the Strava archive again') : t('Choose the Strava archive (.zip)')}</span>
        </button>
      )}

      {result && (
        <div className="text-xs text-v-mint space-y-0.5">
          <p>{t('{n} activities imported: records, sections and charts now read them from your account.', { n: result.saved })}</p>
          {result.withoutTrack > 0 && (
            <p className="text-slate-400">{t('{n} without a recording (manual entries).', { n: result.withoutTrack })}</p>
          )}
          {result.failed > 0 && (
            <p className="text-red-400">
              {t('{n} could not be imported: import the archive again to retry them.', { n: result.failed })}
            </p>
          )}
        </div>
      )}
      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  );
};
