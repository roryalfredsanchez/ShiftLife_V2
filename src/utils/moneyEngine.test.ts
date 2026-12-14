import { describe, expect, it } from 'vitest';
import type {
  Budget,
  ManualShift,
  MoneyEntry,
  OvertimeLog,
  PartnerShift,
  RotaConfig,
  SavingsGoal,
  SharedBill,
  SharedSavingsGoal,
  ShiftType,
} from '../types';
import {
  computeMonthlyIncomeEstimate,
  computeMonthlyMoneyOverview,
  computeWeekendOverlapMinutes,
  DEFAULT_PAY_SETTINGS,
  estimateMonthsToSavingsGoal,
  formatCurrencyAmount,
  getMonthlyBillOccurrenceMultiplier,
} from './moneyEngine';
import { addDaysIsoDate, calculateHabitStreak } from './format';

const SHIFT_TYPES: ShiftType[] = [
  {
    id: 'day',
    ownerId: 'u1',
    name: 'Day',
    code: 'D',
    isOff: false,
    startTime: '07:00',
    endTime: '19:00',
    unpaidBreakMinutes: 60, // 11h paid
    color: 'sky',
  },
  {
    id: 'night',
    ownerId: 'u1',
    name: 'Night',
    code: 'N',
    isOff: false,
    startTime: '19:00',
    endTime: '07:00',
    unpaidBreakMinutes: 60, // 11h paid overnight
    color: 'indigo',
  },
  {
    id: 'off',
    ownerId: 'u1',
    name: 'Off',
    code: 'O',
    isOff: true,
    startTime: '',
    endTime: '',
    unpaidBreakMinutes: 0,
    color: 'slate',
  },
];

// Simple 4-day cycle: Day, Night, Off, Off starting 2026-06-01 (Monday)
const ROTA_CONFIG: RotaConfig = {
  ownerId: 'u1',
  patternName: '4-day test',
  cycleStartDate: '2026-06-01',
  cycleDays: ['day', 'night', 'off', 'off'],
  timeZone: 'Europe/London',
};

describe('moneyEngine', () => {
  it('computes hourly base pay, night premium, weekend premium, and overtime with before-tax label', () => {
    const otLogs: OvertimeLog[] = [
      {
        id: 'ot1',
        ownerId: 'u1',
        date: '2026-06-05',
        label: 'Extra cover',
        startTime: '08:00',
        endTime: '12:00',
        minutes: 240, // 4h
        multiplier: 1.5,
        compensation: 'paid',
        note: '',
      },
      {
        id: 'ot_toil',
        ownerId: 'u1',
        date: '2026-06-06',
        label: 'TOIL cover',
        startTime: '',
        endTime: '',
        minutes: 180,
        multiplier: 1.5,
        compensation: 'toil', // should NOT add cash pay
        note: '',
      },
    ];

    const estimate = computeMonthlyIncomeEstimate({
      year: 2026,
      month: 6, // 30 days: 8 Day shifts + 8 Night shifts = 16 shifts * 11h = 176h regular
      paySettings: {
        ...DEFAULT_PAY_SETTINGS,
        payMode: 'hourly',
        hourlyRate: 20,
        overtimeMultiplier: 1.5,
        nightPremiumRate: 3,
        weekendPremiumRate: 2,
        isNetPayEntered: false,
        monthlyNetPay: 0,
      },
      rotaConfig: ROTA_CONFIG,
      shiftTypes: SHIFT_TYPES,
      dayOverrides: {},
      manualShifts: [],
      overtimeLogs: otLogs,
    });

    expect(estimate.isBeforeTaxEstimate).toBe(true);
    expect(estimate.incomeBasisLabel).toBe('Estimate before tax');
    expect(estimate.regularHours).toBe(176);
    expect(estimate.basePay).toBe(3520); // 176 * 20
    expect(estimate.overtimeHours).toBe(4);
    expect(estimate.overtimePay).toBe(120); // 4 * 20 * 1.5
    expect(estimate.nightHours).toBe(88); // 8 night shifts * 11h
    expect(estimate.nightPremiumPay).toBe(264); // 88 * 3
    expect(estimate.weekendPremiumPay).toBeGreaterThan(0);
    expect(estimate.displayMonthlyIncome).toBe(estimate.grossEstimatedMonthlyIncome);
  });

  it('uses monthly salary before tax and switches label when net pay is explicitly entered', () => {
    const preTax = computeMonthlyIncomeEstimate({
      year: 2026,
      month: 6,
      paySettings: {
        ...DEFAULT_PAY_SETTINGS,
        payMode: 'salaried',
        annualSalary: 48000,
        hourlyRate: 0,
        nightPremiumRate: 0,
        weekendPremiumRate: 0,
        isNetPayEntered: false,
        monthlyNetPay: 0,
      },
      rotaConfig: null,
      shiftTypes: SHIFT_TYPES,
      dayOverrides: {},
      manualShifts: [],
    });

    expect(preTax.basePay).toBe(4000);
    expect(preTax.displayMonthlyIncome).toBe(4000);
    expect(preTax.isBeforeTaxEstimate).toBe(true);
    expect(preTax.incomeBasisLabel).toBe('Estimate before tax');

    const withNet = computeMonthlyIncomeEstimate({
      year: 2026,
      month: 6,
      paySettings: {
        ...DEFAULT_PAY_SETTINGS,
        payMode: 'salaried',
        annualSalary: 48000,
        isNetPayEntered: true,
        monthlyNetPay: 3125,
      },
      rotaConfig: null,
      shiftTypes: SHIFT_TYPES,
      dayOverrides: {},
      manualShifts: [],
    });

    expect(withNet.isBeforeTaxEstimate).toBe(false);
    expect(withNet.incomeBasisLabel).toBe('Based on your entered net pay');
    expect(withNet.displayMonthlyIncome).toBe(3125);
  });

  it('computes bills, 50/50 shared bill splits, budget statuses, and estimated leftover cashflow', () => {
    const entries: MoneyEntry[] = [
      {
        id: 'b1',
        ownerId: 'u1',
        type: 'bill',
        title: 'Phone',
        category: 'Utilities',
        amount: 40,
        date: '2026-06-01',
        dueDate: '2026-06-15',
        isPaid: false,
        recurring: 'monthly',
        notes: '',
      },
      {
        id: 'e1',
        ownerId: 'u1',
        type: 'expense',
        title: 'Supermarket',
        category: 'Groceries',
        amount: 320,
        date: '2026-06-10',
        dueDate: '',
        isPaid: true,
        recurring: 'none',
        notes: '',
      },
      {
        id: 'e2',
        ownerId: 'u1',
        type: 'expense',
        title: 'Coffee & lunch',
        category: 'Eating out',
        amount: 90,
        date: '2026-06-12',
        dueDate: '',
        isPaid: true,
        recurring: 'none',
        notes: '',
      },
    ];

    const sharedBills: SharedBill[] = [
      {
        id: 'sb1',
        pairId: 'u1_u2',
        addedByUid: 'u1',
        addedByName: 'Alex',
        title: 'Rent',
        category: 'Housing',
        amount: 1200,
        dueDate: '2026-06-01',
        recurring: 'monthly',
        splitMode: '50_50', // my share = 600
        isPaid: true,
        notes: '',
      },
    ];

    const budgets: Budget[] = [
      { id: 'bg1', ownerId: 'u1', category: 'Groceries', monthlyLimit: 300 }, // over_budget (320)
      { id: 'bg2', ownerId: 'u1', category: 'Eating out', monthlyLimit: 100 }, // near_limit (90%)
      { id: 'bg3', ownerId: 'u1', category: 'Utilities', monthlyLimit: 120 }, // on_track (40)
    ];

    const savingsGoals: SavingsGoal[] = [
      {
        id: 'sg1',
        ownerId: 'u1',
        title: 'Emergency fund',
        targetAmount: 5000,
        currentAmount: 2000,
        monthlyContribution: 250,
        targetDate: '',
        notes: '',
      },
    ];

    const sharedSavings: SharedSavingsGoal[] = [
      {
        id: 'ssg1',
        pairId: 'u1_u2',
        addedByUid: 'u1',
        addedByName: 'Alex',
        title: 'Holiday',
        targetAmount: 2400,
        currentAmount: 600,
        monthlyContribution: 200, // my half = 100
        targetDate: '',
        notes: '',
      },
    ];

    const overview = computeMonthlyMoneyOverview({
      monthKey: '2026-06',
      incomeDisplayAmount: 2500,
      moneyEntries: entries,
      budgets,
      savingsGoals,
      sharedBills,
      sharedSavingsGoals: sharedSavings,
    });

    expect(overview.totalPrivateBills).toBe(40);
    expect(overview.totalSharedBillsMyShare).toBe(600);
    expect(overview.totalBillsMyShare).toBe(640);
    expect(overview.unpaidBillsCount).toBe(1);
    expect(overview.unpaidBillsAmount).toBe(40);
    expect(overview.totalExpenses).toBe(410);
    expect(overview.totalPlannedSavingsMonthly).toBe(350); // 250 + 100
    expect(overview.estimatedLeftOver).toBe(1100); // 2500 - 640 - 410 - 350

    expect(overview.overBudgetCount).toBe(1);
    expect(overview.budgetProgress.find((b) => b.category === 'Groceries')?.status).toBe('over_budget');
    expect(overview.budgetProgress.find((b) => b.category === 'Eating out')?.status).toBe('near_limit');
    expect(overview.budgetProgress.find((b) => b.category === 'Utilities')?.status).toBe('on_track');

    expect(estimateMonthsToSavingsGoal(2000, 5000, 250)).toBe(12);
    expect(estimateMonthsToSavingsGoal(5000, 5000, 250)).toBe(0);
    expect(estimateMonthsToSavingsGoal(100, 500, 0)).toBeNull();
    expect(formatCurrencyAmount(-42.5, 'GBP')).toBe('-£42.50');
  });

  it('handles DST spring-forward and autumn fall-back night shifts accurately in UK and US time zones', () => {
    // UK Spring-Forward: Sat 2026-03-28 22:00 GMT -> Sun 2026-03-29 06:00 BST = 7 real hours
    const ukSpringManual: ManualShift[] = [
      {
        id: 'ms_uk_spr',
        ownerId: 'u1',
        date: '2026-03-28',
        title: 'Night',
        code: 'N',
        startTime: '22:00',
        endTime: '06:00',
        unpaidBreakMinutes: 0,
        color: 'indigo',
      },
    ];
    const ukSpring = computeMonthlyIncomeEstimate({
      year: 2026,
      month: 3,
      paySettings: {
        ...DEFAULT_PAY_SETTINGS,
        payMode: 'hourly',
        hourlyRate: 20,
        nightPremiumRate: 4,
        weekendPremiumRate: 2,
      },
      rotaConfig: null,
      shiftTypes: [],
      dayOverrides: {},
      manualShifts: ukSpringManual,
      timeZone: 'Europe/London',
    });
    expect(ukSpring.regularHours).toBe(7);
    expect(ukSpring.nightHours).toBe(7);
    expect(ukSpring.weekendHours).toBe(7);
    expect(ukSpring.basePay).toBe(140); // 7 * 20
    expect(ukSpring.nightPremiumPay).toBe(28); // 7 * 4
    expect(ukSpring.weekendPremiumPay).toBe(14); // 7 * 2

    // UK Autumn Fall-Back: Sat 2026-10-24 22:00 BST -> Sun 2026-10-25 06:00 GMT = 9 real hours
    const ukAutumnManual: ManualShift[] = [
      {
        id: 'ms_uk_aut',
        ownerId: 'u1',
        date: '2026-10-24',
        title: 'Night',
        code: 'N',
        startTime: '22:00',
        endTime: '06:00',
        unpaidBreakMinutes: 0,
        color: 'indigo',
      },
    ];
    const ukAutumn = computeMonthlyIncomeEstimate({
      year: 2026,
      month: 10,
      paySettings: {
        ...DEFAULT_PAY_SETTINGS,
        payMode: 'hourly',
        hourlyRate: 20,
        nightPremiumRate: 4,
        weekendPremiumRate: 2,
      },
      rotaConfig: null,
      shiftTypes: [],
      dayOverrides: {},
      manualShifts: ukAutumnManual,
      timeZone: 'Europe/London',
    });
    expect(ukAutumn.regularHours).toBe(9);
    expect(ukAutumn.nightHours).toBe(9);
    expect(ukAutumn.weekendHours).toBe(9);
    expect(ukAutumn.basePay).toBe(180);

    // US Spring-Forward (with rotaConfig: null -> verifies fallbackTimeZone reaches generateRotaRange!)
    // Sat 2026-03-07 22:00 EST -> Sun 2026-03-08 06:00 EDT = 7 real hours (UK does NOT change clocks on Mar 8!)
    const usSpringManual: ManualShift[] = [
      {
        id: 'ms_us_spr',
        ownerId: 'u1',
        date: '2026-03-07',
        title: 'Night',
        code: 'N',
        startTime: '22:00',
        endTime: '06:00',
        unpaidBreakMinutes: 0,
        color: 'indigo',
      },
    ];
    const usSpring = computeMonthlyIncomeEstimate({
      year: 2026,
      month: 3,
      paySettings: {
        ...DEFAULT_PAY_SETTINGS,
        payMode: 'hourly',
        hourlyRate: 30,
        nightPremiumRate: 0,
        weekendPremiumRate: 0,
      },
      rotaConfig: null,
      shiftTypes: [],
      dayOverrides: {},
      manualShifts: usSpringManual,
      timeZone: 'America/New_York',
    });
    expect(usSpring.regularHours).toBe(7);
    expect(usSpring.basePay).toBe(210);

    // US Autumn Fall-Back: Sat 2026-10-31 22:00 EDT -> Sun 2026-11-01 06:00 EST = 9 real hours
    const usAutumnManual: ManualShift[] = [
      {
        id: 'ms_us_aut',
        ownerId: 'u1',
        date: '2026-10-31',
        title: 'Night',
        code: 'N',
        startTime: '22:00',
        endTime: '06:00',
        unpaidBreakMinutes: 0,
        color: 'indigo',
      },
    ];
    const usAutumn = computeMonthlyIncomeEstimate({
      year: 2026,
      month: 10,
      paySettings: {
        ...DEFAULT_PAY_SETTINGS,
        payMode: 'hourly',
        hourlyRate: 30,
        nightPremiumRate: 0,
        weekendPremiumRate: 0,
      },
      rotaConfig: null,
      shiftTypes: [],
      dayOverrides: {},
      manualShifts: usAutumnManual,
      timeZone: 'America/New_York',
    });
    expect(usAutumn.regularHours).toBe(9);
    expect(usAutumn.basePay).toBe(270);
  });

  it('splits weekend premium hours accurately for overnight Friday and Sunday night shifts', () => {
    // 2026-06-05 is Friday; 2026-06-07 is Sunday
    const friNight: ManualShift[] = [
      {
        id: 'ms_fri',
        ownerId: 'u1',
        date: '2026-06-05',
        title: 'Friday Night',
        code: 'N',
        startTime: '19:00',
        endTime: '07:00',
        unpaidBreakMinutes: 0,
        color: 'indigo',
      },
    ];
    const friEst = computeMonthlyIncomeEstimate({
      year: 2026,
      month: 6,
      paySettings: {
        ...DEFAULT_PAY_SETTINGS,
        payMode: 'hourly',
        hourlyRate: 20,
        nightPremiumRate: 0,
        weekendPremiumRate: 5,
      },
      rotaConfig: null,
      shiftTypes: [],
      dayOverrides: {},
      manualShifts: friNight,
      timeZone: 'Europe/London',
    });
    // Fri 19:00->24:00 (5h weekday) + Sat 00:00->07:00 (7h weekend)
    expect(friEst.nightHours).toBe(12);
    expect(friEst.weekendHours).toBe(7);
    expect(friEst.weekendPremiumPay).toBe(35);

    const sunNight: ManualShift[] = [
      {
        id: 'ms_sun',
        ownerId: 'u1',
        date: '2026-06-07',
        title: 'Sunday Night',
        code: 'N',
        startTime: '19:00',
        endTime: '07:00',
        unpaidBreakMinutes: 0,
        color: 'indigo',
      },
    ];
    const sunEst = computeMonthlyIncomeEstimate({
      year: 2026,
      month: 6,
      paySettings: {
        ...DEFAULT_PAY_SETTINGS,
        payMode: 'hourly',
        hourlyRate: 20,
        nightPremiumRate: 0,
        weekendPremiumRate: 5,
      },
      rotaConfig: null,
      shiftTypes: [],
      dayOverrides: {},
      manualShifts: sunNight,
      timeZone: 'Europe/London',
    });
    // Sun 19:00->24:00 (5h weekend) + Mon 00:00->07:00 (7h weekday)
    expect(sunEst.weekendHours).toBe(5);
    expect(sunEst.weekendPremiumPay).toBe(25);

    // Direct helper check across timezone (UTC Fri 23:00 -> Sat 03:00 = 4h)
    // In Europe/London (BST = UTC+1): Sat 00:00 -> Sat 04:00 = 240 weekend minutes
    // In America/New_York (EDT = UTC-4): Fri 19:00 -> Fri 23:00 = 0 weekend minutes
    const utcStart = Date.parse('2026-06-05T23:00:00.000Z');
    const utcEnd = Date.parse('2026-06-06T03:00:00.000Z');
    expect(computeWeekendOverlapMinutes(utcStart, utcEnd, 'Europe/London')).toBe(240);
    expect(computeWeekendOverlapMinutes(utcStart, utcEnd, 'America/New_York')).toBe(0);
  });

  it('attributes UTC partnerShifts to the correct month in different home time zones', () => {
    const boundaryShift: PartnerShift[] = [
      {
        id: 'ps_tz',
        ownerId: 'u1',
        title: 'Late Duty',
        kind: 'shift',
        shiftCategory: 'day',
        startAt: '2026-06-30T22:00:00.000Z', // 15:00 Jun 30 in LA; 07:00 Jul 1 in Tokyo
        endAt: '2026-07-01T06:00:00.000Z',
        location: 'Base',
      },
    ];

    const juneLA = computeMonthlyIncomeEstimate({
      year: 2026,
      month: 6,
      paySettings: { ...DEFAULT_PAY_SETTINGS, payMode: 'hourly', hourlyRate: 25 },
      rotaConfig: null,
      shiftTypes: [],
      dayOverrides: {},
      manualShifts: [],
      partnerShifts: boundaryShift,
      timeZone: 'America/Los_Angeles',
    });
    expect(juneLA.importedHours).toBe(8);
    expect(juneLA.basePay).toBe(200);

    const juneTokyo = computeMonthlyIncomeEstimate({
      year: 2026,
      month: 6,
      paySettings: { ...DEFAULT_PAY_SETTINGS, payMode: 'hourly', hourlyRate: 25 },
      rotaConfig: null,
      shiftTypes: [],
      dayOverrides: {},
      manualShifts: [],
      partnerShifts: boundaryShift,
      timeZone: 'Asia/Tokyo',
    });
    expect(juneTokyo.importedHours).toBe(0);

    const julyTokyo = computeMonthlyIncomeEstimate({
      year: 2026,
      month: 7,
      paySettings: { ...DEFAULT_PAY_SETTINGS, payMode: 'hourly', hourlyRate: 25 },
      rotaConfig: null,
      shiftTypes: [],
      dayOverrides: {},
      manualShifts: [],
      partnerShifts: boundaryShift,
      timeZone: 'Asia/Tokyo',
    });
    expect(julyTokyo.importedHours).toBe(8);
    expect(julyTokyo.basePay).toBe(200);
  });

  it('multiplies weekly (4x) and fortnightly (2x) recurring bills accurately in monthly overview', () => {
    expect(getMonthlyBillOccurrenceMultiplier('weekly')).toBe(4);
    expect(getMonthlyBillOccurrenceMultiplier('fortnightly')).toBe(2);
    expect(getMonthlyBillOccurrenceMultiplier('monthly')).toBe(1);
    expect(getMonthlyBillOccurrenceMultiplier('none')).toBe(1);

    const entries: MoneyEntry[] = [
      {
        id: 'b_wk',
        ownerId: 'u1',
        type: 'bill',
        title: 'Cleaner',
        category: 'Housing',
        amount: 35,
        date: '2026-06-01',
        dueDate: '2026-06-05',
        isPaid: false,
        recurring: 'weekly', // 35 * 4 = 140/mo
        notes: '',
      },
    ];
    const sharedBills: SharedBill[] = [
      {
        id: 'sb_fn',
        pairId: 'u1_u2',
        addedByUid: 'u1',
        addedByName: 'Alice',
        title: 'Veg box',
        category: 'Groceries',
        amount: 40, // 50/50 = 20 each, fortnightly * 2 = 40/mo my share
        dueDate: '2026-06-04',
        recurring: 'fortnightly',
        splitMode: '50_50',
        isPaid: false,
        notes: '',
      },
    ];

    const overview = computeMonthlyMoneyOverview({
      monthKey: '2026-06',
      incomeDisplayAmount: 2000,
      moneyEntries: entries,
      budgets: [{ id: 'bud_g', ownerId: 'u1', category: 'Groceries', monthlyLimit: 50 }],
      savingsGoals: [],
      sharedBills,
      sharedSavingsGoals: [],
    });

    expect(overview.totalPrivateBills).toBe(140);
    expect(overview.totalSharedBillsMyShare).toBe(40);
    expect(overview.totalBillsMyShare).toBe(180);
    expect(overview.unpaidBillsAmount).toBe(180);
    expect(overview.budgetProgress[0].spent).toBe(40);
    expect(overview.budgetProgress[0].status).toBe('near_limit'); // 40/50 = 80%
    expect(overview.estimatedLeftOver).toBe(1820);
  });

  it('computes habit streaks accurately using home-timezone reference date across month and DST boundaries', () => {
    expect(addDaysIsoDate('2026-03-30', -1)).toBe('2026-03-29');
    expect(addDaysIsoDate('2026-03-01', -1)).toBe('2026-02-28');
    // User in Asia/Tokyo where home date is 2026-04-01 while device clock might still be 2026-03-31
    expect(
      calculateHabitStreak(['2026-04-01', '2026-03-31', '2026-03-30', '2026-03-29'], '2026-04-01')
    ).toBe(4);
    // Yesterday-anchored streak still counts before today is logged
    expect(
      calculateHabitStreak(['2026-03-31', '2026-03-30'], '2026-04-01')
    ).toBe(2);
    // Broken streak returns 0
    expect(calculateHabitStreak(['2026-03-28', '2026-03-27'], '2026-04-01')).toBe(0);
  });
});

