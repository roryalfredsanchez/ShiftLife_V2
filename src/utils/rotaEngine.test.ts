import { describe, expect, it } from 'vitest';
import type { DayOverride, RotaConfig, RotaPattern, ShiftType } from '../types';
import {
  addDays,
  computeDashboardSummary,
  computeNextTogetherWindow,
  computeShiftInterval,
  detectPatternClashesWithManualShifts,
  generateRotaRange,
  getCalendarDateDstTransition,
  indexOverrides,
  indexShiftTypes,
  resolveRotaDay,
  resolveWallClockToUtcMs,
} from './rotaEngine';

const OWNER_ID = 'uk_worker_001';

const EARLY: ShiftType = {
  id: 'st_early',
  ownerId: OWNER_ID,
  name: 'Early',
  code: 'E',
  isOff: false,
  startTime: '06:00',
  endTime: '14:00',
  unpaidBreakMinutes: 30,
  color: 'amber',
};

const LATE: ShiftType = {
  id: 'st_late',
  ownerId: OWNER_ID,
  name: 'Late',
  code: 'L',
  isOff: false,
  startTime: '14:00',
  endTime: '22:00',
  unpaidBreakMinutes: 30,
  color: 'sky',
};

const NIGHT: ShiftType = {
  id: 'st_night',
  ownerId: OWNER_ID,
  name: 'Night',
  code: 'N',
  isOff: false,
  startTime: '22:00',
  endTime: '06:00',
  unpaidBreakMinutes: 30,
  color: 'indigo',
};

const OFF: ShiftType = {
  id: 'st_off',
  ownerId: OWNER_ID,
  name: 'Off',
  code: 'OFF',
  isOff: true,
  startTime: '',
  endTime: '',
  unpaidBreakMinutes: 0,
  color: 'slate',
};

const ALL_TYPES = [EARLY, LATE, NIGHT, OFF];

// Classic 6 on / 3 off pattern (2 Early, 2 Late, 2 Night, 3 Off)
const PATTERN_6_ON_3_OFF: RotaConfig = {
  ownerId: OWNER_ID,
  patternName: '6 On / 3 Off Rotation',
  cycleStartDate: '2026-03-23', // Mon 23 Mar -> Day 0=E, 1=E, 2=L, 3=L, 4=N(27), 5=N(28), 6=OFF(29), 7=OFF(30), 8=OFF(31)
  cycleDays: [
    'st_early',
    'st_early',
    'st_late',
    'st_late',
    'st_night',
    'st_night',
    'st_off',
    'st_off',
    'st_off',
  ],
  timeZone: 'Europe/London',
};

describe('ShiftLife Rota Engine — Overnight Shifts & UK Clock Changes (Europe/London)', () => {
  it('handles standard overnight night shifts crossing midnight with accurate duration and next-day end date', () => {
    // Normal GMT night in February (no clock change)
    const interval = computeShiftInterval('2026-02-10', '22:00', '06:00', 30, 'Europe/London');

    expect(interval.crossesMidnight).toBe(true);
    expect(interval.endDate).toBe('2026-02-11');
    expect(interval.startUtcMs).toBe(Date.UTC(2026, 1, 10, 22, 0));
    expect(interval.endUtcMs).toBe(Date.UTC(2026, 1, 11, 6, 0));
    expect(interval.grossMinutes).toBe(480); // 8h
    expect(interval.unpaidBreakMinutes).toBe(30);
    expect(interval.paidMinutes).toBe(450); // 7h 30m
    expect(interval.dstTransition).toBe('none');
    expect(interval.dstDeltaMinutes).toBe(0);
  });

  it('detects live "On Shift" status at 02:30 AM from yesterday’s overnight shift even when today is scheduled Off', () => {
    // On PATTERN_6_ON_3_OFF:
    // 2026-03-27 (Day 4) = Night 22:00–06:00
    // 2026-03-28 (Day 5) = Night 22:00–06:00 (crosses Spring Forward!)
    // 2026-03-29 (Day 6) = Off
    // Let's test a normal non-DST transition into Off: cycle repeats on 2026-04-06 (Day 5 of next cycle):
    // 2026-04-06 is Day (14 % 9 = 5) = Night 22:00 BST -> 2026-04-07 06:00 BST
    // 2026-04-07 is Day (15 % 9 = 6) = OFF
    const nowAt0230Bst = resolveWallClockToUtcMs('2026-04-07', '02:30', 'Europe/London');

    const summary = computeDashboardSummary(nowAt0230Bst, PATTERN_6_ON_3_OFF, ALL_TYPES, []);

    expect(summary.todayDate).toBe('2026-04-07');
    expect(summary.todayDay?.isOff).toBe(true);
    expect(summary.currentStatus).toBe('on_shift');
    expect(summary.activeShift?.date).toBe('2026-04-06');
    expect(summary.activeShift?.label).toBe('Night');
    expect(summary.activeShift?.crossesMidnight).toBe(true);
    // 02:30 -> 06:00 = 3h 30m remaining = 210 minutes
    expect(summary.activeShiftRemainingMs).toBe(210 * 60_000);
  });

  it('handles UK Spring Forward (GMT -> BST, 29 March 2026): 22:00–06:00 night shift is 7h gross / 6h 30m paid', () => {
    // UK clocks jump from 01:00 GMT to 02:00 BST on Sunday 29 March 2026
    expect(getCalendarDateDstTransition('2026-03-29', 'Europe/London')).toBe('spring_forward');

    const typesMap = indexShiftTypes(ALL_TYPES);
    const satNight = resolveRotaDay('2026-03-28', PATTERN_6_ON_3_OFF, typesMap, {});

    expect(satNight.label).toBe('Night');
    expect(satNight.crossesMidnight).toBe(true);
    expect(satNight.endDate).toBe('2026-03-29');
    // 2026-03-28 22:00 GMT = 22:00Z
    expect(satNight.startUtcMs).toBe(Date.UTC(2026, 2, 28, 22, 0));
    // 2026-03-29 06:00 BST = 05:00Z
    expect(satNight.endUtcMs).toBe(Date.UTC(2026, 2, 29, 5, 0));
    expect(satNight.grossMinutes).toBe(420); // 7 hours real elapsed time
    expect(satNight.paidMinutes).toBe(390);  // 6h 30m after 30m unpaid break
    expect(satNight.dstTransition).toBe('spring_forward');
    expect(satNight.dstDeltaMinutes).toBe(-60);

    // Countdown at 2026-03-28 23:30 GMT to 2026-03-29 06:00 BST must be 5h 30m (not 6h 30m!)
    const at2330Gmt = resolveWallClockToUtcMs('2026-03-28', '23:30', 'Europe/London');
    const summary = computeDashboardSummary(at2330Gmt, PATTERN_6_ON_3_OFF, ALL_TYPES, []);
    expect(summary.currentStatus).toBe('on_shift');
    expect(summary.activeShiftRemainingMs).toBe(330 * 60_000); // 5h 30m

    // Non-existent Spring Forward gap time (01:30 on 2026-03-29) snaps forward cleanly to 02:30 BST (01:30Z)
    const gapMs = resolveWallClockToUtcMs('2026-03-29', '01:30', 'Europe/London');
    expect(gapMs).toBe(Date.UTC(2026, 2, 29, 1, 30));
  });

  it('handles UK Autumn Fall Back (BST -> GMT, 25 October 2026): 22:00–06:00 night shift is 9h gross / 8h 30m paid', () => {
    // UK clocks fall back from 02:00 BST to 01:00 GMT on Sunday 25 October 2026
    expect(getCalendarDateDstTransition('2026-10-25', 'Europe/London')).toBe('autumn_fall_back');

    const interval = computeShiftInterval('2026-10-24', '22:00', '06:00', 30, 'Europe/London');

    expect(interval.crossesMidnight).toBe(true);
    expect(interval.endDate).toBe('2026-10-25');
    // 2026-10-24 22:00 BST = 21:00Z
    expect(interval.startUtcMs).toBe(Date.UTC(2026, 9, 24, 21, 0));
    // 2026-10-25 06:00 GMT = 06:00Z
    expect(interval.endUtcMs).toBe(Date.UTC(2026, 9, 25, 6, 0));
    expect(interval.grossMinutes).toBe(540); // 9 hours real elapsed time
    expect(interval.paidMinutes).toBe(510);  // 8h 30m after 30m unpaid break
    expect(interval.dstTransition).toBe('autumn_fall_back');
    expect(interval.dstDeltaMinutes).toBe(60);

    // Countdown from 2026-10-24 20:00 BST to an Early shift on 2026-10-25 06:00 GMT is 11 hours (not 10!)
    const nextEarlyConfig: RotaConfig = {
      ownerId: OWNER_ID,
      patternName: 'Daily Early',
      cycleStartDate: '2026-10-25',
      cycleDays: ['st_early'],
      timeZone: 'Europe/London',
    };
    const satEvening = resolveWallClockToUtcMs('2026-10-24', '20:00', 'Europe/London');
    const summary = computeDashboardSummary(satEvening, nextEarlyConfig, ALL_TYPES, []);
    expect(summary.nextShift?.date).toBe('2026-10-25');
    expect(summary.nextShiftStartsInMs).toBe(11 * 60 * 60_000);
  });

  it('generates at least 12 months ahead (400 days) across both UK clock changes with zero pattern drift', () => {
    const days = generateRotaRange('2026-03-23', 400, PATTERN_6_ON_3_OFF, ALL_TYPES, []);
    expect(days).toHaveLength(400);

    // Verify 9-day cycle stays 100% locked across March Spring Forward, October Fall Back, and next year's March Spring Forward!
    const expectedIds = PATTERN_6_ON_3_OFF.cycleDays;
    for (let i = 0; i < days.length; i++) {
      expect(days[i].date).toBe(addDays('2026-03-23', i));
      expect(days[i].cycleIndex).toBe(i % 9);
      expect(days[i].shiftTypeId).toBe(expectedIds[i % 9]);
    }
  });

  it('applies single-day overrides (swap, sickness, annual_leave, overtime) without breaking surrounding pattern days', () => {
    const overrides: DayOverride[] = [
      {
        id: '2026-03-24',
        ownerId: OWNER_ID,
        date: '2026-03-24', // Originally Early
        overrideType: 'sickness',
        shiftTypeId: '',
        customLabel: 'Flu Recovery',
        startTime: '',
        endTime: '',
        unpaidBreakMinutes: 0,
        note: 'Called in sick',
      },
      {
        id: '2026-03-25',
        ownerId: OWNER_ID,
        date: '2026-03-25', // Originally Late
        overrideType: 'annual_leave',
        shiftTypeId: '',
        customLabel: 'Annual Leave',
        startTime: '',
        endTime: '',
        unpaidBreakMinutes: 0,
        note: 'Booked holiday',
      },
      {
        id: '2026-03-26',
        ownerId: OWNER_ID,
        date: '2026-03-26', // Originally Late -> Swapped to Early
        overrideType: 'swap',
        shiftTypeId: 'st_early',
        customLabel: '',
        startTime: '',
        endTime: '',
        unpaidBreakMinutes: 0,
        note: 'Swapped with Sam',
      },
      {
        id: '2026-03-30',
        ownerId: OWNER_ID,
        date: '2026-03-30', // Originally Off -> Overtime shift
        overrideType: 'overtime',
        shiftTypeId: '',
        customLabel: 'Bank Overtime',
        startTime: '08:00',
        endTime: '18:00',
        unpaidBreakMinutes: 45,
        note: 'Extra cover',
      },
    ];

    const typesMap = indexShiftTypes(ALL_TYPES);
    const overridesMap = indexOverrides(overrides);

    // Day before overrides (2026-03-23) untouched -> Early
    const d23 = resolveRotaDay('2026-03-23', PATTERN_6_ON_3_OFF, typesMap, overridesMap);
    expect(d23.isOverridden).toBe(false);
    expect(d23.label).toBe('Early');

    // Sickness day -> on_leave status
    const d24 = resolveRotaDay('2026-03-24', PATTERN_6_ON_3_OFF, typesMap, overridesMap);
    expect(d24.isOverridden).toBe(true);
    expect(d24.isOff).toBe(true);
    expect(d24.isLeave).toBe(true);
    expect(d24.isSickness).toBe(true);
    expect(d24.baseShiftLabel).toBe('Early');

    // Annual leave day -> Dashboard reports 'on_leave'
    const noonOnLeave = resolveWallClockToUtcMs('2026-03-25', '12:00', 'Europe/London');
    const leaveDash = computeDashboardSummary(noonOnLeave, PATTERN_6_ON_3_OFF, ALL_TYPES, overrides);
    expect(leaveDash.currentStatus).toBe('on_leave');
    expect(leaveDash.todayDay?.label).toBe('Annual Leave');

    // Swap day -> took Early times (06:00–14:00)
    const d26 = resolveRotaDay('2026-03-26', PATTERN_6_ON_3_OFF, typesMap, overridesMap);
    expect(d26.isOverridden).toBe(true);
    expect(d26.overrideType).toBe('swap');
    expect(d26.startTime).toBe('06:00');
    expect(d26.endTime).toBe('14:00');

    // Day after swaps (2026-03-27) still matches original repeating pattern (Night)
    const d27 = resolveRotaDay('2026-03-27', PATTERN_6_ON_3_OFF, typesMap, overridesMap);
    expect(d27.isOverridden).toBe(false);
    expect(d27.label).toBe('Night');

    // Overtime on Off day -> working shift with 9h 15m paid (10h - 45m break)
    const d30 = resolveRotaDay('2026-03-30', PATTERN_6_ON_3_OFF, typesMap, overridesMap);
    expect(d30.isOverridden).toBe(true);
    expect(d30.isOff).toBe(false);
    expect(d30.isOvertime).toBe(true);
    expect(d30.paidMinutes).toBe(555); // 9h 15m
  });

  it('computes Dashboard next 7 days and next run of days off accurately', () => {
    // 2026-03-23 15:00 GMT (after Early shift 06:00–14:00 finished)
    const nowMs = resolveWallClockToUtcMs('2026-03-23', '15:00', 'Europe/London');
    const summary = computeDashboardSummary(nowMs, PATTERN_6_ON_3_OFF, ALL_TYPES, []);

    expect(summary.currentStatus).toBe('off');
    expect(summary.next7Days).toHaveLength(7);
    expect(summary.next7Days[0].date).toBe('2026-03-23');
    expect(summary.next7Days[6].date).toBe('2026-03-29');

    // Next shift is 2026-03-24 06:00 GMT (15 hours away)
    expect(summary.nextShift?.date).toBe('2026-03-24');
    expect(summary.nextShift?.label).toBe('Early');
    expect(summary.nextShiftStartsInMs).toBe(15 * 60 * 60_000);

    // Next run of days off is 2026-03-29 to 2026-03-31 (3 days off, starting in 6 days)
    expect(summary.nextDaysOffRun).toEqual({
      startDate: '2026-03-29',
      endDate: '2026-03-31',
      lengthDays: 3,
      startsInDays: 6,
      isCurrent: false,
    });
  });

  // =========================================================================
  // FLEXIBLE SCHEDULING: OPTIONAL PATTERN, MULTI-SHIFT DAYS & CLASH WARNINGS
  // =========================================================================
  it('supports flexible scheduling with NO repeating pattern (manual one-off & overnight shifts alone)', () => {
    const manualOnly = [
      {
        id: 'ms_1',
        ownerId: OWNER_ID,
        date: '2026-03-28',
        title: 'Agency Night Cover',
        code: 'AN',
        startTime: '22:00',
        endTime: '06:00', // Crosses UK Spring Forward!
        unpaidBreakMinutes: 30,
        color: 'indigo' as const,
      },
      {
        id: 'ms_2',
        ownerId: OWNER_ID,
        date: '2026-04-02',
        title: 'Irregular Clinic',
        code: 'CL',
        startTime: '09:30',
        endTime: '17:00',
        unpaidBreakMinutes: 30,
        color: 'teal' as const,
      },
    ];

    // At 2026-03-29 03:30 BST (after Spring Forward jump), worker is STILL on shift from 2026-03-28 22:00!
    const at0330Bst = resolveWallClockToUtcMs('2026-03-29', '03:30', 'Europe/London');
    const summary = computeDashboardSummary(at0330Bst, null, [], [], manualOnly);

    expect(summary.hasAnySchedule).toBe(true);
    expect(summary.currentStatus).toBe('on_shift');
    expect(summary.activeShift?.source).toBe('manual');
    expect(summary.activeShift?.grossMinutes).toBe(420); // 7h across UK Spring Forward
    expect(summary.activeShift?.paidMinutes).toBe(390); // 6h 30m paid
    expect(summary.activeShift?.dstTransition).toBe('spring_forward');
    expect(summary.activeShiftRemainingMs).toBe(150 * 60_000); // 2h 30m left until 06:00 BST

    // Next upcoming shift is the irregular clinic on 2026-04-02
    expect(summary.nextShift?.date).toBe('2026-04-02');
    expect(summary.nextShift?.label).toBe('Irregular Clinic');
  });

  it('supports multiple shifts on the same day (split shift & day + overnight) with accurate totals and countdowns', () => {
    const splitDayManual = [
      {
        id: 'ms_am',
        ownerId: OWNER_ID,
        date: '2026-05-10',
        title: 'Morning Run',
        code: 'AM',
        startTime: '07:00',
        endTime: '11:30',
        unpaidBreakMinutes: 0,
        color: 'amber' as const,
      },
      {
        id: 'ms_pm',
        ownerId: OWNER_ID,
        date: '2026-05-10',
        title: 'Night Cover',
        code: 'N',
        startTime: '22:00',
        endTime: '06:00',
        unpaidBreakMinutes: 30,
        color: 'indigo' as const,
      },
    ];

    const days = generateRotaRange('2026-05-10', 1, null, [], [], splitDayManual);
    const day = days[0];

    expect(day.shifts).toHaveLength(2);
    expect(day.hasClashes).toBe(false);
    expect(day.crossesMidnight).toBe(true);
    // 4h 30m (270m) + 7h 30m (450m) = 12h (720m) paid
    expect(day.paidMinutes).toBe(720);

    // At 14:00 between the two shifts, status is Off and Next Shift counts down 8h to the 22:00 Night Cover
    const at1400 = resolveWallClockToUtcMs('2026-05-10', '14:00', 'Europe/London');
    const summary = computeDashboardSummary(at1400, null, [], [], splitDayManual);
    expect(summary.currentStatus).toBe('off');
    expect(summary.nextShift?.label).toBe('Night Cover');
    expect(summary.nextShiftStartsInMs).toBe(8 * 60 * 60_000);
  });

  it('detects same-day and cross-midnight clashes when regenerating a pattern without deleting manual entries', () => {
    const manualEntries = [
      {
        id: 'ms_same_day_clash',
        ownerId: OWNER_ID,
        date: '2026-03-23', // Clashes with pattern Early 06:00–14:00
        title: 'Midday Workshop',
        code: 'WK',
        startTime: '11:00',
        endTime: '16:00',
        unpaidBreakMinutes: 0,
        color: 'teal' as const,
      },
      {
        id: 'ms_overnight_clash',
        ownerId: OWNER_ID,
        date: '2026-03-28', // Clashes with 2026-03-27 Night 22:00 -> 2026-03-28 06:00!
        title: 'Early Dispatch',
        code: 'ED',
        startTime: '04:30',
        endTime: '09:00',
        unpaidBreakMinutes: 0,
        color: 'rose' as const,
      },
      {
        id: 'ms_clean_off_day',
        ownerId: OWNER_ID,
        date: '2026-03-30', // Scheduled Off day — zero clash!
        title: 'Clean Extra Shift',
        code: 'EX',
        startTime: '10:00',
        endTime: '14:00',
        unpaidBreakMinutes: 0,
        color: 'sky' as const,
      },
    ];

    const clashes = detectPatternClashesWithManualShifts(
      PATTERN_6_ON_3_OFF,
      ALL_TYPES,
      [],
      manualEntries
    );

    // Must detect BOTH the same-day clash (180m overlap) and the overnight spillover clash (90m overlap),
    // while leaving the clean Off-day manual shift clash-free and NEVER mutating manualEntries.
    expect(manualEntries).toHaveLength(3);
    expect(clashes).toHaveLength(2);
    expect(clashes[0].date).toBe('2026-03-23');
    expect(clashes[0].overlapMinutes).toBe(180); // 11:00–14:00
    expect(clashes[1].date).toBe('2026-03-28');
    expect(clashes[1].overlapMinutes).toBe(90); // 04:30–06:00 from 2026-03-27 Night shift

    // And resolving 2026-03-23 keeps BOTH pattern Early + manual Midday Workshop with hasClashes = true
    const resolved = generateRotaRange('2026-03-23', 1, PATTERN_6_ON_3_OFF, ALL_TYPES, [], manualEntries)[0];
    expect(resolved.shifts).toHaveLength(2);
    expect(resolved.hasClashes).toBe(true);
    expect(resolved.clashes[0].overlapMinutes).toBe(180);
  });

  it('computes the next time together accurately across opposite day and overnight shifts', () => {
    // User works 07:00–15:00 on 2026-06-10; Partner works 14:00–22:00 on 2026-06-10 (no overlap free that day!)
    // On 2026-06-11, User is off and Partner works 19:00–07:00 overnight -> together 07:00–19:00 (12h)!
    const myManual = [
      {
        id: 'my_1',
        ownerId: OWNER_ID,
        date: '2026-06-10',
        title: 'Day',
        code: 'DAY',
        startTime: '07:00',
        endTime: '15:00',
        unpaidBreakMinutes: 30,
        color: 'amber' as const,
      },
    ];
    const partnerManual = [
      {
        id: 'p_1',
        ownerId: 'partner_002',
        date: '2026-06-10',
        title: 'Late',
        code: 'LAT',
        startTime: '14:00',
        endTime: '22:00',
        unpaidBreakMinutes: 30,
        color: 'sky' as const,
      },
      {
        id: 'p_2',
        ownerId: 'partner_002',
        date: '2026-06-11',
        title: 'Night',
        code: 'NGT',
        startTime: '19:00',
        endTime: '07:00',
        unpaidBreakMinutes: 60,
        color: 'indigo' as const,
      },
    ];

    const at1000 = resolveWallClockToUtcMs('2026-06-10', '10:00', 'Europe/London');
    const nextTogether = computeNextTogetherWindow(
      at1000,
      { rotaConfig: null, shiftTypes: [], dayOverrides: [], manualShifts: myManual },
      { rotaConfig: null, shiftTypes: [], manualShifts: partnerManual },
      7
    );

    expect(nextTogether).not.toBeNull();
    expect(nextTogether!.isNow).toBe(false);
    expect(nextTogether!.date).toBe('2026-06-11');
    expect(nextTogether!.startTimeLabel).toBe('07:00');
    expect(nextTogether!.endTimeLabel).toBe('19:00');
    expect(nextTogether!.durationMinutes).toBe(720); // 12 hours together
    expect(nextTogether!.isFullDayOff).toBe(false);
  });

  // =========================================================================
  // GLOBAL TIME ZONES & CLOCK CHANGES (US, AUSTRALIA, NZ, HALF-HOUR DST, NON-DST)
  // =========================================================================
  it('handles US Eastern (America/New_York) Spring Forward and Autumn Fall Back night shifts accurately', () => {
    // US Eastern 2026: Spring Forward 2026-03-08 (EST -> EDT), Fall Back 2026-11-01 (EDT -> EST)
    expect(getCalendarDateDstTransition('2026-03-07', 'America/New_York')).toBe('none');
    expect(getCalendarDateDstTransition('2026-03-08', 'America/New_York')).toBe('spring_forward');
    expect(getCalendarDateDstTransition('2026-10-31', 'America/New_York')).toBe('none');
    expect(getCalendarDateDstTransition('2026-11-01', 'America/New_York')).toBe('autumn_fall_back');

    const springNight = computeShiftInterval('2026-03-07', '22:00', '06:00', 30, 'America/New_York');
    expect(springNight.grossMinutes).toBe(420); // 7h elapsed
    expect(springNight.paidMinutes).toBe(390);
    expect(springNight.dstTransition).toBe('spring_forward');
    expect(springNight.dstDeltaMinutes).toBe(-60);

    const autumnNight = computeShiftInterval('2026-10-31', '22:00', '06:00', 30, 'America/New_York');
    expect(autumnNight.grossMinutes).toBe(540); // 9h elapsed
    expect(autumnNight.paidMinutes).toBe(510);
    expect(autumnNight.dstTransition).toBe('autumn_fall_back');
    expect(autumnNight.dstDeltaMinutes).toBe(60);
  });

  it('handles Southern Hemisphere DST (Australia/Sydney UTC+10/+11) on exact local dates without off-by-one UTC drift', () => {
    // Australia/Sydney 2026:
    // Autumn Fall Back: Sunday 2026-04-05 03:00 AEDT -> 02:00 AEST
    // Spring Forward:   Sunday 2026-10-04 02:00 AEST -> 03:00 AEDT
    expect(getCalendarDateDstTransition('2026-04-04', 'Australia/Sydney')).toBe('none');
    expect(getCalendarDateDstTransition('2026-04-05', 'Australia/Sydney')).toBe('autumn_fall_back');
    expect(getCalendarDateDstTransition('2026-10-03', 'Australia/Sydney')).toBe('none');
    expect(getCalendarDateDstTransition('2026-10-04', 'Australia/Sydney')).toBe('spring_forward');

    const autumnNight = computeShiftInterval('2026-04-04', '22:00', '06:00', 30, 'Australia/Sydney');
    expect(autumnNight.grossMinutes).toBe(540); // 9h elapsed
    expect(autumnNight.dstDeltaMinutes).toBe(60);

    const springNight = computeShiftInterval('2026-10-03', '22:00', '06:00', 30, 'Australia/Sydney');
    expect(springNight.grossMinutes).toBe(420); // 7h elapsed
    expect(springNight.dstDeltaMinutes).toBe(-60);
  });

  it('handles extreme positive UTC+13/+12 (Pacific/Auckland), 30-min DST (Australia/Lord_Howe), and non-DST (Asia/Tokyo)', () => {
    // Pacific/Auckland 2026: Fall Back 2026-04-05 (UTC+13 -> UTC+12), Spring Forward 2026-09-27 (UTC+12 -> UTC+13)
    expect(getCalendarDateDstTransition('2026-04-05', 'Pacific/Auckland')).toBe('autumn_fall_back');
    expect(getCalendarDateDstTransition('2026-09-27', 'Pacific/Auckland')).toBe('spring_forward');

    const nzAutumn = computeShiftInterval('2026-04-04', '22:00', '06:00', 0, 'Pacific/Auckland');
    expect(nzAutumn.grossMinutes).toBe(540);
    expect(nzAutumn.dstDeltaMinutes).toBe(60);

    const nzSpring = computeShiftInterval('2026-09-26', '22:00', '06:00', 0, 'Pacific/Auckland');
    expect(nzSpring.grossMinutes).toBe(420);
    expect(nzSpring.dstDeltaMinutes).toBe(-60);

    // Australia/Lord_Howe observes a 30-minute DST shift!
    expect(getCalendarDateDstTransition('2026-04-05', 'Australia/Lord_Howe')).toBe('autumn_fall_back');
    expect(getCalendarDateDstTransition('2026-10-04', 'Australia/Lord_Howe')).toBe('spring_forward');
    const lhAutumn = computeShiftInterval('2026-04-04', '22:00', '06:00', 0, 'Australia/Lord_Howe');
    expect(lhAutumn.grossMinutes).toBe(510); // 8h 30m
    expect(lhAutumn.dstDeltaMinutes).toBe(30);
    const lhSpring = computeShiftInterval('2026-10-03', '22:00', '06:00', 0, 'Australia/Lord_Howe');
    expect(lhSpring.grossMinutes).toBe(450); // 7h 30m
    expect(lhSpring.dstDeltaMinutes).toBe(-30);

    // Asia/Tokyo has no DST year-round
    expect(getCalendarDateDstTransition('2026-03-29', 'Asia/Tokyo')).toBe('none');
    expect(getCalendarDateDstTransition('2026-10-25', 'Asia/Tokyo')).toBe('none');
    const tokyoNight = computeShiftInterval('2026-03-28', '22:00', '06:00', 30, 'Asia/Tokyo');
    expect(tokyoNight.grossMinutes).toBe(480);
    expect(tokyoNight.dstDeltaMinutes).toBe(0);
  });

  it('computes overlapping free time accurately for cross-timezone partners (LA UTC-7 + Sydney UTC+10, and UK + US DST gap week)', () => {
    // Scenario 1: User in America/Los_Angeles (PDT, UTC-7) on 2026-06-10.
    // Partner in Australia/Sydney (AEST, UTC+10) is 17 hours ahead!
    // Partner works 2026-06-11 00:00–09:00 AEST = 2026-06-10 14:00Z–23:00Z = 2026-06-10 07:00–16:00 PDT!
    // So in LA's 07:00–22:00 window on 2026-06-10, Partner blocks 07:00–16:00 PDT, leaving 16:00–22:00 PDT (6h) together!
    const laConfig: RotaConfig = {
      ownerId: OWNER_ID,
      patternName: 'LA Off',
      cycleStartDate: '2026-06-10',
      cycleDays: ['st_off'],
      timeZone: 'America/Los_Angeles',
    };
    const sydneyConfig: RotaConfig = {
      ownerId: 'partner_syd',
      patternName: 'Sydney Off Base',
      cycleStartDate: '2026-06-10',
      cycleDays: ['st_off'],
      timeZone: 'Australia/Sydney',
    };
    const partnerSydneyManual = [
      {
        id: 'syd_shift',
        ownerId: 'partner_syd',
        date: '2026-06-11', // Next calendar date in Sydney, overlaps LA 2026-06-10 daytime!
        title: 'Sydney Night',
        code: 'SYD',
        startTime: '00:00',
        endTime: '09:00',
        unpaidBreakMinutes: 0,
        color: 'indigo' as const,
      },
    ];

    const laMorning = resolveWallClockToUtcMs('2026-06-10', '08:00', 'America/Los_Angeles');
    const togetherLaSyd = computeNextTogetherWindow(
      laMorning,
      { rotaConfig: laConfig, shiftTypes: [OFF], dayOverrides: [], manualShifts: [] },
      { rotaConfig: sydneyConfig, shiftTypes: [OFF], manualShifts: partnerSydneyManual },
      3
    );

    expect(togetherLaSyd).not.toBeNull();
    expect(togetherLaSyd!.date).toBe('2026-06-10');
    expect(togetherLaSyd!.startTimeLabel).toBe('16:00');
    expect(togetherLaSyd!.endTimeLabel).toBe('22:00');
    expect(togetherLaSyd!.durationMinutes).toBe(360); // 6h exact overlap

    // Scenario 2: UK (Europe/London, GMT UTC+0) + US (America/New_York, EDT UTC-4) during the
    // March DST mismatch week (2026-03-15): only 4h apart instead of 5h!
    // Partner has a timezone-less partnerShift '2026-03-15T09:00' -> '2026-03-15T15:00' in America/New_York
    // (= 13:00–19:00 GMT in London). User is free all day -> first window 07:00–13:00 GMT, next 19:00–22:00 GMT!
    const ukConfig: RotaConfig = {
      ownerId: OWNER_ID,
      patternName: 'UK Base',
      cycleStartDate: '2026-03-15',
      cycleDays: ['st_off'],
      timeZone: 'Europe/London',
    };
    const nyConfig: RotaConfig = {
      ownerId: 'partner_ny',
      patternName: 'NY Base',
      cycleStartDate: '2026-03-15',
      cycleDays: ['st_off'],
      timeZone: 'America/New_York',
    };
    const ukAt1400Gmt = resolveWallClockToUtcMs('2026-03-15', '14:00', 'Europe/London');
    const togetherUkNy = computeNextTogetherWindow(
      ukAt1400Gmt,
      { rotaConfig: ukConfig, shiftTypes: [OFF], dayOverrides: [], manualShifts: [] },
      {
        rotaConfig: nyConfig,
        shiftTypes: [OFF],
        manualShifts: [],
        partnerShifts: [
          {
            id: 'ps_ny_1',
            ownerId: 'partner_ny',
            title: 'NY Day',
            kind: 'shift',
            shiftCategory: 'day',
            startAt: '2026-03-15T09:00', // Timezone-less wall clock in America/New_York!
            endAt: '2026-03-15T15:00',
            location: 'NYC',
          },
        ],
      },
      3
    );

    expect(togetherUkNy).not.toBeNull();
    expect(togetherUkNy!.date).toBe('2026-03-15');
    expect(togetherUkNy!.startTimeLabel).toBe('19:00');
    expect(togetherUkNy!.endTimeLabel).toBe('22:00');
    expect(togetherUkNy!.durationMinutes).toBe(180);
  });

  it('uses V3+ rotaPatterns and homeTimeZone (without legacy rotaConfig) for non-UK cross-timezone together windows', () => {
    // User in America/New_York (EDT, UTC-4) with V3 rotaPattern only (rotaConfig: null), off on 2026-06-10.
    // Partner in Australia/Sydney (AEST, UTC+10) with V3 rotaPattern only, working 22:00–06:00 AEST on 2026-06-10
    // (= 12:00Z–20:00Z = 08:00–16:00 EDT in New York).
    // User's daytime window on 2026-06-10 in NY is 07:00–22:00 EDT; Partner blocks 08:00–16:00 EDT ->
    // Together window is 16:00–22:00 EDT (360m)!
    const nyPattern: RotaPattern = {
      id: 'pat_ny_off',
      ownerId: OWNER_ID,
      patternName: 'NY Off',
      effectiveFrom: '2026-06-01',
      effectiveTo: '',
      cycleStartDate: '2026-06-10',
      cycleDays: ['st_off'],
      timeZone: 'America/New_York',
    };
    const sydPattern: RotaPattern = {
      id: 'pat_syd_night',
      ownerId: 'partner_syd',
      patternName: 'Sydney Night',
      effectiveFrom: '2026-06-01',
      effectiveTo: '',
      cycleStartDate: '2026-06-10',
      cycleDays: ['st_night', 'st_off', 'st_off', 'st_off'],
      timeZone: 'Australia/Sydney',
    };

    const ny0900 = resolveWallClockToUtcMs('2026-06-10', '09:00', 'America/New_York');
    const together = computeNextTogetherWindow(
      ny0900,
      {
        rotaConfig: null,
        rotaPatterns: [nyPattern],
        shiftTypes: [OFF],
        dayOverrides: [],
        manualShifts: [],
      },
      {
        rotaConfig: null,
        rotaPatterns: [sydPattern],
        shiftTypes: [NIGHT, OFF],
        manualShifts: [],
      },
      3
    );

    expect(together).not.toBeNull();
    expect(together!.date).toBe('2026-06-10');
    expect(together!.startTimeLabel).toBe('16:00');
    expect(together!.endTimeLabel).toBe('22:00');
    expect(together!.durationMinutes).toBe(360);
  });
});


