import React, { useState, useEffect } from 'react';
import { X, Settings, Volume2, Save, Heart, Download, RefreshCw, CheckCircle2, Compass } from 'lucide-react';
import { UserSettings, HrZoneCustom } from '../types';
import { useAuth, useTrainingData } from '../context/AppContext';
import { getAthleteSportSettings, sportSettingsToHrZones } from '../services/intervals/api';
import { getDefaultHrZones } from '../utils/zones';
import { NumberInput } from './NumberInput';

import { t } from '../i18n';
interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: UserSettings;
  onSaveSettings: (settings: UserSettings) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onSaveSettings,
}) => {
  const { credentials } = useAuth();
  const { athlete } = useTrainingData();
  const [formData, setFormData] = useState<UserSettings>(() => {
    const initialZones =
      settings.hrZones && settings.hrZones.length > 0
        ? settings.hrZones
        : getDefaultHrZones(settings.maxHeartRate, settings.restingHeartRate);
    return { ...settings, hrZones: initialZones };
  });

  const [isImporting, setIsImporting] = useState(false);
  const [importStatus, setImportStatus] = useState<{ message: string; isError?: boolean } | null>(null);

  // The form starts from the saved settings when the window opens. It is not
  // reloaded while open: a data refresh in the background would otherwise wipe
  // what the user is typing (the bike weight went back to its old value).
  useEffect(() => {
    if (isOpen) {
      const initialZones =
        settings.hrZones && settings.hrZones.length > 0
          ? settings.hrZones
          : getDefaultHrZones(settings.maxHeartRate, settings.restingHeartRate);
      setFormData({ ...settings, hrZones: initialZones });
      setImportStatus(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen) return null;

  const handleImportFromIntervals = async () => {
    setIsImporting(true);
    setImportStatus(null);
    try {
      if (!credentials || credentials.isDemo) {
        const freshZones = getDefaultHrZones(formData.maxHeartRate, formData.restingHeartRate);
        setFormData((prev) => ({ ...prev, hrZones: freshZones }));
        setImportStatus({ message: t('Loaded 5 physiological zones based on Max HR (Demo Mode).') });
        return;
      }

      const sport = await getAthleteSportSettings(credentials.apiKey, credentials.athleteId, 'Ride');
      if (sport && sport.hr_zones && sport.hr_zones.length > 0) {
        const importedZones = sportSettingsToHrZones(
          sport,
          sport.max_hr || formData.maxHeartRate,
          formData.restingHeartRate
        );
        setFormData((prev) => ({
          ...prev,
          hrZones: importedZones,
          maxHeartRate: sport.max_hr || prev.maxHeartRate,
        }));
        setImportStatus({
          message: t('Imported {n} HR zones from Intervals.icu.', { n: importedZones.length }),
        });
      } else {
        const fallbackZones = getDefaultHrZones(
          athlete?.maxHR || formData.maxHeartRate,
          athlete?.restingHR || formData.restingHeartRate
        );
        setFormData((prev) => ({ ...prev, hrZones: fallbackZones }));
        setImportStatus({ message: t('Calculated HR zones from athlete profile.') });
      }
    } catch (err: any) {
      setImportStatus({
        message: err.message || t('Could not fetch HR zones from Intervals.icu'),
        isError: true,
      });
    } finally {
      setIsImporting(false);
    }
  };

  const handleUpdateZone = (index: number, field: 'name' | 'minBpm' | 'maxBpm', val: string | number) => {
    setFormData((prev) => {
      const list = [...(prev.hrZones || [])];
      if (!list[index]) return prev;
      list[index] = { ...list[index], [field]: val };
      return { ...prev, hrZones: list };
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveSettings(formData);
    onClose();
  };

  const currentZones = formData.hrZones || [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center inset-safe bg-black/80 backdrop-blur-sm animate-in fade-in">
      <div className="w-full max-w-xl rounded-3xl bg-v-card border border-v-line shadow-2xl p-5 sm:p-6 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-v-line shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-v-primary/15 text-v-primary border border-v-primary/30">
              <Settings className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-white">{t('Rider & Training Settings')}</h2>
              <p className="text-xs text-v-muted-b">
                {t('FTP, custom HR zones, aerodynamics, and sensor telemetry')}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-full text-v-muted-b hover:text-white hover:bg-white/5 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto space-y-4 my-4 pr-1">
          {/* FTP */}
          <div className="p-4 rounded-2xl bg-v-raised border border-v-line">
            <label className="block text-xs font-bold uppercase tracking-wider text-v-muted-b mb-1">
              {t('Functional Threshold Power (FTP)')}
            </label>
            <div className="flex items-center gap-3">
              <NumberInput
                integer
                min={50}
                max={600}
                value={formData.ftp}
                onChange={(ftp) => setFormData((prev) => ({ ...prev, ftp }))}
                className="w-full bg-v-panel-3 border border-v-line rounded-2xl px-4 py-2.5 text-white font-mono text-lg font-bold focus:outline-none focus:border-v-primary"
              />
              <span className="text-v-muted-b font-bold text-sm">{t('Watts')}</span>
            </div>
            <p className="text-[11px] text-v-muted-b mt-1.5">
              {t('Target wattages in .zwo workouts scale automatically based on your FTP.')}
            </p>
          </div>

          {/* Heart Rate Zones Section */}
          <div className="p-4 rounded-2xl bg-v-raised border border-v-line">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-3">
              <div className="flex items-center gap-2">
                <Heart className="w-4 h-4 text-red-400" />
                <span className="text-xs font-bold uppercase tracking-wider text-white">
                  {t('Heart Rate Zones (BPM)')}
                </span>
              </div>
              <button
                type="button"
                onClick={handleImportFromIntervals}
                disabled={isImporting}
                className="px-3.5 py-1.5 rounded-full bg-v-primary/15 hover:bg-v-primary/25 border border-v-primary/30 text-v-primary font-bold text-xs flex items-center gap-1.5 transition-all self-start sm:self-auto disabled:opacity-50"
              >
                {isImporting ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                {t('Import from Intervals.icu')}
              </button>
            </div>

            {importStatus && (
              <div
                className={`p-2.5 rounded-2xl text-xs mb-3 font-medium flex items-center gap-2 ${
                  importStatus.isError
                    ? 'bg-red-500/10 border border-red-500/20 text-red-400'
                    : 'bg-v-green/15 border border-v-green/30 text-v-green'
                }`}
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{importStatus.message}</span>
              </div>
            )}

            <div className="space-y-2">
              {currentZones.map((z, idx) => (
                <div
                  key={z.zone}
                  className="flex flex-col sm:flex-row sm:items-center gap-2 bg-v-card p-2.5 rounded-2xl border border-v-line"
                >
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className="w-3 h-3 rounded-full shrink-0 shadow-sm"
                      style={{ backgroundColor: z.color || '#38bdf8' }}
                    />
                    <span className="text-xs font-black text-white w-8">Z{z.zone}</span>
                  </div>

                  <input
                    type="text"
                    value={z.name}
                    onChange={(e) => handleUpdateZone(idx, 'name', e.target.value)}
                    className="bg-v-panel-3 border border-v-line rounded-xl px-2.5 py-1 text-xs text-slate-200 flex-1 min-w-0 font-medium focus:outline-none focus:border-v-primary"
                    placeholder={t('Zone name')}
                  />

                  <div className="flex items-center gap-1.5 self-end sm:self-auto shrink-0">
                    <div className="flex items-center gap-1 bg-v-panel-3 px-2 py-0.5 rounded-xl border border-v-line">
                      <span className="text-[10px] text-v-muted-b uppercase font-bold">{t('Min')}</span>
                      <NumberInput
                        integer
                        min={30}
                        max={240}
                        value={z.minBpm}
                        onChange={(v) => handleUpdateZone(idx, 'minBpm', v)}
                        className="w-11 bg-transparent text-xs text-center text-white font-mono font-bold focus:outline-none"
                      />
                    </div>
                    <span className="text-v-muted-b text-xs font-bold">-</span>
                    <div className="flex items-center gap-1 bg-v-panel-3 px-2 py-0.5 rounded-xl border border-v-line">
                      <span className="text-[10px] text-v-muted-b uppercase font-bold">{t('Max')}</span>
                      <NumberInput
                        integer
                        min={30}
                        max={240}
                        value={z.maxBpm}
                        onChange={(v) => handleUpdateZone(idx, 'maxBpm', v)}
                        className="w-11 bg-transparent text-xs text-center text-white font-mono font-bold focus:outline-none"
                      />
                    </div>
                    <span className="text-v-muted-b text-[10px] font-bold">{t('bpm')}</span>
                  </div>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-v-muted-b mt-2">
              {t('Customize each heart rate zone boundary manually, or sync the exact thresholds configured in your Intervals.icu account.')}
            </p>
          </div>

          {/* Rider & Bike Weight */}
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3.5 rounded-2xl bg-v-raised border border-v-line">
              <label className="block text-xs font-bold uppercase tracking-wider text-v-muted-b mb-1">
                {t('Rider Weight')}
              </label>
              <div className="flex items-center gap-2">
                <NumberInput
                  min={30}
                  max={200}
                  value={formData.riderWeightKg}
                  onChange={(riderWeightKg) => setFormData((prev) => ({ ...prev, riderWeightKg }))}
                  className="w-full bg-v-panel-3 border border-v-line rounded-xl px-3 py-2 text-white font-mono font-bold focus:outline-none focus:border-v-primary"
                />
                <span className="text-v-muted-b font-bold text-xs">{t('kg')}</span>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-v-raised border border-v-line">
              <label className="block text-xs font-bold uppercase tracking-wider text-v-muted-b mb-1">
                {t('Bike + Gear')}
              </label>
              <div className="flex items-center gap-2">
                <NumberInput
                  min={3}
                  max={35}
                  value={formData.bikeWeightKg}
                  onChange={(bikeWeightKg) => setFormData((prev) => ({ ...prev, bikeWeightKg }))}
                  className="w-full bg-v-panel-3 border border-v-line rounded-xl px-3 py-2 text-white font-mono font-bold focus:outline-none focus:border-v-primary"
                />
                <span className="text-v-muted-b font-bold text-xs">{t('kg')}</span>
              </div>
            </div>
          </div>

          {/* Max & Resting Heart Rate */}
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3.5 rounded-2xl bg-v-raised border border-v-line">
              <label className="block text-xs font-bold uppercase tracking-wider text-v-muted-b mb-1">
                {t('Max Heart Rate')}
              </label>
              <div className="flex items-center gap-2">
                <NumberInput
                  integer
                  min={100}
                  max={230}
                  value={formData.maxHeartRate}
                  onChange={(maxHeartRate) => setFormData((prev) => ({ ...prev, maxHeartRate }))}
                  className="w-full bg-v-panel-3 border border-v-line rounded-xl px-3 py-2 text-white font-mono font-bold focus:outline-none focus:border-v-primary"
                />
                <span className="text-v-muted-b font-bold text-xs">{t('BPM')}</span>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-v-raised border border-v-line">
              <label className="block text-xs font-bold uppercase tracking-wider text-v-muted-b mb-1">
                {t('Resting Heart Rate')}
              </label>
              <div className="flex items-center gap-2">
                <NumberInput
                  integer
                  min={30}
                  max={100}
                  value={formData.restingHeartRate}
                  onChange={(restingHeartRate) => setFormData((prev) => ({ ...prev, restingHeartRate }))}
                  className="w-full bg-v-panel-3 border border-v-line rounded-xl px-3 py-2 text-white font-mono font-bold focus:outline-none focus:border-v-primary"
                />
                <span className="text-v-muted-b font-bold text-xs">{t('BPM')}</span>
              </div>
            </div>
          </div>

          {/* Speed Source Selection */}
          <div className="p-3.5 rounded-2xl bg-v-raised border border-v-line">
            <label className="block text-xs font-bold uppercase tracking-wider text-v-muted-b mb-2">
              {t('Velocity / Speed Engine')}
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setFormData({ ...formData, speedSource: 'physics' })}
                className={`p-2.5 rounded-2xl border text-left transition-all ${
                  formData.speedSource === 'physics'
                    ? 'border-v-primary bg-v-primary/15 text-v-primary'
                    : 'border-v-line bg-v-card text-v-muted-b hover:border-v-line-2'
                }`}
              >
                <div className="text-xs font-bold">{t('Physics Model')}</div>
                <div className="text-[10px] opacity-75 mt-0.5">{t('Calculated from Power & Aerodynamics')}</div>
              </button>

              <button
                type="button"
                onClick={() => setFormData({ ...formData, speedSource: 'trainer' })}
                className={`p-2.5 rounded-2xl border text-left transition-all ${
                  formData.speedSource === 'trainer'
                    ? 'border-v-primary bg-v-primary/15 text-v-primary'
                    : 'border-v-line bg-v-card text-v-muted-b hover:border-v-line-2'
                }`}
              >
                <div className="text-xs font-bold">{t('Trainer Hardware')}</div>
                <div className="text-[10px] opacity-75 mt-0.5">{t('Reported by Flywheel Sensor')}</div>
              </button>
            </div>
          </div>

          {/* CARTO Basemap Key */}
          <div className="p-3.5 rounded-2xl bg-v-raised border border-v-line">
            <div className="flex items-center gap-2 mb-1">
              <Compass className="w-4 h-4 text-v-primary" />
              <label className="block text-xs font-bold uppercase tracking-wider text-v-muted-b">
                {t('CARTO API Key')}
              </label>
            </div>
            <input
              type="text"
              placeholder={t('Enter your Carto API key')}
              value={formData.cartoApiKey || ''}
              onChange={(e) => setFormData({ ...formData, cartoApiKey: e.target.value.trim() })}
              className="w-full bg-v-panel-3 border border-v-line rounded-xl px-3 py-2 text-white font-mono text-xs focus:outline-none focus:border-v-primary"
            />
            <p className="text-[11px] text-slate-400 mt-1">
              {t('Optional, for CARTO basemaps. You can also set it in the file')} <code className="text-v-primary">{t('.env')}</code> {t('as')} <code className="text-v-primary">{t('VITE_CARTO_KEY')}</code>.
            </p>
          </div>

          {/* Sound toggle */}
          <div className="p-3.5 rounded-2xl bg-v-raised border border-v-line flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Volume2 className="w-5 h-5 text-v-muted-b" />
              <div>
                <span className="text-sm font-semibold text-white">{t('Audio Countdown Cues')}</span>
                <p className="text-xs text-v-muted-b">{t('Beeps at 3, 2, 1s interval transitions')}</p>
              </div>
            </div>
            <input
              type="checkbox"
              checked={formData.soundAlerts}
              onChange={(e) => setFormData({ ...formData, soundAlerts: e.target.checked })}
              className="w-5 h-5 accent-v-primary rounded cursor-pointer"
            />
          </div>

          {/* Save Button */}
          <div className="pt-2">
            <button
              type="submit"
              className="w-full py-3.5 rounded-full bg-v-primary hover:bg-v-primary-2 text-v-primary-deep font-bold text-sm shadow-lg shadow-v-primary/20 transition-all flex items-center justify-center gap-2"
            >
              <Save className="w-4 h-4" />
              {t('Save Configuration')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
