import type {
  CoupleIdea,
  DayOffAssistantFocus,
  DayOverride,
  ExercisePlan,
  Goal,
  Habit,
  LifeProject,
  LifeTask,
  ManualShift,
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
  TogetherWindow,
  WellbeingCheckin,
} from '../types';
import {
  addDays,
  DEFAULT_TIME_ZONE,
  getIsoDateInTimeZone,
  indexOverrides,
  parseIsoDate,
} from './rotaEngine';
import { findUpcomingDaysOffRuns } from './timelineMath';
import {
  computeTogetherInsights,
  extractAvailabilityBuffers,
  formatUtcInHomeTimeHHMM,
  parseUtcOrLocalTimestamp,
  type HolidayWindow,
  type TogetherInsights,
} from './togetherEngine';
import {
  classifyShiftBucketForDate,
  computeSleepTrendsByShiftType,
  type SleepShiftBucket,
  type SleepTrendBucketStat,
  type WellbeingScheduleInput,
} from './wellbeingEngine';
import {
  computeHoursSummaryForRange,
  getMonthRange,
  getWeekRange,
  getYearRange,
  type HoursRangeSummary,
} from './workAnalytics';

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export interface MonthlyTrendPoint {
  monthKey: string; // YYYY-MM
  label: string;    // e.g. 'Dec'
  workedMinutes: number;
  regularMinutes: number;
  overtimeMinutes: number;
  overtimePaidMinutes: number;
  overtimeToilMinutes: number;
  nightMinutes: number;
  offDays: number;
  workingDays: number;
}

export interface RecentSleepDayPoint {
  date: string;
  shortLabel: string; // e.g. '12'
  weekday: string;
  durationHours: number | null;
  quality: number | null;
  shiftBucket: SleepShiftBucket;
}

export interface UpcomingDayOffDetail {
  date: string;
  weekday: string;
  shortLabel: string;
  prevDayBucket: SleepShiftBucket;
  prevDayLabel: string;
  nextDayBucket: SleepShiftBucket;
  nextDayLabel: string;
  isPostNightRecovery: boolean;
  togetherWindows: Array<{
    startTime: string;
    endTime: string;
    durationMinutes: number;
  }>;
  partnerSharedEvents: Array<{
    title: string;
    startTime: string;
    endTime: string;
  }>;
  ownEvents: Array<{
    title: string;
    startTime: string;
    endTime: string;
  }>;
}

export interface ShiftLifeInsights {
  todayIso: string;
  homeTimeZone: string;
  hasSchedule: boolean;
  hours: {
    week: HoursRangeSummary;
    month: HoursRangeSummary;
    year: HoursRangeSummary;
    weekLabel: string;
    monthLabel: string;
    yearLabel: string;
    nightShareMonthPct: number;
    monthlyTrend: MonthlyTrendPoint[];
  };
  daysOff: {
    monthOffDays: number;
    yearOffDays: number;
    upcomingOffDays30: number;
    upcomingRuns: ReturnType<typeof findUpcomingDaysOffRuns>;
    longestUpcomingRunDays: number;
    upcomingOffDates: UpcomingDayOffDetail[];
  };
  sleep: {
    totalLogs: number;
    recent30Count: number;
    avgHours30: number | null;
    avgQuality30: number | null;
    avgEnergyRecent: number | null;
    avgFatigueRecent: number | null;
    byShiftType: SleepTrendBucketStat[];
    recent14Days: RecentSleepDayPoint[];
  };
  overtime: {
    monthMinutes: number;
    monthPaidMinutes: number;
    monthToilMinutes: number;
    monthWeightedMinutes: number;
    yearMinutes: number;
    yearPaidMinutes: number;
    yearToilMinutes: number;
    yearLogCount: number;
    overtimeShareMonthPct: number;
    monthlyTrend: MonthlyTrendPoint[];
  };
  together: {
    isLinked: boolean;
    partnerFirstName: string;
    nextTogether: TogetherWindow | null;
    togetherMinutes14d: number;
    togetherMinutes30d: number;
    bothOffDays30d: number;
    bestHolidayWindow: HolidayWindow | null;
    openCoupleIdeasCount: number;
    rawInsights: TogetherInsights | null;
  };
  progress: {
    tasksTotal: number;
    tasksCompleted: number;
    tasksOpen: number;
    tasksPct: number;
    habitsCount: number;
    habitsWeeklyDone: number;
    habitsWeeklyTarget: number;
    habitsPct: number;
    bestHabitStreak: number;
    goalsCount: number;
    goalsCompleted: number;
    goalsAvgPct: number;
    projectsTotal: number;
    projectsActive: number;
    projectsChecklistDone: number;
    projectsChecklistTotal: number;
    projectsPct: number;
    savingsGoalsCount: number;
    savingsPct: number;
    sharedSavingsCount: number;
    sharedSavingsPct: number;
    exerciseCompleted30d: number;
    exerciseUpcomingCount: number;
    overallPct: number | null;
  };
}

export interface ComputeInsightsInput {
  nowMs: number;
  homeTimeZone?: string;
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
  // Strictly optional — only populated when actively linked with partner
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
}

function getWeekdayShort(isoDate: string): string {
  const { year, month, day } = parseIsoDate(isoDate);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return SHORT_WEEKDAYS[dow] ?? '';
}

function formatShortDayMonth(isoDate: string): string {
  const { month, day } = parseIsoDate(isoDate);
  return `${day} ${SHORT_MONTHS[month - 1] ?? ''}`;
}

function shiftYearMonth(year: number, month: number, deltaMonths: number): { year: number; month: number } {
  const total = year * 12 + (month - 1) + deltaMonths;
  const nextYear = Math.floor(total / 12);
  const nextMonth = ((total % 12) + 12) % 12 + 1;
  return { year: nextYear, month: nextMonth };
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function extractEventTimeOnDate(
  startAt: string,
  endAt: string,
  targetDate: string,
  timeZone: string
): { startTime: string; endTime: string } | null {
  const sMs = parseUtcOrLocalTimestamp(startAt, timeZone);
  if (Number.isNaN(sMs)) return null;
  const startIso = getIsoDateInTimeZone(sMs, timeZone);
  const eMs = parseUtcOrLocalTimestamp(endAt, timeZone);
  const hasValidEnd = !Number.isNaN(eMs) && eMs > sMs;
  const endIso = hasValidEnd ? getIsoDateInTimeZone(eMs - 1, timeZone) : startIso;

  if (targetDate < startIso || targetDate > endIso) return null;

  return {
    startTime: startIso < targetDate ? '00:00' : formatUtcInHomeTimeHHMM(sMs, timeZone),
    endTime: !hasValidEnd
      ? ''
      : endIso > targetDate
        ? '23:59'
        : formatUtcInHomeTimeHHMM(eMs, timeZone),
  };
}

export function computeShiftLifeInsights(input: ComputeInsightsInput): ShiftLifeInsights {
  const homeTimeZone =
    input.homeTimeZone ||
    input.myAvailability?.homeTimeZone ||
    input.rotaConfig?.timeZone ||
    input.rotaPatterns[0]?.timeZone ||
    DEFAULT_TIME_ZONE;

  const todayIso = getIsoDateInTimeZone(input.nowMs, homeTimeZone);
  const { year: todayYear, month: todayMonth } = parseIsoDate(todayIso);

  const hasSchedule = Boolean(
    input.rotaConfig ||
      input.rotaPatterns.length > 0 ||
      input.manualShifts.length > 0 ||
      input.myPartnerShifts.length > 0
  );

  // 1. Hours summaries (week, month, year)
  const weekBounds = getWeekRange(todayIso);
  const monthBounds = getMonthRange(todayYear, todayMonth);
  const yearBounds = getYearRange(todayYear);

  const weekSummary = computeHoursSummaryForRange({
    startDate: weekBounds.startDate,
    endDate: weekBounds.endDate,
    periodMode: 'week',
    rotaConfig: input.rotaConfig,
    rotaPatterns: input.rotaPatterns,
    shiftTypes: input.shiftTypes,
    dayOverrides: input.dayOverrides,
    manualShifts: input.manualShifts,
    partnerShifts: input.myPartnerShifts,
    overtimeLogs: input.overtimeLogs,
    timeZone: homeTimeZone,
  });

  const monthSummary = computeHoursSummaryForRange({
    startDate: monthBounds.startDate,
    endDate: monthBounds.endDate,
    periodMode: 'month',
    rotaConfig: input.rotaConfig,
    rotaPatterns: input.rotaPatterns,
    shiftTypes: input.shiftTypes,
    dayOverrides: input.dayOverrides,
    manualShifts: input.manualShifts,
    partnerShifts: input.myPartnerShifts,
    overtimeLogs: input.overtimeLogs,
    timeZone: homeTimeZone,
  });

  const yearSummary = computeHoursSummaryForRange({
    startDate: yearBounds.startDate,
    endDate: yearBounds.endDate,
    periodMode: 'year',
    rotaConfig: input.rotaConfig,
    rotaPatterns: input.rotaPatterns,
    shiftTypes: input.shiftTypes,
    dayOverrides: input.dayOverrides,
    manualShifts: input.manualShifts,
    partnerShifts: input.myPartnerShifts,
    overtimeLogs: input.overtimeLogs,
    timeZone: homeTimeZone,
  });

  // 6-month rolling trend (5 months ago .. current month)
  const monthlyTrend: MonthlyTrendPoint[] = [];
  for (let delta = -5; delta <= 0; delta++) {
    const ym = shiftYearMonth(todayYear, todayMonth, delta);
    const bounds = getMonthRange(ym.year, ym.month);
    const summary =
      delta === 0
        ? monthSummary
        : computeHoursSummaryForRange({
            startDate: bounds.startDate,
            endDate: bounds.endDate,
            periodMode: 'month',
            rotaConfig: input.rotaConfig,
            rotaPatterns: input.rotaPatterns,
            shiftTypes: input.shiftTypes,
            dayOverrides: input.dayOverrides,
            manualShifts: input.manualShifts,
            partnerShifts: input.myPartnerShifts,
            overtimeLogs: input.overtimeLogs,
            timeZone: homeTimeZone,
          });
    monthlyTrend.push({
      monthKey: `${ym.year}-${String(ym.month).padStart(2, '0')}`,
      label: SHORT_MONTHS[ym.month - 1] ?? '',
      workedMinutes: summary.totalWorkedMinutes,
      regularMinutes: summary.regularMinutes + summary.importedMinutes,
      overtimeMinutes: summary.totalOvertimeMinutes,
      overtimePaidMinutes: summary.overtimePaidMinutes + summary.overrideOvertimeMinutes,
      overtimeToilMinutes: summary.overtimeToilMinutes,
      nightMinutes: summary.nightMinutes,
      offDays: summary.offDays,
      workingDays: summary.workingDays,
    });
  }

  const nightShareMonthPct =
    monthSummary.totalWorkedMinutes > 0
      ? clampPct((monthSummary.nightMinutes / monthSummary.totalWorkedMinutes) * 100)
      : 0;

  // 2. Partner together insights (ONLY when linked)
  const isLinked = Boolean(input.partnership);
  const partnerFirstName = (input.partnerDisplayName || '').trim().split(/\s+/)[0] || 'Partner';
  let togetherRaw: TogetherInsights | null = null;
  let togetherMinutes14d = 0;
  let togetherMinutes30d = 0;
  let bothOffDays30d = 0;

  if (isLinked) {
    const myBuffers = extractAvailabilityBuffers(input.myAvailability);
    const partnerBuffers = extractAvailabilityBuffers(input.partnerAvailability);
    togetherRaw = computeTogetherInsights({
      nowMs: input.nowMs,
      homeTimeZone,
      mySchedule: {
        rotaConfig: input.rotaConfig,
        rotaPatterns: input.rotaPatterns,
        shiftTypes: input.shiftTypes,
        dayOverrides: input.dayOverrides,
        manualShifts: input.manualShifts,
        partnerShifts: input.myPartnerShifts,
        buffers: myBuffers,
        homeTimeZone,
      },
      partnerSchedule: {
        rotaConfig: input.partnerRotaConfig,
        rotaPatterns: input.partnerRotaPatterns,
        shiftTypes: input.partnerShiftTypes,
        dayOverrides: [],
        manualShifts: input.partnerManualShifts,
        partnerShifts: input.partnerShifts,
        buffers: partnerBuffers,
        homeTimeZone:
          input.partnerAvailability?.homeTimeZone ||
          input.partnerRotaConfig?.timeZone ||
          input.partnerRotaPatterns[0]?.timeZone ||
          homeTimeZone,
      },
    });

    const date14 = addDays(todayIso, 13);
    const date30 = addDays(todayIso, 29);
    for (const w of togetherRaw.upcomingTogetherWindows) {
      if (w.date >= todayIso && w.date <= date14) {
        togetherMinutes14d += w.durationMinutes;
      }
      if (w.date >= todayIso && w.date <= date30) {
        togetherMinutes30d += w.durationMinutes;
      }
    }
    bothOffDays30d = togetherRaw.bothOffDates.filter(
      (d) => d >= todayIso && d <= date30
    ).length;
  }

  // 3. Days off analysis + detailed upcoming off-day cards (used by Insights & optional assistant)
  const overridesMap = indexOverrides(input.dayOverrides);
  const scheduleInput: WellbeingScheduleInput = {
    rotaConfig: input.rotaConfig,
    rotaPatterns: input.rotaPatterns,
    shiftTypes: input.shiftTypes,
    dayOverrides: overridesMap,
    manualShifts: input.manualShifts,
    partnerShifts: input.myPartnerShifts,
  };

  const upcomingRuns = findUpcomingDaysOffRuns(
    input.nowMs,
    input.rotaConfig,
    input.shiftTypes,
    input.dayOverrides,
    input.manualShifts,
    4,
    60,
    input.rotaPatterns,
    input.myPartnerShifts,
    homeTimeZone
  );

  const longestUpcomingRunDays = upcomingRuns.reduce(
    (max, r) => Math.max(max, r.lengthDays),
    0
  );

  let upcomingOffDays30 = 0;
  const upcomingOffDates: UpcomingDayOffDetail[] = [];

  for (let i = 0; i < 30; i++) {
    const dateKey = addDays(todayIso, i);
    const todayInfo = classifyShiftBucketForDate(dateKey, scheduleInput, homeTimeZone);
    if (todayInfo.bucket === 'off') {
      upcomingOffDays30 += 1;
      if (upcomingOffDates.length < 10) {
        const prevInfo = classifyShiftBucketForDate(
          addDays(dateKey, -1),
          scheduleInput,
          homeTimeZone
        );
        const nextInfo = classifyShiftBucketForDate(
          addDays(dateKey, 1),
          scheduleInput,
          homeTimeZone
        );

        const dayTogetherWindows = togetherRaw
          ? togetherRaw.upcomingTogetherWindows
              .filter((w) => w.date === dateKey)
              .map((w) => ({
                startTime: w.startTimeLabel,
                endTime: w.endTimeLabel,
                durationMinutes: w.durationMinutes,
              }))
          : [];

        const ownEvents: Array<{ title: string; startTime: string; endTime: string }> = [];
        for (const ev of [...input.privateEvents, ...input.sharedEvents]) {
          if (ev.completed) continue;
          const t = extractEventTimeOnDate(ev.startAt, ev.endAt, dateKey, homeTimeZone);
          if (t) {
            ownEvents.push({
              title: ev.title,
              startTime: t.startTime,
              endTime: t.endTime,
            });
          }
        }

        const partnerDaySharedEvents: Array<{ title: string; startTime: string; endTime: string }> = [];
        if (isLinked) {
          for (const ev of input.partnerSharedEvents) {
            if (ev.completed) continue;
            const t = extractEventTimeOnDate(ev.startAt, ev.endAt, dateKey, homeTimeZone);
            if (t) {
              partnerDaySharedEvents.push({
                title: ev.title,
                startTime: t.startTime,
                endTime: t.endTime,
              });
            }
          }
        }

        upcomingOffDates.push({
          date: dateKey,
          weekday: getWeekdayShort(dateKey),
          shortLabel: formatShortDayMonth(dateKey),
          prevDayBucket: prevInfo.bucket,
          prevDayLabel: prevInfo.label,
          nextDayBucket: nextInfo.bucket,
          nextDayLabel: nextInfo.label,
          isPostNightRecovery: prevInfo.bucket === 'night',
          togetherWindows: dayTogetherWindows,
          partnerSharedEvents: partnerDaySharedEvents,
          ownEvents,
        });
      }
    }
  }

  // 4. Sleep trends (strictly private)
  const cutoff30 = addDays(todayIso, -29);
  const recent30Sleep = input.sleepLogs.filter((l) => l.date >= cutoff30 && l.date <= todayIso);
  const avgHours30 =
    recent30Sleep.length > 0
      ? Math.round(
          (recent30Sleep.reduce((sum, l) => sum + l.durationHours, 0) / recent30Sleep.length) * 10
        ) / 10
      : null;
  const avgQuality30 =
    recent30Sleep.length > 0
      ? Math.round(
          (recent30Sleep.reduce((sum, l) => sum + l.quality, 0) / recent30Sleep.length) * 10
        ) / 10
      : null;

  const cutoff14 = addDays(todayIso, -13);
  const recentCheckins = input.wellbeingCheckins.filter(
    (c) => c.date >= cutoff14 && c.date <= todayIso
  );
  const avgEnergyRecent =
    recentCheckins.length > 0
      ? Math.round(
          (recentCheckins.reduce((sum, c) => sum + c.energyLevel, 0) / recentCheckins.length) * 10
        ) / 10
      : null;
  const avgFatigueRecent =
    recentCheckins.length > 0
      ? Math.round(
          (recentCheckins.reduce((sum, c) => sum + c.fatigueLevel, 0) / recentCheckins.length) * 10
        ) / 10
      : null;

  const sleepByShiftType = computeSleepTrendsByShiftType(
    input.sleepLogs,
    scheduleInput,
    homeTimeZone
  );

  // Build 14-day sleep bar chart points (earliest -> today)
  const sleepByDate = new Map<string, SleepLog[]>();
  for (const l of input.sleepLogs) {
    const arr = sleepByDate.get(l.date) ?? [];
    arr.push(l);
    sleepByDate.set(l.date, arr);
  }
  const recent14Days: RecentSleepDayPoint[] = [];
  for (let d = -13; d <= 0; d++) {
    const dateKey = addDays(todayIso, d);
    const logs = sleepByDate.get(dateKey) ?? [];
    const totalH =
      logs.length > 0
        ? Math.round(logs.reduce((acc, l) => acc + l.durationHours, 0) * 10) / 10
        : null;
    const avgQ =
      logs.length > 0
        ? Math.round((logs.reduce((acc, l) => acc + l.quality, 0) / logs.length) * 10) / 10
        : null;
    const { bucket } = classifyShiftBucketForDate(dateKey, scheduleInput, homeTimeZone);
    recent14Days.push({
      date: dateKey,
      shortLabel: String(parseIsoDate(dateKey).day),
      weekday: getWeekdayShort(dateKey),
      durationHours: totalH,
      quality: avgQ,
      shiftBucket: bucket,
    });
  }

  // 5. Overtime totals
  const overtimeShareMonthPct =
    monthSummary.totalWorkedMinutes > 0
      ? clampPct((monthSummary.totalOvertimeMinutes / monthSummary.totalWorkedMinutes) * 100)
      : 0;
  const yearOtLogsCount = input.overtimeLogs.filter(
    (l) => l.date >= yearBounds.startDate && l.date <= yearBounds.endDate
  ).length;

  // 6. Life & Savings Progress
  const tasksTotal = input.lifeTasks.length;
  const tasksCompleted = input.lifeTasks.filter((t) => t.completed).length;
  const tasksOpen = tasksTotal - tasksCompleted;
  const tasksPct = tasksTotal > 0 ? clampPct((tasksCompleted / tasksTotal) * 100) : 0;

  const weekStart = weekBounds.startDate;
  const weekEnd = weekBounds.endDate;
  let habitsWeeklyDone = 0;
  let habitsWeeklyTarget = 0;
  let bestHabitStreak = 0;
  for (const h of input.habits) {
    habitsWeeklyTarget += Math.max(1, h.targetPerWeek);
    const doneThisWeek = h.completedDates.filter((d) => d >= weekStart && d <= weekEnd).length;
    habitsWeeklyDone += Math.min(doneThisWeek, Math.max(1, h.targetPerWeek));
    if (h.streakCount > bestHabitStreak) bestHabitStreak = h.streakCount;
  }
  const habitsPct =
    habitsWeeklyTarget > 0 ? clampPct((habitsWeeklyDone / habitsWeeklyTarget) * 100) : 0;

  const goalsCount = input.goals.length;
  let goalsPctSum = 0;
  let goalsCompleted = 0;
  for (const g of input.goals) {
    const pct = g.targetValue > 0 ? clampPct((g.currentValue / g.targetValue) * 100) : 0;
    goalsPctSum += pct;
    if (pct >= 100) goalsCompleted += 1;
  }
  const goalsAvgPct = goalsCount > 0 ? Math.round(goalsPctSum / goalsCount) : 0;

  const projectsTotal = input.projects.length;
  const projectsActive = input.projects.filter((p) => p.status === 'active').length;
  let projectsChecklistDone = 0;
  let projectsChecklistTotal = 0;
  for (const p of input.projects) {
    for (const raw of p.checklist) {
      projectsChecklistTotal += 1;
      if (raw.startsWith('1:')) projectsChecklistDone += 1;
    }
  }
  const projectsPct =
    projectsChecklistTotal > 0
      ? clampPct((projectsChecklistDone / projectsChecklistTotal) * 100)
      : projectsTotal > 0
        ? clampPct((input.projects.filter((p) => p.status === 'done').length / projectsTotal) * 100)
        : 0;

  const savingsGoalsCount = input.savingsGoals.length;
  const savingsCurrentTotal = input.savingsGoals.reduce((acc, g) => acc + g.currentAmount, 0);
  const savingsTargetTotal = input.savingsGoals.reduce((acc, g) => acc + g.targetAmount, 0);
  const savingsPct =
    savingsTargetTotal > 0 ? clampPct((savingsCurrentTotal / savingsTargetTotal) * 100) : 0;

  const sharedSavingsCount = isLinked ? input.sharedSavingsGoals.length : 0;
  const sharedSavingsCur = isLinked
    ? input.sharedSavingsGoals.reduce((acc, g) => acc + g.currentAmount, 0)
    : 0;
  const sharedSavingsTgt = isLinked
    ? input.sharedSavingsGoals.reduce((acc, g) => acc + g.targetAmount, 0)
    : 0;
  const sharedSavingsPct =
    sharedSavingsTgt > 0 ? clampPct((sharedSavingsCur / sharedSavingsTgt) * 100) : 0;

  const exerciseCompleted30d = input.exercisePlans.filter(
    (p) => p.completed && p.date >= cutoff30 && p.date <= todayIso
  ).length;
  const exerciseUpcomingCount = input.exercisePlans.filter(
    (p) => !p.completed && p.date >= todayIso
  ).length;

  const activeProgressScores: number[] = [];
  if (tasksTotal > 0) activeProgressScores.push(tasksPct);
  if (input.habits.length > 0) activeProgressScores.push(habitsPct);
  if (goalsCount > 0) activeProgressScores.push(goalsAvgPct);
  if (projectsTotal > 0) activeProgressScores.push(projectsPct);
  if (savingsGoalsCount > 0) activeProgressScores.push(savingsPct);

  const overallPct =
    activeProgressScores.length > 0
      ? Math.round(
          activeProgressScores.reduce((sum, v) => sum + v, 0) / activeProgressScores.length
        )
      : null;

  return {
    todayIso,
    homeTimeZone,
    hasSchedule,
    hours: {
      week: weekSummary,
      month: monthSummary,
      year: yearSummary,
      weekLabel: weekBounds.label,
      monthLabel: monthBounds.label,
      yearLabel: yearBounds.label,
      nightShareMonthPct,
      monthlyTrend,
    },
    daysOff: {
      monthOffDays: monthSummary.offDays,
      yearOffDays: yearSummary.offDays,
      upcomingOffDays30,
      upcomingRuns,
      longestUpcomingRunDays,
      upcomingOffDates,
    },
    sleep: {
      totalLogs: input.sleepLogs.length,
      recent30Count: recent30Sleep.length,
      avgHours30,
      avgQuality30,
      avgEnergyRecent,
      avgFatigueRecent,
      byShiftType: sleepByShiftType,
      recent14Days,
    },
    overtime: {
      monthMinutes: monthSummary.totalOvertimeMinutes,
      monthPaidMinutes: monthSummary.overtimePaidMinutes + monthSummary.overrideOvertimeMinutes,
      monthToilMinutes: monthSummary.overtimeToilMinutes,
      monthWeightedMinutes: monthSummary.overtimeWeightedMinutes,
      yearMinutes: yearSummary.totalOvertimeMinutes,
      yearPaidMinutes: yearSummary.overtimePaidMinutes + yearSummary.overrideOvertimeMinutes,
      yearToilMinutes: yearSummary.overtimeToilMinutes,
      yearLogCount: yearOtLogsCount,
      overtimeShareMonthPct,
      monthlyTrend,
    },
    together: {
      isLinked,
      partnerFirstName,
      nextTogether: togetherRaw?.nextTogetherWindow ?? null,
      togetherMinutes14d,
      togetherMinutes30d,
      bothOffDays30d,
      bestHolidayWindow: togetherRaw?.holidayWindows12Months?.[0] ?? null,
      openCoupleIdeasCount: isLinked ? input.coupleIdeas.filter((i) => !i.done).length : 0,
      rawInsights: togetherRaw,
    },
    progress: {
      tasksTotal,
      tasksCompleted,
      tasksOpen,
      tasksPct,
      habitsCount: input.habits.length,
      habitsWeeklyDone,
      habitsWeeklyTarget,
      habitsPct,
      bestHabitStreak,
      goalsCount,
      goalsCompleted,
      goalsAvgPct,
      projectsTotal,
      projectsActive,
      projectsChecklistDone,
      projectsChecklistTotal,
      projectsPct,
      savingsGoalsCount,
      savingsPct,
      sharedSavingsCount,
      sharedSavingsPct,
      exerciseCompleted30d,
      exerciseUpcomingCount,
      overallPct,
    },
  };
}

// ============================================================================
// OPTIONAL DAY-OFF AI ASSISTANT — STRICT PRIVACY-SCOPED PAYLOAD BUILDER
// ============================================================================

export interface DayOffAssistantRequestPayload {
  homeTimeZone: string;
  focus: DayOffAssistantFocus;
  userNote: string;
  partnerLinked: boolean;
  partnerFirstName: string;
  daysOff: Array<{
    date: string;
    weekday: string;
    prevDayShift: string;
    nextDayShift: string;
    isPostNightRecovery: boolean;
    existingOwnEvents: Array<{ title: string; startTime: string; endTime: string }>;
    partnerTogetherWindows: Array<{ startTime: string; endTime: string; durationMinutes: number }>;
    partnerSharedEvents: Array<{ title: string; startTime: string; endTime: string }>;
  }>;
  sleepAndEnergySummary: {
    avgSleepHoursRecent: number | null;
    postNightAvgSleepHours: number | null;
    avgEnergyOutOf5: number | null;
    avgFatigueOutOf5: number | null;
  };
  openTasks: Array<{ title: string; priority: string; dueDate: string }>;
  activeGoals: Array<{ title: string; progressPct: number }>;
  coupleIdeas: Array<{ title: string; category: string; durationBucket: string }>;
}

export interface AssistantDataDisclosure {
  includedItems: Array<{
    source: 'your_data' | 'partner_shared';
    label: string;
    detail: string;
  }>;
  neverIncluded: string[];
}

function stripSensitivePatterns(text: string, maxLen: number): string {
  return String(text || '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Builds the exact minimal, privacy-scoped payload sent to `/api/day-off-assistant`
 * ONLY when the user has explicitly turned the assistant on and tapped "Suggest plans".
 *
 * Strictly includes:
 * - Only the user's own schedule context, aggregate sleep/energy numbers, open task titles, and goal titles
 * - Plus ONLY what a linked partner already explicitly shares (mutual free windows, shared events, couple ideas)
 *
 * Strictly EXCLUDES:
 * - Pay rates, salary, bills, expenses, budgets, savings amounts
 * - Private notes, journals, sickness details, raw sleep notes, task notes
 * - Any private partner data (which is also blocked at Firestore rules level)
 */
export function buildDayOffAssistantPayload(params: {
  insights: ShiftLifeInsights;
  selectedDates: string[];
  focus: DayOffAssistantFocus;
  userNote: string;
  lifeTasks: LifeTask[];
  goals: Goal[];
  coupleIdeas: CoupleIdea[];
}): {
  payload: DayOffAssistantRequestPayload;
  disclosure: AssistantDataDisclosure;
} {
  const { insights } = params;
  const chosenDates =
    params.selectedDates.length > 0
      ? params.selectedDates.slice(0, 3)
      : insights.daysOff.upcomingOffDates.slice(0, 2).map((d) => d.date);

  const selectedOffDetails = chosenDates
    .map((dt) => insights.daysOff.upcomingOffDates.find((d) => d.date === dt))
    .filter((d): d is UpcomingDayOffDetail => Boolean(d));

  const nightSleepStat = insights.sleep.byShiftType.find((s) => s.bucket === 'night');

  // Open tasks: titles, priority, due date ONLY (never task notes)
  const priorityOrder: Record<string, number> = { high: 0, medium: 1, low: 2 };
  const openTasks = [...params.lifeTasks]
    .filter((t) => !t.completed)
    .sort((a, b) => (priorityOrder[a.priority] ?? 1) - (priorityOrder[b.priority] ?? 1))
    .slice(0, 8)
    .map((t) => ({
      title: stripSensitivePatterns(t.title, 70),
      priority: t.priority,
      dueDate: t.dueDate,
    }))
    .filter((t) => t.title.length > 0);

  // Active goals: title & % progress ONLY (never notes or financial amounts)
  const activeGoals = params.goals
    .filter((g) => g.targetValue > 0 && g.currentValue < g.targetValue)
    .slice(0, 5)
    .map((g) => ({
      title: stripSensitivePatterns(g.title, 70),
      progressPct: clampPct((g.currentValue / g.targetValue) * 100),
    }))
    .filter((g) => g.title.length > 0);

  // Partner-shared couple ideas ONLY when linked
  const coupleIdeas = insights.together.isLinked
    ? params.coupleIdeas
        .filter((i) => !i.done)
        .slice(0, 6)
        .map((i) => ({
          title: stripSensitivePatterns(i.title, 70),
          category: i.category,
          durationBucket: i.durationBucket,
        }))
        .filter((i) => i.title.length > 0)
    : [];

  const daysOffPayload = selectedOffDetails.map((d) => ({
    date: d.date,
    weekday: d.weekday,
    prevDayShift: stripSensitivePatterns(d.prevDayLabel, 40),
    nextDayShift: stripSensitivePatterns(d.nextDayLabel, 40),
    isPostNightRecovery: d.isPostNightRecovery,
    existingOwnEvents: d.ownEvents.slice(0, 5).map((ev) => ({
      title: stripSensitivePatterns(ev.title, 60),
      startTime: ev.startTime,
      endTime: ev.endTime,
    })),
    partnerTogetherWindows: insights.together.isLinked ? d.togetherWindows.slice(0, 4) : [],
    partnerSharedEvents: insights.together.isLinked
      ? d.partnerSharedEvents.slice(0, 4).map((ev) => ({
          title: stripSensitivePatterns(ev.title, 60),
          startTime: ev.startTime,
          endTime: ev.endTime,
        }))
      : [],
  }));

  const payload: DayOffAssistantRequestPayload = {
    homeTimeZone: insights.homeTimeZone,
    focus: params.focus,
    userNote: stripSensitivePatterns(params.userNote, 200),
    partnerLinked: insights.together.isLinked,
    partnerFirstName: insights.together.isLinked ? insights.together.partnerFirstName : '',
    daysOff: daysOffPayload,
    sleepAndEnergySummary: {
      avgSleepHoursRecent: insights.sleep.avgHours30,
      postNightAvgSleepHours: nightSleepStat ? nightSleepStat.avgHours : null,
      avgEnergyOutOf5: insights.sleep.avgEnergyRecent,
      avgFatigueOutOf5: insights.sleep.avgFatigueRecent,
    },
    openTasks,
    activeGoals,
    coupleIdeas,
  };

  const includedItems: AssistantDataDisclosure['includedItems'] = [
    {
      source: 'your_data',
      label: 'Selected days off & surrounding shifts',
      detail:
        daysOffPayload.length > 0
          ? daysOffPayload
              .map((d) => `${d.weekday} ${formatShortDayMonth(d.date)}${d.isPostNightRecovery ? ' (after night shift)' : ''}`)
              .join(', ')
          : 'No upcoming days off selected yet',
    },
    {
      source: 'your_data',
      label: 'Recent sleep & energy averages only',
      detail:
        payload.sleepAndEnergySummary.avgSleepHoursRecent !== null
          ? `Avg ${payload.sleepAndEnergySummary.avgSleepHoursRecent}h sleep${
              payload.sleepAndEnergySummary.avgFatigueOutOf5 !== null
                ? ` · fatigue ${payload.sleepAndEnergySummary.avgFatigueOutOf5}/5`
                : ''
            } (no private journal notes)`
          : 'No recent sleep logs — only shift timing will be used',
    },
    {
      source: 'your_data',
      label: 'Open task & goal titles',
      detail:
        openTasks.length + activeGoals.length > 0
          ? `${openTasks.length} open ${openTasks.length === 1 ? 'task' : 'tasks'} · ${activeGoals.length} active ${activeGoals.length === 1 ? 'goal' : 'goals'} (titles only)`
          : 'None open right now',
    },
  ];

  if (insights.together.isLinked) {
    const totalTogetherWin = daysOffPayload.reduce(
      (sum, d) => sum + d.partnerTogetherWindows.length,
      0
    );
    includedItems.push({
      source: 'partner_shared',
      label: `Time together & ideas already shared with ${insights.together.partnerFirstName}`,
      detail: `${totalTogetherWin} shared free ${totalTogetherWin === 1 ? 'window' : 'windows'} on these days · ${coupleIdeas.length} saved couple ${coupleIdeas.length === 1 ? 'idea' : 'ideas'}`,
    });
  }

  return {
    payload,
    disclosure: {
      includedItems,
      neverIncluded: [
        'Pay rates, salary, bills, expenses, budgets, or savings amounts',
        'Private notes, sleep notes, task notes, or sickness records',
        'Any private partner data (never accessible to your account)',
        'Your email address or employer details',
      ],
    },
  };
}
