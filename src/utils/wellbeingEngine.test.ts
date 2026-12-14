import { describe, expect, it } from 'vitest';
import type { RotaConfig, ShiftType, SleepLog, WellbeingCheckin } from '../types';
import {
  buildCautiousRecoveryIdeas,
  calculateSleepDurationHours,
  classifyShiftBucketForDate,
  computeSleepTrendsByShiftType,
  suggestExerciseWindowsAroundShifts,
  WELLBEING_SAFETY_DISCLAIMER,
  type WellbeingScheduleInput,
} from './wellbeingEngine';

const SHIFT_TYPES: ShiftType[] = [
  {
    id: 'st_early',
    ownerId: 'u1',
    name: 'Early',
    code: 'E',
    isOff: false,
    startTime: '06:00',
    endTime: '14:00',
    unpaidBreakMinutes: 30,
    color: 'amber',
  },
  {
    id: 'st_late',
    ownerId: 'u1',
    name: 'Late',
    code: 'L',
    isOff: false,
    startTime: '14:00',
    endTime: '22:00',
    unpaidBreakMinutes: 30,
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
    unpaidBreakMinutes: 30,
    color: 'indigo',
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
    color: 'teal',
  },
];

const ROTA_CONFIG: RotaConfig = {
  ownerId: 'u1',
  patternName: '4-day mix',
  cycleStartDate: '2026-12-14', // Mon=Early, Tue=Late, Wed=Night, Thu=Off
  cycleDays: ['st_early', 'st_late', 'st_night', 'st_off'],
  timeZone: 'Europe/London',
};

const BASE_SCHEDULE: WellbeingScheduleInput = {
  rotaConfig: ROTA_CONFIG,
  rotaPatterns: [],
  shiftTypes: SHIFT_TYPES,
  dayOverrides: {},
  manualShifts: [],
  partnerShifts: [],
};

describe('wellbeingEngine', () => {
  it('accurately computes sleep duration across midnight, daytime recovery sleeps, and UK/US DST clock changes', () => {
    expect(calculateSleepDurationHours('23:00', '06:30')).toBe(7.5);
    expect(calculateSleepDurationHours('08:00', '14:00')).toBe(6);
    expect(calculateSleepDurationHours('22:30', '05:00')).toBe(6.5);

    // UK Spring Forward (2026-03-29): 23:00 GMT -> 07:00 BST = 7 real hours
    expect(calculateSleepDurationHours('23:00', '07:00', '2026-03-29', 'Europe/London')).toBe(7);
    // UK Spring Forward post-midnight sleep (00:30 GMT -> 07:30 BST = 6 real hours)
    expect(calculateSleepDurationHours('00:30', '07:30', '2026-03-29', 'Europe/London')).toBe(6);
    // UK Fall Back (2026-10-25): 23:00 BST -> 07:00 GMT = 9 real hours
    expect(calculateSleepDurationHours('23:00', '07:00', '2026-10-25', 'Europe/London')).toBe(9);
    // US Eastern Spring Forward (2026-03-08): 23:00 EST -> 07:00 EDT = 7 real hours
    expect(calculateSleepDurationHours('23:00', '07:00', '2026-03-08', 'America/New_York')).toBe(7);
    // Non-DST normal night in Europe/London
    expect(calculateSleepDurationHours('23:00', '07:00', '2026-12-14', 'Europe/London')).toBe(8);
  });

  it('correlates sleep logs by shift type including post-night daytime recovery sleep', () => {
    const logs: SleepLog[] = [
      {
        id: 's1',
        ownerId: 'u1',
        date: '2026-12-14', // Early
        bedtime: '22:30',
        wakeTime: '05:00',
        durationHours: 6.5,
        quality: 3,
        sleepType: 'night',
        notes: '',
      },
      {
        id: 's2',
        ownerId: 'u1',
        date: '2026-12-17', // Day off right after Wed Night
        bedtime: '07:30',
        wakeTime: '13:00',
        durationHours: 5.5,
        quality: 2,
        sleepType: 'day_recovery',
        notes: '',
      },
      {
        id: 's3',
        ownerId: 'u1',
        date: '2026-12-17', // Regular night sleep on day off
        bedtime: '23:00',
        wakeTime: '07:30',
        durationHours: 8.5,
        quality: 5,
        sleepType: 'night',
        notes: '',
      },
    ];

    const trends = computeSleepTrendsByShiftType(logs, BASE_SCHEDULE, 'Europe/London');
    const nightStat = trends.find((t) => t.bucket === 'night');
    const earlyStat = trends.find((t) => t.bucket === 'early_day');
    const offStat = trends.find((t) => t.bucket === 'off');

    expect(nightStat?.avgHours).toBe(5.5);
    expect(nightStat?.count).toBe(1);
    expect(earlyStat?.avgHours).toBe(6.5);
    expect(offStat?.avgHours).toBe(8.5);
    expect(offStat?.avgQuality).toBe(5);
  });

  it('suggests gentle late-afternoon movement after a night shift and morning sessions before a late shift', () => {
    const nowMs = Date.parse('2026-12-14T09:00:00.000Z');
    const suggestions = suggestExerciseWindowsAroundShifts(nowMs, 'Europe/London', BASE_SCHEDULE, 4);

    expect(suggestions).toHaveLength(4);
    // Day 0 (Mon 14): Early -> post-early afternoon session
    expect(suggestions[0].shiftContext).toContain('After Early');
    // Day 1 (Tue 15): Late -> morning before Late
    expect(suggestions[1].shiftContext).toContain('Before Late');
    expect(suggestions[1].startTime).toBe('09:30');
    // Day 2 (Wed 16): Night -> gentle before Night
    expect(suggestions[2].intensity).toBe('gentle');
    // Day 3 (Thu 17): Off immediately after Wed Night -> gentle late afternoon walk, NOT intense morning gym
    expect(suggestions[3].intensity).toBe('gentle');
    expect(suggestions[3].startTime).toBe('16:30');
  });

  it('produces cautious general recovery ideas that never give medical advice or judge fitness to work or drive', () => {
    const checkins: WellbeingCheckin[] = [
      {
        id: 'c1',
        ownerId: 'u1',
        date: '2026-12-16',
        energyLevel: 2,
        fatigueLevel: 5,
        mood: 'drained',
        caffeineCutoffOk: false,
        notes: '',
      },
    ];

    const ideas = buildCautiousRecoveryIdeas({
      recentSleepLogs: [
        {
          id: 's1',
          ownerId: 'u1',
          date: '2026-12-16',
          bedtime: '08:00',
          wakeTime: '13:00',
          durationHours: 5,
          quality: 2,
          sleepType: 'day_recovery',
          notes: '',
        },
      ],
      recentCheckins: checkins,
      upcomingShiftBucket: 'night',
    });

    expect(ideas.length).toBeGreaterThanOrEqual(3);
    expect(WELLBEING_SAFETY_DISCLAIMER.toLowerCase()).toContain('never medical advice');
    expect(WELLBEING_SAFETY_DISCLAIMER.toLowerCase()).toContain('fit to work or drive');

    const forbiddenPhrases = [
      'fit to drive',
      'safe to drive',
      'fit for duty',
      'cleared to work',
      'diagnos',
      'prescrib',
      'melatonin',
      'medication',
    ];
    for (const idea of ideas) {
      const combined = `${idea.title} ${idea.body}`.toLowerCase();
      for (const phrase of forbiddenPhrases) {
        expect(combined).not.toContain(phrase);
      }
    }
  });

  it('classifies imported overnight shifts on their start date only so recovery morning gets gentle afternoon movement and real shift times', () => {
    const crewSchedule: WellbeingScheduleInput = {
      rotaConfig: null,
      rotaPatterns: [],
      shiftTypes: [],
      dayOverrides: {},
      manualShifts: [],
      partnerShifts: [
        {
          id: 'imp_night',
          ownerId: 'u1',
          title: 'Night Ops',
          kind: 'shift',
          shiftCategory: 'night',
          // Mon 2026-06-15 22:00 BST -> Tue 2026-06-16 06:00 BST
          startAt: '2026-06-15T21:00:00.000Z',
          endAt: '2026-06-16T05:00:00.000Z',
          location: 'Base',
        },
        {
          id: 'imp_trip',
          ownerId: 'u1',
          title: 'LHR–JFK Layover',
          kind: 'trip',
          shiftCategory: 'travel',
          startAt: '2026-06-18T10:00:00.000Z',
          endAt: '2026-06-19T18:00:00.000Z',
          location: 'JFK',
          isAwayFromHome: true,
        },
      ],
    };

    const monClass = classifyShiftBucketForDate('2026-06-15', crewSchedule, 'Europe/London');
    const tueClass = classifyShiftBucketForDate('2026-06-16', crewSchedule, 'Europe/London');
    expect(monClass).toEqual({
      bucket: 'night',
      label: 'Night Ops',
      startTime: '22:00',
      endTime: '06:00',
    });
    expect(tueClass.bucket).toBe('off');

    const nowMs = Date.parse('2026-06-15T10:00:00.000Z');
    const suggestions = suggestExerciseWindowsAroundShifts(nowMs, 'Europe/London', crewSchedule, 2);

    // Day 0 (Mon Jun 15): Night Ops -> gentle before night
    expect(suggestions[0].intensity).toBe('gentle');
    expect(suggestions[0].shiftContext).toBe('Before Night shift');
    // Day 1 (Tue Jun 16): Recovery day off after Mon Night Ops -> gentle 16:30 recovery walk (NOT a second night shift!)
    expect(suggestions[1].intensity).toBe('gentle');
    expect(suggestions[1].startTime).toBe('16:30');
    expect(suggestions[1].shiftContext).toBe('After Night shift');

    // Post-trip daytime recovery sleep on Sat Jun 20 (right after Fri Jun 19 trip return) stays attributed to 'trip'
    const tripSleepLogs: SleepLog[] = [
      {
        id: 'slp_trip_rec',
        ownerId: 'u1',
        date: '2026-06-20',
        bedtime: '10:00',
        wakeTime: '14:00',
        durationHours: 4,
        quality: 3,
        sleepType: 'day_recovery',
        notes: '',
      },
    ];
    const trends = computeSleepTrendsByShiftType(tripSleepLogs, crewSchedule, 'Europe/London');
    expect(trends.find((t) => t.bucket === 'trip')?.count).toBe(1);
    expect(trends.find((t) => t.bucket === 'night')).toBeUndefined();
  });
});
