import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Dumbbell,
  Eye,
  Heart,
  HeartPulse,
  ListTodo,
  Loader2,
  Lock,
  Moon,
  Power,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Sun,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  CoupleIdea,
  DayOffAssistantFocus,
  DayOffAssistantResponse,
  DayOffAssistantUsage,
  DayOffSuggestion,
  DayOverride,
  ExerciseActivityType,
  ExerciseIntensity,
  ExercisePlan,
  Goal,
  Habit,
  LifeProject,
  LifeTask,
  ManualShift,
  NavSection,
  OvertimeLog,
  PartnerAvailability,
  PartnerShift,
  Partnership,
  PrivateEvent,
  RotaConfig,
  RotaPattern,
  SavingsGoal,
  SharedEvent,
  SharedSavingsGoal,
  ShiftType,
  SleepLog,
  WellbeingCheckin,
} from '../types';
import {
  fetchDayOffAssistantUsage,
  requestDayOffSuggestions,
} from '../services/dayOffAssistantClient';
import {
  createEventOrReminder,
  createExercisePlan,
  createLifeTask,
  updateAiAssistantPreference,
} from '../services/firestoreService';
import {
  buildDayOffAssistantPayload,
  computeShiftLifeInsights,
} from '../utils/insightsEngine';
import {
  formatMinutesAsHours,
  resolveWallClockToUtcMs,
} from '../utils/rotaEngine';
import { SLEEP_BUCKET_META, WELLBEING_SAFETY_DISCLAIMER } from '../utils/wellbeingEngine';

interface Props {
  uid: string;
  isOnline: boolean;
  aiAssistantEnabled: boolean;
  homeTimeZone: string;
  myAvailability: PartnerAvailability | null;
  shiftTypes: ShiftType[];
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  myPartnerShifts: PartnerShift[];
  overtimeLogs: OvertimeLog[];
  sleepLogs: SleepLog[];
  wellbeingCheckins: WellbeingCheckin[];
  exercisePlans: ExercisePlan[];
  privateEvents: PrivateEvent[];
  sharedEvents: SharedEvent[];
  lifeTasks: LifeTask[];
  habits: Habit[];
  goals: Goal[];
  projects: LifeProject[];
  savingsGoals: SavingsGoal[];
  partnership: Partnership | null;
  partnerDisplayName: string | null;
  partnerAvailability: PartnerAvailability | null;
  partnerShiftTypes: ShiftType[];
  partnerRotaConfig: RotaConfig | null;
  partnerRotaPatterns: RotaPattern[];
  partnerManualShifts: ManualShift[];
  partnerShifts: PartnerShift[];
  partnerSharedEvents: SharedEvent[];
  coupleIdeas: CoupleIdea[];
  sharedSavingsGoals: SharedSavingsGoal[];
  onNavigate: (section: NavSection) => void;
  onInspectDate: (dateIso: string) => void;
}

type InsightsTab = 'overview' | 'assistant';
type HoursPeriod = 'week' | 'month' | 'year';
type ConfirmTarget = 'task' | 'reminder' | 'exercise' | 'shared_date_plan';

function formatShortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

function formatRangeDates(startIso: string, endIso: string): string {
  if (startIso === endIso) return formatShortDate(startIso);
  return `${formatShortDate(startIso)} – ${formatShortDate(endIso)}`;
}

function formatHoursDecimal(minutes: number): string {
  const hrs = Math.round((minutes / 60) * 10) / 10;
  return `${Number.isInteger(hrs) ? hrs : hrs.toFixed(1)}h`;
}

function inferExerciseActivity(title: string): ExerciseActivityType {
  const lower = title.toLowerCase();
  if (/yoga|stretch|mobility|pilates/.test(lower)) return 'yoga';
  if (/run|jog/.test(lower)) return 'run';
  if (/gym|strength|weights|lift/.test(lower)) return 'gym';
  if (/swim|pool/.test(lower)) return 'swim';
  if (/cycle|bike/.test(lower)) return 'cycle';
  if (/walk|stroll|hike/.test(lower)) return 'walk';
  return 'home';
}

function inferExerciseIntensity(title: string, isPostNight: boolean): ExerciseIntensity {
  if (isPostNight) return 'gentle';
  const lower = title.toLowerCase();
  if (/gentle|stretch|light|walk|yoga|mobility|easy|recover/.test(lower)) return 'gentle';
  if (/hiit|intense|hard|heavy|interval/.test(lower)) return 'strong';
  return 'moderate';
}

const CATEGORY_LABELS: Record<DayOffSuggestion['category'], string> = {
  rest: 'Rest & recovery',
  errand: 'Errands & life',
  exercise: 'Movement',
  together: 'Time together',
  personal: 'Personal time',
};

const FOCUS_OPTIONS: Array<{
  id: DayOffAssistantFocus;
  label: string;
  partnerOnly?: boolean;
}> = [
  { id: 'balanced', label: 'Balanced' },
  { id: 'rest_recovery', label: 'Rest & recovery' },
  { id: 'errands_life', label: 'Errands & life' },
  { id: 'together', label: 'Time together', partnerOnly: true },
];

export const InsightsView: React.FC<Props> = ({
  uid,
  isOnline,
  aiAssistantEnabled,
  homeTimeZone,
  myAvailability,
  shiftTypes,
  rotaConfig,
  rotaPatterns,
  dayOverrides,
  manualShifts,
  myPartnerShifts,
  overtimeLogs,
  sleepLogs,
  wellbeingCheckins,
  exercisePlans,
  privateEvents,
  sharedEvents,
  lifeTasks,
  habits,
  goals,
  projects,
  savingsGoals,
  partnership,
  partnerDisplayName,
  partnerAvailability,
  partnerShiftTypes,
  partnerRotaConfig,
  partnerRotaPatterns,
  partnerManualShifts,
  partnerShifts,
  partnerSharedEvents,
  coupleIdeas,
  sharedSavingsGoals,
  onNavigate,
  onInspectDate,
}) => {
  const [activeTab, setActiveTab] = useState<InsightsTab>('overview');
  const [hoursPeriod, setHoursPeriod] = useState<HoursPeriod>('month');

  // Optional Day-Off Assistant local state (strictly OFF by default until user enables)
  const [localAssistantEnabled, setLocalAssistantEnabled] = useState<boolean>(aiAssistantEnabled);
  const [togglingAssistant, setTogglingAssistant] = useState(false);
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [showDataDisclosure, setShowDataDisclosure] = useState(false);

  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [focus, setFocus] = useState<DayOffAssistantFocus>('balanced');
  const [userNote, setUserNote] = useState('');

  const [usage, setUsage] = useState<DayOffAssistantUsage | null>(null);
  const [loadingPlan, setLoadingPlan] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planResult, setPlanResult] = useState<DayOffAssistantResponse | null>(null);
  const [dismissedIds, setDismissedIds] = useState<Record<string, boolean>>({});
  const [confirmedMap, setConfirmedMap] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editedTitles, setEditedTitles] = useState<Record<string, string>>({});

  useEffect(() => {
    setLocalAssistantEnabled(aiAssistantEnabled);
  }, [aiAssistantEnabled]);

  const nowMs = useMemo(() => Date.now(), [
    shiftTypes.length,
    dayOverrides.length,
    manualShifts.length,
    overtimeLogs.length,
    sleepLogs.length,
    lifeTasks.length,
  ]);

  const insights = useMemo(
    () =>
      computeShiftLifeInsights({
        nowMs,
        homeTimeZone,
        myAvailability,
        shiftTypes,
        rotaConfig,
        rotaPatterns,
        dayOverrides,
        manualShifts,
        myPartnerShifts,
        overtimeLogs,
        sleepLogs,
        wellbeingCheckins,
        exercisePlans,
        privateEvents,
        sharedEvents,
        lifeTasks,
        habits,
        goals,
        projects,
        savingsGoals,
        partnership,
        partnerDisplayName,
        partnerAvailability,
        partnerShiftTypes,
        partnerRotaConfig,
        partnerRotaPatterns,
        partnerManualShifts,
        partnerShifts,
        partnerSharedEvents,
        coupleIdeas,
        sharedSavingsGoals,
      }),
    [
      nowMs,
      homeTimeZone,
      myAvailability,
      shiftTypes,
      rotaConfig,
      rotaPatterns,
      dayOverrides,
      manualShifts,
      myPartnerShifts,
      overtimeLogs,
      sleepLogs,
      wellbeingCheckins,
      exercisePlans,
      privateEvents,
      sharedEvents,
      lifeTasks,
      habits,
      goals,
      projects,
      savingsGoals,
      partnership,
      partnerDisplayName,
      partnerAvailability,
      partnerShiftTypes,
      partnerRotaConfig,
      partnerRotaPatterns,
      partnerManualShifts,
      partnerShifts,
      partnerSharedEvents,
      coupleIdeas,
      sharedSavingsGoals,
    ]
  );

  // Default selected days off to the first 1-2 upcoming days off when available
  useEffect(() => {
    const validAvailable = new Set(insights.daysOff.upcomingOffDates.map((d) => d.date));
    setSelectedDates((prev) => {
      const kept = prev.filter((d) => validAvailable.has(d));
      if (kept.length > 0) return kept;
      return insights.daysOff.upcomingOffDates.slice(0, 2).map((d) => d.date);
    });
  }, [insights.daysOff.upcomingOffDates]);

  // Reset focus and purge any cached suggestions immediately if partnership changes (e.g. unlink) or user switches
  const activePairId = partnership?.pairId ?? null;
  useEffect(() => {
    if (!activePairId && focus === 'together') {
      setFocus('balanced');
    }
    setPlanResult(null);
    setPlanError(null);
    setDismissedIds({});
    setConfirmedMap({});
    setEditedTitles({});
  }, [activePairId, uid]);

  // Fetch per-user remaining daily quota ONLY when assistant is explicitly enabled and online
  useEffect(() => {
    if (!localAssistantEnabled || !isOnline) return;
    let active = true;
    fetchDayOffAssistantUsage()
      .then((u) => {
        if (active) setUsage(u);
      })
      .catch(() => {
        // Non-blocking: quota will also be returned on first suggestion request
      });
    return () => {
      active = false;
    };
  }, [localAssistantEnabled, isOnline]);

  const assistantPreview = useMemo(
    () =>
      buildDayOffAssistantPayload({
        insights,
        selectedDates,
        focus,
        userNote,
        lifeTasks,
        goals,
        coupleIdeas,
      }),
    [insights, selectedDates, focus, userNote, lifeTasks, goals, coupleIdeas]
  );

  const handleToggleAssistant = async (nextEnabled: boolean) => {
    if (!isOnline) {
      setToggleError('Reconnect to the internet to update your assistant preference.');
      return;
    }
    setTogglingAssistant(true);
    setToggleError(null);
    try {
      await updateAiAssistantPreference(uid, nextEnabled);
      setLocalAssistantEnabled(nextEnabled);
      if (!nextEnabled) {
        setPlanResult(null);
        setPlanError(null);
        setDismissedIds({});
        setConfirmedMap({});
        setEditedTitles({});
      }
    } catch (err) {
      setToggleError(
        err instanceof Error ? err.message : 'Could not update your assistant setting right now.'
      );
    } finally {
      setTogglingAssistant(false);
    }
  };

  const handleToggleDate = (dateIso: string) => {
    setSelectedDates((prev) => {
      if (prev.includes(dateIso)) {
        return prev.filter((d) => d !== dateIso);
      }
      if (prev.length >= 3) {
        return [...prev.slice(1), dateIso];
      }
      return [...prev, dateIso].sort();
    });
  };

  const handleGenerateSuggestions = async () => {
    if (!localAssistantEnabled) return;
    if (!isOnline) {
      setPlanError('You are offline. Reconnect to generate day-off suggestions.');
      return;
    }
    if (assistantPreview.payload.daysOff.length === 0) {
      setPlanError('Select at least one upcoming day off first.');
      return;
    }

    setLoadingPlan(true);
    setPlanError(null);
    setSaveError(null);
    try {
      const response = await requestDayOffSuggestions(
        assistantPreview.payload,
        localAssistantEnabled
      );
      setPlanResult(response);
      setUsage(response.usage);
      setDismissedIds({});
      setConfirmedMap({});
      setEditedTitles({});
    } catch (err) {
      const e = err as Error & { usage?: DayOffAssistantUsage };
      if (e.usage) setUsage(e.usage);
      setPlanError(e.message || 'Could not generate suggestions right now.');
    } finally {
      setLoadingPlan(false);
    }
  };

  const handleConfirmSuggestion = async (
    suggestion: DayOffSuggestion,
    target: ConfirmTarget
  ) => {
    if (!isOnline) {
      setSaveError('Reconnect to save this item.');
      return;
    }
    setSavingId(suggestion.id);
    setSaveError(null);

    const finalTitle = (editedTitles[suggestion.id] ?? suggestion.title).trim() || suggestion.title;
    const dayMeta = insights.daysOff.upcomingOffDates.find((d) => d.date === suggestion.date);
    const isPostNight = Boolean(dayMeta?.isPostNightRecovery);

    try {
      if (target === 'task') {
        await createLifeTask(uid, {
          title: finalTitle,
          priority: 'medium',
          dueDate: suggestion.date,
          notes: suggestion.reason,
        });
        setConfirmedMap((prev) => ({ ...prev, [suggestion.id]: 'Added to My Life tasks (private)' }));
      } else if (target === 'exercise') {
        await createExercisePlan(uid, {
          date: suggestion.date,
          title: finalTitle,
          activityType: inferExerciseActivity(finalTitle),
          startTime: suggestion.startTime,
          durationMinutes: suggestion.durationMinutes,
          intensity: inferExerciseIntensity(finalTitle, isPostNight),
          shiftContext: isPostNight ? 'After Night shift' : 'Day off',
          notes: suggestion.reason,
        });
        setConfirmedMap((prev) => ({
          ...prev,
          [suggestion.id]: 'Added to Wellbeing movement (private)',
        }));
      } else {
        const isShared = target === 'shared_date_plan' && Boolean(partnership);
        const rawStartMs = resolveWallClockToUtcMs(
          suggestion.date,
          suggestion.startTime || '10:00',
          homeTimeZone
        );
        const startMs = Number.isNaN(rawStartMs)
          ? resolveWallClockToUtcMs(suggestion.date, '10:00', homeTimeZone)
          : rawStartMs;
        const safeDurationMs = Math.max(15, Math.min(360, suggestion.durationMinutes || 45)) * 60_000;
        const computedEndMs =
          suggestion.endTime && suggestion.endTime > suggestion.startTime
            ? resolveWallClockToUtcMs(suggestion.date, suggestion.endTime, homeTimeZone)
            : startMs + safeDurationMs;
        const endMs =
          !Number.isNaN(computedEndMs) && computedEndMs > startMs
            ? computedEndMs
            : startMs + safeDurationMs;

        await createEventOrReminder(uid, {
          title: finalTitle,
          kind: isShared ? 'date_plan' : 'reminder',
          startAt: new Date(startMs).toISOString(),
          endAt: new Date(endMs).toISOString(),
          location: '',
          note: suggestion.reason,
          isShared,
        });
        setConfirmedMap((prev) => ({
          ...prev,
          [suggestion.id]: isShared
            ? `Added to shared plans with ${insights.together.partnerFirstName}`
            : 'Added as private reminder',
        }));
      }
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Could not save that suggestion right now.'
      );
    } finally {
      setSavingId(null);
    }
  };

  const activeHoursSummary =
    hoursPeriod === 'week'
      ? insights.hours.week
      : hoursPeriod === 'year'
        ? insights.hours.year
        : insights.hours.month;
  const activeHoursLabel =
    hoursPeriod === 'week'
      ? insights.hours.weekLabel
      : hoursPeriod === 'year'
        ? insights.hours.yearLabel
        : insights.hours.monthLabel;

  const maxMonthlyMinutes = Math.max(
    60,
    ...insights.hours.monthlyTrend.map((m) => m.workedMinutes)
  );
  const maxOvertimeMinutes = Math.max(
    60,
    ...insights.overtime.monthlyTrend.map((m) => m.overtimeMinutes)
  );
  const visibleSuggestions = (planResult?.suggestions ?? []).filter(
    (s) => !dismissedIds[s.id]
  );

  return (
    <div className="space-y-6 sm:space-y-8">
      {/* Header & Top Segmented Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <Lock className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
            <span>
              Private to you
              {insights.together.isLinked
                ? ` · includes shared time with ${insights.together.partnerFirstName}`
                : ''}
            </span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Insights
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Hours, days off, sleep trends, overtime, time together, and life progress.
          </p>
        </div>

        {/* Clean 2-way segmented control */}
        <div
          role="tablist"
          aria-label="Insights views"
          className="inline-grid grid-cols-2 p-1 rounded-2xl bg-slate-900/[0.06] dark:bg-white/[0.07] border border-slate-900/[0.06] dark:border-white/[0.08] self-start sm:self-auto w-full sm:w-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'overview'}
            onClick={() => setActiveTab('overview')}
            className={`tap-press min-h-[44px] px-4 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition ${
              activeTab === 'overview'
                ? 'bg-white dark:bg-[#132038] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            <span>Insights</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'assistant'}
            onClick={() => setActiveTab('assistant')}
            className={`tap-press min-h-[44px] px-4 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition ${
              activeTab === 'assistant'
                ? 'bg-white dark:bg-[#132038] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Sparkles className="w-4 h-4 text-amber-500" />
            <span>
              Day-off AI · {localAssistantEnabled ? 'On' : 'Off'}
            </span>
          </button>
        </div>
      </div>

      {activeTab === 'overview' ? (
        <div className="space-y-6">
          {/* =============================================================== */}
          {/* TOP SUMMARY STRIP (WORKS 100% WITHOUT AI)                       */}
          {/* =============================================================== */}
          <section
            aria-label="Key insights summary"
            className="grid grid-cols-2 lg:grid-cols-4 gap-3"
          >
            <div className="rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Hours this month
              </p>
              <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {formatMinutesAsHours(insights.hours.month.totalWorkedMinutes)}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {insights.hours.month.shiftCount} shifts · {insights.hours.nightShareMonthPct}% nights
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Days off next 30d
              </p>
              <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-teal-600 dark:text-teal-300">
                {insights.daysOff.upcomingOffDays30}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {insights.daysOff.longestUpcomingRunDays > 0
                  ? `Longest stretch ${insights.daysOff.longestUpcomingRunDays}d`
                  : `${insights.daysOff.monthOffDays} off this month`}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                30-day avg sleep
              </p>
              <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-indigo-600 dark:text-indigo-300">
                {insights.sleep.avgHours30 !== null ? `${insights.sleep.avgHours30}h` : '—'}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {insights.sleep.avgQuality30 !== null
                  ? `Quality ${insights.sleep.avgQuality30}/5 · Private`
                  : 'Log sleep in Wellbeing'}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {insights.together.isLinked ? 'Together next 14d' : 'Overtime this year'}
              </p>
              <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-300">
                {insights.together.isLinked
                  ? formatHoursDecimal(insights.together.togetherMinutes14d)
                  : formatMinutesAsHours(insights.overtime.yearMinutes)}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {insights.together.isLinked
                  ? `${insights.together.bothOffDays30d} mutual off days (30d)`
                  : `${insights.overtime.yearLogCount} overtime logs`}
              </p>
            </div>
          </section>

          {/* =============================================================== */}
          {/* 6 CORE INSIGHTS PANELS (2-COL DESKTOP, 1-COL MOBILE)            */}
          {/* =============================================================== */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* 1. HOURS WORKED */}
            <section className="rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 shadow-sm space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-300 flex items-center justify-center shrink-0">
                    <Clock className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                      Hours worked
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {activeHoursLabel}
                    </p>
                  </div>
                </div>

                <div className="inline-flex rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.06] p-0.5">
                  {(['week', 'month', 'year'] as HoursPeriod[]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setHoursPeriod(p)}
                      className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold capitalize cursor-pointer transition ${
                        hoursPeriod === p
                          ? 'bg-white dark:bg-[#172540] text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] p-3">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total</p>
                  <p className="mt-1 font-display text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                    {formatMinutesAsHours(activeHoursSummary.totalWorkedMinutes)}
                  </p>
                </div>
                <div className="rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] p-3">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Night hrs</p>
                  <p className="mt-1 font-display text-lg font-bold tabular-nums text-indigo-600 dark:text-indigo-300">
                    {formatMinutesAsHours(activeHoursSummary.nightMinutes)}
                  </p>
                </div>
                <div className="rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] p-3">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Working days</p>
                  <p className="mt-1 font-display text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                    {activeHoursSummary.workingDays}
                    <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                      /{activeHoursSummary.dayCount}
                    </span>
                  </p>
                </div>
              </div>

              {/* 6-Month Rolling Hours Chart */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Last 6 months (regular + overtime)</span>
                  <button
                    type="button"
                    onClick={() => onNavigate('hours')}
                    className="font-medium text-amber-600 dark:text-amber-400 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                  >
                    <span>Open Hours</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-6 gap-2 items-end h-32 pt-4">
                  {insights.hours.monthlyTrend.map((m) => {
                    const totalPct = Math.round((m.workedMinutes / maxMonthlyMinutes) * 100);
                    const otPct =
                      m.workedMinutes > 0
                        ? Math.round((m.overtimeMinutes / m.workedMinutes) * 100)
                        : 0;
                    const regPct = 100 - otPct;
                    return (
                      <div key={m.monthKey} className="flex flex-col items-center gap-1.5 h-full justify-end">
                        <span className="text-[11px] font-medium tabular-nums text-slate-600 dark:text-slate-300">
                          {m.workedMinutes > 0 ? `${Math.round(m.workedMinutes / 60)}h` : '0h'}
                        </span>
                        <div className="w-full max-w-[36px] flex-1 flex items-end">
                          <div
                            className="w-full rounded-t-lg overflow-hidden flex flex-col justify-end bg-slate-900/[0.06] dark:bg-white/[0.07]"
                            style={{ height: `${Math.max(m.workedMinutes > 0 ? 12 : 4, totalPct)}%` }}
                          >
                            {otPct > 0 && (
                              <div
                                className="w-full bg-amber-500"
                                style={{ height: `${otPct}%` }}
                              />
                            )}
                            {regPct > 0 && m.workedMinutes > 0 && (
                              <div
                                className="w-full bg-sky-500/85 dark:bg-sky-400/80"
                                style={{ height: `${regPct}%` }}
                              />
                            )}
                          </div>
                        </div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {m.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* 2. DAYS OFF */}
            <section className="rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 shadow-sm space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-2xl bg-teal-500/15 text-teal-600 dark:text-teal-300 flex items-center justify-center shrink-0">
                    <Sun className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                      Days off
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {insights.daysOff.monthOffDays} this month · {insights.daysOff.yearOffDays} this year
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('calendar')}
                  className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                >
                  <span>Calendar</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] p-3.5">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Next 30 days
                  </p>
                  <p className="mt-1 font-display text-2xl font-bold tabular-nums text-teal-600 dark:text-teal-300">
                    {insights.daysOff.upcomingOffDays30}{' '}
                    <span className="text-sm font-medium">days off</span>
                  </p>
                </div>
                <div className="rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] p-3.5">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Longest upcoming stretch
                  </p>
                  <p className="mt-1 font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                    {insights.daysOff.longestUpcomingRunDays > 0
                      ? `${insights.daysOff.longestUpcomingRunDays} days`
                      : '—'}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Next stretches off (tap to inspect)
                </p>
                {insights.daysOff.upcomingRuns.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400 py-2">
                    Add your rota pattern or shifts to see upcoming days off.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.06]">
                    {insights.daysOff.upcomingRuns.map((run) => (
                      <button
                        key={run.startDate}
                        type="button"
                        onClick={() => onInspectDate(run.startDate)}
                        className="tap-press w-full min-h-[48px] py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.04] rounded-xl -mx-2 px-2"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums truncate">
                            {formatRangeDates(run.startDate, run.endDate)}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            {run.isCurrent
                              ? 'Currently off'
                              : run.startsInDays === 1
                                ? 'Starts tomorrow'
                                : `In ${run.startsInDays} days`}
                          </p>
                        </div>
                        <span className="font-display text-base font-bold tabular-nums text-teal-600 dark:text-teal-300 shrink-0">
                          {run.lengthDays}d
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* 3. SLEEP TRENDS (PRIVATE) */}
            <section className="rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 shadow-sm space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-2xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 flex items-center justify-center shrink-0">
                    <Moon className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                      Sleep trends
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Private · never shared with partner
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onNavigate('wellbeing')}
                  className="text-xs font-medium text-indigo-600 dark:text-indigo-300 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                >
                  <span>Wellbeing</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {insights.sleep.totalLogs === 0 ? (
                <div className="rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] p-4 space-y-2.5">
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    No sleep logs yet
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Log a few sleeps in My Wellbeing (under 10 seconds) to compare your rest after day shifts, night shifts, and days off.
                  </p>
                  <button
                    type="button"
                    onClick={() => onNavigate('wellbeing')}
                    className="tap-press min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <HeartPulse className="w-4 h-4" />
                    <span>Log sleep</span>
                  </button>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] p-3">
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        30d avg
                      </p>
                      <p className="mt-1 font-display text-lg font-bold tabular-nums text-indigo-600 dark:text-indigo-300">
                        {insights.sleep.avgHours30 !== null ? `${insights.sleep.avgHours30}h` : '—'}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] p-3">
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Energy
                      </p>
                      <p className="mt-1 font-display text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                        {insights.sleep.avgEnergyRecent !== null
                          ? `${insights.sleep.avgEnergyRecent}/5`
                          : '—'}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] p-3">
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Fatigue
                      </p>
                      <p className="mt-1 font-display text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                        {insights.sleep.avgFatigueRecent !== null
                          ? `${insights.sleep.avgFatigueRecent}/5`
                          : '—'}
                      </p>
                    </div>
                  </div>

                  {/* Last 14 Days Bar Sparkline */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span>Last 14 days</span>
                      <span className="tabular-nums">Scale 0–10h</span>
                    </div>
                    <div className="grid grid-cols-14 gap-1 items-end h-20 pt-2">
                      {insights.sleep.recent14Days.map((pt) => {
                        const pct =
                          pt.durationHours !== null
                            ? Math.min(100, Math.round((pt.durationHours / 10) * 100))
                            : 0;
                        return (
                          <div
                            key={pt.date}
                            title={
                              pt.durationHours !== null
                                ? `${pt.weekday} ${pt.shortLabel}: ${pt.durationHours}h`
                                : `${pt.weekday} ${pt.shortLabel}: Not logged`
                            }
                            className="flex flex-col items-center gap-1 h-full justify-end"
                          >
                            <div className="w-full flex-1 flex items-end">
                              <div
                                className={`w-full rounded-t-sm ${
                                  pt.durationHours === null
                                    ? 'bg-slate-900/[0.06] dark:bg-white/[0.07]'
                                    : pt.shiftBucket === 'night'
                                      ? 'bg-indigo-500'
                                      : pt.shiftBucket === 'off'
                                        ? 'bg-teal-500'
                                        : 'bg-sky-500'
                                }`}
                                style={{ height: `${pt.durationHours === null ? 8 : Math.max(14, pct)}%` }}
                              />
                            </div>
                            <span className="text-[10px] tabular-nums text-slate-400">
                              {pt.shortLabel}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Average by Shift Type */}
                  {insights.sleep.byShiftType.length > 0 && (
                    <div className="space-y-2.5">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Average sleep by shift type
                      </p>
                      {insights.sleep.byShiftType.map((stat) => {
                        const meta = SLEEP_BUCKET_META[stat.bucket];
                        const widthPct = Math.min(100, Math.round((stat.avgHours / 10) * 100));
                        return (
                          <div key={stat.bucket} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-slate-700 dark:text-slate-200">
                                {stat.label}
                              </span>
                              <span className="tabular-nums text-slate-600 dark:text-slate-300">
                                <strong className="font-semibold text-slate-900 dark:text-white">
                                  {stat.avgHours}h
                                </strong>{' '}
                                · {stat.avgQuality}/5 · {stat.count} {stat.count === 1 ? 'log' : 'logs'}
                              </span>
                            </div>
                            <div className="h-2 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] overflow-hidden">
                              <div
                                className={`h-full rounded-full bg-gradient-to-r ${meta.barGradient}`}
                                style={{ width: `${widthPct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                {WELLBEING_SAFETY_DISCLAIMER}
              </p>
            </section>

            {/* 4. OVERTIME */}
            <section className="rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 shadow-sm space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-2xl bg-orange-500/15 text-orange-600 dark:text-orange-300 flex items-center justify-center shrink-0">
                    <TrendingUp className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                      Overtime
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {insights.overtime.overtimeShareMonthPct}% of worked hours this month
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('hours')}
                  className="text-xs font-medium text-amber-600 dark:text-amber-400 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                >
                  <span>Log overtime</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] p-3.5">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    This month
                  </p>
                  <p className="mt-1 font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                    {formatMinutesAsHours(insights.overtime.monthMinutes)}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    Paid {formatHoursDecimal(insights.overtime.monthPaidMinutes)} · TOIL{' '}
                    {formatHoursDecimal(insights.overtime.monthToilMinutes)}
                  </p>
                </div>
                <div className="rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] p-3.5">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    This year
                  </p>
                  <p className="mt-1 font-display text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-300">
                    {formatMinutesAsHours(insights.overtime.yearMinutes)}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    Paid {formatHoursDecimal(insights.overtime.yearPaidMinutes)} · TOIL{' '}
                    {formatHoursDecimal(insights.overtime.yearToilMinutes)}
                  </p>
                </div>
              </div>

              {/* 6-Month Overtime Trend */}
              <div className="space-y-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Last 6 months overtime (paid vs TOIL)
                </p>
                <div className="grid grid-cols-6 gap-2 items-end h-28 pt-3">
                  {insights.overtime.monthlyTrend.map((m) => {
                    const pct = Math.round((m.overtimeMinutes / maxOvertimeMinutes) * 100);
                    const toilPct =
                      m.overtimeMinutes > 0
                        ? Math.round((m.overtimeToilMinutes / m.overtimeMinutes) * 100)
                        : 0;
                    return (
                      <div key={m.monthKey} className="flex flex-col items-center gap-1.5 h-full justify-end">
                        <span className="text-[11px] font-medium tabular-nums text-slate-600 dark:text-slate-300">
                          {m.overtimeMinutes > 0 ? formatHoursDecimal(m.overtimeMinutes) : '0h'}
                        </span>
                        <div className="w-full max-w-[36px] flex-1 flex items-end">
                          <div
                            className="w-full rounded-t-lg overflow-hidden flex flex-col justify-end bg-slate-900/[0.06] dark:bg-white/[0.07]"
                            style={{ height: `${Math.max(m.overtimeMinutes > 0 ? 14 : 4, pct)}%` }}
                          >
                            {toilPct > 0 && (
                              <div className="w-full bg-teal-500" style={{ height: `${toilPct}%` }} />
                            )}
                            {100 - toilPct > 0 && m.overtimeMinutes > 0 && (
                              <div
                                className="w-full bg-amber-500"
                                style={{ height: `${100 - toilPct}%` }}
                              />
                            )}
                          </div>
                        </div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {m.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* 5. TIME TOGETHER */}
            <section className="rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 shadow-sm space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-2xl bg-rose-500/15 text-rose-600 dark:text-rose-300 flex items-center justify-center shrink-0">
                    <Heart className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                      Time together
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {insights.together.isLinked
                        ? `Both home & free with ${insights.together.partnerFirstName}`
                        : 'Optional partner sync'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('together')}
                  className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                >
                  <span>{insights.together.isLinked ? 'Together' : 'Link partner'}</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {!insights.together.isLinked ? (
                <div className="rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] p-4 space-y-2.5">
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    Not linked with a partner
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Link with a partner in Together to see shared free hours, mutual days off, and the best holiday windows in the next 12 months. Your private data always stays private.
                  </p>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] p-3">
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Next 14d
                      </p>
                      <p className="mt-1 font-display text-lg font-bold tabular-nums text-teal-600 dark:text-teal-300">
                        {formatHoursDecimal(insights.together.togetherMinutes14d)}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] p-3">
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Next 30d
                      </p>
                      <p className="mt-1 font-display text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                        {formatHoursDecimal(insights.together.togetherMinutes30d)}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] p-3">
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Both off (30d)
                      </p>
                      <p className="mt-1 font-display text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                        {insights.together.bothOffDays30d}d
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2.5 text-sm">
                    <div className="rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] p-3.5 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          Next time together
                        </p>
                        <p className="mt-0.5 font-semibold text-slate-900 dark:text-white tabular-nums">
                          {insights.together.nextTogether
                            ? `${formatShortDate(insights.together.nextTogether.date)} · ${insights.together.nextTogether.startTimeLabel}–${insights.together.nextTogether.endTimeLabel}`
                            : 'No overlap found in next 30 days'}
                        </p>
                      </div>
                      {insights.together.nextTogether && (
                        <span className="font-display text-sm font-bold text-teal-600 dark:text-teal-300 tabular-nums shrink-0">
                          {formatMinutesAsHours(insights.together.nextTogether.durationMinutes)}
                        </span>
                      )}
                    </div>

                    {insights.together.bestHolidayWindow && (
                      <div className="rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] p-3.5 flex items-center justify-between gap-3">
                        <div>
                          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            Best holiday window (next 12 months)
                          </p>
                          <p className="mt-0.5 font-semibold text-slate-900 dark:text-white tabular-nums">
                            {formatRangeDates(
                              insights.together.bestHolidayWindow.startDate,
                              insights.together.bestHolidayWindow.endDate
                            )}
                          </p>
                        </div>
                        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                          {insights.together.bestHolidayWindow.lengthDays} days
                        </span>
                      </div>
                    )}
                  </div>
                </>
              )}
            </section>

            {/* 6. PROGRESS (TASKS, HABITS, GOALS, PROJECTS, SAVINGS, MOVEMENT) */}
            <section className="rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 shadow-sm space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-2xl bg-violet-500/15 text-violet-600 dark:text-violet-300 flex items-center justify-center shrink-0">
                    <ListTodo className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                      Progress
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {insights.progress.overallPct !== null
                        ? `${insights.progress.overallPct}% average across active trackers`
                        : 'Tasks, habits, goals, projects & savings'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => onNavigate('life')}
                    className="text-violet-600 dark:text-violet-300 hover:underline cursor-pointer"
                  >
                    My Life
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('money')}
                    className="text-emerald-600 dark:text-emerald-300 hover:underline cursor-pointer"
                  >
                    My Money
                  </button>
                </div>
              </div>

              <div className="space-y-3.5">
                {[
                  {
                    label: 'Tasks completed',
                    detail:
                      insights.progress.tasksTotal > 0
                        ? `${insights.progress.tasksCompleted}/${insights.progress.tasksTotal} done`
                        : 'None added yet',
                    pct: insights.progress.tasksPct,
                    barClass: 'bg-violet-500',
                  },
                  {
                    label: 'Weekly habits',
                    detail:
                      insights.progress.habitsCount > 0
                        ? `${insights.progress.habitsWeeklyDone}/${insights.progress.habitsWeeklyTarget} hits · best streak ${insights.progress.bestHabitStreak}`
                        : 'None added yet',
                    pct: insights.progress.habitsPct,
                    barClass: 'bg-teal-500',
                  },
                  {
                    label: 'Personal goals',
                    detail:
                      insights.progress.goalsCount > 0
                        ? `${insights.progress.goalsAvgPct}% avg across ${insights.progress.goalsCount}`
                        : 'None added yet',
                    pct: insights.progress.goalsAvgPct,
                    barClass: 'bg-sky-500',
                  },
                  {
                    label: 'Projects checklists',
                    detail:
                      insights.progress.projectsChecklistTotal > 0
                        ? `${insights.progress.projectsChecklistDone}/${insights.progress.projectsChecklistTotal} steps`
                        : insights.progress.projectsTotal > 0
                          ? `${insights.progress.projectsActive} active`
                          : 'None added yet',
                    pct: insights.progress.projectsPct,
                    barClass: 'bg-indigo-500',
                  },
                  {
                    label: 'Private savings goals',
                    detail:
                      insights.progress.savingsGoalsCount > 0
                        ? `${insights.progress.savingsPct}% funded across ${insights.progress.savingsGoalsCount}`
                        : 'None added yet',
                    pct: insights.progress.savingsPct,
                    barClass: 'bg-emerald-500',
                  },
                ].map((row) => (
                  <div key={row.label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {row.label}
                      </span>
                      <span className="tabular-nums text-slate-500 dark:text-slate-400 truncate">
                        {row.detail}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${row.barClass} transition-all`}
                        style={{ width: `${row.pct}%` }}
                      />
                    </div>
                  </div>
                ))}

                {insights.together.isLinked && insights.progress.sharedSavingsCount > 0 && (
                  <div className="space-y-1 pt-1">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        Shared savings goals
                      </span>
                      <span className="tabular-nums text-slate-500 dark:text-slate-400">
                        {insights.progress.sharedSavingsPct}% funded ·{' '}
                        {insights.progress.sharedSavingsCount} shared
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-amber-500 transition-all"
                        style={{ width: `${insights.progress.sharedSavingsPct}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-1 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 tabular-nums border-t border-slate-900/[0.06] dark:border-white/[0.06]">
                <span>Movement (30d): {insights.progress.exerciseCompleted30d} completed</span>
                <span>{insights.progress.exerciseUpcomingCount} planned</span>
              </div>
            </section>
          </div>

          {/* Calm Footer Entry to Optional Day-Off AI Assistant */}
          <section className="rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-500" />
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Optional day-off assistant · {localAssistantEnabled ? 'On' : 'Off'}
                </h2>
              </div>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                {localAssistantEnabled
                  ? 'Suggests ideas for upcoming days off using your rota and shared windows. Nothing is saved until you confirm.'
                  : 'Turned off by default. Everything above works without AI — enable only if you want rota-aware day-off plan ideas.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('assistant')}
              className="tap-press min-h-[44px] px-4 rounded-xl border border-slate-900/10 dark:border-white/15 bg-slate-900/[0.03] dark:bg-white/[0.05] hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.09] text-sm font-semibold text-slate-900 dark:text-white inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
            >
              <span>{localAssistantEnabled ? 'Open assistant' : 'Review & enable'}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </section>
        </div>
      ) : (
        /* ================================================================= */
        /* OPTIONAL DAY-OFF AI ASSISTANT TAB                                 */
        /* ================================================================= */
        <div className="space-y-6">
          {toggleError && (
            <div
              role="alert"
              className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 text-sm text-rose-800 dark:text-rose-200 flex items-center gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
              <span>{toggleError}</span>
            </div>
          )}

          {!localAssistantEnabled ? (
            /* OFF BY DEFAULT — OPT-IN SCREEN WITH TRANSPARENT DATA DISCLOSURE */
            <section className="rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-6 sm:p-8 shadow-sm space-y-6">
              <div className="space-y-2 max-w-2xl">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <Power className="w-3.5 h-3.5" />
                  <span>Currently off · optional feature</span>
                </div>
                <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                  Plan days off around your rota
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  ShiftLife works completely without AI. If you turn this assistant on, it can suggest calm, realistic plans for your upcoming days off — taking post-night recovery and your open tasks into account. It only suggests and never adds or edits anything until you confirm.
                </p>
              </div>

              {/* Explicit "What data it uses" disclosure BEFORE turning on */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-2xl border border-teal-500/20 bg-teal-500/[0.05] p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <Eye className="w-4 h-4 text-teal-600 dark:text-teal-300" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      What data it uses
                    </h3>
                  </div>
                  <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
                    {assistantPreview.disclosure.includedItems.map((item) => (
                      <li key={item.label} className="space-y-0.5">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {item.label}
                        </p>
                        <p className="text-slate-600 dark:text-slate-400">{item.detail}</p>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-2xl border border-slate-900/10 dark:border-white/10 bg-slate-900/[0.02] dark:bg-white/[0.03] p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Never sent or used
                    </h3>
                  </div>
                  <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
                    {assistantPreview.disclosure.neverIncluded.map((line) => (
                      <li key={line} className="flex items-start gap-2">
                        <X className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 border-t border-slate-900/[0.06] dark:border-white/[0.06]">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Daily allowance: 15 suggestions per day · You can turn this off anytime.
                </p>
                <button
                  type="button"
                  disabled={togglingAssistant || !isOnline}
                  onClick={() => handleToggleAssistant(true)}
                  className="tap-press min-h-[48px] px-5 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-md shadow-amber-500/20"
                >
                  {togglingAssistant ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  <span>Turn on day-off assistant</span>
                </button>
              </div>
            </section>
          ) : (
            /* ENABLED STATE — FULL TRANSPARENCY + SUGGESTION WORKFLOW */
            <>
              {/* Control Bar: Active Status + Quota + Turn Off */}
              <section className="rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-5 shadow-sm space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-amber-500" />
                      <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                        Day-off assistant
                      </h2>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      Suggests plans only · nothing changes without your confirmation
                      {usage
                        ? ` · ${usage.remainingToday} of ${usage.dailyLimit} left today`
                        : ' · 15 suggestions/day limit'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowDataDisclosure((v) => !v)}
                      className="tap-press min-h-[44px] px-3.5 rounded-xl border border-slate-900/10 dark:border-white/15 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.06]"
                    >
                      <Eye className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                      <span>What data it uses</span>
                      {showDataDisclosure ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={togglingAssistant}
                      onClick={() => handleToggleAssistant(false)}
                      className="tap-press min-h-[44px] px-3.5 rounded-xl border border-rose-500/25 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>Turn off</span>
                    </button>
                  </div>
                </div>

                {/* Expandable Live Data Inspection Drawer */}
                {showDataDisclosure && (
                  <div className="rounded-2xl border border-slate-900/10 dark:border-white/10 bg-slate-900/[0.02] dark:bg-white/[0.03] p-4 space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div className="space-y-2">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          Sent when you tap “Suggest plans”
                        </p>
                        <ul className="space-y-2 text-slate-600 dark:text-slate-300">
                          {assistantPreview.disclosure.includedItems.map((item) => (
                            <li key={item.label}>
                              <span className="font-medium text-slate-900 dark:text-white">
                                {item.label}:{' '}
                              </span>
                              <span>{item.detail}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="space-y-2">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          Never sent
                        </p>
                        <ul className="space-y-1.5 text-slate-600 dark:text-slate-300">
                          {assistantPreview.disclosure.neverIncluded.map((line) => (
                            <li key={line} className="flex items-start gap-1.5">
                              <X className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                              <span>{line}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                )}

                {/* Day-Off Picker */}
                <div className="space-y-2.5 pt-2 border-t border-slate-900/[0.06] dark:border-white/[0.06]">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      1. Pick up to 3 upcoming days off
                    </label>
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {selectedDates.length}/3 selected
                    </span>
                  </div>

                  {insights.daysOff.upcomingOffDates.length === 0 ? (
                    <div className="rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.04] p-4 text-sm text-slate-600 dark:text-slate-300">
                      No upcoming days off found in the next 30 days. Add your rota in Setup or Calendar first.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                      {insights.daysOff.upcomingOffDates.map((d) => {
                        const isSelected = selectedDates.includes(d.date);
                        const hasTogether = d.togetherWindows.length > 0;
                        return (
                          <button
                            key={d.date}
                            type="button"
                            onClick={() => handleToggleDate(d.date)}
                            className={`tap-press min-h-[60px] p-3 rounded-2xl border text-left cursor-pointer transition ${
                              isSelected
                                ? 'border-amber-500 bg-amber-500/12 text-slate-900 dark:text-white'
                                : 'border-slate-900/10 dark:border-white/10 bg-white/60 dark:bg-white/[0.03] text-slate-700 dark:text-slate-300 hover:border-slate-900/20 dark:hover:border-white/20'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-xs font-semibold tabular-nums">
                                {d.weekday} {d.shortLabel}
                              </span>
                              {isSelected && (
                                <Check className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                              )}
                            </div>
                            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {d.isPostNightRecovery
                                ? 'After night shift'
                                : hasTogether
                                  ? `Shared free time`
                                  : `After ${d.prevDayLabel}`}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Focus Mode + Optional Note */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 block">
                      2. What kind of day off do you want?
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {FOCUS_OPTIONS.filter((opt) => !opt.partnerOnly || partnership).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setFocus(opt.id)}
                          className={`tap-press min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold cursor-pointer transition ${
                            focus === opt.id
                              ? 'border-amber-500 bg-amber-500/15 text-slate-900 dark:text-white'
                              : 'border-slate-900/10 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.05]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label
                      htmlFor="assistant-note-input"
                      className="text-xs font-semibold text-slate-700 dark:text-slate-200 block"
                    >
                      3. Optional note (kept out of your records)
                    </label>
                    <input
                      id="assistant-note-input"
                      type="text"
                      maxLength={200}
                      value={userNote}
                      onChange={(e) => setUserNote(e.target.value)}
                      placeholder="e.g. Keep morning quiet, fit in grocery shop"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-900/12 dark:border-white/15 bg-white dark:bg-[#0A1324] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                    />
                  </div>
                </div>

                {/* Generate CTA */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Nothing is saved until you click confirm on an individual suggestion.
                  </p>
                  <button
                    type="button"
                    disabled={
                      loadingPlan ||
                      !isOnline ||
                      selectedDates.length === 0 ||
                      (usage !== null && usage.remainingToday <= 0)
                    }
                    onClick={handleGenerateSuggestions}
                    className="tap-press min-h-[48px] px-5 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-md shadow-amber-500/20 shrink-0"
                  >
                    {loadingPlan ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Planning around your shifts...</span>
                      </>
                    ) : (
                      <>
                        {planResult ? (
                          <RefreshCw className="w-4 h-4" />
                        ) : (
                          <Sparkles className="w-4 h-4" />
                        )}
                        <span>{planResult ? 'Refresh suggestions' : 'Suggest plans'}</span>
                      </>
                    )}
                  </button>
                </div>
              </section>

              {planError && (
                <div
                  role="alert"
                  className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 text-sm text-rose-800 dark:text-rose-200 flex items-center gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                  <span>{planError}</span>
                </div>
              )}

              {saveError && (
                <div
                  role="alert"
                  className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 text-sm text-rose-800 dark:text-rose-200 flex items-center gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                  <span>{saveError}</span>
                </div>
              )}

              {/* Suggestions Output (Editable & Confirm-Before-Saving) */}
              {planResult && (
                <section className="space-y-4">
                  <div className="rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-5 shadow-sm space-y-2">
                    <p className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                      Suggested plan · nothing saved yet
                    </p>
                    <p className="text-sm text-slate-800 dark:text-slate-100 leading-relaxed">
                      {planResult.summary}
                    </p>
                    {planResult.cautionNote && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed pt-1">
                        {planResult.cautionNote}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                      {WELLBEING_SAFETY_DISCLAIMER}
                    </p>
                  </div>

                  {visibleSuggestions.length === 0 ? (
                    <div className="rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-5 text-sm text-slate-500 dark:text-slate-400">
                      All suggestions reviewed or dismissed. Tap “Refresh suggestions” if you’d like new ideas.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {visibleSuggestions.map((s) => {
                        const confirmedMsg = confirmedMap[s.id];
                        const isSaving = savingId === s.id;
                        const currentTitle = editedTitles[s.id] ?? s.title;
                        const canShareWithPartner = Boolean(partnership && s.includesPartner);

                        return (
                          <div
                            key={s.id}
                            className="rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-5 shadow-xs space-y-3.5"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="space-y-1 min-w-0 flex-1">
                                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                                  {formatShortDate(s.date)} · {s.startTime}–{s.endTime} ·{' '}
                                  {s.durationMinutes} min · {CATEGORY_LABELS[s.category]}
                                  {canShareWithPartner
                                    ? ` · Matches free time with ${insights.together.partnerFirstName}`
                                    : ''}
                                </p>

                                {confirmedMsg ? (
                                  <p className="text-base font-semibold text-slate-900 dark:text-white">
                                    {currentTitle}
                                  </p>
                                ) : (
                                  <input
                                    type="text"
                                    aria-label="Edit suggestion title before saving"
                                    maxLength={100}
                                    value={currentTitle}
                                    onChange={(e) =>
                                      setEditedTitles((prev) => ({
                                        ...prev,
                                        [s.id]: e.target.value,
                                      }))
                                    }
                                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-900/10 dark:border-white/10 bg-slate-900/[0.02] dark:bg-white/[0.04] text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                                  />
                                )}
                              </div>

                              {!confirmedMsg && (
                                <button
                                  type="button"
                                  aria-label="Dismiss suggestion"
                                  onClick={() =>
                                    setDismissedIds((prev) => ({ ...prev, [s.id]: true }))
                                  }
                                  className="tap-press min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] cursor-pointer shrink-0"
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              )}
                            </div>

                            {s.reason && (
                              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                                {s.reason}
                              </p>
                            )}

                            {confirmedMsg ? (
                              <div className="flex items-center gap-2 text-xs font-semibold text-teal-700 dark:text-teal-300 pt-1">
                                <CheckCircle2 className="w-4 h-4 shrink-0" />
                                <span>{confirmedMsg}</span>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                {s.suggestedTarget === 'exercise' && (
                                  <button
                                    type="button"
                                    disabled={isSaving || !isOnline}
                                    onClick={() => handleConfirmSuggestion(s, 'exercise')}
                                    className="tap-press min-h-[44px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                  >
                                    {isSaving ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <Dumbbell className="w-3.5 h-3.5" />
                                    )}
                                    <span>Confirm as movement plan</span>
                                  </button>
                                )}

                                {canShareWithPartner && (
                                  <button
                                    type="button"
                                    disabled={isSaving || !isOnline}
                                    onClick={() => handleConfirmSuggestion(s, 'shared_date_plan')}
                                    className="tap-press min-h-[44px] px-3.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                  >
                                    {isSaving ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <Heart className="w-3.5 h-3.5" />
                                    )}
                                    <span>
                                      Confirm as shared plan ({insights.together.partnerFirstName})
                                    </span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  disabled={isSaving || !isOnline}
                                  onClick={() => handleConfirmSuggestion(s, 'reminder')}
                                  className={`tap-press min-h-[44px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                                    s.suggestedTarget !== 'exercise' && !canShareWithPartner
                                      ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                                      : 'border border-slate-900/12 dark:border-white/15 text-slate-800 dark:text-slate-200 hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.06]'
                                  }`}
                                >
                                  {isSaving ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <CalendarDays className="w-3.5 h-3.5" />
                                  )}
                                  <span>Save private reminder</span>
                                </button>

                                <button
                                  type="button"
                                  disabled={isSaving || !isOnline}
                                  onClick={() => handleConfirmSuggestion(s, 'task')}
                                  className="tap-press min-h-[44px] px-3.5 rounded-xl border border-slate-900/12 dark:border-white/15 text-slate-800 dark:text-slate-200 hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.06] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                >
                                  <ListTodo className="w-3.5 h-3.5" />
                                  <span>Save private task</span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
