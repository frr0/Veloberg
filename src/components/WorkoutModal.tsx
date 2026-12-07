import React, { useMemo, useState } from 'react';
import { X, Upload, CheckCircle2, Dumbbell, Clock, Flame, Zap } from 'lucide-react';
import { ParsedWorkout } from '../types';
import { parseZwoWorkout, SAMPLE_WORKOUTS, WorkoutCategory } from '../services/workout/zwoParser';
import { LIBRARY_WORKOUTS, textOf, workoutToZwo } from '../services/workout/library';
import { MiniWorkoutSparkline } from './WorkoutSparkline';
import { fileAccept } from '../utils/platform';

import { t } from '../i18n';
interface WorkoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentWorkout: ParsedWorkout | null;
  ftp: number;
  onSelectWorkout: (workout: ParsedWorkout | null) => void;
}

const CATEGORIES: Array<'All' | WorkoutCategory> = [
  'All',
  'Recovery',
  'Endurance',
  'Sweet Spot',
  'Threshold',
  'VO2 Max',
  'Sprint',
  'Test',
];

const CATEGORY_BADGE_COLORS: Record<WorkoutCategory, string> = {
  Recovery: 'bg-slate-500/20 text-slate-300 border-slate-500/30',
  Endurance: 'bg-sky-500/20 text-sky-300 border-sky-500/30',
  'Sweet Spot': 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30',
  Threshold: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
  'VO2 Max': 'bg-orange-500/20 text-orange-300 border-orange-500/30',
  Sprint: 'bg-rose-500/20 text-rose-300 border-rose-500/30',
  Test: 'bg-purple-500/20 text-purple-300 border-purple-500/30',
};


export const WorkoutModal: React.FC<WorkoutModalProps> = ({
  isOpen,
  onClose,
  currentWorkout,
  ftp,
  onSelectWorkout,
}) => {
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<'All' | WorkoutCategory>('All');

  // Pre-parse built-in workouts so every card shows live SVG profile, duration, TSS & IF
  const parsedLibrary = useMemo(() => {
    const library = LIBRARY_WORKOUTS.map((w) => ({
      name: w.name,
      category: w.category,
      description: textOf(w.description),
      xml: workoutToZwo(w),
    }));
    return [...SAMPLE_WORKOUTS, ...library].map((sample) => {
      try {
        return { sample, parsed: parseZwoWorkout(sample.xml, ftp) };
      } catch {
        return null;
      }
    }).filter((x): x is { sample: typeof SAMPLE_WORKOUTS[0]; parsed: ParsedWorkout } => x !== null);
  }, [ftp]);

  const filteredLibrary = useMemo(() => {
    if (selectedCategory === 'All') return parsedLibrary;
    return parsedLibrary.filter((item) => item.sample.category === selectedCategory);
  }, [parsedLibrary, selectedCategory]);

  if (!isOpen) return null;

  const handleFileUpload = (file: File) => {
    setError(null);
    if (!file.name.endsWith('.zwo') && !file.name.endsWith('.xml')) {
      setError(t('Upload a valid .zwo or .xml file.'));
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const content = e.target?.result as string;
        const parsed = parseZwoWorkout(content, ftp);
        onSelectWorkout(parsed);
        onClose();
      } catch (err: any) {
        setError(err.message || t('Could not parse the .zwo file'));
      }
    };
    reader.onerror = () => setError(t('Could not read the file'));
    reader.readAsText(file);
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFileUpload(e.dataTransfer.files[0]);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center inset-safe bg-black/80 backdrop-blur-md animate-in fade-in">
      <div className="w-full max-w-4xl rounded-3xl bg-v-panel-3 border border-v-line shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-v-line flex items-center justify-between gap-3 bg-v-panel-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-v-mint/15 text-v-mint border border-v-mint/30 shrink-0">
              <Dumbbell className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg sm:text-xl font-black text-white truncate">
                {t('Workout Library')}
              </h2>
              <p className="text-xs text-slate-400 truncate">
                {t('Pick a structured protocol (scaled to FTP')} {ftp}{t('W) or upload a .zwo file')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {currentWorkout && (
              <button
                onClick={() => {
                  onSelectWorkout(null);
                  onClose();
                }}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 transition-colors"
              >
                {t('Free Ride')}
              </button>
            )}
            <button
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Top Bar: Category Filter Pills + Compact .zwo Upload */}
        <div className="px-5 py-3 border-b border-v-line/70 bg-v-panel-4 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all ${
                  selectedCategory === cat
                    ? 'bg-v-mint text-v-on-mint shadow-sm'
                    : 'bg-v-raised-b text-slate-300 hover:text-white hover:bg-v-raised-2b'
                }`}
              >
                {cat === 'All' ? t('All ({n})', { n: parsedLibrary.length }) : t(cat)}
              </button>
            ))}
          </div>

          <label
            onDragEnter={handleDrag}
            onDragLeave={handleDrag}
            onDragOver={handleDrag}
            onDrop={handleDrop}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer border transition-all shrink-0 ${
              dragActive
                ? 'border-v-mint bg-v-mint/15 text-v-mint'
                : 'border-v-line bg-v-raised-b hover:bg-v-raised-2b text-slate-200'
            }`}
          >
            <Upload className="w-3.5 h-3.5 text-v-mint" />
            <span>{t('Upload .zwo')}</span>
            <input
              type="file"
              accept={fileAccept('.zwo,.xml')}
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files[0]) {
                  handleFileUpload(e.target.files[0]);
                }
              }}
            />
          </label>
        </div>

        {error && (
          <div className="mx-5 mt-3 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
            {error}
          </div>
        )}

        {/* Workout Cards Grid */}
        <div className="overflow-y-auto p-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {filteredLibrary.map(({ sample, parsed }) => {
              const isActive = currentWorkout?.title === parsed.title;
              const mins = Math.round(parsed.totalDurationSeconds / 60);

              return (
                <button
                  key={sample.name}
                  type="button"
                  onClick={() => {
                    onSelectWorkout(parsed);
                    onClose();
                  }}
                  className={`text-left p-4 rounded-2xl border transition-all flex flex-col gap-2.5 group ${
                    isActive
                      ? 'bg-v-mint/10 border-v-mint/60 shadow-lg shadow-v-mint/5'
                      : 'bg-v-panel-5 border-v-raised-2c hover:border-v-mint/50 hover:bg-v-raised'
                  }`}
                >
                  {/* Title + Category */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {isActive && <CheckCircle2 className="w-4 h-4 text-v-mint shrink-0" />}
                        <h3 className="text-sm font-black text-white group-hover:text-v-mint transition-colors truncate">
                          {t(sample.name)}
                        </h3>
                      </div>
                      <p className="text-[11px] text-slate-400 line-clamp-2 mt-0.5 leading-snug">
                        {t(sample.description)}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wide border shrink-0 ${
                        CATEGORY_BADGE_COLORS[sample.category]
                      }`}
                    >
                      {sample.category}
                    </span>
                  </div>

                  {/* Mini SVG Power Profile */}
                  <div className="rounded-xl bg-v-panel-2 border border-white/5 px-2 pt-2 pb-1 overflow-hidden">
                    <MiniWorkoutSparkline workout={parsed} />
                  </div>

                  {/* Stats Footer */}
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-300">
                    <div className="flex items-center gap-3">
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3 text-v-mint" />
                        <strong>{mins}m</strong>
                      </span>
                      <span className="flex items-center gap-1">
                        <Flame className="w-3 h-3 text-amber-400" />
                        {t('TSS')} <strong>{parsed.estimatedTss}</strong>
                      </span>
                      <span className="flex items-center gap-1">
                        <Zap className="w-3 h-3 text-sky-400" />
                        {t('IF')} <strong>{parsed.intensityFactor}</strong>
                      </span>
                    </div>
                    <span className="text-v-mint font-sans font-bold opacity-80 group-hover:opacity-100">
                      {isActive ? t('Active') : t('Load →')}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
