import { describe, expect, it } from 'vitest';
import type {
  CoupleIdea,
  Goal,
  Habit,
  LifeProject,
  LifeTask,
  OvertimeLog,
  PartnerAvailability,
  PartnerShift,
  Partnership,
  RotaConfig,
  SavingsGoal,
  ShiftType,
  SleepLog,
  WellbeingCheckin,
} from '../types';
import {
  buildDayOffAssistantPayload,
  computeShiftLifeInsights,
  type ComputeInsightsInput,
} from './insightsEngine';

const SHIFT_TYPES: ShiftType[] = [
  {
    id: 'st_day',
    ownerId: 'u1',
    name: 'Day',
    code: 'D',
    isOff: false,
    startTime: '07:00',
    endTime: '19:00',
    unpaidBreakMinutes: 60,
    color: 'amber',
  },
  {
    id: 'st_night',
    ownerId: 'u1',
    name: 'Night',
    code: 'N',
    isOff: false,
    startTime: '19:00',
    endTime: '07:00',
    unpaidBreakMinutes: 60,
    color: 'indigo',
  },
  {
    id: 'st_off',
    ownerId: 'u1',
    name: 'Off',
    code: 'O',
    isOff: true,
    startTime: '',
    endTime: '',
    unpaidBreakMinutes: 0,
    color: 'teal',
  },
];

// 4-day cycle starting 2026-12-01: Day, Night, Off, Off
const ROTA_CONFIG: RotaConfig = {
  ownerId: 'u1',
  patternName: '2 On 2 Off',
  cycleStartDate: '2026-12-01',
  cycleDays: ['st_day', 'st_night', 'st_off', 'st_off'],
  timeZone: 'Europe/London',
};

const MY_AVAIL: PartnerAvailability = {
  ownerId: 'u1',
  displayName: 'Alex Taylor',
  status: 'free',
  statusUntil: '',
  label: '',
  homeTimeZone: 'Europe/London',
  travelBeforeMinutes: 30,
  travelAfterMinutes: 30,
  nightShiftSleepMinutes: 420,
};

function makeBaseInput(overrides: Partial<ComputeInsightsInput> = {}): ComputeInsightsInput {
  const sleepLogs: SleepLog[] = [
    {
      id: 'sl1',
      ownerId: 'u1',
      date: '2026-12-02',
      bedtime: '23:00',
      wakeTime: '06:00',
      durationHours: 7,
      quality: 4,
      sleepType: 'night',
      notes: 'SECRET_SLEEP_JOURNAL_NOTE',
    },
    {
      id: 'sl2',
      ownerId: 'u1',
      date: '2026-12-03',
      bedtime: '08:30',
      wakeTime: '14:00',
      durationHours: 5.5,
      quality: 3,
      sleepType: 'day_recovery',
      notes: 'Private daytime recovery note',
    },
    {
      id: 'sl3',
      ownerId: 'u1',
      date: '2026-12-04',
      bedtime: '22:30',
      wakeTime: '07:00',
      durationHours: 8.5,
      quality: 5,
      sleepType: 'night',
      notes: '',
    },
  ];

  const checkins: WellbeingCheckin[] = [
    {
      id: 'wc1',
      ownerId: 'u1',
      date: '2026-12-09',
      energyLevel: 3,
      fatigueLevel: 4,
      mood: 'stretched',
      caffeineCutoffOk: true,
      notes: 'PRIVATE_CHECKIN_NOTE',
    },
  ];

  const overtimeLogs: OvertimeLog[] = [
    {
      id: 'ot1',
      ownerId: 'u1',
      date: '2026-12-05',
      label: 'Late finish',
      startTime: '19:00',
      endTime: '21:00',
      minutes: 120,
      multiplier: 1.5,
      compensation: 'paid',
      note: '',
    },
    {
      id: 'ot2',
      ownerId: 'u1',
      date: '2026-12-08',
      label: 'Cover',
      startTime: '07:00',
      endTime: '10:00',
      minutes: 180,
      multiplier: 1,
      compensation: 'toil',
      note: '',
    },
  ];

  const lifeTasks: LifeTask[] = [
    {
      id: 't1',
      ownerId: 'u1',
      title: 'Book MOT for car',
      priority: 'high',
      dueDate: '2026-12-15',
      completed: false,
      notes: 'SECRET_TASK_NOTE_DO_NOT_SEND',
    },
    {
      id: 't2',
      ownerId: 'u1',
      title: 'Pick up prescription',
      priority: 'medium',
      dueDate: '',
      completed: true,
      notes: '',
    },
  ];

  const habits: Habit[] = [
    {
      id: 'h1',
      ownerId: 'u1',
      title: 'Stretch 10m',
      targetPerWeek: 4,
      completedDates: ['2026-12-07', '2026-12-08', '2026-12-10'],
      streakCount: 5,
    },
  ];

  const goals: Goal[] = [
    {
      id: 'g1',
      ownerId: 'u1',
      title: 'Run 100 km',
      category: 'Fitness',
      targetValue: 100,
      currentValue: 60,
      unit: 'km',
      targetDate: '2026-12-31',
      notes: 'PRIVATE_GOAL_NOTE_DO_NOT_SEND',
    },
  ];

  const projects: LifeProject[] = [
    {
      id: 'p1',
      ownerId: 'u1',
      title: 'Kitchen tidy',
      status: 'active',
      targetDate: '',
      notes: '',
      checklist: ['1:Clear pantry', '0:Label jars'],
    },
  ];

  const savingsGoals: SavingsGoal[] = [
    {
      id: 'sg1',
      ownerId: 'u1',
      title: 'Emergency fund',
      targetAmount: 5000,
      currentAmount: 2500,
      monthlyContribution: 250,
      targetDate: '',
      notes: 'PRIVATE_BANK_BALANCE_5000',
    },
  ];

  return {
    nowMs: Date.parse('2026-12-10T10:00:00Z'), // 2026-12-10 is cycle day 2 (Night)
    homeTimeZone: 'Europe/London',
    myAvailability: MY_AVAIL,
    shiftTypes: SHIFT_TYPES,
    rotaConfig: ROTA_CONFIG,
    rotaPatterns: [],
    dayOverrides: [],
    manualShifts: [],
    myPartnerShifts: [],
    overtimeLogs,
    sleepLogs,
    wellbeingCheckins: checkins,
    exercisePlans: [],
    privateEvents: [],
    sharedEvents: [],
    lifeTasks,
    habits,
    goals,
    projects,
    savingsGoals,
    partnership: null,
    partnerDisplayName: null,
    partnerAvailability: null,
    partnerShiftTypes: [],
    partnerRotaConfig: null,
    partnerRotaPatterns: [],
    partnerManualShifts: [],
    partnerShifts: [],
    partnerSharedEvents: [],
    coupleIdeas: [],
    sharedSavingsGoals: [],
    ...overrides,
  };
}

describe('computeShiftLifeInsights', () => {
  it('computes all 6 insight domains deterministically without a partner or AI', () => {
    const res = computeShiftLifeInsights(makeBaseInput());

    expect(res.hasSchedule).toBe(true);
    expect(res.hours.month.totalWorkedMinutes).toBeGreaterThan(0);
    expect(res.hours.monthlyTrend).toHaveLength(6);

    // Overtime totals (120m paid + 180m TOIL = 300m)
    expect(res.overtime.monthPaidMinutes).toBe(120);
    expect(res.overtime.monthToilMinutes).toBe(180);
    expect(res.overtime.monthMinutes).toBe(300);

    // Days off & post-night recovery detection:
    // 2026-12-10 is Night -> 2026-12-11 is first upcoming day off with isPostNightRecovery=true!
    expect(res.daysOff.upcomingOffDays30).toBeGreaterThan(10);
    const dec11 = res.daysOff.upcomingOffDates.find((d) => d.date === '2026-12-11');
    const dec12 = res.daysOff.upcomingOffDates.find((d) => d.date === '2026-12-12');
    expect(dec11?.isPostNightRecovery).toBe(true);
    expect(dec12?.isPostNightRecovery).toBe(false);

    // Sleep trends (avg of 7, 5.5, 8.5 = 7.0h)
    expect(res.sleep.avgHours30).toBe(7);
    expect(res.sleep.avgEnergyRecent).toBe(3);
    expect(res.sleep.avgFatigueRecent).toBe(4);
    expect(res.sleep.recent14Days).toHaveLength(14);

    // Progress metrics
    expect(res.progress.tasksCompleted).toBe(1);
    expect(res.progress.tasksTotal).toBe(2);
    expect(res.progress.tasksPct).toBe(50);
    expect(res.progress.habitsPct).toBe(75);
    expect(res.progress.bestHabitStreak).toBe(5);
    expect(res.progress.goalsAvgPct).toBe(60);
    expect(res.progress.projectsPct).toBe(50);
    expect(res.progress.savingsPct).toBe(50);
    expect(res.progress.overallPct).toBe(57);

    // Unlinked partner state
    expect(res.together.isLinked).toBe(false);
    expect(res.together.togetherMinutes14d).toBe(0);
  });

  it('includes shared time together metrics when linked with a partner', () => {
    const partnership: Partnership = {
      pairId: 'u1_u2',
      userA: 'u1',
      userB: 'u2',
      members: ['u1', 'u2'],
      userADisplayName: 'Alex Taylor',
      userBDisplayName: 'Sam Jordan',
      inviteCode: 'TEST-1234',
      status: 'active',
    };

    const partnerShifts: PartnerShift[] = [
      {
        id: 'ps1',
        ownerId: 'u2',
        title: 'LHR-AMS',
        kind: 'shift',
        shiftCategory: 'day',
        startAt: '2026-12-11T08:00:00.000Z',
        endAt: '2026-12-11T14:00:00.000Z',
        location: 'LHR',
      },
    ];

    const res = computeShiftLifeInsights(
      makeBaseInput({
        partnership,
        partnerDisplayName: 'Sam Jordan',
        partnerAvailability: {
          ownerId: 'u2',
          displayName: 'Sam Jordan',
          status: 'free',
          statusUntil: '',
          label: '',
          homeTimeZone: 'Europe/London',
          travelBeforeMinutes: 30,
          travelAfterMinutes: 30,
          nightShiftSleepMinutes: 420,
        },
        partnerShifts,
      })
    );

    expect(res.together.isLinked).toBe(true);
    expect(res.together.partnerFirstName).toBe('Sam');
    expect(res.together.togetherMinutes14d).toBeGreaterThan(0);
    expect(res.together.bothOffDays30d).toBeGreaterThan(0);
  });
});

describe('buildDayOffAssistantPayload privacy & scoping', () => {
  it('never includes private notes, financial data, emails, or partner data when unlinked', () => {
    const input = makeBaseInput();
    const insights = computeShiftLifeInsights(input);
    const coupleIdeas: CoupleIdea[] = [
      {
        id: 'ci1',
        pairId: 'u1_u2',
        addedByUid: 'u2',
        addedByName: 'Sam',
        title: 'Coastal walk',
        category: 'outdoors',
        durationBucket: 'half_day',
        notes: 'Bring thermos',
        done: false,
      },
    ];

    const { payload, disclosure } = buildDayOffAssistantPayload({
      insights,
      selectedDates: ['2026-12-11', '2026-12-12'],
      focus: 'balanced',
      userNote: 'Check my email test@example.com and https://bank.example/secret please',
      lifeTasks: input.lifeTasks,
      goals: input.goals,
      coupleIdeas,
    });

    const serialized = JSON.stringify(payload);
    // Zero financial or private notes leaked
    expect(serialized).not.toContain('SECRET_TASK_NOTE_DO_NOT_SEND');
    expect(serialized).not.toContain('PRIVATE_GOAL_NOTE_DO_NOT_SEND');
    expect(serialized).not.toContain('SECRET_SLEEP_JOURNAL_NOTE');
    expect(serialized).not.toContain('PRIVATE_CHECKIN_NOTE');
    expect(serialized).not.toContain('PRIVATE_BANK_BALANCE_5000');
    expect(serialized).not.toContain('Emergency fund');
    expect(serialized).not.toContain('test@example.com');
    expect(serialized).not.toContain('https://bank.example');

    // Unlinked -> zero couple ideas or partner windows included
    expect(payload.partnerLinked).toBe(false);
    expect(payload.coupleIdeas).toHaveLength(0);
    expect(payload.daysOff[0].partnerTogetherWindows).toHaveLength(0);

    // Keeps only open task titles (not completed tasks)
    expect(payload.openTasks).toHaveLength(1);
    expect(payload.openTasks[0].title).toBe('Book MOT for car');

    // Transparent disclosure lists neverIncluded guarantees
    expect(disclosure.includedItems.length).toBeGreaterThan(0);
    expect(disclosure.neverIncluded.length).toBeGreaterThanOrEqual(3);
  });

  it('includes only partner-shared windows and unfinished couple ideas when linked', () => {
    const partnership: Partnership = {
      pairId: 'u1_u2',
      userA: 'u1',
      userB: 'u2',
      members: ['u1', 'u2'],
      userADisplayName: 'Alex Taylor',
      userBDisplayName: 'Sam Jordan',
      inviteCode: 'TEST-1234',
      status: 'active',
    };
    const coupleIdeas: CoupleIdea[] = [
      {
        id: 'ci1',
        pairId: 'u1_u2',
        addedByUid: 'u2',
        addedByName: 'Sam',
        title: 'Sunday coffee walk',
        category: 'outdoors',
        durationBucket: 'quick',
        notes: 'Secret extra note',
        done: false,
      },
      {
        id: 'ci2',
        pairId: 'u1_u2',
        addedByUid: 'u1',
        addedByName: 'Alex',
        title: 'Already done date',
        category: 'food',
        durationBucket: 'half_day',
        notes: '',
        done: true,
      },
    ];

    const input = makeBaseInput({
      partnership,
      partnerDisplayName: 'Sam Jordan',
      coupleIdeas,
    });
    const insights = computeShiftLifeInsights(input);
    const { payload, disclosure } = buildDayOffAssistantPayload({
      insights,
      selectedDates: ['2026-12-12'],
      focus: 'together',
      userNote: '',
      lifeTasks: input.lifeTasks,
      goals: input.goals,
      coupleIdeas,
    });

    expect(payload.partnerLinked).toBe(true);
    expect(payload.partnerFirstName).toBe('Sam');
    expect(payload.coupleIdeas).toHaveLength(1);
    expect(payload.coupleIdeas[0].title).toBe('Sunday coffee walk');
    expect(payload.daysOff[0].partnerTogetherWindows.length).toBeGreaterThan(0);
    expect(disclosure.includedItems.some((i) => i.source === 'partner_shared')).toBe(true);
  });

  it('detects multi-day shared/private events on middle days in the day-off payload', () => {
    const input = makeBaseInput({
      privateEvents: [
        {
          id: 'pe_trip',
          ownerId: 'u1',
          title: 'Weekend in Bath',
          kind: 'event',
          startAt: '2026-12-11T17:00:00.000Z',
          endAt: '2026-12-13T16:00:00.000Z',
          location: 'Bath',
          notes: 'Private booking ref',
          completed: false,
        },
      ],
    });
    const insights = computeShiftLifeInsights(input);
    const { payload } = buildDayOffAssistantPayload({
      insights,
      selectedDates: ['2026-12-11', '2026-12-12'],
      focus: 'balanced',
      userNote: '',
      lifeTasks: [],
      goals: [],
      coupleIdeas: [],
    });

    const dec11 = payload.daysOff.find((d) => d.date === '2026-12-11');
    const dec12 = payload.daysOff.find((d) => d.date === '2026-12-12');
    expect(dec11?.existingOwnEvents).toEqual([
      { title: 'Weekend in Bath', startTime: '17:00', endTime: '23:59' },
    ]);
    expect(dec12?.existingOwnEvents).toEqual([
      { title: 'Weekend in Bath', startTime: '00:00', endTime: '23:59' },
    ]);
  });
});

describe('DST clock changes, different time zones, and multi-day trips', () => {
  it('computes exact night-shift hours across US Spring Forward and Fall Back for manual shifts in America/New_York', () => {
    // US Spring Forward 2026: Sunday 2026-03-08 (02:00 -> 03:00 EDT)
    // Night shift 19:00 on Mar 7 -> 07:00 on Mar 8 = 11 real hours (660m) minus 60m break = 600m paid
    const springInsights = computeShiftLifeInsights(
      makeBaseInput({
        nowMs: Date.parse('2026-03-08T15:00:00Z'),
        homeTimeZone: 'America/New_York',
        myAvailability: { ...MY_AVAIL, homeTimeZone: 'America/New_York' },
        rotaConfig: null,
        manualShifts: [
          {
            id: 'ms_us_spring',
            ownerId: 'u1',
            date: '2026-03-07',
            title: 'Night',
            code: 'N',
            startTime: '19:00',
            endTime: '07:00',
            unpaidBreakMinutes: 60,
            color: 'indigo',
          },
        ],
        overtimeLogs: [],
      })
    );
    expect(springInsights.hours.month.totalWorkedMinutes).toBe(600);
    expect(springInsights.hours.month.nightMinutes).toBe(600);

    // US Fall Back 2026: Sunday 2026-11-01 (02:00 -> 01:00 EST)
    // Night shift 19:00 on Oct 31 -> 07:00 on Nov 1 = 13 real hours (780m) minus 60m break = 720m paid
    const fallInsights = computeShiftLifeInsights(
      makeBaseInput({
        nowMs: Date.parse('2026-10-31T15:00:00Z'),
        homeTimeZone: 'America/New_York',
        myAvailability: { ...MY_AVAIL, homeTimeZone: 'America/New_York' },
        rotaConfig: null,
        manualShifts: [
          {
            id: 'ms_us_fall',
            ownerId: 'u1',
            date: '2026-10-31',
            title: 'Night',
            code: 'N',
            startTime: '19:00',
            endTime: '07:00',
            unpaidBreakMinutes: 60,
            color: 'indigo',
          },
        ],
        overtimeLogs: [],
      })
    );
    expect(fallInsights.hours.month.totalWorkedMinutes).toBe(720);
  });

  it('never counts intermediate days of a multi-day away trip as off days (including across month boundary)', () => {
    const trip: PartnerShift = {
      id: 'ps_trip_cross',
      ownerId: 'u1',
      title: 'LHR-JFK 3-day trip',
      kind: 'trip',
      shiftCategory: 'travel',
      startAt: '2026-11-30T10:00:00.000Z',
      endAt: '2026-12-02T18:00:00.000Z',
      location: 'JFK',
      isAwayFromHome: true,
    };

    const res = computeShiftLifeInsights(
      makeBaseInput({
        nowMs: Date.parse('2026-12-01T12:00:00Z'),
        rotaConfig: null,
        myPartnerShifts: [trip],
        overtimeLogs: [],
      })
    );

    // Dec 1 and Dec 2 are covered by the away trip -> 2 working/away days, 29 off days (out of 31 in Dec)
    expect(res.hours.month.workingDays).toBe(2);
    expect(res.hours.month.offDays).toBe(29);
    // Neither Dec 1 nor Dec 2 should appear in upcomingOffDates
    expect(res.daysOff.upcomingOffDates.some((d) => d.date === '2026-12-01')).toBe(false);
    expect(res.daysOff.upcomingOffDates.some((d) => d.date === '2026-12-02')).toBe(false);
  });

  it('computes shared free time accurately when linked partners live in different time zones (London vs Tokyo)', () => {
    const partnership: Partnership = {
      pairId: 'u1_u2',
      userA: 'u1',
      userB: 'u2',
      members: ['u1', 'u2'],
      userADisplayName: 'Alex Taylor',
      userBDisplayName: 'Kenji Sato',
      inviteCode: 'TZ-9999',
      status: 'active',
    };

    // Partner in Asia/Tokyo (UTC+9) works 09:00-17:00 JST on 2026-12-12 (= 00:00-08:00 UTC / London)
    // User in Europe/London is OFF on 2026-12-12 -> after 30m travel buffer (08:30 London), both are free in London daytime!
    const partnerTokyoDuty: PartnerShift = {
      id: 'ps_tyo',
      ownerId: 'u2',
      title: 'Tokyo Day',
      kind: 'shift',
      shiftCategory: 'day',
      startAt: '2026-12-12T00:00:00.000Z',
      endAt: '2026-12-12T08:00:00.000Z',
      location: 'HND',
    };

    const res = computeShiftLifeInsights(
      makeBaseInput({
        nowMs: Date.parse('2026-12-12T06:00:00Z'),
        homeTimeZone: 'Europe/London',
        partnership,
        partnerDisplayName: 'Kenji Sato',
        partnerAvailability: {
          ownerId: 'u2',
          displayName: 'Kenji Sato',
          status: 'working',
          statusUntil: '',
          label: '',
          homeTimeZone: 'Asia/Tokyo',
          travelBeforeMinutes: 30,
          travelAfterMinutes: 30,
          nightShiftSleepMinutes: 420,
        },
        partnerShifts: [partnerTokyoDuty],
      })
    );

    expect(res.together.isLinked).toBe(true);
    expect(res.together.nextTogether).not.toBeNull();
    // Partner finishes at 08:00 UTC + 30m travel = 08:30 London
    expect(res.together.nextTogether?.startTimeLabel).toBe('08:30');
  });

  it('falls back to partnerRotaPatterns timeZone when partnerAvailability has not been saved yet', () => {
    const partnership: Partnership = {
      pairId: 'u1_u2',
      userA: 'u1',
      userB: 'u2',
      members: ['u1', 'u2'],
      userADisplayName: 'Alex Taylor',
      userBDisplayName: 'Maya Chen',
      inviteCode: 'TZ-7777',
      status: 'active',
    };

    // User in Europe/London (GMT, UTC+0) is completely off on 2026-12-12.
    // Partner in America/New_York (EST, UTC-5) has NO partnerAvailability doc, only a V3 rotaPattern in America/New_York
    // plus a manual shift 09:00–17:00 EST (= 14:00–22:00 GMT in London).
    // With default 30m travel buffer before shift, partner becomes busy at 13:30 GMT ->
    // First together window on Dec 12 in London is 07:00–13:30 GMT! (If partner had wrongly defaulted to London, busy would start 08:30!)
    const res = computeShiftLifeInsights(
      makeBaseInput({
        nowMs: Date.parse('2026-12-12T06:00:00Z'),
        homeTimeZone: 'Europe/London',
        rotaConfig: null,
        partnership,
        partnerDisplayName: 'Maya Chen',
        partnerAvailability: null,
        partnerRotaConfig: null,
        partnerRotaPatterns: [
          {
            id: 'pat_maya_ny',
            ownerId: 'u2',
            patternName: 'NY Base',
            effectiveFrom: '2026-12-01',
            effectiveTo: '',
            cycleStartDate: '2026-12-01',
            cycleDays: ['st_off'],
            timeZone: 'America/New_York',
          },
        ],
        partnerShiftTypes: [
          {
            id: 'st_off',
            ownerId: 'u2',
            name: 'Off',
            code: 'OFF',
            isOff: true,
            startTime: '',
            endTime: '',
            unpaidBreakMinutes: 0,
            color: 'teal',
          },
        ],
        partnerManualShifts: [
          {
            id: 'ms_maya',
            ownerId: 'u2',
            date: '2026-12-12',
            title: 'NY Clinic',
            code: 'D',
            startTime: '09:00',
            endTime: '17:00',
            unpaidBreakMinutes: 0,
            color: 'sky',
          },
        ],
      })
    );

    expect(res.together.isLinked).toBe(true);
    expect(res.together.nextTogether).not.toBeNull();
    expect(res.together.nextTogether?.startTimeLabel).toBe('07:00');
    expect(res.together.nextTogether?.endTimeLabel).toBe('13:30');
  });
});

