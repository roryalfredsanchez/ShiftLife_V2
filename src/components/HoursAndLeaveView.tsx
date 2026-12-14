import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Lock,
  Pencil,
  Plus,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DayOverride,
  LeaveAllowanceConfig,
  LeaveAllowanceUnit,
  ManualShift,
  OvertimeCompensation,
  OvertimeLog,
  PartnerShift,
  RotaConfig,
  RotaPattern,
  ShiftType,
} from '../types';
import {
  deleteDayOverride,
  deleteOvertimeLog,
  saveAnnualLeaveBatch,
  saveLeaveAllowance,
  saveOvertimeLog,
} from '../services/firestoreService';
import {
  addDays,
  computeWallClockShiftMetrics,
  DEFAULT_TIME_ZONE,
  diffDays,
  formatMinutesAsHours,
  getIsoDateInTimeZone,
  indexShiftTypes,
  parseIsoDate,
  resolveBasePatternShiftForDate,
} from '../utils/rotaEngine';
import {
  computeHoursSummaryForRange,
  computeLeaveBalanceSummary,
  DEFAULT_LEAVE_ALLOWANCE,
  formatLeaveAmount,
  getMonthRange,
  getWeekRange,
  getYearRange,
  type HoursPeriodMode,
} from '../utils/workAnalytics';

interface Props {
  uid: string;
  homeTimeZone?: string;
  shiftTypes: ShiftType[];
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  partnerShifts: PartnerShift[];
  leaveAllowance: LeaveAllowanceConfig | null;
  overtimeLogs: OvertimeLog[];
  isOnline: boolean;
  onInspectDate: (dateIso: string) => void;
}

type SectionTab = 'hours' | 'leave' | 'overtime';

const MONTH_OPTIONS = [
  { value: 1, label: 'January' },
  { value: 2, label: 'February' },
  { value: 3, label: 'March' },
  { value: 4, label: 'April' },
  { value: 5, label: 'May' },
  { value: 6, label: 'June' },
  { value: 7, label: 'July' },
  { value: 8, label: 'August' },
  { value: 9, label: 'September' },
  { value: 10, label: 'October' },
  { value: 11, label: 'November' },
  { value: 12, label: 'December' },
];

const MULTIPLIER_PRESETS = [1.0, 1.25, 1.5, 2.0];

function formatReadableDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

function formatCompactHours(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  if (safe === 0) return '0h';
  const h = safe / 60;
  return Number.isInteger(h) ? `${h}h` : `${h.toFixed(1)}h`;
}

export const HoursAndLeaveView: React.FC<Props> = ({
  uid,
  homeTimeZone,
  shiftTypes,
  rotaConfig,
  rotaPatterns,
  dayOverrides,
  manualShifts,
  partnerShifts,
  leaveAllowance,
  overtimeLogs,
  isOnline,
  onInspectDate,
}) => {
  const timeZone =
    homeTimeZone || rotaConfig?.timeZone || rotaPatterns[0]?.timeZone || DEFAULT_TIME_ZONE;
  const todayIso = getIsoDateInTimeZone(Date.now(), timeZone);
  const todayParts = parseIsoDate(todayIso);

  const [activeTab, setActiveTab] = useState<SectionTab>('hours');

  // --- HOURS TAB STATE ---
  const [periodMode, setPeriodMode] = useState<HoursPeriodMode>('week');
  const [weekAnchorIso, setWeekAnchorIso] = useState<string>(todayIso);
  const [selectedMonth, setSelectedMonth] = useState<{ year: number; month: number }>({
    year: todayParts.year,
    month: todayParts.month,
  });
  const [selectedYear, setSelectedYear] = useState<number>(todayParts.year);

  const periodBounds = useMemo(() => {
    if (periodMode === 'week') return getWeekRange(weekAnchorIso);
    if (periodMode === 'month') return getMonthRange(selectedMonth.year, selectedMonth.month);
    return getYearRange(selectedYear);
  }, [periodMode, weekAnchorIso, selectedMonth, selectedYear]);

  const hoursSummary = useMemo(
    () =>
      computeHoursSummaryForRange({
        startDate: periodBounds.startDate,
        endDate: periodBounds.endDate,
        periodMode,
        rotaConfig,
        rotaPatterns,
        shiftTypes,
        dayOverrides,
        manualShifts,
        partnerShifts,
        overtimeLogs,
        timeZone,
      }),
    [
      periodBounds,
      periodMode,
      rotaConfig,
      rotaPatterns,
      shiftTypes,
      dayOverrides,
      manualShifts,
      partnerShifts,
      overtimeLogs,
      timeZone,
    ]
  );

  const maxBucketMinutes = useMemo(
    () => Math.max(60, ...hoursSummary.buckets.map((b) => b.totalMinutes)),
    [hoursSummary.buckets]
  );

  const stepPeriod = (delta: number) => {
    if (periodMode === 'week') {
      setWeekAnchorIso((prev) => addDays(prev, delta * 7));
    } else if (periodMode === 'month') {
      setSelectedMonth((prev) => {
        const dt = new Date(Date.UTC(prev.year, prev.month - 1 + delta, 1));
        return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1 };
      });
    } else {
      setSelectedYear((prev) => prev + delta);
    }
  };

  const resetPeriodToToday = () => {
    setWeekAnchorIso(todayIso);
    setSelectedMonth({ year: todayParts.year, month: todayParts.month });
    setSelectedYear(todayParts.year);
  };

  const isViewingCurrentPeriod = useMemo(
    () => todayIso >= periodBounds.startDate && todayIso <= periodBounds.endDate,
    [todayIso, periodBounds]
  );

  // --- ANNUAL LEAVE TAB STATE ---
  const [leaveYearOffset, setLeaveYearOffset] = useState<number>(0);
  const [showAllowanceEditor, setShowAllowanceEditor] = useState<boolean>(false);
  const [alUnit, setAlUnit] = useState<LeaveAllowanceUnit>(
    leaveAllowance?.unit ?? DEFAULT_LEAVE_ALLOWANCE.unit
  );
  const [alAnnual, setAlAnnual] = useState<string>(
    String(leaveAllowance?.annualAllowance ?? DEFAULT_LEAVE_ALLOWANCE.annualAllowance)
  );
  const [alCarried, setAlCarried] = useState<string>(
    String(leaveAllowance?.carriedOver ?? DEFAULT_LEAVE_ALLOWANCE.carriedOver)
  );
  const [alStartMonth, setAlStartMonth] = useState<number>(
    leaveAllowance?.leaveYearStartMonth ?? DEFAULT_LEAVE_ALLOWANCE.leaveYearStartMonth
  );
  const [alStartDay, setAlStartDay] = useState<number>(
    leaveAllowance?.leaveYearStartDay ?? DEFAULT_LEAVE_ALLOWANCE.leaveYearStartDay
  );
  const [savingAllowance, setSavingAllowance] = useState(false);
  const [allowanceMessage, setAllowanceMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!leaveAllowance) return;
    setAlUnit(leaveAllowance.unit);
    setAlAnnual(String(leaveAllowance.annualAllowance));
    setAlCarried(String(leaveAllowance.carriedOver));
    setAlStartMonth(leaveAllowance.leaveYearStartMonth);
    setAlStartDay(leaveAllowance.leaveYearStartDay);
  }, [leaveAllowance]);

  // Quick Book Annual Leave form
  const [bookStartDate, setBookStartDate] = useState<string>(todayIso);
  const [bookEndDate, setBookEndDate] = useState<string>(todayIso);
  const [skipRestDays, setSkipRestDays] = useState<boolean>(true);
  const [bookNote, setBookNote] = useState<string>('');
  const [bookingLeave, setBookingLeave] = useState(false);
  const [bookMessage, setBookMessage] = useState<string | null>(null);

  const leaveSummary = useMemo(
    () =>
      computeLeaveBalanceSummary({
        todayIso,
        allowanceConfig: leaveAllowance,
        dayOverrides,
        rotaConfig,
        rotaPatterns,
        shiftTypes,
        yearOffset: leaveYearOffset,
      }),
    [todayIso, leaveAllowance, dayOverrides, rotaConfig, rotaPatterns, shiftTypes, leaveYearOffset]
  );

  const shiftTypesById = useMemo(() => indexShiftTypes(shiftTypes), [shiftTypes]);

  const candidateLeaveDates = useMemo(() => {
    if (!bookStartDate) return [];
    const end = bookEndDate && bookEndDate >= bookStartDate ? bookEndDate : bookStartDate;
    const span = Math.min(60, diffDays(bookStartDate, end) + 1);
    const hasAnyPattern =
      rotaPatterns.some((p) => p.cycleDays.length > 0) ||
      Boolean(rotaConfig && rotaConfig.cycleDays.length > 0);
    const dates: string[] = [];
    for (let i = 0; i < span; i++) {
      const d = addDays(bookStartDate, i);
      if (skipRestDays && hasAnyPattern) {
        const base = resolveBasePatternShiftForDate(d, rotaConfig, shiftTypesById, rotaPatterns);
        if (!base) continue;
      }
      dates.push(d);
    }
    return dates;
  }, [bookStartDate, bookEndDate, skipRestDays, rotaConfig, rotaPatterns, shiftTypesById]);

  const handleSaveAllowance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) return;
    setSavingAllowance(true);
    setAllowanceMessage(null);
    try {
      await saveLeaveAllowance(uid, {
        unit: alUnit,
        annualAllowance: Number(alAnnual) || 0,
        carriedOver: Number(alCarried) || 0,
        leaveYearStartMonth: alStartMonth,
        leaveYearStartDay: alStartDay,
      });
      setShowAllowanceEditor(false);
      setAllowanceMessage('Allowance saved.');
      setTimeout(() => setAllowanceMessage(null), 3500);
    } catch (err) {
      setAllowanceMessage(err instanceof Error ? err.message : 'Unable to save allowance.');
    } finally {
      setSavingAllowance(false);
    }
  };

  const handleBookLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline || candidateLeaveDates.length === 0) return;
    setBookingLeave(true);
    setBookMessage(null);
    try {
      const count = await saveAnnualLeaveBatch(uid, candidateLeaveDates, bookNote.trim());
      setBookNote('');
      setBookMessage(
        `Booked ${count} annual leave ${count === 1 ? 'day' : 'days'}.`
      );
      setTimeout(() => setBookMessage(null), 4000);
    } catch (err) {
      setBookMessage(err instanceof Error ? err.message : 'Unable to book annual leave.');
    } finally {
      setBookingLeave(false);
    }
  };

  // --- OVERTIME TAB STATE ---
  const [editingOtId, setEditingOtId] = useState<string | null>(null);
  const [otDate, setOtDate] = useState<string>(todayIso);
  const [otLabel, setOtLabel] = useState<string>('Overtime');
  const [otInputMode, setOtInputMode] = useState<'duration' | 'times'>('duration');
  const [otHours, setOtHours] = useState<string>('4');
  const [otMins, setOtMins] = useState<string>('0');
  const [otStartTime, setOtStartTime] = useState<string>('07:00');
  const [otEndTime, setOtEndTime] = useState<string>('11:00');
  const [otCompensation, setOtCompensation] = useState<OvertimeCompensation>('paid');
  const [otMultiplier, setOtMultiplier] = useState<number>(1.5);
  const [otNote, setOtNote] = useState<string>('');
  const [savingOt, setSavingOt] = useState(false);
  const [otError, setOtError] = useState<string | null>(null);
  const [otSavedBanner, setOtSavedBanner] = useState<string | null>(null);

  const computedOtMinutes = useMemo(() => {
    if (otInputMode === 'times') {
      return computeWallClockShiftMetrics(otStartTime, otEndTime).naiveMinutes;
    }
    const h = Math.max(0, Math.min(24, Number(otHours) || 0));
    const m = Math.max(0, Math.min(59, Number(otMins) || 0));
    return Math.round(h * 60 + m);
  }, [otInputMode, otStartTime, otEndTime, otHours, otMins]);

  const currentMonthBounds = useMemo(
    () => getMonthRange(todayParts.year, todayParts.month),
    [todayParts.year, todayParts.month]
  );
  const currentYearBounds = useMemo(() => getYearRange(todayParts.year), [todayParts.year]);

  const overtimeTotals = useMemo(() => {
    let monthMins = 0;
    let yearMins = 0;
    let yearPaidMins = 0;
    let yearToilMins = 0;

    for (const log of overtimeLogs) {
      if (log.date >= currentMonthBounds.startDate && log.date <= currentMonthBounds.endDate) {
        monthMins += log.minutes;
      }
      if (log.date >= currentYearBounds.startDate && log.date <= currentYearBounds.endDate) {
        yearMins += log.minutes;
        if (log.compensation === 'toil') yearToilMins += log.minutes;
        else yearPaidMins += log.minutes;
      }
    }

    // Also include single-day overtime overrides in month/year totals
    for (const ov of dayOverrides) {
      if (ov.overrideType !== 'overtime' || !ov.startTime || !ov.endTime) continue;
      const { naiveMinutes } = computeWallClockShiftMetrics(ov.startTime, ov.endTime);
      const paid = Math.max(0, naiveMinutes - ov.unpaidBreakMinutes);
      if (ov.date >= currentMonthBounds.startDate && ov.date <= currentMonthBounds.endDate) {
        monthMins += paid;
      }
      if (ov.date >= currentYearBounds.startDate && ov.date <= currentYearBounds.endDate) {
        yearMins += paid;
        yearPaidMins += paid;
      }
    }

    return { monthMins, yearMins, yearPaidMins, yearToilMins };
  }, [overtimeLogs, dayOverrides, currentMonthBounds, currentYearBounds]);

  const sortedOvertimeLogs = useMemo(
    () => [...overtimeLogs].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    [overtimeLogs]
  );

  const resetOtForm = () => {
    setEditingOtId(null);
    setOtDate(todayIso);
    setOtLabel('Overtime');
    setOtInputMode('duration');
    setOtHours('4');
    setOtMins('0');
    setOtStartTime('07:00');
    setOtEndTime('11:00');
    setOtCompensation('paid');
    setOtMultiplier(1.5);
    setOtNote('');
    setOtError(null);
  };

  const startEditOt = (log: OvertimeLog) => {
    setEditingOtId(log.id);
    setOtDate(log.date);
    setOtLabel(log.label);
    if (log.startTime && log.endTime) {
      setOtInputMode('times');
      setOtStartTime(log.startTime);
      setOtEndTime(log.endTime);
    } else {
      setOtInputMode('duration');
      setOtHours(String(Math.floor(log.minutes / 60)));
      setOtMins(String(log.minutes % 60));
    }
    setOtCompensation(log.compensation);
    setOtMultiplier(log.multiplier);
    setOtNote(log.note);
    setOtError(null);
  };

  const handleSaveOvertime = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setOtError('Reconnect to save overtime.');
      return;
    }
    if (computedOtMinutes < 1 || computedOtMinutes > 1440) {
      setOtError('Enter a duration between 1 minute and 24 hours.');
      return;
    }
    setSavingOt(true);
    setOtError(null);
    try {
      await saveOvertimeLog(uid, {
        id: editingOtId ?? undefined,
        date: otDate,
        label: otLabel.trim() || 'Overtime',
        startTime: otInputMode === 'times' ? otStartTime : '',
        endTime: otInputMode === 'times' ? otEndTime : '',
        minutes: computedOtMinutes,
        multiplier: otMultiplier,
        compensation: otCompensation,
        note: otNote.trim(),
      });
      setOtSavedBanner(editingOtId ? 'Overtime updated.' : 'Overtime logged.');
      setTimeout(() => setOtSavedBanner(null), 3500);
      resetOtForm();
    } catch (err) {
      setOtError(err instanceof Error ? err.message : 'Unable to save overtime.');
    } finally {
      setSavingOt(false);
    }
  };

  // Stacked progress bar percentages for Annual Leave
  const leaveProgress = useMemo(() => {
    const denom = Math.max(1, leaveSummary.totalEntitlement);
    const takenPct = Math.min(100, Math.max(0, (leaveSummary.taken / denom) * 100));
    const bookedPct = Math.min(100 - takenPct, Math.max(0, (leaveSummary.booked / denom) * 100));
    return { takenPct, bookedPct };
  }, [leaveSummary]);

  return (
    <div className="space-y-6">
      {/* Page Title & Clean 3-Way Segmented Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Hours &amp; leave
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Hours worked, annual leave balance, and private overtime logs
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Hours and leave sections"
          className="grid grid-cols-3 p-1 rounded-2xl bg-slate-200/70 dark:bg-[#111B2E] border border-slate-200/80 dark:border-white/[0.06]"
        >
          {(
            [
              { id: 'hours', label: 'Hours' },
              { id: 'leave', label: 'Annual leave' },
              { id: 'overtime', label: 'Overtime' },
            ] as const
          ).map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setActiveTab(t.id)}
                className={`min-h-[42px] px-3.5 rounded-xl text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-white dark:bg-[#1B2942] text-slate-900 dark:text-slate-50 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: HOURS WORKED (WEEK / MONTH / YEAR)                             */}
      {/* ===================================================================== */}
      {activeTab === 'hours' && (
        <div className="space-y-5">
          {/* Period Switcher + Navigation */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="inline-grid grid-cols-3 p-1 rounded-xl bg-slate-200/60 dark:bg-[#111B2E] border border-slate-200/80 dark:border-white/[0.06] self-start">
              {(['week', 'month', 'year'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPeriodMode(m)}
                  className={`min-h-[38px] px-4 rounded-lg text-xs font-medium capitalize transition-colors cursor-pointer ${
                    periodMode === m
                      ? 'bg-white dark:bg-[#1B2942] text-slate-900 dark:text-slate-50 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {!isViewingCurrentPeriod && (
                <button
                  type="button"
                  onClick={resetPeriodToToday}
                  className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-white/[0.08] text-xs font-medium text-teal-600 dark:text-teal-400 hover:bg-slate-100 dark:hover:bg-white/[0.04] cursor-pointer"
                >
                  Current
                </button>
              )}
              <div className="flex items-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111B2E]">
                <button
                  type="button"
                  onClick={() => stepPeriod(-1)}
                  aria-label={`Previous ${periodMode}`}
                  className="min-h-[42px] min-w-[42px] flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-3 text-xs sm:text-sm font-medium font-mono-tabular text-slate-900 dark:text-slate-100 whitespace-nowrap">
                  {periodBounds.label}
                </span>
                <button
                  type="button"
                  onClick={() => stepPeriod(1)}
                  aria-label={`Next ${periodMode}`}
                  className="min-h-[42px] min-w-[42px] flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Main Hours Readout Card */}
          <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.07] bg-white dark:bg-[#111B2E] p-5 sm:p-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Total paid hours worked
                </p>
                <p className="text-4xl sm:text-5xl font-semibold tracking-tight font-mono-tabular text-slate-900 dark:text-slate-50 mt-1">
                  {formatMinutesAsHours(hoursSummary.totalWorkedMinutes)}
                </p>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1.5 font-mono-tabular">
                  {formatMinutesAsHours(hoursSummary.regularMinutes + hoursSummary.importedMinutes)}{' '}
                  regular · {formatMinutesAsHours(hoursSummary.totalOvertimeMinutes)} overtime ·{' '}
                  {formatMinutesAsHours(hoursSummary.nightMinutes)} nights
                </p>
              </div>

              <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-teal-500/80" />
                  Regular
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                  Overtime
                </span>
              </div>
            </div>

            {/* Clean Proportional Bar Breakdown */}
            <div className="pt-2">
              <div
                className={`grid gap-2 items-end h-44 ${
                  periodMode === 'year'
                    ? 'grid-cols-12 gap-1 sm:gap-2'
                    : periodMode === 'week'
                      ? 'grid-cols-7'
                      : 'grid-cols-5'
                }`}
              >
                {hoursSummary.buckets.map((bucket) => {
                  const totalPct = Math.round((bucket.totalMinutes / maxBucketMinutes) * 100);
                  const otSharePct =
                    bucket.totalMinutes > 0
                      ? Math.round((bucket.overtimeMinutes / bucket.totalMinutes) * 100)
                      : 0;
                  const regSharePct = 100 - otSharePct;

                  return (
                    <div key={bucket.key} className="flex flex-col items-center h-full justify-end">
                      <span className="text-[10px] sm:text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 mb-1.5 truncate max-w-full">
                        {bucket.totalMinutes > 0 ? formatCompactHours(bucket.totalMinutes) : ''}
                      </span>
                      <div className="w-full max-w-[38px] flex-1 flex items-end">
                        <div
                          style={{ height: `${bucket.totalMinutes > 0 ? Math.max(6, totalPct) : 2}%` }}
                          className={`w-full rounded-t-lg overflow-hidden flex flex-col justify-end transition-all ${
                            bucket.totalMinutes === 0
                              ? 'bg-slate-200/70 dark:bg-white/[0.05]'
                              : ''
                          }`}
                          title={`${bucket.label}: ${formatMinutesAsHours(bucket.totalMinutes)} (${formatMinutesAsHours(bucket.overtimeMinutes)} OT)`}
                        >
                          {bucket.overtimeMinutes > 0 && (
                            <div
                              style={{ height: `${otSharePct}%` }}
                              className="w-full bg-amber-500"
                            />
                          )}
                          {bucket.regularMinutes > 0 && (
                            <div
                              style={{ height: `${regSharePct}%` }}
                              className="w-full bg-teal-500/80 dark:bg-teal-400/75"
                            />
                          )}
                        </div>
                      </div>
                      <span className="text-[11px] text-slate-600 dark:text-slate-300 mt-2 font-medium truncate">
                        {bucket.label}
                      </span>
                      {bucket.sublabel && (
                        <span className="text-[10px] font-mono-tabular text-slate-400 dark:text-slate-500">
                          {bucket.sublabel}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Quiet Unboxed Period Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-5 border-t border-slate-100 dark:border-white/[0.06]">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Working days</p>
                <p className="text-xl font-semibold font-mono-tabular text-slate-900 dark:text-slate-50 mt-0.5">
                  {hoursSummary.workingDays}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                  {hoursSummary.shiftCount} {hoursSummary.shiftCount === 1 ? 'shift' : 'shifts'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Days off</p>
                <p className="text-xl font-semibold font-mono-tabular text-slate-900 dark:text-slate-50 mt-0.5">
                  {hoursSummary.offDays}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">Rest &amp; leave</p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Annual leave</p>
                <p className="text-xl font-semibold font-mono-tabular text-teal-600 dark:text-teal-400 mt-0.5">
                  {hoursSummary.annualLeaveDays}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {hoursSummary.annualLeaveDays === 1 ? 'day' : 'days'} in period
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Sickness</p>
                <p className="text-xl font-semibold font-mono-tabular text-slate-900 dark:text-slate-50 mt-0.5">
                  {hoursSummary.sicknessDays}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {hoursSummary.sicknessDays === 1 ? 'day' : 'days'} in period
                </p>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: ANNUAL LEAVE ALLOWANCE & BALANCE                               */}
      {/* ===================================================================== */}
      {activeTab === 'leave' && (
        <div className="space-y-5">
          {/* Balance Hero Card */}
          <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.07] bg-white dark:bg-[#111B2E] p-5 sm:p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setLeaveYearOffset((v) => v - 1)}
                  aria-label="Previous leave year"
                  className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-white/[0.08] flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-sm font-medium font-mono-tabular text-slate-800 dark:text-slate-200 px-1">
                  {leaveSummary.leaveYearLabel}
                </span>
                <button
                  type="button"
                  onClick={() => setLeaveYearOffset((v) => v + 1)}
                  aria-label="Next leave year"
                  className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-white/[0.08] flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowAllowanceEditor((v) => !v)}
                className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05] inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
              >
                <Settings2 className="w-3.5 h-3.5 text-amber-500" />
                <span>{showAllowanceEditor ? 'Close settings' : 'Edit allowance'}</span>
              </button>
            </div>

            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Remaining balance</p>
              <p
                className={`text-4xl sm:text-5xl font-semibold tracking-tight font-mono-tabular mt-1 ${
                  leaveSummary.remaining < 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-900 dark:text-slate-50'
                }`}
              >
                {formatLeaveAmount(leaveSummary.remaining, leaveSummary.unit)}
              </p>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1.5 font-mono-tabular">
                {formatLeaveAmount(leaveSummary.totalEntitlement, leaveSummary.unit)} entitlement
                {leaveSummary.carriedOver !== 0
                  ? ` (${leaveSummary.annualAllowance} + ${leaveSummary.carriedOver} carried)`
                  : ''}{' '}
                · {formatLeaveAmount(leaveSummary.taken, leaveSummary.unit)} taken ·{' '}
                {formatLeaveAmount(leaveSummary.booked, leaveSummary.unit)} booked ahead
              </p>
            </div>

            {/* Single Calm Stacked Usage Bar */}
            <div className="space-y-2">
              <div className="h-3 rounded-full bg-slate-100 dark:bg-white/[0.07] overflow-hidden flex">
                {leaveProgress.takenPct > 0 && (
                  <div
                    style={{ width: `${leaveProgress.takenPct}%` }}
                    className="h-full bg-slate-500 dark:bg-slate-400 transition-all"
                  />
                )}
                {leaveProgress.bookedPct > 0 && (
                  <div
                    style={{ width: `${leaveProgress.bookedPct}%` }}
                    className="h-full bg-teal-500 dark:bg-teal-400 transition-all"
                  />
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex items-center gap-4">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-slate-500 dark:bg-slate-400" />
                    Taken ({leaveSummary.takenDaysCount})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-teal-500 dark:bg-teal-400" />
                    Booked ({leaveSummary.bookedDaysCount})
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 text-slate-400 dark:text-slate-500">
                  <Lock className="w-3 h-3" />
                  Private to you
                </span>
              </div>
            </div>

            {allowanceMessage && (
              <p className="text-xs font-medium text-teal-600 dark:text-teal-400">
                {allowanceMessage}
              </p>
            )}

            {/* Collapsible Allowance Settings Form */}
            {showAllowanceEditor && (
              <form
                onSubmit={(e) => void handleSaveAllowance(e)}
                className="pt-5 border-t border-slate-100 dark:border-white/[0.06] space-y-4"
              >
                <div className="grid grid-cols-2 gap-2">
                  {(['days', 'hours'] as const).map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => setAlUnit(u)}
                      className={`min-h-[42px] rounded-xl text-xs font-semibold border cursor-pointer capitalize ${
                        alUnit === u
                          ? 'bg-amber-500 text-slate-950 border-transparent'
                          : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Track in {u}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Annual allowance ({alUnit})
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min={0}
                      max={3000}
                      required
                      value={alAnnual}
                      onChange={(e) => setAlAnnual(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Carried over ({alUnit})
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min={-500}
                      max={1000}
                      value={alCarried}
                      onChange={(e) => setAlCarried(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Leave year starts
                    </label>
                    <select
                      value={alStartMonth}
                      onChange={(e) => setAlStartMonth(Number(e.target.value))}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm text-slate-900 dark:text-slate-100"
                    >
                      {MONTH_OPTIONS.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Day of month
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={28}
                      value={alStartDay}
                      onChange={(e) =>
                        setAlStartDay(Math.max(1, Math.min(28, Number(e.target.value) || 1)))
                      }
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                {alUnit === 'hours' && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    In hours mode, each annual leave day deducts the paid hours of the shift it
                    replaces (or 8h when no pattern shift is scheduled).
                  </p>
                )}

                <button
                  type="submit"
                  disabled={savingAllowance || !isOnline}
                  className="min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  <span>{savingAllowance ? 'Saving...' : 'Save allowance'}</span>
                </button>
              </form>
            )}
          </section>

          {/* Book Annual Leave Form + Booked Dates List */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <form
              onSubmit={(e) => void handleBookLeave(e)}
              className="lg:col-span-5 rounded-3xl border border-slate-200/80 dark:border-white/[0.07] bg-white dark:bg-[#111B2E] p-5 space-y-4"
            >
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-2">
                  <CalendarCheck className="w-4 h-4 text-teal-500" />
                  <span>Book annual leave</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Marks days as annual leave without altering your underlying rota pattern.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    From
                  </label>
                  <input
                    type="date"
                    required
                    value={bookStartDate}
                    onChange={(e) => {
                      setBookStartDate(e.target.value);
                      if (bookEndDate < e.target.value) setBookEndDate(e.target.value);
                    }}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    To
                  </label>
                  <input
                    type="date"
                    min={bookStartDate}
                    value={bookEndDate}
                    onChange={(e) => setBookEndDate(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={skipRestDays}
                  onChange={(e) => setSkipRestDays(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 accent-teal-500"
                />
                <span>Only book scheduled working shifts (skip pattern days off)</span>
              </label>

              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                  Private note (optional)
                </label>
                <input
                  maxLength={200}
                  value={bookNote}
                  onChange={(e) => setBookNote(e.target.value)}
                  placeholder="e.g. Summer holiday"
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              {bookMessage && (
                <p className="text-xs font-medium text-teal-600 dark:text-teal-400">
                  {bookMessage}
                </p>
              )}

              <button
                type="submit"
                disabled={bookingLeave || !isOnline || candidateLeaveDates.length === 0}
                className="w-full min-h-[46px] rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                <span>
                  {bookingLeave
                    ? 'Booking...'
                    : candidateLeaveDates.length === 0
                      ? 'No working shifts in range'
                      : `Book ${candidateLeaveDates.length} ${candidateLeaveDates.length === 1 ? 'day' : 'days'}`}
                </span>
              </button>
            </form>

            <div className="lg:col-span-7 rounded-3xl border border-slate-200/80 dark:border-white/[0.07] bg-white dark:bg-[#111B2E] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                  Booked &amp; taken dates
                </h2>
                <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                  {leaveSummary.entries.length}{' '}
                  {leaveSummary.entries.length === 1 ? 'day' : 'days'}
                </span>
              </div>

              {leaveSummary.entries.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 dark:border-white/[0.1] p-6 text-center">
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    No annual leave recorded in this leave year yet.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                  {leaveSummary.entries.map((entry) => (
                    <div
                      key={entry.date}
                      className="py-3 flex items-center justify-between gap-3 first:pt-1 last:pb-1"
                    >
                      <button
                        type="button"
                        onClick={() => onInspectDate(entry.date)}
                        className="text-left min-w-0 flex-1 cursor-pointer group"
                      >
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="text-sm font-medium text-slate-900 dark:text-slate-100 group-hover:text-teal-600 dark:group-hover:text-teal-400 transition-colors">
                            {formatReadableDate(entry.date)}
                          </span>
                          <span
                            className={`text-xs ${
                              entry.isTaken
                                ? 'text-slate-400 dark:text-slate-500'
                                : 'text-teal-600 dark:text-teal-400'
                            }`}
                          >
                            {entry.isTaken ? 'Taken' : 'Booked'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular truncate mt-0.5">
                          {leaveSummary.unit === 'hours'
                            ? `${entry.hoursEquivalent}h`
                            : `1 day (${entry.hoursEquivalent}h)`}
                          {entry.baseShiftName ? ` · replaces ${entry.baseShiftName}` : ''}
                          {entry.note ? ` · ${entry.note}` : ''}
                        </p>
                      </button>

                      <button
                        type="button"
                        disabled={!isOnline}
                        onClick={() => void deleteDayOverride(uid, entry.date)}
                        aria-label={`Remove annual leave on ${entry.date}`}
                        className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-40 shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: OVERTIME LOGGING (STRICTLY PRIVATE TO OWNER)                   */}
      {/* ===================================================================== */}
      {activeTab === 'overtime' && (
        <div className="space-y-5">
          {/* Quiet Summary Strip */}
          <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.07] bg-white dark:bg-[#111B2E] p-5 sm:p-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">This month</p>
                <p className="text-2xl sm:text-3xl font-semibold font-mono-tabular text-slate-900 dark:text-slate-50 mt-0.5">
                  {formatMinutesAsHours(overtimeTotals.monthMins)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {todayParts.year} total
                </p>
                <p className="text-2xl sm:text-3xl font-semibold font-mono-tabular text-slate-900 dark:text-slate-50 mt-0.5">
                  {formatMinutesAsHours(overtimeTotals.yearMins)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Paid overtime</p>
                <p className="text-2xl sm:text-3xl font-semibold font-mono-tabular text-amber-600 dark:text-amber-400 mt-0.5">
                  {formatMinutesAsHours(overtimeTotals.yearPaidMins)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">TOIL accrued</p>
                <p className="text-2xl sm:text-3xl font-semibold font-mono-tabular text-teal-600 dark:text-teal-400 mt-0.5">
                  {formatMinutesAsHours(overtimeTotals.yearToilMins)}
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-400 dark:text-slate-500 mt-4 inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              <span>Private to your account — never shown to your partner.</span>
            </p>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Log / Edit Overtime Form */}
            <form
              onSubmit={(e) => void handleSaveOvertime(e)}
              className="lg:col-span-5 rounded-3xl border border-slate-200/80 dark:border-white/[0.07] bg-white dark:bg-[#111B2E] p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-500" />
                  <span>{editingOtId ? 'Edit overtime' : 'Log overtime'}</span>
                </h2>
                {editingOtId && (
                  <button
                    type="button"
                    onClick={resetOtForm}
                    className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    Cancel
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    required
                    value={otDate}
                    onChange={(e) => setOtDate(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    Label
                  </label>
                  <input
                    maxLength={60}
                    required
                    value={otLabel}
                    onChange={(e) => setOtLabel(e.target.value)}
                    placeholder="Late finish, cover..."
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Duration vs Start/End mode */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setOtInputMode('duration')}
                  className={`min-h-[40px] rounded-xl text-xs font-medium border cursor-pointer ${
                    otInputMode === 'duration'
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 border-transparent'
                      : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Hours &amp; mins
                </button>
                <button
                  type="button"
                  onClick={() => setOtInputMode('times')}
                  className={`min-h-[40px] rounded-xl text-xs font-medium border cursor-pointer ${
                    otInputMode === 'times'
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 border-transparent'
                      : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Start &amp; end time
                </button>
              </div>

              {otInputMode === 'duration' ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Hours
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={24}
                      value={otHours}
                      onChange={(e) => setOtHours(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Minutes
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={59}
                      value={otMins}
                      onChange={(e) => setOtMins(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Start
                    </label>
                    <input
                      type="time"
                      value={otStartTime}
                      onChange={(e) => setOtStartTime(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      End
                    </label>
                    <input
                      type="time"
                      value={otEndTime}
                      onChange={(e) => setOtEndTime(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              )}

              {/* Paid vs TOIL & Rate Multiplier */}
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setOtCompensation('paid')}
                    className={`min-h-[40px] rounded-xl text-xs font-medium border cursor-pointer ${
                      otCompensation === 'paid'
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40'
                        : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Paid overtime
                  </button>
                  <button
                    type="button"
                    onClick={() => setOtCompensation('toil')}
                    className={`min-h-[40px] rounded-xl text-xs font-medium border cursor-pointer ${
                      otCompensation === 'toil'
                        ? 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/40'
                        : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Time off in lieu (TOIL)
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-500 dark:text-slate-400">Rate</span>
                  <div className="flex items-center gap-1.5">
                    {MULTIPLIER_PRESETS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setOtMultiplier(m)}
                        className={`min-h-[36px] px-2.5 rounded-lg text-xs font-mono-tabular border cursor-pointer ${
                          otMultiplier === m
                            ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 border-transparent'
                            : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {m}x
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                  Private note (optional)
                </label>
                <input
                  maxLength={300}
                  value={otNote}
                  onChange={(e) => setOtNote(e.target.value)}
                  placeholder="Approved by manager, payroll ref..."
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              {otError && (
                <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">
                  {otError}
                </p>
              )}
              {otSavedBanner && (
                <p className="text-xs font-medium text-teal-600 dark:text-teal-400">
                  {otSavedBanner}
                </p>
              )}

              <button
                type="submit"
                disabled={savingOt || !isOnline || computedOtMinutes < 1}
                className="w-full min-h-[46px] rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                <span>
                  {savingOt
                    ? 'Saving...'
                    : editingOtId
                      ? `Update (${formatMinutesAsHours(computedOtMinutes)})`
                      : `Log ${formatMinutesAsHours(computedOtMinutes)} overtime`}
                </span>
              </button>
            </form>

            {/* Overtime History List */}
            <div className="lg:col-span-7 rounded-3xl border border-slate-200/80 dark:border-white/[0.07] bg-white dark:bg-[#111B2E] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                  Overtime log
                </h2>
                <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                  {sortedOvertimeLogs.length}{' '}
                  {sortedOvertimeLogs.length === 1 ? 'entry' : 'entries'}
                </span>
              </div>

              {sortedOvertimeLogs.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 dark:border-white/[0.1] p-6 text-center">
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    No overtime entries logged yet.
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Log extra hours after a shift or extra cover days to keep your hours totals
                    accurate.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                  {sortedOvertimeLogs.map((log) => (
                    <div
                      key={log.id}
                      className="py-3.5 flex items-center justify-between gap-3 first:pt-1 last:pb-1"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                            {log.label}
                          </span>
                          <span className="text-sm font-semibold font-mono-tabular text-amber-600 dark:text-amber-400">
                            {formatMinutesAsHours(log.minutes)}
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                            {log.compensation === 'toil' ? 'TOIL' : `${log.multiplier}x paid`}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular mt-0.5 truncate">
                          {formatReadableDate(log.date)}
                          {log.startTime && log.endTime
                            ? ` · ${log.startTime}–${log.endTime}`
                            : ''}
                          {log.note ? ` · ${log.note}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEditOt(log)}
                          aria-label={`Edit ${log.label}`}
                          className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.05] cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() => void deleteOvertimeLog(uid, log.id)}
                          aria-label={`Delete ${log.label}`}
                          className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-40"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
