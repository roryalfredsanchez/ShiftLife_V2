import React, { useMemo, useState } from 'react';
import {
  Activity,
  BatteryCharging,
  Calendar,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Coffee,
  Dumbbell,
  Flame,
  Info,
  Lock,
  Moon,
  Plus,
  Sparkles,
  Sun,
  Trash2,
  Wind,
  Zap,
} from 'lucide-react';
import type {
  DayOverride,
  ExerciseActivityType,
  ExerciseIntensity,
  ExercisePlan,
  ManualShift,
  PartnerShift,
  RotaConfig,
  RotaPattern,
  ShiftType,
  SleepLog,
  SleepType,
  WellbeingCheckin,
  WellbeingMood,
} from '../types';
import {
  createExercisePlan,
  createSleepLog,
  createWellbeingCheckin,
  deleteExercisePlan,
  deleteSleepLog,
  deleteWellbeingCheckin,
  toggleExercisePlanCompleted,
} from '../services/firestoreService';
import { DEFAULT_TIME_ZONE, getIsoDateInTimeZone } from '../utils/rotaEngine';
import {
  buildCautiousRecoveryIdeas,
  calculateSleepDurationHours,
  classifyShiftBucketForDate,
  computeSleepTrendsByShiftType,
  SLEEP_BUCKET_META,
  suggestExerciseWindowsAroundShifts,
  WELLBEING_SAFETY_DISCLAIMER,
  type SuggestedExerciseSlot,
  type WellbeingScheduleInput,
} from '../utils/wellbeingEngine';

interface WellbeingViewProps {
  uid: string;
  homeTimeZone: string;
  sleepLogs: SleepLog[];
  wellbeingCheckins: WellbeingCheckin[];
  exercisePlans: ExercisePlan[];
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  shiftTypes: ShiftType[];
  dayOverrides: Record<string, DayOverride>;
  manualShifts: ManualShift[];
  partnerShifts: PartnerShift[];
  initialFocus?: 'sleep' | 'checkin' | 'exercise';
  onToast: (message: string) => void;
}

const SLEEP_PRESETS = [
  { label: '5h', hours: 5, bedtime: '01:00', wakeTime: '06:00' },
  { label: '6h', hours: 6, bedtime: '00:00', wakeTime: '06:00' },
  { label: '7h', hours: 7, bedtime: '23:30', wakeTime: '06:30' },
  { label: '7.5h', hours: 7.5, bedtime: '23:00', wakeTime: '06:30' },
  { label: '8h', hours: 8, bedtime: '22:30', wakeTime: '06:30' },
  { label: '9h', hours: 9, bedtime: '22:00', wakeTime: '07:00' },
];

const SLEEP_TYPE_OPTIONS: Array<{ value: SleepType; label: string; defaultBed: string; defaultWake: string }> = [
  { value: 'night', label: 'Night sleep', defaultBed: '23:00', defaultWake: '06:30' },
  { value: 'day_recovery', label: 'Post-night sleep', defaultBed: '08:00', defaultWake: '14:00' },
  { value: 'nap', label: 'Nap', defaultBed: '14:00', defaultWake: '15:00' },
];

const MOOD_OPTIONS: Array<{ value: WellbeingMood; label: string }> = [
  { value: 'great', label: 'Great' },
  { value: 'steady', label: 'Steady' },
  { value: 'stretched', label: 'Stretched' },
  { value: 'drained', label: 'Drained' },
];

const ACTIVITY_OPTIONS: Array<{ value: ExerciseActivityType; label: string }> = [
  { value: 'walk', label: 'Walk' },
  { value: 'run', label: 'Run' },
  { value: 'gym', label: 'Gym' },
  { value: 'yoga', label: 'Mobility / Yoga' },
  { value: 'cycle', label: 'Cycle' },
  { value: 'swim', label: 'Swim' },
  { value: 'home', label: 'Home workout' },
  { value: 'other', label: 'Other' },
];

const INTENSITY_OPTIONS: Array<{ value: ExerciseIntensity; label: string }> = [
  { value: 'gentle', label: 'Gentle' },
  { value: 'moderate', label: 'Moderate' },
  { value: 'strong', label: 'Strong' },
];

function formatShortDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export const WellbeingView: React.FC<WellbeingViewProps> = ({
  uid,
  homeTimeZone,
  sleepLogs,
  wellbeingCheckins,
  exercisePlans,
  rotaConfig,
  rotaPatterns,
  shiftTypes,
  dayOverrides,
  manualShifts,
  partnerShifts,
  onToast,
}) => {
  const tz = homeTimeZone || DEFAULT_TIME_ZONE;
  const todayIso = useMemo(() => getIsoDateInTimeZone(Date.now(), tz), [tz]);

  // Quick 10-second sleep form
  const [sleepDate, setSleepDate] = useState(todayIso);
  const [sleepType, setSleepType] = useState<SleepType>('night');
  const [sleepHours, setSleepHours] = useState<number>(7.5);
  const [sleepBedtime, setSleepBedtime] = useState('23:00');
  const [sleepWakeTime, setSleepWakeTime] = useState('06:30');
  const [sleepQuality, setSleepQuality] = useState<number>(4);
  const [sleepNotes, setSleepNotes] = useState('');
  const [showExactTimes, setShowExactTimes] = useState(false);
  const [savingSleep, setSavingSleep] = useState(false);

  // Energy & fatigue check-in form
  const [checkinDate, setCheckinDate] = useState(todayIso);
  const [energyLevel, setEnergyLevel] = useState<number>(3);
  const [fatigueLevel, setFatigueLevel] = useState<number>(2);
  const [mood, setMood] = useState<WellbeingMood>('steady');
  const [caffeineCutoffOk, setCaffeineCutoffOk] = useState<boolean>(true);
  const [checkinNotes, setCheckinNotes] = useState('');
  const [savingCheckin, setSavingCheckin] = useState(false);

  // Custom exercise plan form
  const [showCustomExercise, setShowCustomExercise] = useState(false);
  const [exDate, setExDate] = useState(todayIso);
  const [exTitle, setExTitle] = useState('');
  const [exType, setExType] = useState<ExerciseActivityType>('walk');
  const [exStartTime, setExStartTime] = useState('10:00');
  const [exDuration, setExDuration] = useState(30);
  const [exIntensity, setExIntensity] = useState<ExerciseIntensity>('moderate');
  const [exNotes, setExNotes] = useState('');
  const [savingExercise, setSavingExercise] = useState(false);
  const [addingSlotId, setAddingSlotId] = useState<string | null>(null);

  const scheduleInput = useMemo<WellbeingScheduleInput>(
    () => ({
      rotaConfig,
      rotaPatterns,
      shiftTypes,
      dayOverrides,
      manualShifts,
      partnerShifts,
    }),
    [rotaConfig, rotaPatterns, shiftTypes, dayOverrides, manualShifts, partnerShifts]
  );

  const sortedSleepLogs = useMemo(
    () => [...sleepLogs].sort((a, b) => b.date.localeCompare(a.date)),
    [sleepLogs]
  );

  const sortedCheckins = useMemo(
    () => [...wellbeingCheckins].sort((a, b) => b.date.localeCompare(a.date)),
    [wellbeingCheckins]
  );

  const sortedExercisePlans = useMemo(
    () =>
      [...exercisePlans].sort((a, b) => {
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        return (a.startTime || '').localeCompare(b.startTime || '');
      }),
    [exercisePlans]
  );

  const sleepTrends = useMemo(
    () => computeSleepTrendsByShiftType(sortedSleepLogs, scheduleInput, tz),
    [sortedSleepLogs, scheduleInput, tz]
  );

  const suggestedSlots = useMemo(
    () => suggestExerciseWindowsAroundShifts(Date.now(), tz, scheduleInput, 7),
    [tz, scheduleInput]
  );

  const todayBucket = useMemo(
    () => classifyShiftBucketForDate(todayIso, scheduleInput, tz).bucket,
    [todayIso, scheduleInput, tz]
  );

  const recoveryIdeas = useMemo(
    () =>
      buildCautiousRecoveryIdeas({
        recentSleepLogs: sortedSleepLogs,
        recentCheckins: sortedCheckins,
        upcomingShiftBucket: todayBucket,
      }),
    [sortedSleepLogs, sortedCheckins, todayBucket]
  );

  const avg7dSleep = useMemo(() => {
    const recent = sortedSleepLogs.slice(0, 7);
    if (recent.length === 0) return null;
    const sum = recent.reduce((acc, s) => acc + s.durationHours, 0);
    return Math.round((sum / recent.length) * 10) / 10;
  }, [sortedSleepLogs]);

  const latestCheckin = sortedCheckins[0] ?? null;

  const upcomingWorkouts = useMemo(
    () => sortedExercisePlans.filter((p) => p.date >= todayIso),
    [sortedExercisePlans, todayIso]
  );

  const handleSelectSleepPreset = (preset: (typeof SLEEP_PRESETS)[number]) => {
    setSleepHours(preset.hours);
    if (sleepType === 'day_recovery') {
      setSleepBedtime('08:00');
      const endH = Math.min(22, Math.floor(8 + preset.hours));
      const endM = Math.round((preset.hours % 1) * 60);
      setSleepWakeTime(`${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`);
    } else if (sleepType === 'nap') {
      setSleepBedtime('14:00');
      setSleepWakeTime('15:00');
    } else {
      setSleepBedtime(preset.bedtime);
      setSleepWakeTime(preset.wakeTime);
    }
  };

  const handleSelectSleepType = (nextType: SleepType) => {
    setSleepType(nextType);
    const opt = SLEEP_TYPE_OPTIONS.find((o) => o.value === nextType);
    if (opt) {
      setSleepBedtime(opt.defaultBed);
      setSleepWakeTime(opt.defaultWake);
      setSleepHours(calculateSleepDurationHours(opt.defaultBed, opt.defaultWake, sleepDate, tz));
    }
  };

  const handleExactTimeChange = (nextBed: string, nextWake: string) => {
    setSleepBedtime(nextBed);
    setSleepWakeTime(nextWake);
    if (nextBed && nextWake) {
      setSleepHours(calculateSleepDurationHours(nextBed, nextWake, sleepDate, tz));
    }
  };

  const handleSaveSleep = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSleep(true);
    try {
      await createSleepLog(uid, {
        date: sleepDate,
        bedtime: sleepBedtime || '23:00',
        wakeTime: sleepWakeTime || '06:30',
        durationHours: sleepHours,
        quality: sleepQuality,
        sleepType,
        notes: sleepNotes.trim(),
      });
      setSleepNotes('');
      onToast(`Saved ${sleepHours}h sleep log (private).`);
    } catch {
      onToast('Could not save sleep log.');
    } finally {
      setSavingSleep(false);
    }
  };

  const handleSaveCheckin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCheckin(true);
    try {
      await createWellbeingCheckin(uid, {
        date: checkinDate,
        energyLevel,
        fatigueLevel,
        mood,
        caffeineCutoffOk,
        notes: checkinNotes.trim(),
      });
      setCheckinNotes('');
      onToast('Energy and fatigue check-in saved (private).');
    } catch {
      onToast('Could not save check-in.');
    } finally {
      setSavingCheckin(false);
    }
  };

  const handleQuickPlanSuggestedSlot = async (slot: SuggestedExerciseSlot) => {
    setAddingSlotId(slot.id);
    try {
      await createExercisePlan(uid, {
        date: slot.date,
        title: slot.title,
        activityType: slot.activityType,
        startTime: slot.startTime,
        durationMinutes: slot.durationMinutes,
        intensity: slot.intensity,
        shiftContext: slot.shiftContext,
        notes: slot.reason,
      });
      onToast(`Planned "${slot.title}" for ${formatShortDate(slot.date)}.`);
    } catch {
      onToast('Could not save exercise plan.');
    } finally {
      setAddingSlotId(null);
    }
  };

  const handleSaveCustomExercise = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingExercise(true);
    try {
      const bucketInfo = classifyShiftBucketForDate(exDate, scheduleInput, tz);
      await createExercisePlan(uid, {
        date: exDate,
        title: exTitle.trim() || ACTIVITY_OPTIONS.find((a) => a.value === exType)?.label || 'Workout',
        activityType: exType,
        startTime: exStartTime,
        durationMinutes: exDuration,
        intensity: exIntensity,
        shiftContext: bucketInfo.bucket === 'off' ? 'Day off' : `Around ${bucketInfo.label}`,
        notes: exNotes.trim(),
      });
      setExTitle('');
      setExNotes('');
      setShowCustomExercise(false);
      onToast('Exercise session added to your private plan.');
    } catch {
      onToast('Could not save exercise plan.');
    } finally {
      setSavingExercise(false);
    }
  };

  const handleToggleExercise = async (plan: ExercisePlan) => {
    try {
      await toggleExercisePlanCompleted(uid, plan.id, !plan.completed);
    } catch {
      onToast('Could not update exercise session.');
    }
  };

  const handleDeleteExercise = async (id: string) => {
    try {
      await deleteExercisePlan(uid, id);
      onToast('Exercise session removed.');
    } catch {
      onToast('Could not delete exercise session.');
    }
  };

  const plannedDatesSet = useMemo(
    () => new Set(exercisePlans.map((p) => `${p.date}|${p.title}`)),
    [exercisePlans]
  );

  return (
    <div className="space-y-6 pb-8">
      {/* Header + Private Wellbeing Overview Strip */}
      <section className="hero-aurora-indigo rounded-3xl border border-indigo-200/70 bg-white/95 p-5 shadow-sm dark:border-indigo-400/20 dark:bg-[#0F1A2E]/95 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-3xl">
              My wellbeing
            </h1>
            <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-600 dark:text-slate-300">
              <Lock className="h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
              <span>Private to you only — never shared with a partner.</span>
            </p>
          </div>
        </div>

        {/* 3 Clean Live Stat Columns */}
        <div className="mt-5 grid grid-cols-3 gap-3">
          <div className="rounded-2xl bg-slate-100/80 p-3.5 dark:bg-[#081020]/70">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">7-day sleep avg</p>
            <p className="font-display mt-1 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
              {avg7dSleep !== null ? `${avg7dSleep}h` : '—'}
            </p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {sortedSleepLogs.length} logged
            </p>
          </div>
          <div className="rounded-2xl bg-slate-100/80 p-3.5 dark:bg-[#081020]/70">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Latest energy</p>
            <p className="font-display mt-1 text-2xl font-bold tabular-nums text-teal-600 dark:text-teal-300">
              {latestCheckin ? `${latestCheckin.energyLevel}/5` : '—'}
            </p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {latestCheckin ? `Fatigue ${latestCheckin.fatigueLevel}/5` : 'No check-in yet'}
            </p>
          </div>
          <div className="rounded-2xl bg-slate-100/80 p-3.5 dark:bg-[#081020]/70">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Planned sessions</p>
            <p className="font-display mt-1 text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
              {upcomingWorkouts.filter((w) => !w.completed).length}
            </p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {upcomingWorkouts.filter((w) => w.completed).length} completed
            </p>
          </div>
        </div>
      </section>

      {/* Main 2-column grid on desktop: Quick Sleep + Energy/Fatigue */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* 1. Under-10-Second Quick Sleep Logger */}
        <section className="rounded-3xl border border-slate-200/80 bg-white/95 p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1A2E]/95 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
                <Moon className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Quick sleep log
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Tap duration and quality — saved in seconds
                </p>
              </div>
            </div>
            <input
              type="date"
              value={sleepDate}
              onChange={(e) => setSleepDate(e.target.value)}
              aria-label="Sleep date"
              className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium tabular-nums text-slate-800 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#081020] dark:text-slate-100"
            />
          </div>

          <form onSubmit={handleSaveSleep} className="mt-4 space-y-4">
            {/* Sleep Type Selector */}
            <div className="grid grid-cols-3 gap-2">
              {SLEEP_TYPE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleSelectSleepType(opt.value)}
                  className={`tap-press min-h-[44px] rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${
                    sleepType === opt.value
                      ? 'border-indigo-500 bg-indigo-500 text-white shadow-sm'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-400/60 dark:border-slate-700 dark:bg-[#081020] dark:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* 1-Tap Duration Presets */}
            <div>
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-600 dark:text-slate-300">How long did you sleep?</span>
                <span className="font-display text-base font-bold tabular-nums text-indigo-600 dark:text-indigo-300">
                  {sleepHours}h
                </span>
              </div>
              <div className="grid grid-cols-6 gap-1.5">
                {SLEEP_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => handleSelectSleepPreset(p)}
                    className={`tap-press min-h-[44px] rounded-xl text-xs font-semibold tabular-nums transition ${
                      Math.abs(sleepHours - p.hours) < 0.15
                        ? 'bg-amber-500 text-slate-950 shadow-sm shadow-amber-500/20'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-[#172540] dark:text-slate-200 dark:hover:bg-[#1E3052]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 1-Tap Quality Selector (1-5) */}
            <div>
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-600 dark:text-slate-300">Sleep quality</span>
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {sleepQuality === 1
                    ? 'Rough'
                    : sleepQuality === 2
                      ? 'Broken'
                      : sleepQuality === 3
                        ? 'Okay'
                        : sleepQuality === 4
                          ? 'Good'
                          : 'Deep & restful'}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-2">
                {[1, 2, 3, 4, 5].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setSleepQuality(q)}
                    className={`tap-press min-h-[44px] rounded-xl text-sm font-bold tabular-nums transition ${
                      sleepQuality === q
                        ? 'bg-teal-500 text-slate-950 shadow-sm'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-[#172540] dark:text-slate-200'
                    }`}
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>

            {/* Optional Exact Bedtime/Wake & Private Note */}
            <div>
              <button
                type="button"
                onClick={() => setShowExactTimes((v) => !v)}
                className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-300"
              >
                {showExactTimes ? 'Hide exact times & note' : '+ Exact bedtime / wake or private note'}
              </button>
              {showExactTimes && (
                <div className="mt-3 space-y-3 rounded-2xl bg-slate-50 p-3.5 dark:bg-[#081020]">
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">Bedtime</span>
                      <input
                        type="time"
                        value={sleepBedtime}
                        onChange={(e) => handleExactTimeChange(e.target.value, sleepWakeTime)}
                        className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm tabular-nums text-slate-900 dark:border-slate-700 dark:bg-[#101C32] dark:text-white"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">Wake time</span>
                      <input
                        type="time"
                        value={sleepWakeTime}
                        onChange={(e) => handleExactTimeChange(sleepBedtime, e.target.value)}
                        className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm tabular-nums text-slate-900 dark:border-slate-700 dark:bg-[#101C32] dark:text-white"
                      />
                    </label>
                  </div>
                  <input
                    type="text"
                    value={sleepNotes}
                    onChange={(e) => setSleepNotes(e.target.value)}
                    maxLength={200}
                    placeholder="Private note (e.g. woke early, noisy street)…"
                    className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-[#101C32] dark:text-white"
                  />
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={savingSleep}
              className="tap-press flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-slate-950 shadow-md shadow-amber-500/20 hover:bg-amber-400 disabled:opacity-50"
            >
              <Check className="h-4 w-4" />
              <span>{savingSleep ? 'Saving…' : `Save ${sleepHours}h sleep`}</span>
            </button>
          </form>

          {/* Recent Sleep Logs */}
          {sortedSleepLogs.length > 0 && (
            <div className="mt-5 border-t border-slate-200/70 pt-4 dark:border-slate-800">
              <p className="mb-2.5 text-xs font-medium text-slate-500 dark:text-slate-400">Recent sleep entries</p>
              <div className="space-y-2">
                {sortedSleepLogs.slice(0, 4).map((log) => (
                  <div
                    key={log.id}
                    className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-[#081020]/70"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {log.durationHours}h ·{' '}
                        <span className="font-normal text-slate-600 dark:text-slate-300">
                          {log.sleepType === 'day_recovery'
                            ? 'Post-night'
                            : log.sleepType === 'nap'
                              ? 'Nap'
                              : 'Night'}
                        </span>
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {formatShortDate(log.date)} · Quality {log.quality}/5
                        {log.notes ? ` · ${log.notes}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteSleepLog(uid, log.id)}
                      aria-label="Delete sleep log"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* 2. Energy & Fatigue Ratings */}
        <section className="rounded-3xl border border-slate-200/80 bg-white/95 p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1A2E]/95 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-teal-500/15 text-teal-600 dark:text-teal-300">
                <BatteryCharging className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Energy & fatigue
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Track how your body feels across different shifts
                </p>
              </div>
            </div>
            <input
              type="date"
              value={checkinDate}
              onChange={(e) => setCheckinDate(e.target.value)}
              aria-label="Check-in date"
              className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium tabular-nums text-slate-800 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-[#081020] dark:text-slate-100"
            />
          </div>

          <form onSubmit={handleSaveCheckin} className="mt-4 space-y-4">
            {/* Energy 1-5 */}
            <div>
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300">
                  <Zap className="h-3.5 w-3.5 text-teal-500" />
                  Energy level
                </span>
                <span className="font-display text-sm font-bold tabular-nums text-teal-600 dark:text-teal-300">
                  {energyLevel} / 5
                </span>
              </div>
              <div className="grid grid-cols-5 gap-2">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setEnergyLevel(n)}
                    className={`tap-press min-h-[44px] rounded-xl text-sm font-bold tabular-nums transition ${
                      energyLevel === n
                        ? 'bg-teal-500 text-slate-950 shadow-sm'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-[#172540] dark:text-slate-200'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            {/* Fatigue 1-5 */}
            <div>
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300">
                  <Flame className="h-3.5 w-3.5 text-rose-500" />
                  Fatigue level (1 low · 5 very tired)
                </span>
                <span className="font-display text-sm font-bold tabular-nums text-rose-600 dark:text-rose-300">
                  {fatigueLevel} / 5
                </span>
              </div>
              <div className="grid grid-cols-5 gap-2">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setFatigueLevel(n)}
                    className={`tap-press min-h-[44px] rounded-xl text-sm font-bold tabular-nums transition ${
                      fatigueLevel === n
                        ? 'bg-rose-500 text-white shadow-sm'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-[#172540] dark:text-slate-200'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            {/* Mood & Caffeine */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {MOOD_OPTIONS.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => setMood(m.value)}
                  className={`tap-press min-h-[42px] rounded-xl border text-xs font-semibold transition ${
                    mood === m.value
                      ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-200'
                      : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-[#081020] dark:text-slate-300'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <label className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-xl bg-slate-50 px-3.5 py-2 dark:bg-[#081020]">
              <span className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                <Coffee className="h-4 w-4 text-amber-500" />
                Stopped caffeine early enough before sleep
              </span>
              <input
                type="checkbox"
                checked={caffeineCutoffOk}
                onChange={(e) => setCaffeineCutoffOk(e.target.checked)}
                className="h-5 w-5 accent-teal-500"
              />
            </label>

            <input
              type="text"
              value={checkinNotes}
              onChange={(e) => setCheckinNotes(e.target.value)}
              maxLength={240}
              placeholder="Optional private note…"
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-[#081020] dark:text-white"
            />

            <button
              type="submit"
              disabled={savingCheckin}
              className="tap-press flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-teal-500 dark:text-slate-950 dark:hover:bg-teal-400"
            >
              <Activity className="h-4 w-4" />
              <span>{savingCheckin ? 'Saving…' : 'Save check-in'}</span>
            </button>
          </form>

          {/* 7-day Energy vs Fatigue visual bars */}
          {sortedCheckins.length > 0 && (
            <div className="mt-5 border-t border-slate-200/70 pt-4 dark:border-slate-800">
              <div className="mb-3 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-500 dark:text-slate-400">Recent energy vs fatigue</span>
                <span className="flex items-center gap-3 text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2.5 w-2.5 rounded-sm bg-teal-500" /> Energy
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2.5 w-2.5 rounded-sm bg-rose-400" /> Fatigue
                  </span>
                </span>
              </div>
              <div className="space-y-2">
                {sortedCheckins.slice(0, 5).map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center gap-3 rounded-xl bg-slate-50 px-3 py-2 dark:bg-[#081020]/70"
                  >
                    <span className="w-20 shrink-0 text-xs font-medium tabular-nums text-slate-600 dark:text-slate-300">
                      {formatShortDate(c.date)}
                    </span>
                    <div className="flex-1 space-y-1">
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                        <div
                          className="h-full rounded-full bg-teal-500"
                          style={{ width: `${(c.energyLevel / 5) * 100}%` }}
                        />
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                        <div
                          className="h-full rounded-full bg-rose-400"
                          style={{ width: `${(c.fatigueLevel / 5) * 100}%` }}
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteWellbeingCheckin(uid, c.id)}
                      aria-label="Delete check-in"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* 3. Sleep Trends by Shift Type */}
      <section className="rounded-3xl border border-slate-200/80 bg-white/95 p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1A2E]/95 sm:p-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-300">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Sleep trends by shift type
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Matched automatically against your rota, manual shifts, and trips
            </p>
          </div>
        </div>

        {sleepTrends.length === 0 ? (
          <div className="mt-4 rounded-2xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500 dark:bg-[#081020]/70 dark:text-slate-400">
            Log a couple of sleeps above and your averages by Night, Early, Late, and Days off will appear here.
          </div>
        ) : (
          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {sleepTrends.map((trend) => {
              const meta = SLEEP_BUCKET_META[trend.bucket];
              const pct = Math.min(100, Math.round((trend.avgHours / 10) * 100));
              return (
                <div
                  key={trend.bucket}
                  className="rounded-2xl bg-slate-50 p-4 dark:bg-[#081020]/75"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className={`text-sm font-semibold ${meta.colorClass}`}>{trend.label}</span>
                    <span className="font-display text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                      {trend.avgHours}h
                    </span>
                  </div>
                  <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                    <div
                      className={`h-full rounded-full bg-gradient-to-r ${meta.barGradient}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="mt-2 flex items-center justify-between text-xs tabular-nums text-slate-500 dark:text-slate-400">
                    <span>Avg quality {trend.avgQuality}/5</span>
                    <span>
                      {trend.count} {trend.count === 1 ? 'log' : 'logs'} · {trend.minHours}–{trend.maxHours}h
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Exercise Planning Around Shifts */}
      <section className="rounded-3xl border border-slate-200/80 bg-white/95 p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1A2E]/95 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
              <Dumbbell className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Exercise around your shifts
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Suggested movement windows that respect night shifts and recovery time
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowCustomExercise((v) => !v)}
            className="tap-press flex min-h-[42px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950"
          >
            <Plus className="h-4 w-4" />
            <span>{showCustomExercise ? 'Close form' : 'Custom session'}</span>
          </button>
        </div>

        {/* Custom Exercise Form */}
        {showCustomExercise && (
          <form
            onSubmit={handleSaveCustomExercise}
            className="mt-4 space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-[#081020]"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Session title</span>
                <input
                  type="text"
                  value={exTitle}
                  onChange={(e) => setExTitle(e.target.value)}
                  placeholder="e.g. 30m brisk walk or upper body"
                  maxLength={100}
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-[#101C32] dark:text-white"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Activity</span>
                <select
                  value={exType}
                  onChange={(e) => setExType(e.target.value as ExerciseActivityType)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-[#101C32] dark:text-white"
                >
                  {ACTIVITY_OPTIONS.map((a) => (
                    <option key={a.value} value={a.value}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Date</span>
                <input
                  type="date"
                  value={exDate}
                  onChange={(e) => setExDate(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-sm tabular-nums text-slate-900 dark:border-slate-700 dark:bg-[#101C32] dark:text-white"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Start time</span>
                <input
                  type="time"
                  value={exStartTime}
                  onChange={(e) => setExStartTime(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-sm tabular-nums text-slate-900 dark:border-slate-700 dark:bg-[#101C32] dark:text-white"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Minutes</span>
                <input
                  type="number"
                  min={5}
                  max={240}
                  step={5}
                  value={exDuration}
                  onChange={(e) => setExDuration(Number(e.target.value) || 30)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm tabular-nums text-slate-900 dark:border-slate-700 dark:bg-[#101C32] dark:text-white"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Intensity</span>
                <select
                  value={exIntensity}
                  onChange={(e) => setExIntensity(e.target.value as ExerciseIntensity)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-[#101C32] dark:text-white"
                >
                  {INTENSITY_OPTIONS.map((i) => (
                    <option key={i.value} value={i.value}>
                      {i.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button
              type="submit"
              disabled={savingExercise}
              className="tap-press flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              <Check className="h-4 w-4" />
              <span>{savingExercise ? 'Saving…' : 'Save session'}</span>
            </button>
          </form>
        )}

        {/* Smart Suggested Windows */}
        <div className="mt-4">
          <p className="mb-2.5 text-xs font-medium text-slate-500 dark:text-slate-400">
            Suggested slots for the next 7 days
          </p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {suggestedSlots.slice(0, 4).map((slot) => {
              const alreadyAdded = plannedDatesSet.has(`${slot.date}|${slot.title}`);
              return (
                <div
                  key={slot.id}
                  className="flex items-start justify-between gap-3 rounded-2xl bg-slate-50 p-3.5 dark:bg-[#081020]/75"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-teal-700 dark:text-teal-300">
                      {formatShortDate(slot.date)} · {slot.startTime} · {slot.shiftContext}
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-white">
                      {slot.title} ({slot.durationMinutes}m)
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{slot.reason}</p>
                  </div>
                  <button
                    type="button"
                    disabled={alreadyAdded || addingSlotId === slot.id}
                    onClick={() => handleQuickPlanSuggestedSlot(slot)}
                    className={`tap-press shrink-0 min-h-[40px] rounded-xl px-3 text-xs font-semibold transition ${
                      alreadyAdded
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                    }`}
                  >
                    {alreadyAdded ? 'Planned' : addingSlotId === slot.id ? '…' : 'Plan'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Your Planned Exercise List */}
        {upcomingWorkouts.length > 0 && (
          <div className="mt-5 border-t border-slate-200/70 pt-4 dark:border-slate-800">
            <p className="mb-2.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              Your upcoming sessions
            </p>
            <div className="space-y-2">
              {upcomingWorkouts.map((plan) => (
                <div
                  key={plan.id}
                  className="flex items-center justify-between gap-3 rounded-2xl bg-slate-50 px-3.5 py-3 dark:bg-[#081020]/75"
                >
                  <button
                    type="button"
                    onClick={() => handleToggleExercise(plan)}
                    className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    {plan.completed ? (
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-500" />
                    ) : (
                      <Circle className="h-5 w-5 shrink-0 text-slate-400" />
                    )}
                    <div className="min-w-0">
                      <p
                        className={`truncate text-sm font-semibold ${
                          plan.completed
                            ? 'text-slate-400 line-through'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {plan.title}
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3 w-3" /> {formatShortDate(plan.date)}
                        </span>
                        {plan.startTime && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" /> {plan.startTime}
                          </span>
                        )}
                        <span>{plan.durationMinutes} min · {plan.intensity}</span>
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteExercise(plan.id)}
                    aria-label="Remove planned session"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 5. Cautious General Recovery Ideas + Non-Medical Disclaimer */}
      <section className="rounded-3xl border border-slate-200/80 bg-white/95 p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F1A2E]/95 sm:p-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-600 dark:text-sky-300">
            <Wind className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Gentle recovery ideas
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Everyday shift-life habits — tailored cautiously to your recent logs
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {recoveryIdeas.map((idea) => (
            <div
              key={idea.id}
              className="rounded-2xl bg-slate-50 p-4 dark:bg-[#081020]/75"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                {idea.tag === 'light' ? (
                  <Sun className="h-4 w-4 shrink-0 text-amber-500" />
                ) : idea.tag === 'rest' ? (
                  <Moon className="h-4 w-4 shrink-0 text-indigo-400" />
                ) : (
                  <Sparkles className="h-4 w-4 shrink-0 text-teal-500" />
                )}
                <span>{idea.title}</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {idea.body}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-4 flex items-start gap-2.5 rounded-2xl bg-slate-100/90 px-4 py-3 text-xs leading-relaxed text-slate-600 dark:bg-[#081020] dark:text-slate-300">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />
          <span>{WELLBEING_SAFETY_DISCLAIMER}</span>
        </div>
      </section>
    </div>
  );
};
