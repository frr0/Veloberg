import React, { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { X, Bluetooth, Zap, Activity, Heart, RefreshCw, CheckCircle2, AlertTriangle } from 'lucide-react';
import { BluetoothDevicesState } from '../types';

import { t } from '../i18n';
interface BluetoothModalProps {
  isOpen: boolean;
  onClose: () => void;
  devicesState: BluetoothDevicesState;
  onConnectTrainer: () => Promise<void>;
  onDisconnectTrainer: () => void;
  onConnectCadence: () => Promise<void>;
  onDisconnectCadence: () => void;
  onConnectHeartRate: () => Promise<void>;
  onDisconnectHeartRate: () => void;
  onToggleSimulation?: () => void;
}

export const BluetoothModal: React.FC<BluetoothModalProps> = ({
  isOpen,
  onClose,
  devicesState,
  onConnectTrainer,
  onDisconnectTrainer,
  onConnectCadence,
  onDisconnectCadence,
  onConnectHeartRate,
  onDisconnectHeartRate,
}) => {
  const [loadingDevice, setLoadingDevice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!isOpen) return null;

  const isBluetoothSupported =
    (typeof navigator !== 'undefined' && 'bluetooth' in navigator) || Capacitor.isNativePlatform();

  const handleConnect = async (type: 'trainer' | 'cadence' | 'heartRate') => {
    setLoadingDevice(type);
    setErrorMessage(null);
    try {
      if (type === 'trainer') await onConnectTrainer();
      if (type === 'cadence') await onConnectCadence();
      if (type === 'heartRate') await onConnectHeartRate();
    } catch (err: any) {
      if (err.name !== 'NotFoundError') {
        setErrorMessage(err.message || t('Bluetooth connection failed'));
      }
    } finally {
      setLoadingDevice(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center inset-safe bg-black/80 backdrop-blur-sm animate-in fade-in">
      <div className="w-full max-w-xl rounded-3xl bg-v-card border border-v-line shadow-2xl p-6 overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-v-line">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-v-primary/15 text-v-primary border border-v-primary/30">
              <Bluetooth className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-white">{t('Bluetooth Sensors')}</h2>
              <p className="text-xs text-v-muted-b">
                {t('Pair your Smart Trainer (FTMS), Cadence, and Heart Rate monitor')}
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

        {/* Compatibility warning if not supported */}
        {!isBluetoothSupported && (
          <div className="my-4 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <strong>{t('Web Bluetooth not supported in this browser.')}</strong>
              <p className="mt-0.5 text-amber-200/80">
                {t('Please open this webapp in Google Chrome, Microsoft Edge, Brave, or Chromium.')}
              </p>
            </div>
          </div>
        )}

        {errorMessage && (
          <div className="my-3 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
            {errorMessage}
          </div>
        )}

        {/* Device Cards */}
        <div className="space-y-3.5 my-4 overflow-y-auto pr-1">
          {/* 1. Smart Trainer */}
          <div className="p-4 rounded-2xl bg-v-raised border border-v-line flex items-center justify-between">
            <div className="flex items-center gap-3.5">
              <div className="p-3 rounded-2xl bg-amber-500/15 text-amber-400 border border-amber-500/25">
                <Zap className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-white">{t('Smart Trainer')}</span>
                  {devicesState.trainer.connected && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-v-green bg-v-green/15 px-2.5 py-0.5 rounded-full border border-v-green/30">
                      <CheckCircle2 className="w-3 h-3" /> {t('Connected')}
                    </span>
                  )}
                </div>
                <p className="text-xs text-v-muted-b mt-0.5">
                  {devicesState.trainer.name || t('FTMS / Cycling Power (Power + ERG Mode)')}
                </p>
              </div>
            </div>

            <div>
              {devicesState.trainer.connected ? (
                <button
                  onClick={onDisconnectTrainer}
                  className="px-4 py-2 rounded-full text-xs font-bold text-v-muted-b hover:text-rose-400 hover:bg-rose-500/10 border border-v-line transition-all"
                >
                  {t('Disconnect')}
                </button>
              ) : (
                <button
                  onClick={() => handleConnect('trainer')}
                  disabled={loadingDevice === 'trainer' || !isBluetoothSupported}
                  className="px-5 py-2.5 rounded-full text-xs font-bold bg-v-primary hover:bg-v-primary-2 text-v-primary-deep shadow-md shadow-v-primary/20 disabled:opacity-50 transition-all flex items-center gap-2"
                >
                  {loadingDevice === 'trainer' && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  {t('Connect')}
                </button>
              )}
            </div>
          </div>

          {/* 2. Cadence Sensor */}
          <div className="p-4 rounded-2xl bg-v-raised border border-v-line flex items-center justify-between">
            <div className="flex items-center gap-3.5">
              <div className="p-3 rounded-2xl bg-v-primary/15 text-v-primary border border-v-primary/25">
                <Activity className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-white">{t('Cadence Sensor')}</span>
                  {devicesState.cadence.connected && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-v-green bg-v-green/15 px-2.5 py-0.5 rounded-full border border-v-green/30">
                      <CheckCircle2 className="w-3 h-3" /> {t('Connected')}
                    </span>
                  )}
                </div>
                <p className="text-xs text-v-muted-b mt-0.5">
                  {devicesState.cadence.name || t('Bluetooth CSC Crank Sensor')}
                </p>
              </div>
            </div>

            <div>
              {devicesState.cadence.connected ? (
                <button
                  onClick={onDisconnectCadence}
                  className="px-4 py-2 rounded-full text-xs font-bold text-v-muted-b hover:text-rose-400 hover:bg-rose-500/10 border border-v-line transition-all"
                >
                  {t('Disconnect')}
                </button>
              ) : (
                <button
                  onClick={() => handleConnect('cadence')}
                  disabled={loadingDevice === 'cadence' || !isBluetoothSupported}
                  className="px-5 py-2.5 rounded-full text-xs font-bold bg-v-primary hover:bg-v-primary-2 text-v-primary-deep shadow-md shadow-v-primary/20 disabled:opacity-50 transition-all flex items-center gap-2"
                >
                  {loadingDevice === 'cadence' && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  {t('Connect')}
                </button>
              )}
            </div>
          </div>

          {/* 3. Heart Rate Sensor */}
          <div className="p-4 rounded-2xl bg-v-raised border border-v-line flex items-center justify-between">
            <div className="flex items-center gap-3.5">
              <div className="p-3 rounded-2xl bg-rose-500/15 text-rose-400 border border-rose-500/25">
                <Heart className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-white">{t('Heart Rate Sensor')}</span>
                  {devicesState.heartRate.connected && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-v-green bg-v-green/15 px-2.5 py-0.5 rounded-full border border-v-green/30">
                      <CheckCircle2 className="w-3 h-3" /> {t('Connected')}
                    </span>
                  )}
                </div>
                <p className="text-xs text-v-muted-b mt-0.5">
                  {devicesState.heartRate.name || t('Bluetooth Chest Strap / Armband')}
                </p>
              </div>
            </div>

            <div>
              {devicesState.heartRate.connected ? (
                <button
                  onClick={onDisconnectHeartRate}
                  className="px-4 py-2 rounded-full text-xs font-bold text-v-muted-b hover:text-rose-400 hover:bg-rose-500/10 border border-v-line transition-all"
                >
                  {t('Disconnect')}
                </button>
              ) : (
                <button
                  onClick={() => handleConnect('heartRate')}
                  disabled={loadingDevice === 'heartRate' || !isBluetoothSupported}
                  className="px-5 py-2.5 rounded-full text-xs font-bold bg-v-primary hover:bg-v-primary-2 text-v-primary-deep shadow-md shadow-v-primary/20 disabled:opacity-50 transition-all flex items-center gap-2"
                >
                  {loadingDevice === 'heartRate' && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  {t('Connect')}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
