import { describe, expect, it } from 'vitest';
import {
  buildCombinedCalendarDays,
  computeTogetherInsights,
} from './togetherEngine';
import type { ManualShift, PartnerShift, RotaConfig, ShiftType } from '../types';

const NIGHT_TYPE: ShiftType = {
  id: 'st_night',
  ownerId: 'u_me',
  name: 'Night',
  code: 'N',
  isOff: false,
  startTime: '22:00',
  endTime: '06:00',
  unpaidBreakMinutes: 30,
  color: 'indigo',
};

const OFF_TYPE: ShiftType = {
  id: 'st_off',
  ownerId: 'u_me',
  name: 'Off',
  code: 'OFF',
  isOff: true,
  startTime: '',
  endTime: '',
  unpaidBreakMinutes: 0,
  color: 'slate',
};

describe('Together Availability Engine — Travel, Post-Night Sleep, Crew Trips & 12-Month Holiday Windows', () => {
  it('subtracts travel time before/after work and post-night-shift sleep from mutual free time', () => {
    // 2026-06-01 (BST = UTC+1)
    // Me: Night shift 22:00–06:00 on 2026-06-01 -> finishes 06:00 on 2026-06-02
    // With 30m travel before (21:30), 30m travel after (06:30), and 7h (420m) post-night sleep -> busy until 13:30 on 2026-06-02!
    // Partner: Completely free on 2026-06-02.
    // Expected next together window on 2026-06-02: starts at 13:30 (NOT 07:00!) until 23:00 (9h 30m).
    const myManual: ManualShift[] = [
      {
        id: 'ms_n1',
        ownerId: 'u_me',
        date: '2026-06-01',
        title: 'Night Shift',
        code: 'N',
        startTime: '22:00',
        endTime: '06:00',
        unpaidBreakMinutes: 30,
        color: 'indigo',
      },
    ];

    const nowMs = Date.parse('2026-06-02T07:00:00.000Z'); // 08:00 BST (while sleeping after night shift!)
    const insights = computeTogetherInsights({
      nowMs,
      homeTimeZone: 'Europe/London',
      mySchedule: {
        rotaConfig: null,
        shiftTypes: [],
        manualShifts: myManual,
        partnerShifts: [],
        buffers: { travelBeforeMinutes: 30, travelAfterMinutes: 30, nightShiftSleepMinutes: 420 },
        homeTimeZone: 'Europe/London',
      },
      partnerSchedule: {
        rotaConfig: null,
        shiftTypes: [],
        manualShifts: [],
        partnerShifts: [],
        buffers: { travelBeforeMinutes: 30, travelAfterMinutes: 30, nightShiftSleepMinutes: 420 },
        homeTimeZone: 'Europe/London',
      },
    });

    expect(insights.nextTogetherWindow).not.toBeNull();
    expect(insights.nextTogetherWindow!.date).toBe('2026-06-02');
    expect(insights.nextTogetherWindow!.isNow).toBe(false);
    expect(insights.nextTogetherWindow!.startTimeLabel).toBe('13:30');
    expect(insights.nextTogetherWindow!.endTimeLabel).toBe('23:00');
    expect(insights.nextTogetherWindow!.durationMinutes).toBe(570); // 9h 30m

    // During 07:00–13:30 on 2026-06-02, ONLY partner is home while I am sleeping after night shift!
    const partnerSolo = insights.soloHomeWindows.find(
      (w) => w.date === '2026-06-02' && w.whoIsHome === 'partner'
    );
    expect(partnerSolo).toBeDefined();
    expect(partnerSolo!.otherReason).toBe('sleep');
    expect(partnerSolo!.endTimeLabel).toBe('13:30');
  });

  it('blocks entire multi-day cabin crew trip away from home (stored in UTC, shown in home time) and detects solo-home windows', () => {
    // Crew trip stored in UTC: departs 2026-07-10 08:00 UTC (= 09:00 BST), returns 2026-07-12 16:00 UTC (= 17:00 BST)
    // Partner travel buffer: 60m before departure (08:00 BST), 60m after return (18:00 BST).
    // Me: Off on July 10, 11, 12.
    const crewTrip: PartnerShift = {
      id: 'trip_nyc',
      ownerId: 'u_partner',
      title: 'LHR–JFK 3-Day Trip',
      kind: 'trip',
      shiftCategory: 'travel',
      startAt: '2026-07-10T08:00:00.000Z',
      endAt: '2026-07-12T16:00:00.000Z',
      location: 'Away from home',
      isAwayFromHome: true,
      source: 'ics',
      externalUid: 'trip-nyc-1',
    };

    const nowMs = Date.parse('2026-07-10T07:30:00.000Z'); // 08:30 BST (partner travelling to airport)
    const insights = computeTogetherInsights({
      nowMs,
      homeTimeZone: 'Europe/London',
      mySchedule: {
        rotaConfig: null,
        shiftTypes: [],
        manualShifts: [],
        partnerShifts: [],
        buffers: { travelBeforeMinutes: 30, travelAfterMinutes: 30, nightShiftSleepMinutes: 420 },
        homeTimeZone: 'Europe/London',
      },
      partnerSchedule: {
        rotaConfig: null,
        shiftTypes: [],
        manualShifts: [],
        partnerShifts: [crewTrip],
        buffers: { travelBeforeMinutes: 60, travelAfterMinutes: 60, nightShiftSleepMinutes: 420 },
        homeTimeZone: 'Europe/London',
      },
    });

    // Neither July 10, 11, nor 12 can be "both off" because partner is away on trip
    expect(insights.bothOffDates).not.toContain('2026-07-10');
    expect(insights.bothOffDates).not.toContain('2026-07-11');
    expect(insights.bothOffDates).not.toContain('2026-07-12');
    expect(insights.bothOffDates).toContain('2026-07-13');

    // Next time together is July 12 at 18:00 BST (after 17:00 BST landing + 60m travel home!)
    expect(insights.nextTogetherWindow).not.toBeNull();
    expect(insights.nextTogetherWindow!.date).toBe('2026-07-12');
    expect(insights.nextTogetherWindow!.startTimeLabel).toBe('18:00');
    expect(insights.nextTogetherWindow!.endTimeLabel).toBe('23:00');
    expect(insights.nextTogetherWindow!.durationMinutes).toBe(300);

    // On July 11 (full day away), ONLY you are home all day (07:00–23:00), reason = trip_away
    const soloJuly11 = insights.soloHomeWindows.find(
      (w) => w.date === '2026-07-11' && w.whoIsHome === 'you'
    );
    expect(soloJuly11).toBeDefined();
    expect(soloJuly11!.otherReason).toBe('trip_away');
    expect(soloJuly11!.startTimeLabel).toBe('07:00');
    expect(soloJuly11!.endTimeLabel).toBe('23:00');

    // Combined calendar renders the trip continuously across July 10 -> 11 -> 12 in home time
    const cal = buildCombinedCalendarDays({
      startDateIso: '2026-07-10',
      dayCount: 4,
      todayIso: '2026-07-10',
      homeTimeZone: 'Europe/London',
      mySchedule: {
        rotaConfig: null,
        shiftTypes: [],
        manualShifts: [],
        partnerShifts: [],
        buffers: { travelBeforeMinutes: 30, travelAfterMinutes: 30, nightShiftSleepMinutes: 420 },
        homeTimeZone: 'Europe/London',
      },
      partnerSchedule: {
        rotaConfig: null,
        shiftTypes: [],
        manualShifts: [],
        partnerShifts: [crewTrip],
        buffers: { travelBeforeMinutes: 60, travelAfterMinutes: 60, nightShiftSleepMinutes: 420 },
        homeTimeZone: 'Europe/London',
      },
      mergedSharedEvents: [],
    });

    expect(cal[1].partnerPrimaryBlocks).toHaveLength(1);
    expect(cal[1].partnerPrimaryBlocks[0].continuesFromPrev).toBe(true);
    expect(cal[1].partnerPrimaryBlocks[0].continuesToNext).toBe(true);
    expect(cal[1].partnerPrimaryBlocks[0].widthPct).toBeCloseTo(100, 1);
  });

  it('finds best holiday windows across the next 12 months when both repeating patterns align', () => {
    // Me: 4 on (nights) / 4 off starting 2026-01-01
    // Partner: 5 on / 3 off starting 2026-01-01
    // Over 365 days, their off days align into multi-day holiday windows!
    const myConfig: RotaConfig = {
      ownerId: 'u_me',
      patternName: '4 On 4 Off',
      cycleStartDate: '2026-01-01',
      cycleDays: ['st_night', 'st_night', 'st_night', 'st_night', 'st_off', 'st_off', 'st_off', 'st_off'],
      timeZone: 'Europe/London',
    };
    const partnerDay: ShiftType = {
      id: 'p_day',
      ownerId: 'u_partner',
      name: 'Day',
      code: 'D',
      isOff: false,
      startTime: '08:00',
      endTime: '18:00',
      unpaidBreakMinutes: 30,
      color: 'sky',
    };
    const partnerOff: ShiftType = {
      id: 'p_off',
      ownerId: 'u_partner',
      name: 'Off',
      code: 'O',
      isOff: true,
      startTime: '',
      endTime: '',
      unpaidBreakMinutes: 0,
      color: 'slate',
    };
    const partnerConfig: RotaConfig = {
      ownerId: 'u_partner',
      patternName: '5 On 3 Off',
      cycleStartDate: '2026-01-01',
      cycleDays: ['p_day', 'p_day', 'p_day', 'p_day', 'p_day', 'p_off', 'p_off', 'p_off'],
      timeZone: 'Europe/London',
    };

    const insights = computeTogetherInsights({
      nowMs: Date.parse('2026-01-01T12:00:00.000Z'),
      homeTimeZone: 'Europe/London',
      mySchedule: {
        rotaConfig: myConfig,
        shiftTypes: [NIGHT_TYPE, OFF_TYPE],
        manualShifts: [],
        partnerShifts: [],
        buffers: { travelBeforeMinutes: 30, travelAfterMinutes: 30, nightShiftSleepMinutes: 420 },
        homeTimeZone: 'Europe/London',
      },
      partnerSchedule: {
        rotaConfig: partnerConfig,
        shiftTypes: [partnerDay, partnerOff],
        manualShifts: [],
        partnerShifts: [],
        buffers: { travelBeforeMinutes: 30, travelAfterMinutes: 30, nightShiftSleepMinutes: 420 },
        homeTimeZone: 'Europe/London',
      },
    });

    expect(insights.holidayWindows12Months.length).toBeGreaterThan(0);
    // Natural zero-leave stretches appear first and have length >= 2
    expect(insights.holidayWindows12Months[0].shiftsToCover).toBe(0);
    expect(insights.holidayWindows12Months[0].lengthDays).toBeGreaterThanOrEqual(2);
  });

  it('resolves irregular manual-shift partners in different time zones across UK spring-forward DST without falling back to London time', () => {
    // 2026-03-29: UK springs forward (GMT -> BST at 01:00 UTC -> 02:00 BST).
    // US already sprang forward on 2026-03-08 (EDT = UTC-4).
    // Alice (London, manual night shift 22:00–06:00 on Sat 2026-03-28 -> 22:00 UTC to 05:00 UTC = 7h real duration + 30m travel + 7h sleep = busy until 12:30 UTC / 13:30 BST)
    // Bob (New York, NO rotaConfig, manual day shift 10:00–17:00 EDT on Sun 2026-03-29 -> 14:00–21:00 UTC = 15:00–22:00 BST, with 0 buffers)
    const aliceManual = [
      {
        id: 'alice_dst_night',
        ownerId: 'u_me',
        date: '2026-03-28',
        title: 'Night',
        code: 'N',
        startTime: '22:00',
        endTime: '06:00',
        unpaidBreakMinutes: 0,
        color: 'indigo' as const,
      },
    ];
    const bobManual = [
      {
        id: 'bob_ny_day',
        ownerId: 'u_partner',
        date: '2026-03-29',
        title: 'NY Shift',
        code: 'D',
        startTime: '10:00',
        endTime: '17:00',
        unpaidBreakMinutes: 0,
        color: 'sky' as const,
      },
    ];

    const insights = computeTogetherInsights({
      nowMs: Date.parse('2026-03-28T23:00:00.000Z'),
      homeTimeZone: 'Europe/London',
      mySchedule: {
        rotaConfig: null,
        shiftTypes: [],
        manualShifts: aliceManual,
        partnerShifts: [],
        buffers: { travelBeforeMinutes: 0, travelAfterMinutes: 30, nightShiftSleepMinutes: 420 },
        homeTimeZone: 'Europe/London',
      },
      partnerSchedule: {
        rotaConfig: null,
        shiftTypes: [],
        manualShifts: bobManual,
        partnerShifts: [],
        buffers: { travelBeforeMinutes: 0, travelAfterMinutes: 0, nightShiftSleepMinutes: 0 },
        homeTimeZone: 'America/New_York',
      },
    });

    // Alice finishes sleep at 05:00 UTC + 30m + 7h = 12:30 UTC (13:30 BST).
    // Bob starts NY shift at 10:00 EDT = 14:00 UTC (15:00 BST).
    // That 90-minute gap (12:30–14:00 UTC) is the exact first Together window on Sunday!
    // (If Bob's NY manual shift had wrongly resolved in Europe/London, Bob would have been busy 09:00–16:00 UTC instead!)
    expect(insights.nextTogetherWindow).not.toBeNull();
    expect(insights.nextTogetherWindow?.startUtcMs).toBe(Date.parse('2026-03-29T12:30:00.000Z'));
    expect(insights.nextTogetherWindow?.endUtcMs).toBe(Date.parse('2026-03-29T14:00:00.000Z'));
    expect(insights.nextTogetherWindow?.durationMinutes).toBe(90);
  });

  it('shows multi-day shared holidays across every covered day on the Combined Calendar and respects rotaPatterns timeZone fallback', () => {
    const days = buildCombinedCalendarDays({
      startDateIso: '2026-07-10',
      dayCount: 5,
      todayIso: '2026-07-10',
      homeTimeZone: 'Europe/London',
      mySchedule: {
        rotaConfig: null,
        rotaPatterns: [
          {
            id: 'pat_lon',
            ownerId: 'u_me',
            patternName: 'Off',
            effectiveFrom: '2026-07-01',
            effectiveTo: '',
            cycleStartDate: '2026-07-10',
            cycleDays: ['st_off'],
            timeZone: 'Europe/London',
          },
        ],
        shiftTypes: [OFF_TYPE],
        manualShifts: [],
        partnerShifts: [],
        buffers: { travelBeforeMinutes: 0, travelAfterMinutes: 0, nightShiftSleepMinutes: 0 },
      },
      partnerSchedule: {
        rotaConfig: null,
        rotaPatterns: [
          {
            id: 'pat_ny',
            ownerId: 'u_partner',
            patternName: 'NY Pattern',
            effectiveFrom: '2026-07-01',
            effectiveTo: '',
            cycleStartDate: '2026-07-10',
            cycleDays: ['st_off'],
            timeZone: 'America/New_York',
          },
        ],
        shiftTypes: [OFF_TYPE],
        manualShifts: [
          {
            id: 'ms_ny',
            ownerId: 'u_partner',
            date: '2026-07-11',
            title: 'NY Morning',
            code: 'D',
            startTime: '09:00',
            endTime: '17:00',
            unpaidBreakMinutes: 0,
            color: 'sky',
          },
        ],
        partnerShifts: [],
        buffers: { travelBeforeMinutes: 0, travelAfterMinutes: 0, nightShiftSleepMinutes: 0 },
      },
      mergedSharedEvents: [
        {
          id: 'ev_holiday',
          ownerId: 'u_me',
          ownerLabel: 'You',
          title: 'Cornwall Weekend',
          kind: 'event',
          startAt: '2026-07-10T15:00:00.000Z',
          endAt: '2026-07-12T17:00:00.000Z',
          location: 'St Ives',
          sharedNote: '',
          completed: false,
        },
      ],
    });

    // Multi-day shared event appears on Fri Jul 10, Sat Jul 11, AND Sun Jul 12, but NOT Mon Jul 13
    expect(days.find((d) => d.date === '2026-07-10')?.sharedEvents.map((e) => e.id)).toEqual([
      'ev_holiday',
    ]);
    expect(days.find((d) => d.date === '2026-07-11')?.sharedEvents.map((e) => e.id)).toEqual([
      'ev_holiday',
    ]);
    expect(days.find((d) => d.date === '2026-07-12')?.sharedEvents.map((e) => e.id)).toEqual([
      'ev_holiday',
    ]);
    expect(days.find((d) => d.date === '2026-07-13')?.sharedEvents).toEqual([]);

    // Partner's manual shift on Jul 11 (09:00–17:00 EDT = 14:00–22:00 BST) resolved via rotaPatterns[0].timeZone
    const jul11 = days.find((d) => d.date === '2026-07-11');
    expect(jul11?.partnerPrimaryBlocks.length).toBeGreaterThan(0);
    // Partner's 09:00 EDT = 14:00 BST -> leftPct = 14/24 * 100 = 58.33% (NOT 09:00 BST = 37.5%)
    expect(jul11!.partnerPrimaryBlocks[0].leftPct).toBeCloseTo((14 / 24) * 100, 1);
  });
});
