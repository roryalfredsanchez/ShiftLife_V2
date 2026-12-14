import type {
  Budget,
  CurrencyCode,
  DayOverride,
  ManualShift,
  MoneyEntry,
  OvertimeLog,
  PartnerShift,
  PaySettings,
  Recurrence,
  RotaConfig,
  RotaPattern,
  SavingsGoal,
  SharedBill,
  SharedSavingsGoal,
  ShiftType,
} from '../types';
import {
  addDays,
  DEFAULT_TIME_ZONE,
  generateRotaRange,
  getIsoDateInTimeZone,
  parseIsoDate,
  resolveWallClockToUtcMs,
} from './rotaEngine';
import { parseUtcOrLocalTimestamp } from './togetherEngine';

export const DEFAULT_PAY_SETTINGS: Omit<PaySettings, 'ownerId'> = {
  payMode: 'hourly',
  hourlyRate: 18,
  annualSalary: 36000,
  isNetPayEntered: false,
  monthlyNetPay: 0,
  overtimeMultiplier: 1.5,
  nightPremiumRate: 2.5,
  weekendPremiumRate: 1.5,
  bankHolidayMultiplier: 2,
  currency: 'GBP',
};

const CURRENCY_SYMBOLS: Record<CurrencyCode, string> = {
  GBP: '£',
  USD: '$',
  EUR: '€',
  AUD: 'A$',
  CAD: 'C$',
};

const FULL_MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function roundMoney(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function getCurrencySymbol(currency: CurrencyCode = 'GBP'): string {
  return CURRENCY_SYMBOLS[currency] ?? '£';
}

export function formatCurrencyAmount(
  amount: number,
  currency: CurrencyCode = 'GBP',
  options?: { decimals?: number }
): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const decimals = options?.decimals ?? 2;
  const isNeg = safe < 0;
  const absVal = Math.abs(safe);
  const formatted = absVal.toLocaleString('en-GB', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${isNeg ? '-' : ''}${getCurrencySymbol(currency)}${formatted}`;
}

export interface MonthBounds {
  year: number;
  month: number; // 1..12
  monthKey: string; // YYYY-MM
  startDate: string; // YYYY-MM-01
  endDate: string; // YYYY-MM-DD
  dayCount: number;
  label: string;
}

export function getMonthBounds(year: number, month: number): MonthBounds {
  const clampedMonth = Math.min(12, Math.max(1, Math.trunc(month)));
  const lastDay = new Date(Date.UTC(year, clampedMonth, 0)).getUTCDate();
  const monthKey = `${year}-${pad2(clampedMonth)}`;
  return {
    year,
    month: clampedMonth,
    monthKey,
    startDate: `${monthKey}-01`,
    endDate: `${monthKey}-${pad2(lastDay)}`,
    dayCount: lastDay,
    label: `${FULL_MONTH_NAMES[clampedMonth - 1]} ${year}`,
  };
}

export function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const d = new Date(Date.UTC(year, month - 1 + delta, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

export function isWeekendIsoDate(dateIso: string): boolean {
  const { year, month, day } = parseIsoDate(dateIso);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return dow === 0 || dow === 6;
}

/**
 * Computes exact minutes of a UTC interval [startUtcMs, endUtcMs) that fall on
 * Saturday or Sunday in the user's home time zone. Accurately splits overnight
 * shifts (e.g. Fri 19:00 -> Sat 07:00 = 7h weekend, Sun 19:00 -> Mon 07:00 = 5h weekend)
 * and handles DST spring-forward / fall-back transitions cleanly.
 */
export function computeWeekendOverlapMinutes(
  startUtcMs: number,
  endUtcMs: number,
  timeZone: string
): number {
  if (!Number.isFinite(startUtcMs) || !Number.isFinite(endUtcMs) || endUtcMs <= startUtcMs) {
    return 0;
  }
  let cursor = startUtcMs;
  let dayIso = getIsoDateInTimeZone(cursor, timeZone);
  let weekendMs = 0;

  // Guard against degenerate multi-month intervals
  for (let i = 0; i < 65 && cursor < endUtcMs; i++) {
    const nextIso = addDays(dayIso, 1);
    const nextMidnightMs = resolveWallClockToUtcMs(nextIso, '00:00', timeZone, true);
    const segEnd = Math.min(endUtcMs, nextMidnightMs > cursor ? nextMidnightMs : endUtcMs);
    if (isWeekendIsoDate(dayIso)) {
      weekendMs += Math.max(0, segEnd - cursor);
    }
    cursor = segEnd;
    dayIso = nextIso;
  }

  return Math.round(weekendMs / 60_000);
}

export function getMonthlyBillOccurrenceMultiplier(recurring: Recurrence): number {
  switch (recurring) {
    case 'weekly':
      return 4;
    case 'fortnightly':
      return 2;
    case 'monthly':
    case 'none':
    default:
      return 1;
  }
}

export interface MonthlyIncomeEstimate {
  monthKey: string;
  monthLabel: string;
  payMode: PaySettings['payMode'];
  effectiveHourlyRate: number;
  regularHours: number;
  importedHours: number;
  overtimeHours: number;
  nightHours: number;
  weekendHours: number;
  shiftCount: number;
  basePay: number;
  overtimePay: number;
  nightPremiumPay: number;
  weekendPremiumPay: number;
  loggedExtraPay: number;
  grossEstimatedMonthlyIncome: number;
  displayMonthlyIncome: number;
  isBeforeTaxEstimate: boolean;
  incomeBasisLabel: string;
  incomeBasisShort: string;
}

export interface ComputeMonthlyIncomeParams {
  year: number;
  month: number; // 1..12
  paySettings: Omit<PaySettings, 'ownerId'>;
  rotaConfig: RotaConfig | null;
  rotaPatterns?: RotaPattern[];
  shiftTypes: ShiftType[];
  dayOverrides: DayOverride[] | Record<string, DayOverride>;
  manualShifts: ManualShift[];
  partnerShifts?: PartnerShift[];
  overtimeLogs?: OvertimeLog[];
  moneyEntries?: MoneyEntry[];
  timeZone?: string;
}

export function computeMonthlyIncomeEstimate(
  params: ComputeMonthlyIncomeParams
): MonthlyIncomeEstimate {
  const bounds = getMonthBounds(params.year, params.month);
  const tz =
    params.timeZone ||
    params.rotaConfig?.timeZone ||
    params.rotaPatterns?.[0]?.timeZone ||
    DEFAULT_TIME_ZONE;

  const overridesArray = Array.isArray(params.dayOverrides)
    ? params.dayOverrides
    : Object.values(params.dayOverrides);

  const days = generateRotaRange(
    bounds.startDate,
    bounds.dayCount,
    params.rotaConfig,
    params.shiftTypes,
    overridesArray,
    params.manualShifts,
    params.rotaPatterns ?? [],
    tz
  );

  let regularMinutes = 0;
  let overrideOvertimeMinutes = 0;
  let nightMinutes = 0;
  let weekendMinutes = 0;
  let shiftCount = 0;

  for (const day of days) {
    for (const sh of day.shifts) {
      shiftCount += 1;
      if (sh.isOvertime) {
        overrideOvertimeMinutes += sh.paidMinutes;
      } else {
        regularMinutes += sh.paidMinutes;
      }
      if (sh.crossesMidnight || /\bnight\b/i.test(sh.label)) {
        nightMinutes += sh.paidMinutes;
      }
      const weekendGross = computeWeekendOverlapMinutes(sh.startUtcMs, sh.endUtcMs, tz);
      if (weekendGross > 0 && sh.grossMinutes > 0) {
        const paidRatio = Math.min(1, Math.max(0, sh.paidMinutes / sh.grossMinutes));
        weekendMinutes += Math.round(weekendGross * paidRatio);
      }
    }
  }

  // Include non-off imported/crew duties in the month
  let importedMinutes = 0;
  for (const ps of params.partnerShifts ?? []) {
    if (ps.shiftCategory === 'off') continue;
    const s = parseUtcOrLocalTimestamp(ps.startAt, tz);
    const e = parseUtcOrLocalTimestamp(ps.endAt, tz);
    if (Number.isNaN(s) || Number.isNaN(e) || e <= s) continue;
    const startIso = getIsoDateInTimeZone(s, tz);
    if (startIso < bounds.startDate || startIso > bounds.endDate) continue;
    const mins = Math.round((e - s) / 60_000);
    importedMinutes += mins;
    shiftCount += 1;
    const endIso = getIsoDateInTimeZone(e - 1, tz);
    const isOvernightDuty = endIso !== startIso && mins <= 24 * 60;
    if (ps.shiftCategory === 'night' || /\bnight\b/i.test(ps.title) || isOvernightDuty) {
      nightMinutes += mins;
    }
    const weekendMins = computeWeekendOverlapMinutes(s, e, tz);
    if (weekendMins > 0) {
      weekendMinutes += weekendMins;
    }
  }

  // Effective hourly rate for overtime & premiums
  const effectiveHourlyRate =
    params.paySettings.payMode === 'hourly'
      ? Math.max(0, params.paySettings.hourlyRate)
      : params.paySettings.hourlyRate > 0
      ? params.paySettings.hourlyRate
      : Math.max(0, params.paySettings.annualSalary) / 2080;

  // Paid overtime logs in the selected month
  let paidOtLogMinutes = 0;
  let paidOtLogPay = 0;
  for (const log of params.overtimeLogs ?? []) {
    if (log.date < bounds.startDate || log.date > bounds.endDate) continue;
    if (log.compensation !== 'paid') continue;
    paidOtLogMinutes += log.minutes;
    const mult = log.multiplier >= 1 ? log.multiplier : params.paySettings.overtimeMultiplier;
    paidOtLogPay += (log.minutes / 60) * effectiveHourlyRate * mult;
  }

  // Logged extra pay or overtime money entries in this month
  let loggedExtraPay = 0;
  for (const entry of params.moneyEntries ?? []) {
    if (entry.type !== 'pay' && entry.type !== 'overtime') continue;
    if (!entry.date.startsWith(bounds.monthKey)) continue;
    loggedExtraPay += Math.max(0, entry.amount);
  }

  const regularHours = regularMinutes / 60;
  const importedHours = importedMinutes / 60;
  const overtimeHours = (overrideOvertimeMinutes + paidOtLogMinutes) / 60;
  const nightHours = nightMinutes / 60;
  const weekendHours = weekendMinutes / 60;

  const basePay =
    params.paySettings.payMode === 'salaried'
      ? roundMoney(Math.max(0, params.paySettings.annualSalary) / 12)
      : roundMoney((regularHours + importedHours) * effectiveHourlyRate);

  const overrideOtPay =
    (overrideOvertimeMinutes / 60) *
    effectiveHourlyRate *
    Math.max(1, params.paySettings.overtimeMultiplier);
  const overtimePay = roundMoney(overrideOtPay + paidOtLogPay);
  const nightPremiumPay = roundMoney(nightHours * Math.max(0, params.paySettings.nightPremiumRate));
  const weekendPremiumPay = roundMoney(
    weekendHours * Math.max(0, params.paySettings.weekendPremiumRate)
  );
  const roundedLoggedExtra = roundMoney(loggedExtraPay);

  const grossEstimatedMonthlyIncome = roundMoney(
    basePay + overtimePay + nightPremiumPay + weekendPremiumPay + roundedLoggedExtra
  );

  const usingNetPay =
    Boolean(params.paySettings.isNetPayEntered) && params.paySettings.monthlyNetPay > 0;
  const displayMonthlyIncome = usingNetPay
    ? roundMoney(params.paySettings.monthlyNetPay)
    : grossEstimatedMonthlyIncome;

  return {
    monthKey: bounds.monthKey,
    monthLabel: bounds.label,
    payMode: params.paySettings.payMode,
    effectiveHourlyRate: roundMoney(effectiveHourlyRate),
    regularHours: roundMoney(regularHours),
    importedHours: roundMoney(importedHours),
    overtimeHours: roundMoney(overtimeHours),
    nightHours: roundMoney(nightHours),
    weekendHours: roundMoney(weekendHours),
    shiftCount,
    basePay,
    overtimePay,
    nightPremiumPay,
    weekendPremiumPay,
    loggedExtraPay: roundedLoggedExtra,
    grossEstimatedMonthlyIncome,
    displayMonthlyIncome,
    isBeforeTaxEstimate: !usingNetPay,
    incomeBasisLabel: usingNetPay
      ? 'Based on your entered net pay'
      : 'Estimate before tax',
    incomeBasisShort: usingNetPay ? 'Entered net pay' : 'Before tax estimate',
  };
}

export type BudgetStatus = 'on_track' | 'near_limit' | 'over_budget';

export interface CategoryBudgetProgress {
  budgetId: string;
  category: string;
  monthlyLimit: number;
  spent: number;
  remaining: number;
  percentUsed: number;
  status: BudgetStatus;
  statusLabel: string;
}

export interface MonthlyMoneyOverview {
  monthKey: string;
  privateBills: MoneyEntry[];
  sharedBills: SharedBill[];
  expenses: MoneyEntry[];
  totalPrivateBills: number;
  totalSharedBillsMyShare: number;
  totalBillsMyShare: number;
  unpaidBillsCount: number;
  unpaidBillsAmount: number;
  totalExpenses: number;
  totalPlannedSavingsMonthly: number;
  totalSavedAcrossGoals: number;
  totalTargetAcrossGoals: number;
  estimatedLeftOver: number;
  budgetProgress: CategoryBudgetProgress[];
  overBudgetCount: number;
}

export function getMyBillShareAmount(bill: Pick<SharedBill, 'amount' | 'splitMode'>): number {
  if (bill.splitMode === '50_50') return roundMoney(bill.amount / 2);
  return roundMoney(bill.amount);
}

export function computeMonthlyMoneyOverview(params: {
  monthKey: string;
  incomeDisplayAmount: number;
  moneyEntries: MoneyEntry[];
  budgets: Budget[];
  savingsGoals: SavingsGoal[];
  sharedBills: SharedBill[];
  sharedSavingsGoals: SharedSavingsGoal[];
}): MonthlyMoneyOverview {
  const privateBills = params.moneyEntries.filter((entry) => {
    if (entry.type !== 'bill') return false;
    if (entry.recurring !== 'none') return true;
    const refDate = entry.dueDate || entry.date;
    return refDate.startsWith(params.monthKey);
  });

  const activeSharedBills = params.sharedBills.filter((bill) => {
    if (bill.recurring !== 'none') return true;
    if (!bill.dueDate) return true;
    return bill.dueDate.startsWith(params.monthKey);
  });

  const expenses = params.moneyEntries.filter(
    (entry) => entry.type === 'expense' && entry.date.startsWith(params.monthKey)
  );

  const privateBillMonthlyAmount = (b: MoneyEntry) =>
    roundMoney(Math.max(0, b.amount) * getMonthlyBillOccurrenceMultiplier(b.recurring));
  const sharedBillMyMonthlyShare = (b: SharedBill) =>
    roundMoney(getMyBillShareAmount(b) * getMonthlyBillOccurrenceMultiplier(b.recurring));

  const totalPrivateBills = roundMoney(
    privateBills.reduce((acc, b) => acc + privateBillMonthlyAmount(b), 0)
  );
  const totalSharedBillsMyShare = roundMoney(
    activeSharedBills.reduce((acc, b) => acc + sharedBillMyMonthlyShare(b), 0)
  );
  const totalBillsMyShare = roundMoney(totalPrivateBills + totalSharedBillsMyShare);

  let unpaidBillsCount = 0;
  let unpaidBillsAmount = 0;
  for (const b of privateBills) {
    if (!b.isPaid) {
      unpaidBillsCount += 1;
      unpaidBillsAmount += privateBillMonthlyAmount(b);
    }
  }
  for (const b of activeSharedBills) {
    if (!b.isPaid) {
      unpaidBillsCount += 1;
      unpaidBillsAmount += sharedBillMyMonthlyShare(b);
    }
  }
  unpaidBillsAmount = roundMoney(unpaidBillsAmount);

  const totalExpenses = roundMoney(
    expenses.reduce((acc, e) => acc + Math.max(0, e.amount), 0)
  );

  // Spend per category (lowercase normalized) from expenses + private bills + my share of shared bills
  const spendByCategory = new Map<string, number>();
  const addSpend = (cat: string, amt: number) => {
    const key = cat.trim().toLowerCase();
    spendByCategory.set(key, roundMoney((spendByCategory.get(key) ?? 0) + amt));
  };
  for (const e of expenses) addSpend(e.category, Math.max(0, e.amount));
  for (const b of privateBills) addSpend(b.category, privateBillMonthlyAmount(b));
  for (const sb of activeSharedBills) addSpend(sb.category, sharedBillMyMonthlyShare(sb));

  const budgetProgress: CategoryBudgetProgress[] = params.budgets.map((budget) => {
    const spent = spendByCategory.get(budget.category.trim().toLowerCase()) ?? 0;
    const remaining = roundMoney(budget.monthlyLimit - spent);
    const percentUsed =
      budget.monthlyLimit > 0 ? Math.round((spent / budget.monthlyLimit) * 100) : 0;

    let status: BudgetStatus = 'on_track';
    let statusLabel = 'On track';
    if (spent > budget.monthlyLimit) {
      status = 'over_budget';
      statusLabel = 'Over budget';
    } else if (percentUsed >= 80) {
      status = 'near_limit';
      statusLabel = 'Near limit';
    }

    return {
      budgetId: budget.id,
      category: budget.category,
      monthlyLimit: budget.monthlyLimit,
      spent,
      remaining,
      percentUsed,
      status,
      statusLabel,
    };
  });

  const overBudgetCount = budgetProgress.filter((b) => b.status === 'over_budget').length;

  const privateSavingsMonthly = params.savingsGoals.reduce(
    (acc, g) => acc + Math.max(0, g.monthlyContribution),
    0
  );
  const sharedSavingsMonthly = params.sharedSavingsGoals.reduce(
    (acc, g) => acc + Math.max(0, g.monthlyContribution) / 2,
    0
  );
  const totalPlannedSavingsMonthly = roundMoney(privateSavingsMonthly + sharedSavingsMonthly);

  const totalSavedAcrossGoals = roundMoney(
    params.savingsGoals.reduce((acc, g) => acc + Math.max(0, g.currentAmount), 0) +
      params.sharedSavingsGoals.reduce((acc, g) => acc + Math.max(0, g.currentAmount), 0)
  );
  const totalTargetAcrossGoals = roundMoney(
    params.savingsGoals.reduce((acc, g) => acc + Math.max(0, g.targetAmount), 0) +
      params.sharedSavingsGoals.reduce((acc, g) => acc + Math.max(0, g.targetAmount), 0)
  );

  const estimatedLeftOver = roundMoney(
    params.incomeDisplayAmount - totalBillsMyShare - totalExpenses - totalPlannedSavingsMonthly
  );

  return {
    monthKey: params.monthKey,
    privateBills,
    sharedBills: activeSharedBills,
    expenses,
    totalPrivateBills,
    totalSharedBillsMyShare,
    totalBillsMyShare,
    unpaidBillsCount,
    unpaidBillsAmount,
    totalExpenses,
    totalPlannedSavingsMonthly,
    totalSavedAcrossGoals,
    totalTargetAcrossGoals,
    estimatedLeftOver,
    budgetProgress,
    overBudgetCount,
  };
}

export function estimateMonthsToSavingsGoal(
  currentAmount: number,
  targetAmount: number,
  monthlyContribution: number
): number | null {
  if (currentAmount >= targetAmount) return 0;
  if (monthlyContribution <= 0) return null;
  return Math.ceil((targetAmount - currentAmount) / monthlyContribution);
}

export function encodeChecklistItem(checked: boolean, text: string): string {
  return `${checked ? '1' : '0'}:${text.trim()}`;
}

export function decodeChecklistItem(raw: string): { checked: boolean; text: string } {
  if (raw.startsWith('1:')) return { checked: true, text: raw.slice(2) };
  if (raw.startsWith('0:')) return { checked: false, text: raw.slice(2) };
  return { checked: false, text: raw };
}
