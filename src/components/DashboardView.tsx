import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CalendarPlus,
  Check,
  ChevronRight,
  Clock,
  Heart,
  HeartPulse,
  ListTodo,
  Moon,
  Repeat,
  ShoppingBasket,
  SlidersHorizontal,
  Sparkles,
  Upload,
  Wallet,
  WifiOff,
} from 'lucide-react';
import type {
  DayOverride,
  ExercisePlan,
  Habit,
  HouseholdNote,
  LeaveAllowanceConfig,
  LifeProject,
  LifeTask,
  ManualShift,
  MoneyEntry,
  NavSection,
  OvertimeLog,
  PartnerAvailability,
  PartnerShift,
  Partnership,
  PaySettings,
  PrivateShoppingItem,
  RotaConfig,
  RotaPattern,
  SharedBill,
  ShiftType,
  ShoppingItem,
  SleepLog,
  WellbeingCheckin,
} from '../types';
import {
  computeDashboardSummary,
  formatCountdownParts,
  formatMinutesAsHours,
  indexOverrides,
} from '../utils/rotaEngine';
import {
  computeMonthlyIncomeEstimate,
  DEFAULT_PAY_SETTINGS,
  formatCurrencyAmount,
} from '../utils/moneyEngine';
import {
  buildSevenDayTimeline,
  findUpcomingDaysOffRuns,
} from '../utils/timelineMath';
import {
  computeTogetherInsights,
  extractAvailabilityBuffers,
  formatUtcInHomeDateTime,
  parseUtcOrLocalTimestamp,
} from '../utils/togetherEngine';
import {
  computeHoursSummaryForRange,
  computeLeaveBalanceSummary,
  getWeekRange,
} from '../utils/workAnalytics';
import { SevenDayTimeline } from './SevenDayTimeline';

interface Props {
  displayName: string;
  myAvailability: PartnerAvailability | null;
  shiftTypes: ShiftType[];
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  myPartnerShifts: PartnerShift[];
  leaveAllowance: LeaveAllowanceConfig | null;
  overtimeLogs: OvertimeLog[];
  sleepLogs: SleepLog[];
  wellbeingCheckins: WellbeingCheckin[];
  exercisePlans: ExercisePlan[];
  shoppingItems: ShoppingItem[];
  householdNotes: HouseholdNote[];
  paySettings?: PaySettings | null;
  moneyEntries?: MoneyEntry[];
  sharedBills?: SharedBill[];
  lifeTasks?: LifeTask[];
  habits?: Habit[];
  privateShoppingItems?: PrivateShoppingItem[];
  projects?: LifeProject[];
  partnership: Partnership | null;
  partnerDisplayName: string | null;
  partnerAvailability: PartnerAvailability | null;
  partnerShiftTypes: ShiftType[];
  partnerRotaConfig: RotaConfig | null;
  partnerRotaPatterns: RotaPattern[];
  partnerManualShifts: ManualShift[];
  partnerShifts: PartnerShift[];
  isOnline: boolean;
  offlineSavedAt: string | null;
  onNavigate: (section: NavSection) => void;
  onInspectDate: (dateIso: string) => void;
  onOpenQuickAdd: (initialDate?: string) => void;
  onOpenPatternBuilder: () => void;
  onOpenRosterImport: (tab?: 'screenshot' | 'ics' | 'codes') => void;
}

function formatShortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(dt);
}

function formatRangeDates(startIso: string, endIso: string): string {
  if (startIso === endIso) return formatShortDate(startIso);
  return `${formatShortDate(startIso)} – ${formatShortDate(endIso)}`;
}

function formatRelativeStart(startsInDays: number, isCurrent: boolean): string {
  if (isCurrent) return 'Now';
  if (startsInDays === 1) return 'Tomorrow';
  return `In ${startsInDays} days`;
}

export const DashboardView: React.FC<Props> = ({
  myAvailability,
  shiftTypes,
  rotaConfig,
  rotaPatterns,
  dayOverrides,
  manualShifts,
  myPartnerShifts,
  leaveAllowance,
  overtimeLogs,
  sleepLogs,
  wellbeingCheckins,
  exercisePlans,
  shoppingItems,
  householdNotes,
  paySettings = null,
  moneyEntries = [],
  sharedBills = [],
  lifeTasks = [],
  habits = [],
  privateShoppingItems = [],
  projects = [],
  partnership,
  partnerDisplayName,
  partnerAvailability,
  partnerShiftTypes,
  partnerRotaConfig,
  partnerRotaPatterns,
  partnerManualShifts,
  partnerShifts,
  isOnline,
  offlineSavedAt,
  onNavigate,
  onInspectDate,
  onOpenQuickAdd,
  onOpenPatternBuilder,
  onOpenRosterImport,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  // Neither onboarding option is pre-selected
  const [onboardingChoice, setOnboardingChoice] = useState<'pattern' | 'vary' | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const summary = useMemo(
    () =>
      computeDashboardSummary(
        nowMs,
        rotaConfig,
        shiftTypes,
        dayOverrides,
        manualShifts,
        rotaPatterns,
        myAvailability?.homeTimeZone
      ),
    [nowMs, rotaConfig, shiftTypes, dayOverrides, manualShifts, rotaPatterns, myAvailability?.homeTimeZone]
  );

  const partnerFirstName = useMemo(
    () => (partnerDisplayName ? partnerDisplayName.trim().split(/\s+/)[0] : null),
    [partnerDisplayName]
  );

  const partnerHasSchedule = Boolean(
    (((partnerRotaConfig && partnerRotaConfig.cycleDays.length > 0) ||
      partnerRotaPatterns.length > 0) &&
      partnerShiftTypes.length > 0) ||
      partnerManualShifts.length > 0 ||
      partnerShifts.length > 0
  );

  const myBuffers = useMemo(() => extractAvailabilityBuffers(myAvailability), [myAvailability]);
  const partnerBuffers = useMemo(
    () => extractAvailabilityBuffers(partnerAvailability),
    [partnerAvailability]
  );
  const homeTz = myAvailability?.homeTimeZone || summary.timeZone;

  const moneySnapshot = useMemo(() => {
    const [y, m] = summary.todayDate.split('-').map(Number);
    const effectiveSettings = paySettings
      ? {
          payMode: paySettings.payMode,
          hourlyRate: paySettings.hourlyRate,
          annualSalary: paySettings.annualSalary,
          isNetPayEntered: paySettings.isNetPayEntered,
          monthlyNetPay: paySettings.monthlyNetPay,
          overtimeMultiplier: paySettings.overtimeMultiplier,
          nightPremiumRate: paySettings.nightPremiumRate,
          weekendPremiumRate: paySettings.weekendPremiumRate,
          bankHolidayMultiplier: paySettings.bankHolidayMultiplier,
          currency: paySettings.currency,
        }
      : DEFAULT_PAY_SETTINGS;
    const est = computeMonthlyIncomeEstimate({
      year: y,
      month: m,
      paySettings: effectiveSettings,
      rotaConfig,
      rotaPatterns,
      shiftTypes,
      dayOverrides: indexOverrides(dayOverrides),
      manualShifts,
      partnerShifts: myPartnerShifts,
      overtimeLogs,
      moneyEntries,
      timeZone: homeTz,
    });
    const unpaidBills =
      moneyEntries.filter((e) => e.type === 'bill' && !e.isPaid).length +
      sharedBills.filter((b) => !b.isPaid).length;
    return { est, currency: effectiveSettings.currency, unpaidBills };
  }, [
    summary.todayDate,
    paySettings,
    rotaConfig,
    rotaPatterns,
    shiftTypes,
    dayOverrides,
    manualShifts,
    myPartnerShifts,
    overtimeLogs,
    moneyEntries,
    sharedBills,
    homeTz,
  ]);

  const lifeSnapshot = useMemo(() => {
    const openTasks = lifeTasks.filter((t) => !t.completed).length;
    const habitsDoneToday = habits.filter((h) => h.completedDates.includes(summary.todayDate)).length;
    const privateListPending = privateShoppingItems.filter((i) => !i.checked).length;
    const activeProjects = projects.filter((p) => p.status === 'active').length;
    return { openTasks, habitsDoneToday, totalHabits: habits.length, privateListPending, activeProjects };
  }, [lifeTasks, habits, privateShoppingItems, projects, summary.todayDate]);

  const nextTogether = useMemo(() => {
    if (!partnership || !partnerHasSchedule) return null;
    const insights = computeTogetherInsights({
      nowMs,
      homeTimeZone: homeTz,
      mySchedule: {
        rotaConfig,
        rotaPatterns,
        shiftTypes,
        dayOverrides,
        manualShifts,
        partnerShifts: myPartnerShifts,
        buffers: myBuffers,
        homeTimeZone: homeTz,
      },
      partnerSchedule: {
        rotaConfig: partnerRotaConfig,
        rotaPatterns: partnerRotaPatterns,
        shiftTypes: partnerShiftTypes,
        manualShifts: partnerManualShifts,
        partnerShifts,
        buffers: partnerBuffers,
        homeTimeZone: partnerAvailability?.homeTimeZone || partnerRotaConfig?.timeZone || homeTz,
      },
    });
    return insights.nextTogetherWindow;
  }, [
    partnership,
    partnerHasSchedule,
    nowMs,
    homeTz,
    rotaConfig,
    rotaPatterns,
    shiftTypes,
    dayOverrides,
    manualShifts,
    myPartnerShifts,
    myBuffers,
    partnerRotaConfig,
    partnerRotaPatterns,
    partnerShiftTypes,
    partnerManualShifts,
    partnerShifts,
    partnerBuffers,
    partnerAvailability?.homeTimeZone,
  ]);

  const highlightShift = summary.activeShift ?? summary.nextShift;

  const timelineRows = useMemo(
    () =>
      buildSevenDayTimeline({
        nowMs,
        timeZone: homeTz,
        myRotaConfig: rotaConfig,
        myRotaPatterns: rotaPatterns,
        myShiftTypes: shiftTypes,
        myDayOverrides: dayOverrides,
        myManualShifts: manualShifts,
        myPartnerShifts,
        myBuffers,
        highlightShift: highlightShift
          ? {
              date: highlightShift.date,
              startUtcMs: highlightShift.startUtcMs,
              endUtcMs: highlightShift.endUtcMs,
            }
          : null,
        hasPartner: Boolean(partnership),
        partnerTimeZone: partnerAvailability?.homeTimeZone,
        partnerRotaConfig,
        partnerRotaPatterns,
        partnerShiftTypes,
        partnerManualShifts,
        partnerShifts,
        partnerBuffers,
      }),
    [
      nowMs,
      homeTz,
      rotaConfig,
      rotaPatterns,
      shiftTypes,
      dayOverrides,
      manualShifts,
      myPartnerShifts,
      myBuffers,
      highlightShift,
      partnership,
      partnerAvailability?.homeTimeZone,
      partnerRotaConfig,
      partnerRotaPatterns,
      partnerShiftTypes,
      partnerManualShifts,
      partnerShifts,
      partnerBuffers,
    ]
  );

  const upcomingDaysOffRuns = useMemo(
    () =>
      findUpcomingDaysOffRuns(
        nowMs,
        rotaConfig,
        shiftTypes,
        dayOverrides,
        manualShifts,
        3,
        60,
        rotaPatterns,
        myPartnerShifts,
        homeTz
      ),
    [nowMs, rotaConfig, shiftTypes, dayOverrides, manualShifts, rotaPatterns, myPartnerShifts, homeTz]
  );

  // Interactive Quick-View Summary Metrics
  const weekHoursSummary = useMemo(() => {
    const bounds = getWeekRange(summary.todayDate);
    return computeHoursSummaryForRange({
      startDate: bounds.startDate,
      endDate: bounds.endDate,
      periodMode: 'week',
      rotaConfig,
      rotaPatterns,
      shiftTypes,
      dayOverrides,
      manualShifts,
      partnerShifts: myPartnerShifts,
      overtimeLogs,
      timeZone: homeTz,
    });
  }, [
    summary.todayDate,
    rotaConfig,
    rotaPatterns,
    shiftTypes,
    dayOverrides,
    manualShifts,
    myPartnerShifts,
    overtimeLogs,
    homeTz,
  ]);

  const leaveSummary = useMemo(
    () =>
      computeLeaveBalanceSummary({
        todayIso: summary.todayDate,
        allowanceConfig: leaveAllowance,
        dayOverrides,
        rotaConfig,
        rotaPatterns,
        shiftTypes,
      }),
    [summary.todayDate, leaveAllowance, dayOverrides, rotaConfig, rotaPatterns, shiftTypes]
  );

  const wellbeingSnapshot = useMemo(() => {
    const sortedSleep = [...sleepLogs].sort((a, b) => b.date.localeCompare(a.date));
    const recent7 = sortedSleep.slice(0, 7);
    const avgSleep =
      recent7.length > 0
        ? Math.round((recent7.reduce((acc, s) => acc + s.durationHours, 0) / recent7.length) * 10) /
          10
        : null;
    const latestCheckin = [...wellbeingCheckins].sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
    const upcomingExCount = exercisePlans.filter(
      (p) => !p.completed && p.date >= summary.todayDate
    ).length;
    return {
      avgSleep,
      latestSleep: sortedSleep[0] ?? null,
      latestCheckin,
      upcomingExCount,
    };
  }, [sleepLogs, wellbeingCheckins, exercisePlans, summary.todayDate]);

  const shoppingPendingCount = useMemo(
    () => shoppingItems.filter((item) => !item.checked).length,
    [shoppingItems]
  );
  const openHomeNotesCount = useMemo(
    () => householdNotes.filter((n) => !n.done).length,
    [householdNotes]
  );

  const hasAnySchedule =
    summary.hasAnySchedule || rotaPatterns.length > 0 || myPartnerShifts.length > 0;

  const nextCrewDuty = useMemo(() => {
    const upcoming = myPartnerShifts
      .filter((s) => s.shiftCategory !== 'off')
      .map((s) => ({
        shift: s,
        startMs: parseUtcOrLocalTimestamp(s.startAt, homeTz),
        endMs: parseUtcOrLocalTimestamp(s.endAt, homeTz),
      }))
      .filter((x) => !Number.isNaN(x.startMs) && !Number.isNaN(x.endMs) && x.endMs > nowMs)
      .sort((a, b) => a.startMs - b.startMs);

    const active = upcoming.find((x) => x.startMs <= nowMs && x.endMs > nowMs) ?? null;
    const next = upcoming.find((x) => x.startMs > nowMs) ?? null;
    return { active, next };
  }, [myPartnerShifts, homeTz, nowMs]);

  const activeRemaining =
    summary.activeShiftRemainingMs !== null
      ? formatCountdownParts(summary.activeShiftRemainingMs)
      : nextCrewDuty.active
        ? formatCountdownParts(nextCrewDuty.active.endMs - nowMs)
        : null;
  const nextShiftCountdown =
    summary.nextShiftStartsInMs !== null
      ? formatCountdownParts(summary.nextShiftStartsInMs)
      : nextCrewDuty.next
        ? formatCountdownParts(nextCrewDuty.next.startMs - nowMs)
        : null;
  const togetherCountdown = nextTogether
    ? formatCountdownParts(nextTogether.isNow ? nextTogether.remainingMs : nextTogether.startsInMs)
    : null;

  const statusLabel =
    summary.currentStatus === 'on_shift' || nextCrewDuty.active
      ? nextCrewDuty.active?.shift.isAwayFromHome || nextCrewDuty.active?.shift.kind === 'trip'
        ? 'Away on trip'
        : 'On shift'
      : summary.currentStatus === 'on_leave'
        ? summary.todayDay?.isSickness
          ? 'Sickness'
          : 'On leave'
        : 'Off duty';

  // Pick a vibrant, shift-aware ambient hero aura
  const heroAuraClass = useMemo(() => {
    if (summary.currentStatus === 'on_shift' || nextCrewDuty.active) return 'hero-aurora-amber';
    if (
      summary.nextShift &&
      (summary.nextShift.crossesMidnight || /\bnight\b/i.test(summary.nextShift.label))
    ) {
      return 'hero-aurora-indigo';
    }
    if (summary.currentStatus === 'off' && nextTogether?.isNow) return 'hero-aurora-teal';
    return 'hero-aurora-amber';
  }, [summary.currentStatus, summary.nextShift, nextCrewDuty.active, nextTogether?.isNow]);

  const activePatternLabel =
    rotaPatterns[0]?.patternName || rotaConfig?.patternName || (manualShifts.length > 0 ? `${manualShifts.length} custom shifts` : 'Flexible schedule');

  return (
    <div className="space-y-6 sm:space-y-8">
      {/* Top Context Row + Quick Actions */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium tabular-nums text-slate-600 dark:text-slate-300 truncate">
            <span className="font-semibold text-slate-900 dark:text-white">
              {formatShortDate(summary.todayDate)}
            </span>
            <span aria-hidden="true" className="mx-1.5 opacity-40">
              ·
            </span>
            <span
              className={
                summary.currentStatus === 'off'
                  ? 'font-semibold text-teal-700 dark:text-teal-300'
                  : summary.currentStatus === 'on_shift'
                    ? 'font-semibold text-amber-600 dark:text-amber-400'
                    : 'font-semibold text-indigo-600 dark:text-indigo-300'
              }
            >
              {statusLabel}
            </span>
          </p>
        </div>

        {hasAnySchedule && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => onOpenRosterImport('screenshot')}
              className="tap-press min-h-[44px] px-3.5 rounded-xl border border-slate-900/10 dark:border-white/10 bg-white/90 dark:bg-[#101C32]/90 text-slate-900 dark:text-slate-100 text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0 shadow-xs"
            >
              <Upload className="w-4 h-4 text-teal-600 dark:text-teal-400" strokeWidth={1.9} />
              <span>Import</span>
            </button>
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => onOpenQuickAdd()}
              className="tap-press min-h-[44px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0 shadow-md shadow-amber-500/20"
            >
              <CalendarPlus className="w-4 h-4" strokeWidth={2} />
              <span>Add shifts</span>
            </button>
          </div>
        )}
      </div>

      {/* Offline Notice */}
      {!isOnline && (
        <div className="flex items-center gap-2.5 rounded-2xl bg-slate-900/[0.04] dark:bg-white/[0.05] px-4 py-2.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
          <WifiOff className="w-4 h-4 shrink-0 text-slate-500 dark:text-slate-400" strokeWidth={1.75} />
          <span className="tabular-nums">
            Offline schedule
            {offlineSavedAt
              ? ` · Synced ${new Date(offlineSavedAt).toLocaleString('en-GB', {
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                })}`
              : ''}
          </span>
        </div>
      )}

      {/* Clash Alert */}
      {summary.upcomingClashes.length > 0 && (
        <div
          role="alert"
          className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 text-xs sm:text-sm text-rose-900 dark:text-rose-200 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-500" strokeWidth={1.8} />
            <span className="truncate tabular-nums">
              {summary.upcomingClashes.length}{' '}
              {summary.upcomingClashes.length === 1 ? 'shift clash' : 'shift clashes'} · first on{' '}
              {formatShortDate(summary.upcomingClashes[0].date)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onInspectDate(summary.upcomingClashes[0].date)}
            className="tap-press min-h-[40px] px-3 rounded-xl text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 cursor-pointer whitespace-nowrap shrink-0"
          >
            Review
          </button>
        </div>
      )}

      {/* NEW USER ONBOARDING (plain, calm, neither option pre-selected) */}
      {!hasAnySchedule ? (
        <section className="hero-aurora-amber rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-6 sm:p-8 space-y-6 shadow-sm">
          <h1
            className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white"
            style={{ textWrap: 'balance' }}
          >
            How do your shifts work?
          </h1>

          <div
            className="grid grid-cols-1 sm:grid-cols-2 gap-3.5"
            role="radiogroup"
            aria-label="Schedule style"
          >
            <button
              type="button"
              role="radio"
              aria-checked={onboardingChoice === 'pattern'}
              onClick={() => setOnboardingChoice('pattern')}
              className={`tap-press min-h-[112px] p-5 rounded-2xl border text-left flex flex-col justify-between gap-3 cursor-pointer ${
                onboardingChoice === 'pattern'
                  ? 'border-amber-500 bg-amber-500/12 shadow-sm'
                  : 'border-slate-900/10 dark:border-white/10 bg-white/80 dark:bg-[#091224]/80'
              }`}
            >
              <div className="flex items-center justify-between">
                <Repeat
                  className={`w-5 h-5 ${
                    onboardingChoice === 'pattern'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                  strokeWidth={1.8}
                />
                <span
                  className={`w-5 h-5 rounded-full border flex items-center justify-center ${
                    onboardingChoice === 'pattern'
                      ? 'border-amber-500 bg-amber-500 text-slate-950'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {onboardingChoice === 'pattern' && <Check className="w-3.5 h-3.5" strokeWidth={2.5} />}
                </span>
              </div>
              <div>
                <p className="text-base font-semibold text-slate-900 dark:text-white">
                  I work a repeating pattern
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  4 on 4 off, 6 on 3 off, 5 on 2 off, 2-2-3, or custom.
                </p>
              </div>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={onboardingChoice === 'vary'}
              onClick={() => setOnboardingChoice('vary')}
              className={`tap-press min-h-[112px] p-5 rounded-2xl border text-left flex flex-col justify-between gap-3 cursor-pointer ${
                onboardingChoice === 'vary'
                  ? 'border-amber-500 bg-amber-500/12 shadow-sm'
                  : 'border-slate-900/10 dark:border-white/10 bg-white/80 dark:bg-[#091224]/80'
              }`}
            >
              <div className="flex items-center justify-between">
                <CalendarPlus
                  className={`w-5 h-5 ${
                    onboardingChoice === 'vary'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                  strokeWidth={1.8}
                />
                <span
                  className={`w-5 h-5 rounded-full border flex items-center justify-center ${
                    onboardingChoice === 'vary'
                      ? 'border-amber-500 bg-amber-500 text-slate-950'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {onboardingChoice === 'vary' && <Check className="w-3.5 h-3.5" strokeWidth={2.5} />}
                </span>
              </div>
              <div>
                <p className="text-base font-semibold text-slate-900 dark:text-white">
                  My shifts vary
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Add one-off, overnight, or multiple shifts on any day.
                </p>
              </div>
            </button>
          </div>

          <div className="pt-1">
            {onboardingChoice === 'pattern' && (
              <button
                type="button"
                disabled={!isOnline}
                onClick={onOpenPatternBuilder}
                className="tap-press w-full sm:w-auto min-h-[48px] px-6 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-md shadow-amber-500/20"
              >
                <Repeat className="w-4 h-4" strokeWidth={2} />
                <span>Set up a repeating pattern</span>
              </button>
            )}

            {onboardingChoice === 'vary' && (
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => onOpenQuickAdd()}
                  className="tap-press w-full sm:w-auto min-h-[48px] px-6 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-md shadow-amber-500/20"
                >
                  <CalendarPlus className="w-4 h-4" strokeWidth={2} />
                  <span>Add shifts</span>
                </button>
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => onOpenRosterImport('screenshot')}
                  className="tap-press w-full sm:w-auto min-h-[48px] px-5 rounded-xl border border-slate-900/10 dark:border-white/10 bg-white dark:bg-[#101C32] text-slate-900 dark:text-slate-100 text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Upload className="w-4 h-4 text-teal-600 dark:text-teal-400" strokeWidth={1.9} />
                  <span>Import screenshot or .ics</span>
                </button>
              </div>
            )}
          </div>
        </section>
      ) : (
        <>
          {/* =============================================================== */}
          {/* 1. VIBRANT SHIFT-AWARE HERO + COUNTDOWN                         */}
          {/* =============================================================== */}
          <section
            aria-label="Next shift"
            className={`${heroAuraClass} rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-7 shadow-sm space-y-5`}
          >
            {/* Active Shift Line */}
            {summary.activeShift && activeRemaining && (
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-slate-900/[0.08] dark:border-white/[0.08]">
                <p className="text-sm text-slate-700 dark:text-slate-200 tabular-nums">
                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                    On shift now
                  </span>
                  <span aria-hidden="true" className="mx-1.5 opacity-40">
                    ·
                  </span>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {summary.activeShift.label}
                  </span>
                  <span aria-hidden="true" className="mx-1.5 opacity-40">
                    ·
                  </span>
                  <span>
                    {summary.activeShift.startTime}–{summary.activeShift.endTime}
                    {summary.activeShift.crossesMidnight ? ' (+1d)' : ''}
                  </span>
                </p>
                <p className="font-display text-sm font-bold tabular-nums text-amber-600 dark:text-amber-400">
                  Ends in {activeRemaining.compact}
                </p>
              </div>
            )}

            {summary.nextShift && nextShiftCountdown ? (
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Next shift
                    </p>
                    <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                      <span className="text-amber-600 dark:text-amber-400">
                        {summary.nextShift.label}
                      </span>
                      <span className="text-base sm:text-lg font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                        {formatShortDate(summary.nextShift.date)} · {summary.nextShift.startTime}–
                        {summary.nextShift.endTime}
                        {summary.nextShift.crossesMidnight ? ' (+1d)' : ''}
                      </span>
                    </h1>
                  </div>

                  <button
                    type="button"
                    onClick={() => onInspectDate(summary.nextShift!.date)}
                    className="tap-press min-h-[44px] px-3 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                  >
                    <span>Edit</span>
                    <ChevronRight className="w-4 h-4" strokeWidth={1.8} />
                  </button>
                </div>

                {/* Expressive Outfit Tabular Countdown */}
                <div
                  className="flex items-baseline gap-5 sm:gap-9 pt-1"
                  aria-label="Countdown to next shift"
                >
                  {[
                    { val: nextShiftCountdown.days, unit: 'd' },
                    { val: nextShiftCountdown.hours, unit: 'h' },
                    { val: nextShiftCountdown.minutes, unit: 'm' },
                    { val: nextShiftCountdown.seconds, unit: 's' },
                  ].map((part) => (
                    <div key={part.unit} className="flex items-baseline gap-1">
                      <span className="font-display text-4xl sm:text-6xl font-bold tabular-nums tracking-tight text-slate-900 dark:text-white leading-none">
                        {String(part.val).padStart(2, '0')}
                      </span>
                      <span className="font-display text-base sm:text-xl font-medium text-slate-400 dark:text-slate-500">
                        {part.unit}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Shift Paid Length + Partner Free Together Link */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 tabular-nums">
                    {formatMinutesAsHours(summary.nextShift.paidMinutes)} paid
                    {summary.nextShift.unpaidBreakMinutes > 0
                      ? ` · ${summary.nextShift.unpaidBreakMinutes}m break`
                      : ''}
                    {summary.nextShift.dstDeltaMinutes !== 0
                      ? ` · Clock change (${
                          summary.nextShift.dstDeltaMinutes > 0
                            ? `+${formatMinutesAsHours(summary.nextShift.dstDeltaMinutes)}`
                            : `-${formatMinutesAsHours(Math.abs(summary.nextShift.dstDeltaMinutes))}`
                        })`
                      : ''}
                  </p>

                  {partnership && (
                    <button
                      type="button"
                      onClick={() => onNavigate('together')}
                      className="tap-press min-h-[42px] px-3.5 rounded-xl bg-teal-500/12 hover:bg-teal-500/20 text-left inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-teal-800 dark:text-teal-200 cursor-pointer"
                    >
                      <Heart className="w-3.5 h-3.5 shrink-0 text-teal-600 dark:text-teal-300" />
                      {nextTogether && togetherCountdown ? (
                        <span className="tabular-nums">
                          {nextTogether.isNow
                            ? `Together with ${partnerFirstName || 'partner'} now`
                            : `Together ${
                                nextTogether.isFullDayOff
                                  ? `${formatShortDate(nextTogether.date)}`
                                  : `${formatShortDate(nextTogether.date)} ${nextTogether.startTimeLabel}`
                              }`}
                        </span>
                      ) : (
                        <span>
                          {partnerHasSchedule
                            ? 'View Together calendar'
                            : `Waiting for ${partnerFirstName || 'partner'}’s schedule`}
                        </span>
                      )}
                      <ChevronRight className="w-4 h-4 shrink-0 opacity-75" strokeWidth={1.8} />
                    </button>
                  )}
                </div>
              </div>
            ) : nextCrewDuty.next && nextShiftCountdown ? (
              <div className="space-y-5">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {nextCrewDuty.next.shift.kind === 'trip' || nextCrewDuty.next.shift.isAwayFromHome
                      ? 'Next trip'
                      : 'Next duty'}
                  </p>
                  <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                    <span className="text-amber-600 dark:text-amber-400">
                      {nextCrewDuty.next.shift.title}
                    </span>
                    <span className="text-base sm:text-lg font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                      {formatUtcInHomeDateTime(nextCrewDuty.next.startMs, homeTz)} →{' '}
                      {formatUtcInHomeDateTime(nextCrewDuty.next.endMs, homeTz)}
                    </span>
                  </h1>
                </div>

                <div
                  className="flex items-baseline gap-5 sm:gap-9 pt-1"
                  aria-label="Countdown to next duty"
                >
                  {[
                    { val: nextShiftCountdown.days, unit: 'd' },
                    { val: nextShiftCountdown.hours, unit: 'h' },
                    { val: nextShiftCountdown.minutes, unit: 'm' },
                    { val: nextShiftCountdown.seconds, unit: 's' },
                  ].map((part) => (
                    <div key={part.unit} className="flex items-baseline gap-1">
                      <span className="font-display text-4xl sm:text-6xl font-bold tabular-nums tracking-tight text-slate-900 dark:text-white leading-none">
                        {String(part.val).padStart(2, '0')}
                      </span>
                      <span className="font-display text-base sm:text-xl font-medium text-slate-400 dark:text-slate-500">
                        {part.unit}
                      </span>
                    </div>
                  ))}
                </div>

                {partnership && (
                  <button
                    type="button"
                    onClick={() => onNavigate('together')}
                    className="tap-press min-h-[42px] px-3.5 rounded-xl bg-teal-500/12 hover:bg-teal-500/20 text-left inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-teal-800 dark:text-teal-200 cursor-pointer"
                  >
                    <Heart className="w-3.5 h-3.5 shrink-0 text-teal-600 dark:text-teal-300" />
                    {nextTogether && togetherCountdown ? (
                      <span className="tabular-nums">
                        {nextTogether.isNow
                          ? `Together with ${partnerFirstName || 'partner'} now`
                          : `Next together · ${formatShortDate(nextTogether.date)}`}
                      </span>
                    ) : (
                      <span>Open Together</span>
                    )}
                    <ChevronRight className="w-4 h-4 shrink-0 opacity-75" strokeWidth={1.8} />
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Next shift</p>
                <p className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                  No upcoming shifts
                </p>
                {!rotaConfig && (
                  <button
                    type="button"
                    disabled={!isOnline}
                    onClick={onOpenPatternBuilder}
                    className="tap-press min-h-[44px] px-4 rounded-xl bg-amber-500 text-slate-950 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-40"
                  >
                    <Repeat className="w-4 h-4" strokeWidth={1.9} />
                    <span>Set up a repeating pattern</span>
                  </button>
                )}
              </div>
            )}
          </section>

          {/* =============================================================== */}
          {/* 2. SIGNATURE 7-DAY REAL-TIME TIMELINE                           */}
          {/* =============================================================== */}
          <section className="rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 shadow-sm">
            <SevenDayTimeline
              rows={timelineRows}
              hasPartner={Boolean(partnership)}
              partnerFirstName={partnerFirstName}
              onInspectDate={onInspectDate}
              onOpenCalendar={() => onNavigate('calendar')}
            />
          </section>

          {/* =============================================================== */}
          {/* 3. INTERACTIVE QUICK-VIEW SUMMARY (LIFE AT A GLANCE)            */}
          {/* =============================================================== */}
          <section aria-label="Quick view summary" className="space-y-3.5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
                At a glance
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">Tap any card to open</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {/* Card 1: My Wellbeing (Private) */}
              <button
                type="button"
                onClick={() => onNavigate('wellbeing')}
                className="tap-press group rounded-3xl border border-indigo-200/70 dark:border-indigo-400/20 bg-white/95 dark:bg-[#0F1A2E]/95 p-4.5 text-left transition hover:border-indigo-400/60 shadow-sm cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
                      <HeartPulse className="h-4.5 w-4.5" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        My wellbeing
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">Private sleep & energy</p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5" />
                </div>

                <div className="mt-4 flex items-end justify-between gap-3">
                  <div>
                    <p className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                      {wellbeingSnapshot.avgSleep !== null ? `${wellbeingSnapshot.avgSleep}h` : 'Log sleep'}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {wellbeingSnapshot.latestCheckin
                        ? `Energy ${wellbeingSnapshot.latestCheckin.energyLevel}/5 · Fatigue ${wellbeingSnapshot.latestCheckin.fatigueLevel}/5`
                        : 'Takes under 10 seconds'}
                    </p>
                  </div>
                  <div className="text-right text-xs font-medium text-indigo-600 dark:text-indigo-300 tabular-nums">
                    {wellbeingSnapshot.upcomingExCount > 0
                      ? `${wellbeingSnapshot.upcomingExCount} workout${wellbeingSnapshot.upcomingExCount === 1 ? '' : 's'}`
                      : 'Plan movement'}
                  </div>
                </div>
              </button>

              {/* Card 2: Hours & Annual Leave */}
              <button
                type="button"
                onClick={() => onNavigate('hours')}
                className="tap-press group rounded-3xl border border-amber-200/70 dark:border-amber-400/20 bg-white/95 dark:bg-[#0F1A2E]/95 p-4.5 text-left transition hover:border-amber-400/60 shadow-sm cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-300">
                      <Clock className="h-4.5 w-4.5" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        Hours & leave
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">This week & allowance</p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5" />
                </div>

                <div className="mt-4 flex items-end justify-between gap-3">
                  <div>
                    <p className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                      {formatMinutesAsHours(weekHoursSummary.totalWorkedMinutes)}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      This week · {weekHoursSummary.shiftCount}{' '}
                      {weekHoursSummary.shiftCount === 1 ? 'shift' : 'shifts'}
                    </p>
                  </div>
                  <div className="text-right text-xs font-medium text-amber-700 dark:text-amber-300 tabular-nums">
                    {leaveSummary.remaining} {leaveSummary.unit} leave left
                  </div>
                </div>
              </button>

              {/* Card 3: Together & Shared Shopping / Home Hub */}
              <button
                type="button"
                onClick={() => onNavigate('together')}
                className="tap-press group rounded-3xl border border-teal-200/70 dark:border-teal-400/20 bg-white/95 dark:bg-[#0F1A2E]/95 p-4.5 text-left transition hover:border-teal-400/60 shadow-sm cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-teal-500/15 text-teal-600 dark:text-teal-300">
                      {partnership ? (
                        <ShoppingBasket className="h-4.5 w-4.5" />
                      ) : (
                        <Heart className="h-4.5 w-4.5" />
                      )}
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        Together & home
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {partnership
                          ? `Synced with ${partnerFirstName || 'partner'}`
                          : 'Link partner & shared lists'}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5" />
                </div>

                <div className="mt-4 flex items-end justify-between gap-3">
                  <div>
                    <p className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                      {partnership
                        ? shoppingPendingCount > 0
                          ? `${shoppingPendingCount} to buy`
                          : nextTogether
                            ? formatShortDate(nextTogether.date)
                            : 'Synced'
                        : 'Invite partner'}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {partnership
                        ? `${openHomeNotesCount} home ${openHomeNotesCount === 1 ? 'note' : 'notes'} · shopping & ideas`
                        : 'Two-lane view, shopping list & ideas'}
                    </p>
                  </div>
                  <div className="text-right text-xs font-medium text-teal-700 dark:text-teal-300">
                    {partnership ? 'Open hub' : 'Set up'}
                  </div>
                </div>
              </button>

              {/* Card 4: Active Rota & Patterns */}
              <button
                type="button"
                onClick={() => onNavigate('setup')}
                className="tap-press group rounded-3xl border border-sky-200/70 dark:border-sky-400/20 bg-white/95 dark:bg-[#0F1A2E]/95 p-4.5 text-left transition hover:border-sky-400/60 shadow-sm cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-600 dark:text-sky-300">
                      <SlidersHorizontal className="h-4.5 w-4.5" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        Rota & patterns
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Manage shift types & dates
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5" />
                </div>

                <div className="mt-4 flex items-end justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-display truncate text-xl font-bold text-slate-900 dark:text-white">
                      {activePatternLabel}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {shiftTypes.length} shift {shiftTypes.length === 1 ? 'type' : 'types'} ·{' '}
                      {rotaPatterns.length || (rotaConfig ? 1 : 0)}{' '}
                      {(rotaPatterns.length || (rotaConfig ? 1 : 0)) === 1 ? 'pattern' : 'patterns'}
                    </p>
                  </div>
                  <div className="shrink-0 text-right text-xs font-medium text-sky-700 dark:text-sky-300">
                    Configure
                  </div>
                </div>
              </button>

              {/* Card 5: My Money (Private by default) */}
              <button
                type="button"
                onClick={() => onNavigate('money')}
                className="tap-press group rounded-3xl border border-emerald-200/70 dark:border-emerald-400/20 bg-white/95 dark:bg-[#0F1A2E]/95 p-4.5 text-left transition hover:border-emerald-400/60 shadow-sm cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                      <Wallet className="h-4.5 w-4.5" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        My Money
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {moneySnapshot.est.incomeBasisShort} · Private
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5" />
                </div>

                <div className="mt-4 flex items-end justify-between gap-3">
                  <div>
                    <p className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                      {formatCurrencyAmount(
                        moneySnapshot.est.displayMonthlyIncome,
                        moneySnapshot.currency,
                        { decimals: 0 }
                      )}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {moneySnapshot.unpaidBills === 0
                        ? 'No unpaid bills'
                        : `${moneySnapshot.unpaidBills} unpaid ${moneySnapshot.unpaidBills === 1 ? 'bill' : 'bills'}`}
                    </p>
                  </div>
                  <div className="text-right text-xs font-medium text-emerald-700 dark:text-emerald-300">
                    Bills &amp; savings
                  </div>
                </div>
              </button>

              {/* Card 6: My Life (Private by default) */}
              <button
                type="button"
                onClick={() => onNavigate('life')}
                className="tap-press group rounded-3xl border border-violet-200/70 dark:border-violet-400/20 bg-white/95 dark:bg-[#0F1A2E]/95 p-4.5 text-left transition hover:border-violet-400/60 shadow-sm cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-violet-500/15 text-violet-600 dark:text-violet-300">
                      <ListTodo className="h-4.5 w-4.5" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        My Life
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Tasks, habits, lists &amp; projects
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5" />
                </div>

                <div className="mt-4 flex items-end justify-between gap-3">
                  <div>
                    <p className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                      {lifeSnapshot.openTasks} {lifeSnapshot.openTasks === 1 ? 'task' : 'tasks'}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      Habits {lifeSnapshot.habitsDoneToday}/{lifeSnapshot.totalHabits} ·{' '}
                      {lifeSnapshot.activeProjects} active {lifeSnapshot.activeProjects === 1 ? 'project' : 'projects'}
                    </p>
                  </div>
                  <div className="text-right text-xs font-medium text-violet-700 dark:text-violet-300">
                    Open hub
                  </div>
                </div>
              </button>

              {/* Card 7: Insights & Optional Day-Off Planner */}
              <button
                type="button"
                onClick={() => onNavigate('insights')}
                className="tap-press group sm:col-span-2 rounded-3xl border border-cyan-200/70 dark:border-cyan-400/20 bg-white/95 dark:bg-[#0F1A2E]/95 p-4.5 text-left transition hover:border-cyan-400/60 shadow-sm cursor-pointer"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 shrink-0">
                      <BarChart3 className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        Insights &amp; trends
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        Hours, days off, sleep trends, overtime, time together &amp; optional day-off planner
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs font-medium text-cyan-700 dark:text-cyan-300 shrink-0">
                    <span>Open</span>
                    <ChevronRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5" />
                  </div>
                </div>
              </button>
            </div>
          </section>

          {/* =============================================================== */}
          {/* 4. UPCOMING DAYS OFF                                            */}
          {/* =============================================================== */}
          <section
            aria-label="Upcoming days off"
            className="rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 shadow-sm space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4.5 w-4.5 text-teal-500" />
                <h2 className="font-display text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
                  Upcoming days off
                </h2>
              </div>
              {wellbeingSnapshot.latestSleep && (
                <button
                  type="button"
                  onClick={() => onNavigate('wellbeing')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-300 hover:underline cursor-pointer"
                >
                  <Moon className="h-3.5 w-3.5" />
                  <span>Last sleep {wellbeingSnapshot.latestSleep.durationHours}h</span>
                </button>
              )}
            </div>

            {upcomingDaysOffRuns.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No days off scheduled in the next 60 days.
              </p>
            ) : (
              <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.06]">
                {upcomingDaysOffRuns.map((run, idx) => {
                  const isFirst = idx === 0;
                  return (
                    <button
                      key={run.startDate}
                      type="button"
                      onClick={() => onInspectDate(run.startDate)}
                      className="tap-press w-full min-h-[56px] py-3 flex items-center justify-between gap-4 text-left cursor-pointer rounded-xl -mx-2 px-2 hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.04]"
                    >
                      <div className="flex items-baseline gap-4 min-w-0">
                        <span
                          className={`font-display tabular-nums shrink-0 ${
                            isFirst
                              ? 'text-2xl sm:text-3xl font-bold text-teal-600 dark:text-teal-300'
                              : 'text-lg font-semibold text-teal-600/80 dark:text-teal-300/80'
                          }`}
                        >
                          {run.lengthDays}{' '}
                          <span className="text-sm font-medium">
                            {run.lengthDays === 1 ? 'day' : 'days'}
                          </span>
                        </span>

                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100 tabular-nums truncate">
                          {formatRangeDates(run.startDate, run.endDate)}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 text-xs sm:text-sm text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>{formatRelativeStart(run.startsInDays, run.isCurrent)}</span>
                        <ChevronRight className="w-4 h-4 opacity-60" strokeWidth={1.8} />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
