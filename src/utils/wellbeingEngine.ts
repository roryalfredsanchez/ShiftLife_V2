import type {
  DayOverride,
  ExerciseActivityType,
  ExerciseIntensity,
  ManualShift,
  PartnerShift,
  RotaConfig,
  RotaPattern,
  ShiftType,
  SleepLog,
  WellbeingCheckin,
} from '../types';
import {
  addDays,
  DEFAULT_TIME_ZONE,
  getIsoDateInTimeZone,
  indexManualShiftsByDate,
  indexShiftTypes,
  parseTimeHHMM,
  resolveRotaDay,
  resolveWallClockToUtcMs,
} from './rotaEngine';
import { formatUtcInHomeTimeHHMM, parseUtcOrLocalTimestamp } from './togetherEngine';

function parseTimeToMinutes(time: string): number | null {
  const parsed = parseTimeHHMM(time);
  return parsed ? parsed.hour * 60 + parsed.minute : null;
}

export type SleepShiftBucket = 'night' | 'early_day' | 'late_swing' | 'trip' | 'off';

export interface WellbeingScheduleInput {
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  shiftTypes: ShiftType[];
  dayOverrides: Record<string, DayOverride>;
  manualShifts: ManualShift[];
  partnerShifts: PartnerShift[];
}

export interface SleepTrendBucketStat {
  bucket: SleepShiftBucket;
  label: string;
  count: number;
  avgHours: number;
  avgQuality: number;
  minHours: number;
  maxHours: number;
}

export interface SuggestedExerciseSlot {
  id: string;
  date: string;
  startTime: string;
  durationMinutes: number;
  title: string;
  activityType: ExerciseActivityType;
  intensity: ExerciseIntensity;
  shiftContext: string;
  reason: string;
}

export interface CautiousRecoveryIdea {
  id: string;
  title: string;
  body: string;
  tag: 'rest' | 'routine' | 'movement' | 'light';
}

export const WELLBEING_SAFETY_DISCLAIMER =
  'General lifestyle ideas only — never medical advice, and never a judgement on whether you are fit to work or drive. Always listen to your body and follow your workplace safety guidance.';

export const SLEEP_BUCKET_META: Record<
  SleepShiftBucket,
  { label: string; colorClass: string; barGradient: string }
> = {
  night: {
    label: 'Night shifts',
    colorClass: 'text-indigo-600 dark:text-indigo-300',
    barGradient: 'from-indigo-500 to-violet-500',
  },
  early_day: {
    label: 'Early & day shifts',
    colorClass: 'text-amber-600 dark:text-amber-300',
    barGradient: 'from-amber-500 to-orange-400',
  },
  late_swing: {
    label: 'Late & evening',
    colorClass: 'text-sky-600 dark:text-sky-300',
    barGradient: 'from-sky-500 to-cyan-400',
  },
  trip: {
    label: 'Away trips',
    colorClass: 'text-rose-600 dark:text-rose-300',
    barGradient: 'from-rose-500 to-pink-400',
  },
  off: {
    label: 'Days off',
    colorClass: 'text-teal-600 dark:text-teal-300',
    barGradient: 'from-teal-500 to-emerald-400',
  },
};

/**
 * Calculates sleep duration in hours between HH:MM bedtime and wakeTime,
 * cleanly handling overnight sleep crossing midnight and DST clock changes when
 * wake date (`dateIso`) and IANA `timeZone` are provided.
 */
export function calculateSleepDurationHours(
  bedtime: string,
  wakeTime: string,
  dateIso?: string,
  timeZone?: string
): number {
  const startMin = parseTimeToMinutes(bedtime);
  const endMin = parseTimeToMinutes(wakeTime);
  if (startMin === null || endMin === null) return 7;

  if (dateIso && /^\d{4}-\d{2}-\d{2}$/.test(dateIso) && timeZone) {
    const startDate = endMin <= startMin ? addDays(dateIso, -1) : dateIso;
    const startMs = resolveWallClockToUtcMs(startDate, bedtime, timeZone, true);
    const endMs = resolveWallClockToUtcMs(dateIso, wakeTime, timeZone, false);
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
      const hours = Math.round(((endMs - startMs) / 3_600_000) * 10) / 10;
      return Math.max(0.5, Math.min(24, hours));
    }
  }

  let diff = endMin - startMin;
  if (diff <= 0) {
    diff += 24 * 60;
  }
  const hours = Math.round((diff / 60) * 10) / 10;
  return Math.max(0.5, Math.min(24, hours));
}

/**
 * Classifies a wall-clock shift window (HH:MM -> HH:MM) into a broad shift category
 * for sleep trend analysis.
 */
function classifyStartEndMinutes(startMin: number, endMin: number): SleepShiftBucket {
  const crossesMidnight = endMin <= startMin;
  if (crossesMidnight || startMin >= 19 * 60 || startMin < 4 * 60) {
    return 'night';
  }
  if (startMin >= 12 * 60 + 30) {
    return 'late_swing';
  }
  return 'early_day';
}

/**
 * Determines the primary shift bucket for a given YYYY-MM-DD date from all schedule sources.
 */
export function classifyShiftBucketForDate(
  dateKey: string,
  schedule: WellbeingScheduleInput,
  homeTimeZone: string
): { bucket: SleepShiftBucket; label: string; startTime: string; endTime: string } {
  const tz = homeTimeZone || DEFAULT_TIME_ZONE;

  // 1. Check imported / crew partnerShifts covering this date
  for (const ps of schedule.partnerShifts) {
    if (ps.shiftCategory === 'off') continue;
    const startMs = parseUtcOrLocalTimestamp(ps.startAt, tz);
    const endMs = parseUtcOrLocalTimestamp(ps.endAt, tz);
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) continue;
    const startDate = getIsoDateInTimeZone(startMs, tz);
    const endDate = getIsoDateInTimeZone(endMs - 1, tz);
    const isMultiDayTrip =
      ps.kind === 'trip' || ps.isAwayFromHome || ps.shiftCategory === 'travel';
    const matchesDate = isMultiDayTrip
      ? dateKey >= startDate && dateKey <= endDate
      : dateKey === startDate;

    if (matchesDate) {
      if (isMultiDayTrip) {
        return { bucket: 'trip', label: ps.title || 'Away trip', startTime: '', endTime: '' };
      }
      const startTime = formatUtcInHomeTimeHHMM(startMs, tz);
      const endTime = formatUtcInHomeTimeHHMM(endMs, tz);
      if (ps.shiftCategory === 'night') {
        return { bucket: 'night', label: ps.title || 'Night shift', startTime, endTime };
      }
      if (ps.shiftCategory === 'swing') {
        return { bucket: 'late_swing', label: ps.title || 'Late shift', startTime, endTime };
      }
      const sMin = parseTimeToMinutes(startTime);
      const eMin = parseTimeToMinutes(endTime);
      const derivedBucket =
        sMin !== null && eMin !== null ? classifyStartEndMinutes(sMin, eMin) : 'early_day';
      return {
        bucket: derivedBucket,
        label: ps.title || (derivedBucket === 'night' ? 'Night shift' : 'Day shift'),
        startTime,
        endTime,
      };
    }
  }

  // 2. Check manual one-off shifts on this date
  const dayManuals = schedule.manualShifts.filter((m) => m.date === dateKey);
  if (dayManuals.length > 0) {
    const first = dayManuals[0];
    const sMin = parseTimeToMinutes(first.startTime);
    const eMin = parseTimeToMinutes(first.endTime);
    if (sMin !== null && eMin !== null) {
      return {
        bucket: classifyStartEndMinutes(sMin, eMin),
        label: first.title || 'Shift',
        startTime: first.startTime,
        endTime: first.endTime,
      };
    }
  }

  // 3. Check repeating pattern + single-day overrides
  const shiftTypesById = indexShiftTypes(schedule.shiftTypes);
  const manualByDate = indexManualShiftsByDate(schedule.manualShifts);
  const resolved = resolveRotaDay(
    dateKey,
    schedule.rotaConfig,
    shiftTypesById,
    schedule.dayOverrides,
    manualByDate,
    schedule.rotaPatterns,
    tz
  );

  if (resolved && !resolved.isOff && resolved.startTime && resolved.endTime) {
    const sMin = parseTimeToMinutes(resolved.startTime);
    const eMin = parseTimeToMinutes(resolved.endTime);
    if (sMin !== null && eMin !== null) {
      return {
        bucket: classifyStartEndMinutes(sMin, eMin),
        label: resolved.label || 'Shift',
        startTime: resolved.startTime,
        endTime: resolved.endTime,
      };
    }
  }

  return { bucket: 'off', label: 'Day off', startTime: '', endTime: '' };
}

/**
 * Correlates logged sleep entries with the user's actual shift type.
 * For post-night daytime recovery sleep (`day_recovery`), checks the previous day if today
 * is marked off/recovery so night-shift recovery sleep is accurately attributed to Night shifts.
 */
export function computeSleepTrendsByShiftType(
  sleepLogs: SleepLog[],
  schedule: WellbeingScheduleInput,
  homeTimeZone: string
): SleepTrendBucketStat[] {
  const grouped: Record<SleepShiftBucket, SleepLog[]> = {
    night: [],
    early_day: [],
    late_swing: [],
    trip: [],
    off: [],
  };

  for (const log of sleepLogs) {
    let { bucket } = classifyShiftBucketForDate(log.date, schedule, homeTimeZone);
    if (log.sleepType === 'day_recovery' && bucket !== 'night' && bucket !== 'trip') {
      const prev = classifyShiftBucketForDate(addDays(log.date, -1), schedule, homeTimeZone);
      bucket = prev.bucket === 'trip' ? 'trip' : 'night';
    }
    grouped[bucket].push(log);
  }

  const order: SleepShiftBucket[] = ['night', 'early_day', 'late_swing', 'trip', 'off'];
  return order
    .map((bucket) => {
      const logs = grouped[bucket];
      if (logs.length === 0) {
        return {
          bucket,
          label: SLEEP_BUCKET_META[bucket].label,
          count: 0,
          avgHours: 0,
          avgQuality: 0,
          minHours: 0,
          maxHours: 0,
        };
      }
      const totalH = logs.reduce((acc, l) => acc + l.durationHours, 0);
      const totalQ = logs.reduce((acc, l) => acc + l.quality, 0);
      const durations = logs.map((l) => l.durationHours);
      return {
        bucket,
        label: SLEEP_BUCKET_META[bucket].label,
        count: logs.length,
        avgHours: Math.round((totalH / logs.length) * 10) / 10,
        avgQuality: Math.round((totalQ / logs.length) * 10) / 10,
        minHours: Math.min(...durations),
        maxHours: Math.max(...durations),
      };
    })
    .filter((stat) => stat.count > 0);
}

/**
 * Generates realistic, shift-friendly exercise suggestions over the next N days,
 * carefully avoiding post-night recovery sleep windows and high-intensity work right after nights.
 */
export function suggestExerciseWindowsAroundShifts(
  nowMs: number,
  homeTimeZone: string,
  schedule: WellbeingScheduleInput,
  daysAhead = 7
): SuggestedExerciseSlot[] {
  const tz = homeTimeZone || DEFAULT_TIME_ZONE;
  const todayIso = getIsoDateInTimeZone(nowMs, tz);
  const slots: SuggestedExerciseSlot[] = [];

  for (let i = 0; i < daysAhead; i++) {
    const dateKey = addDays(todayIso, i);
    const todayShift = classifyShiftBucketForDate(dateKey, schedule, tz);
    const prevShift = classifyShiftBucketForDate(addDays(dateKey, -1), schedule, tz);

    if (todayShift.bucket === 'trip') {
      slots.push({
        id: `sug_${dateKey}_trip`,
        date: dateKey,
        startTime: '17:30',
        durationMinutes: 20,
        title: 'Short stretch or walk',
        activityType: 'yoga',
        intensity: 'gentle',
        shiftContext: 'Away on trip',
        reason: 'Easy no-equipment movement while away from home.',
      });
      continue;
    }

    if (prevShift.bucket === 'night' && todayShift.bucket === 'off') {
      // Coming off a night shift: never suggest early-morning or intense training
      slots.push({
        id: `sug_${dateKey}_postnight`,
        date: dateKey,
        startTime: '16:30',
        durationMinutes: 25,
        title: 'Gentle daylight walk',
        activityType: 'walk',
        intensity: 'gentle',
        shiftContext: 'After Night shift',
        reason: 'Placed in the late afternoon to leave space for daytime rest first.',
      });
      continue;
    }

    if (todayShift.bucket === 'night') {
      slots.push({
        id: `sug_${dateKey}_prenight`,
        date: dateKey,
        startTime: '16:00',
        durationMinutes: 25,
        title: 'Light mobility before Night',
        activityType: 'yoga',
        intensity: 'gentle',
        shiftContext: 'Before Night shift',
        reason: 'Gentle movement earlier in the afternoon before heading in.',
      });
      continue;
    }

    if (todayShift.bucket === 'late_swing') {
      slots.push({
        id: `sug_${dateKey}_prelate`,
        date: dateKey,
        startTime: '09:30',
        durationMinutes: 40,
        title: 'Morning workout before Late',
        activityType: 'gym',
        intensity: 'moderate',
        shiftContext: `Before ${todayShift.label}`,
        reason: 'Uses the calm morning window before your afternoon start.',
      });
      continue;
    }

    if (todayShift.bucket === 'early_day') {
      const endMin = parseTimeToMinutes(todayShift.endTime);
      const suggestedStart =
        endMin !== null && endMin <= 16 * 60 + 30 ? '17:30' : '18:30';
      slots.push({
        id: `sug_${dateKey}_postearly`,
        date: dateKey,
        startTime: suggestedStart,
        durationMinutes: 30,
        title: 'Unwind walk or light run',
        activityType: 'walk',
        intensity: 'moderate',
        shiftContext: `After ${todayShift.label}`,
        reason: 'Short post-shift session with time to wind down before bed.',
      });
      continue;
    }

    // Regular day off (not immediately post-night)
    slots.push({
      id: `sug_${dateKey}_off`,
      date: dateKey,
      startTime: '10:00',
      durationMinutes: 45,
      title: 'Full session on your day off',
      activityType: i % 2 === 0 ? 'run' : 'gym',
      intensity: 'strong',
      shiftContext: 'Day off',
      reason: 'Open day with room for a longer workout and relaxed recovery.',
    });
  }

  return slots;
}

/**
 * Generates strictly general, cautious lifestyle ideas — NEVER medical advice
 * and NEVER any assessment of fitness to work or drive.
 */
export function buildCautiousRecoveryIdeas(params: {
  recentSleepLogs: SleepLog[];
  recentCheckins: WellbeingCheckin[];
  upcomingShiftBucket: SleepShiftBucket;
}): CautiousRecoveryIdea[] {
  const ideas: CautiousRecoveryIdea[] = [];

  const avgRecentHours =
    params.recentSleepLogs.length > 0
      ? params.recentSleepLogs.slice(0, 7).reduce((s, l) => s + l.durationHours, 0) /
        Math.min(7, params.recentSleepLogs.length)
      : null;

  const latestCheckin = params.recentCheckins[0] ?? null;

  if (params.upcomingShiftBucket === 'night') {
    ideas.push({
      id: 'idea_night_prep',
      title: 'Keep your daytime sleep space dark and cool',
      body: 'Many shift workers find blackout blinds, a quiet room, and putting notifications on silent help protect daytime rest after a night shift.',
      tag: 'rest',
    });
  }

  if (avgRecentHours !== null && avgRecentHours < 6.5) {
    ideas.push({
      id: 'idea_short_sleep_gentle',
      title: 'Keep today’s pace lighter where you can',
      body: 'Your recent logged sleep has been on the shorter side. Leaving extra buffer time for chores and keeping movement gentle may feel more comfortable.',
      tag: 'rest',
    });
  }

  if (latestCheckin && latestCheckin.fatigueLevel >= 4) {
    ideas.push({
      id: 'idea_high_fatigue_pause',
      title: 'Take a quiet wind-down before bed',
      body: 'You rated your fatigue high recently. Dimming screens and stepping away from heavy tasks 30–45 minutes before sleep can make it easier to switch off.',
      tag: 'routine',
    });
  }

  if (latestCheckin && !latestCheckin.caffeineCutoffOk) {
    ideas.push({
      id: 'idea_caffeine_timing',
      title: 'Watch late-shift caffeine timing',
      body: 'Switching to water or decaf several hours before your planned bedtime often makes falling asleep after a shift smoother.',
      tag: 'routine',
    });
  }

  // Always include calm general shift-worker fundamentals so the section stays helpful
  ideas.push({
    id: 'idea_daylight',
    title: 'Step outside for brief natural light',
    body: 'A 10–15 minute walk in natural daylight on your days off or before a late shift is a simple way to reset and clear your head.',
    tag: 'light',
  });

  ideas.push({
    id: 'idea_hydration',
    title: 'Keep meals light and hydration steady',
    body: 'Packing a water bottle and lighter snacks for unsociable hours tends to feel easier on the body than heavy late-night meals.',
    tag: 'movement',
  });

  return ideas.slice(0, 4);
}
