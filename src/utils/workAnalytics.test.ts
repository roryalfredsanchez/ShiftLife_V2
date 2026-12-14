import { describe, expect, it } from 'vitest';
import type {
  DayOverride,
  LeaveAllowanceConfig,
  OvertimeLog,
  RotaPattern,
  ShiftType,
} from '../types';
import {
  detectPatternOverlaps,
  generateRotaRange,
  resolveEffectivePatternForDate,
  resolveWallClockToUtcMs,
} from './rotaEngine';
import { computeSwapTogetherImpact, DEFAULT_AVAILABILITY_BUFFERS } from './togetherEngine';
import {
  computeHoursSummaryForRange,
  computeLeaveBalanceSummary,
  getMonthRange,
  getWeekRange,
  getYearRange,
  resolveLeaveYearBounds,
} from './workAnalytics';

const SHIFT_TYPES: ShiftType[] = [
  {
    id: 'st_early',
    ownerId: 'u1',
    name: 'Early',
    code: 'E',
    isOff: false,
    startTime: '07:00',
    endTime: '15:00',
    unpaidBreakMinutes: 30, // 7.5h paid
    color: 'sky',
  },
  {
    id: 'st_night',
    ownerId: 'u1',
    name: 'Night',
    code: 'N',
    isOff: false,
    startTime: '22:00',
    endTime: '06:00',
    unpaidBreakMinutes: 30, // 7.5h paid normally, 6.5h spring forward, 8.5h fall back
    color: 'indigo',
  },
  {
    id: 'st_day12',
    ownerId: 'u1',
    name: 'Day 12h',
    code: 'D',
    isOff: false,
    startTime: '07:00',
    endTime: '19:00',
    unpaidBreakMinutes: 60, // 11h paid
    color: 'amber',
  },
  {
    id: 'st_off',
    ownerId: 'u1',
    name: 'Off',
    code: 'OFF',
    isOff: true,
    startTime: '',
    endTime: '',
    unpaidBreakMinutes: 0,
    color: 'slate',
  },
];

describe('Version 3 — Multiple Dated Rota Patterns, Hours, Annual Leave, Overtime & Swap Impact', () => {
  it('switches cleanly between multiple dated rota patterns on their exact start/end dates', () => {
    const springPattern: RotaPattern = {
      id: 'pat_spring',
      ownerId: 'u1',
      patternName: 'Early 5 on / 2 off',
      effectiveFrom: '2026-04-01',
      effectiveTo: '2026-06-30',
      cycleStartDate: '2026-04-01',
      cycleDays: ['st_early', 'st_early', 'st_early', 'st_early', 'st_early', 'st_off', 'st_off'],
      timeZone: 'Europe/London',
    };

    const summerPattern: RotaPattern = {
      id: 'pat_summer',
      ownerId: 'u1',
      patternName: '4 on / 4 off Nights',
      effectiveFrom: '2026-07-01',
      effectiveTo: '',
      cycleStartDate: '2026-07-01',
      cycleDays: ['st_night', 'st_night', 'st_night', 'st_night', 'st_off', 'st_off', 'st_off', 'st_off'],
      timeZone: 'Europe/London',
    };

    expect(detectPatternOverlaps([springPattern, summerPattern])).toHaveLength(0);

    // Before first pattern starts -> no pattern active
    expect(resolveEffectivePatternForDate('2026-03-31', null, [springPattern, summerPattern])).toBeNull();
    // Last day of spring pattern -> Early
    expect(resolveEffectivePatternForDate('2026-06-30', null, [springPattern, summerPattern])?.patternName).toBe(
      'Early 5 on / 2 off'
    );
    // First day of summer pattern -> Night
    expect(resolveEffectivePatternForDate('2026-07-01', null, [springPattern, summerPattern])?.patternName).toBe(
      '4 on / 4 off Nights'
    );

    const days = generateRotaRange(
      '2026-06-29',
      4,
      null,
      SHIFT_TYPES,
      [],
      [],
      [springPattern, summerPattern]
    );
    // 2026-06-29 (day 89 % 7 = 5 -> Off), 2026-06-30 (day 90 % 7 = 6 -> Off), 2026-07-01 (day 0 -> Night), 2026-07-02 (day 1 -> Night)
    expect(days[0].isOff).toBe(true);
    expect(days[1].isOff).toBe(true);
    expect(days[2].label).toBe('Night');
    expect(days[3].label).toBe('Night');
  });

  it('detects overlapping dated patterns and prioritizes the newer effectiveFrom date', () => {
    const p1: RotaPattern = {
      id: 'pat_1',
      ownerId: 'u1',
      patternName: 'Old ongoing',
      effectiveFrom: '2026-01-01',
      effectiveTo: '',
      cycleStartDate: '2026-01-01',
      cycleDays: ['st_early'],
      timeZone: 'Europe/London',
    };
    const p2: RotaPattern = {
      id: 'pat_2',
      ownerId: 'u1',
      patternName: 'New from June',
      effectiveFrom: '2026-06-01',
      effectiveTo: '',
      cycleStartDate: '2026-06-01',
      cycleDays: ['st_day12'],
      timeZone: 'Europe/London',
    };

    const overlaps = detectPatternOverlaps([p1, p2]);
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0].overlapStart).toBe('2026-06-01');
    expect(resolveEffectivePatternForDate('2026-05-31', null, [p1, p2])?.patternName).toBe('Old ongoing');
    expect(resolveEffectivePatternForDate('2026-06-01', null, [p1, p2])?.patternName).toBe('New from June');
  });

  it('computes DST-accurate hours worked across Week, Month, and Year including overtime logs', () => {
    // UK Spring Forward is Sunday 29 March 2026 (clocks jump 01:00 -> 02:00).
    // A Night shift starting Saturday 2026-03-28 22:00 -> Sunday 06:00 has 7h gross, 6.5h paid (390 min).
    const nightOnlyPattern: RotaPattern = {
      id: 'pat_dst',
      ownerId: 'u1',
      patternName: 'Weekend Nights',
      effectiveFrom: '2026-03-23',
      effectiveTo: '2026-03-29',
      cycleStartDate: '2026-03-23',
      // Mon..Fri off, Sat Night (DST spring forward), Sun Night (normal)
      cycleDays: ['st_off', 'st_off', 'st_off', 'st_off', 'st_off', 'st_night', 'st_night'],
      timeZone: 'Europe/London',
    };

    const overtimeLogs: OvertimeLog[] = [
      {
        id: 'ot_1',
        ownerId: 'u1',
        date: '2026-03-25',
        label: 'Extra cover',
        startTime: '08:00',
        endTime: '12:00',
        minutes: 240,
        multiplier: 1.5,
        compensation: 'paid',
        note: '',
      },
      {
        id: 'ot_2',
        ownerId: 'u1',
        date: '2026-03-26',
        label: 'Handover',
        startTime: '',
        endTime: '',
        minutes: 60,
        multiplier: 1.0,
        compensation: 'toil',
        note: '',
      },
    ];

    const wk = getWeekRange('2026-03-28');
    expect(wk.startDate).toBe('2026-03-23');
    expect(wk.endDate).toBe('2026-03-29');

    const summary = computeHoursSummaryForRange({
      startDate: wk.startDate,
      endDate: wk.endDate,
      periodMode: 'week',
      rotaConfig: null,
      rotaPatterns: [nightOnlyPattern],
      shiftTypes: SHIFT_TYPES,
      dayOverrides: [],
      manualShifts: [],
      overtimeLogs,
      timeZone: 'Europe/London',
    });

    // Sat Night = 390m (6.5h DST short night) + Sun Night = 450m (7.5h) = 840m regular
    expect(summary.regularMinutes).toBe(840);
    expect(summary.nightMinutes).toBe(840);
    expect(summary.overtimeLogMinutes).toBe(300);
    expect(summary.overtimePaidMinutes).toBe(240);
    expect(summary.overtimeToilMinutes).toBe(60);
    expect(summary.overtimeWeightedMinutes).toBe(420); // 240*1.5 + 60*1.0
    expect(summary.totalWorkedMinutes).toBe(1140);
    expect(summary.buckets).toHaveLength(7);

    // Month and Year range helpers
    const month = getMonthRange(2026, 3);
    expect(month.dayCount).toBe(31);
    const year = getYearRange(2026);
    expect(year.dayCount).toBe(365);
  });

  it('tracks annual leave allowance and balance accurately in both days and hours modes', () => {
    const pattern: RotaPattern = {
      id: 'pat_al',
      ownerId: 'u1',
      patternName: 'Day 12h',
      effectiveFrom: '2026-01-01',
      effectiveTo: '',
      cycleStartDate: '2026-01-01',
      cycleDays: ['st_day12'], // 11h paid per shift
      timeZone: 'Europe/London',
    };

    const overrides: DayOverride[] = [
      {
        id: '2026-03-10',
        ownerId: 'u1',
        date: '2026-03-10', // Previous leave year (before 1 Apr 2026)
        overrideType: 'annual_leave',
        shiftTypeId: '',
        customLabel: 'Annual Leave',
        startTime: '',
        endTime: '',
        unpaidBreakMinutes: 0,
        note: 'Old year',
      },
      {
        id: '2026-04-15',
        ownerId: 'u1',
        date: '2026-04-15', // Taken (before today 2026-05-01)
        overrideType: 'annual_leave',
        shiftTypeId: '',
        customLabel: 'Annual Leave',
        startTime: '',
        endTime: '',
        unpaidBreakMinutes: 0,
        note: 'Easter break',
      },
      {
        id: '2026-08-10',
        ownerId: 'u1',
        date: '2026-08-10', // Booked (after today)
        overrideType: 'annual_leave',
        shiftTypeId: '',
        customLabel: 'Annual Leave',
        startTime: '',
        endTime: '',
        unpaidBreakMinutes: 0,
        note: 'Summer',
      },
    ];

    const bounds = resolveLeaveYearBounds('2026-05-01', 4, 1, 0);
    expect(bounds.startDate).toBe('2026-04-01');
    expect(bounds.endDate).toBe('2027-03-31');

    // Days mode
    const daysCfg: LeaveAllowanceConfig = {
      ownerId: 'u1',
      unit: 'days',
      annualAllowance: 28,
      carriedOver: 2,
      leaveYearStartMonth: 4,
      leaveYearStartDay: 1,
    };
    const daysSummary = computeLeaveBalanceSummary({
      todayIso: '2026-05-01',
      allowanceConfig: daysCfg,
      dayOverrides: overrides,
      rotaConfig: null,
      rotaPatterns: [pattern],
      shiftTypes: SHIFT_TYPES,
    });
    expect(daysSummary.totalEntitlement).toBe(30);
    expect(daysSummary.taken).toBe(1);
    expect(daysSummary.booked).toBe(1);
    expect(daysSummary.remaining).toBe(28);
    expect(daysSummary.entries).toHaveLength(2); // Excludes 2026-03-10 from previous leave year

    // Hours mode: each 12h shift with 60m break = 11h
    const hoursCfg: LeaveAllowanceConfig = {
      ...daysCfg,
      unit: 'hours',
      annualAllowance: 220,
      carriedOver: 11,
    };
    const hoursSummary = computeLeaveBalanceSummary({
      todayIso: '2026-05-01',
      allowanceConfig: hoursCfg,
      dayOverrides: overrides,
      rotaConfig: null,
      rotaPatterns: [pattern],
      shiftTypes: SHIFT_TYPES,
    });
    expect(hoursSummary.totalEntitlement).toBe(231);
    expect(hoursSummary.taken).toBe(11);
    expect(hoursSummary.booked).toBe(11);
    expect(hoursSummary.remaining).toBe(209);
  });

  it('previews the exact impact of swapping a night shift to Off on mutual time together (including next-morning recovery sleep)', () => {
    // User works Night (22:00-06:00) on 2026-06-10, followed by 30m travel + 7h post-night sleep until 13:30 on 2026-06-11.
    // Partner is completely off on both 2026-06-10 and 2026-06-11.
    const myPattern: RotaPattern = {
      id: 'pat_swap',
      ownerId: 'u1',
      patternName: 'Night on 10th',
      effectiveFrom: '2026-06-01',
      effectiveTo: '',
      cycleStartDate: '2026-06-10',
      cycleDays: ['st_night', 'st_off', 'st_off', 'st_off', 'st_off', 'st_off', 'st_off'],
      timeZone: 'Europe/London',
    };

    const nowMs = resolveWallClockToUtcMs('2026-06-08', '10:00', 'Europe/London');

    const impact = computeSwapTogetherImpact({
      nowMs,
      homeTimeZone: 'Europe/London',
      mySchedule: {
        rotaConfig: null,
        rotaPatterns: [myPattern],
        shiftTypes: SHIFT_TYPES,
        dayOverrides: [],
        manualShifts: [],
        partnerShifts: [],
        buffers: DEFAULT_AVAILABILITY_BUFFERS, // 30m before, 30m after, 420m (7h) night sleep
        homeTimeZone: 'Europe/London',
      },
      partnerSchedule: {
        rotaConfig: null,
        rotaPatterns: [],
        shiftTypes: [],
        dayOverrides: [],
        manualShifts: [],
        partnerShifts: [],
        buffers: DEFAULT_AVAILABILITY_BUFFERS,
        homeTimeZone: 'Europe/London',
      },
      changes: [
        {
          date: '2026-06-10',
          override: {
            id: '2026-06-10',
            ownerId: 'u1',
            date: '2026-06-10',
            overrideType: 'swap',
            shiftTypeId: 'st_off',
            customLabel: 'Swapped Off',
            startTime: '',
            endTime: '',
            unpaidBreakMinutes: 0,
            note: '',
          },
        },
      ],
    });

    // Swapping Night -> Off frees:
    // - 2026-06-10: 21:30–23:00 (90m)
    // - 2026-06-11: 07:00–13:30 (390m of reclaimed post-night sleep!)
    // Total gained = 480m (+8h) and BOTH 2026-06-10 and 2026-06-11 become full both-off days!
    expect(impact.deltaMinutes).toBe(480);
    expect(impact.gainedBothOffDates).toEqual(['2026-06-10', '2026-06-11']);
    expect(impact.lostBothOffDates).toEqual([]);
  });

  it('counts overnight imported shifts crossing midnight as nightMinutes even without "night" in title, without misclassifying multi-day trips', () => {
    const summary = computeHoursSummaryForRange({
      startDate: '2026-06-08',
      endDate: '2026-06-14',
      periodMode: 'week',
      rotaConfig: null,
      rotaPatterns: [],
      shiftTypes: [],
      dayOverrides: [],
      manualShifts: [],
      partnerShifts: [
        {
          id: 'imp_overnight',
          ownerId: 'u1',
          title: 'Ward Duty',
          kind: 'shift',
          shiftCategory: 'day', // mislabelled as day by importer, but crosses midnight 21:00–07:00 BST
          startAt: '2026-06-09T20:00:00.000Z',
          endAt: '2026-06-10T06:00:00.000Z',
          location: 'Hospital',
        },
        {
          id: 'imp_trip',
          ownerId: 'u1',
          title: 'LHR–SIN Layover',
          kind: 'trip',
          shiftCategory: 'travel',
          startAt: '2026-06-11T10:00:00.000Z',
          endAt: '2026-06-12T18:00:00.000Z',
          location: 'SIN',
          isAwayFromHome: true,
        },
      ],
      overtimeLogs: [],
      timeZone: 'Europe/London',
    });

    // Overnight 10h shift (600m) counted as nightMinutes; 32h trip is NOT misclassified as night
    expect(summary.nightMinutes).toBe(600);
    expect(summary.importedMinutes).toBe(600 + 32 * 60);
  });
});
