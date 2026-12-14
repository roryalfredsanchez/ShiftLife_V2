import type {
  AvailabilityBuffers,
  DayOverride,
  ManualShift,
  PartnerAvailability,
  PartnerShift,
  RotaConfig,
  RotaPattern,
  SharedEvent,
  ShiftColor,
  ShiftType,
  TogetherWindow,
} from '../types';
import {
  addDays,
  DEFAULT_TIME_ZONE,
  diffDays,
  generateRotaRange,
  getIsoDateInTimeZone,
  getWallClockPartsInTimeZone,
  resolveWallClockToUtcMs,
} from './rotaEngine';

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;

export const DEFAULT_AVAILABILITY_BUFFERS: AvailabilityBuffers = {
  travelBeforeMinutes: 30,
  travelAfterMinutes: 30,
  nightShiftSleepMinutes: 420, // 7 hours recovery sleep after night shifts
};

export function extractAvailabilityBuffers(
  availability: PartnerAvailability | null | undefined
): AvailabilityBuffers {
  return {
    travelBeforeMinutes:
      typeof availability?.travelBeforeMinutes === 'number'
        ? Math.max(0, Math.min(240, availability.travelBeforeMinutes))
        : DEFAULT_AVAILABILITY_BUFFERS.travelBeforeMinutes,
    travelAfterMinutes:
      typeof availability?.travelAfterMinutes === 'number'
        ? Math.max(0, Math.min(240, availability.travelAfterMinutes))
        : DEFAULT_AVAILABILITY_BUFFERS.travelAfterMinutes,
    nightShiftSleepMinutes:
      typeof availability?.nightShiftSleepMinutes === 'number'
        ? Math.max(0, Math.min(720, availability.nightShiftSleepMinutes))
        : DEFAULT_AVAILABILITY_BUFFERS.nightShiftSleepMinutes,
  };
}

export type BusyReason = 'work' | 'trip_away' | 'travel' | 'sleep';

export interface BusyInterval {
  start: number;
  end: number;
  reason: BusyReason;
  label: string;
  color: ShiftColor;
  isAwayFromHome?: boolean;
  isPrimaryDuty?: boolean;
  sourceId?: string;
}

export interface PersonScheduleInput {
  rotaConfig: RotaConfig | null;
  rotaPatterns?: RotaPattern[];
  shiftTypes: ShiftType[];
  dayOverrides?: DayOverride[];
  manualShifts: ManualShift[];
  partnerShifts: PartnerShift[];
  buffers: AvailabilityBuffers;
  homeTimeZone?: string;
}

export interface SoloHomeWindow {
  date: string;
  whoIsHome: 'you' | 'partner';
  otherReason: BusyReason;
  startUtcMs: number;
  endUtcMs: number;
  startTimeLabel: string;
  endTimeLabel: string;
  durationMinutes: number;
}

export interface BothOffRun {
  startDate: string;
  endDate: string;
  lengthDays: number;
  startsInDays: number;
}

export interface HolidayWindow {
  startDate: string;
  endDate: string;
  lengthDays: number;
  startsInDays: number;
  shiftsToCover: number; // 0 = both already completely off!
  monthLabel: string;
}

export interface CombinedLaneBlock {
  id: string;
  label: string;
  reason: BusyReason;
  isAwayFromHome: boolean;
  leftPct: number;
  widthPct: number;
  continuesFromPrev: boolean;
  continuesToNext: boolean;
  startTimeLabel: string;
  endTimeLabel: string;
  startDateHome: string;
  endDateHome: string;
  startUtcMs: number;
  endUtcMs: number;
}

export interface CombinedFreeBand {
  leftPct: number;
  widthPct: number;
  startTimeLabel: string;
  endTimeLabel: string;
  durationMinutes: number;
  kind: 'together' | 'solo_you' | 'solo_partner';
}

export interface CombinedCalendarDay {
  date: string;
  isToday: boolean;
  bothOff: boolean;
  myPrimaryBlocks: CombinedLaneBlock[];
  myBufferBlocks: CombinedLaneBlock[];
  partnerPrimaryBlocks: CombinedLaneBlock[];
  partnerBufferBlocks: CombinedLaneBlock[];
  togetherBands: CombinedFreeBand[];
  sharedEvents: Array<SharedEvent & { ownerLabel: string }>;
}

export interface TogetherInsights {
  homeTimeZone: string;
  todayIso: string;
  nextTogetherWindow: TogetherWindow | null;
  upcomingTogetherWindows: TogetherWindow[];
  bothOffDates: string[];
  bothOffRuns: BothOffRun[];
  soloHomeWindows: SoloHomeWindow[];
  holidayWindows12Months: HolidayWindow[];
}

export function formatUtcInHomeTimeHHMM(utcMs: number, homeTimeZone: string): string {
  const p = getWallClockPartsInTimeZone(utcMs, homeTimeZone);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

export function formatUtcInHomeDateTime(utcMs: number, homeTimeZone: string): string {
  const iso = getIsoDateInTimeZone(utcMs, homeTimeZone);
  const [y, m, d] = iso.split('-').map(Number);
  const datePart = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
  return `${datePart}, ${formatUtcInHomeTimeHHMM(utcMs, homeTimeZone)}`;
}

export function parseUtcOrLocalTimestamp(isoStr: string, fallbackTz: string): number {
  const trimmed = isoStr.trim();
  if (!trimmed) return Number.NaN;
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    return Date.parse(trimmed);
  }
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?/.exec(trimmed);
  if (match) {
    const base = resolveWallClockToUtcMs(match[1], match[2], fallbackTz, true);
    const secs = match[3] ? Number(match[3]) : 0;
    return base + secs * 1000;
  }
  return Date.parse(trimmed);
}

function isNightDutyForRecovery(
  startUtcMs: number,
  endUtcMs: number,
  personTz: string,
  categoryHint?: string,
  labelHint?: string,
  isTrip?: boolean
): boolean {
  const startDate = getIsoDateInTimeZone(startUtcMs, personTz);
  const endDate = getIsoDateInTimeZone(endUtcMs - 1000, personTz);
  const startParts = getWallClockPartsInTimeZone(startUtcMs, personTz);
  const endParts = getWallClockPartsInTimeZone(endUtcMs, personTz);

  if (categoryHint === 'night') return true;
  if (isTrip) {
    // Overnight red-eye return landing early morning (00:00..10:59 home time) after overnight travel
    const durationHrs = (endUtcMs - startUtcMs) / MS_PER_HOUR;
    return durationHrs >= 6 && endDate !== startDate && endParts.hour >= 0 && endParts.hour < 11;
  }
  if (labelHint && /\bnight\b/i.test(labelHint)) return true;
  // Crosses midnight and starts evening/night or finishes next morning before 11:00
  return endDate !== startDate && (startParts.hour >= 18 || endParts.hour <= 11);
}

/**
 * Expands a person's shifts, repeating pattern, manual entries, and crew multi-day trips
 * into exact UTC busy intervals including travel before/after work and post-night recovery sleep.
 */
export function collectPersonBusyIntervals(
  schedule: PersonScheduleInput,
  rangeStartIso: string,
  dayCount: number
): BusyInterval[] {
  const personTz =
    schedule.homeTimeZone ||
    schedule.rotaConfig?.timeZone ||
    schedule.rotaPatterns?.[0]?.timeZone ||
    DEFAULT_TIME_ZONE;
  const travelBeforeMs = schedule.buffers.travelBeforeMinutes * MS_PER_MINUTE;
  const travelAfterMs = schedule.buffers.travelAfterMinutes * MS_PER_MINUTE;
  const nightSleepMs = schedule.buffers.nightShiftSleepMinutes * MS_PER_MINUTE;

  const intervals: BusyInterval[] = [];

  const pushWithBuffers = (
    start: number,
    end: number,
    label: string,
    color: ShiftColor,
    isTrip: boolean,
    isNight: boolean,
    sourceId: string
  ) => {
    if (end <= start) return;

    if (travelBeforeMs > 0) {
      intervals.push({
        start: start - travelBeforeMs,
        end: start,
        reason: 'travel',
        label: `Travel to ${label}`,
        color: 'slate',
        isPrimaryDuty: false,
        sourceId: `${sourceId}_tb`,
      });
    }

    intervals.push({
      start,
      end,
      reason: isTrip ? 'trip_away' : 'work',
      label,
      color,
      isAwayFromHome: isTrip,
      isPrimaryDuty: true,
      sourceId,
    });

    if (travelAfterMs > 0) {
      intervals.push({
        start: end,
        end: end + travelAfterMs,
        reason: 'travel',
        label: `Travel home`,
        color: 'slate',
        isPrimaryDuty: false,
        sourceId: `${sourceId}_ta`,
      });
    }

    if (isNight && nightSleepMs > 0) {
      const sleepStart = end + travelAfterMs;
      intervals.push({
        start: sleepStart,
        end: sleepStart + nightSleepMs,
        reason: 'sleep',
        label: 'Post-night sleep',
        color: 'indigo',
        isPrimaryDuty: false,
        sourceId: `${sourceId}_slp`,
      });
    }
  };

  // Pad range by -2 days before and +2 days after so overnight spillover & post-night sleep are never clipped
  const paddedStart = addDays(rangeStartIso, -2);
  const paddedCount = dayCount + 4;

  const hasRotaOrManual =
    Boolean(schedule.rotaPatterns && schedule.rotaPatterns.some((p) => p.cycleDays.length > 0)) ||
    Boolean(schedule.rotaConfig && schedule.rotaConfig.cycleDays.length > 0) ||
    schedule.manualShifts.length > 0 ||
    (schedule.dayOverrides?.length ?? 0) > 0;

  if (hasRotaOrManual) {
    const days = generateRotaRange(
      paddedStart,
      paddedCount,
      schedule.rotaConfig,
      schedule.shiftTypes,
      schedule.dayOverrides ?? [],
      schedule.manualShifts,
      schedule.rotaPatterns ?? [],
      personTz
    );
    for (const day of days) {
      for (const sh of day.shifts) {
        const isNight = isNightDutyForRecovery(
          sh.startUtcMs,
          sh.endUtcMs,
          sh.timeZone || personTz,
          undefined,
          sh.label,
          false
        );
        pushWithBuffers(
          sh.startUtcMs,
          sh.endUtcMs,
          sh.label,
          sh.color,
          false,
          isNight,
          sh.id
        );
      }
    }
  }

  // PartnerShifts: cabin/flight crew duties, multi-day trips away from home, and .ics imports (stored in UTC)
  const windowStartUtc = resolveWallClockToUtcMs(paddedStart, '00:00', personTz, true);
  const windowEndUtc = resolveWallClockToUtcMs(
    addDays(paddedStart, paddedCount + 1),
    '00:00',
    personTz,
    true
  );

  for (const ps of schedule.partnerShifts) {
    if (ps.shiftCategory === 'off') continue;
    const s = parseUtcOrLocalTimestamp(ps.startAt, personTz);
    const e = parseUtcOrLocalTimestamp(ps.endAt, personTz);
    if (Number.isNaN(s) || Number.isNaN(e) || e <= s) continue;
    // Skip entries far outside the window (+2 days buffer for sleep/travel)
    if (e + travelAfterMs + nightSleepMs < windowStartUtc || s - travelBeforeMs > windowEndUtc) {
      continue;
    }

    const isTrip = ps.kind === 'trip' || Boolean(ps.isAwayFromHome);
    const isNight = isNightDutyForRecovery(
      s,
      e,
      personTz,
      ps.shiftCategory,
      ps.title,
      isTrip
    );
    const color: ShiftColor = isTrip
      ? 'violet'
      : ps.shiftCategory === 'night'
        ? 'indigo'
        : 'sky';

    pushWithBuffers(s, e, ps.title, color, isTrip, isNight, `ps_${ps.id}`);
  }

  return intervals;
}

export function mergeSimpleIntervals(
  intervals: Array<{ start: number; end: number }>
): Array<{ start: number; end: number }> {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.start <= prev.end) {
      prev.end = Math.max(prev.end, curr.end);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

function subtractIntervals(
  rangeStart: number,
  rangeEnd: number,
  busy: Array<{ start: number; end: number }>
): Array<{ start: number; end: number }> {
  if (rangeEnd <= rangeStart) return [];
  const clipped = busy
    .filter((b) => b.end > rangeStart && b.start < rangeEnd)
    .map((b) => ({ start: Math.max(rangeStart, b.start), end: Math.min(rangeEnd, b.end) }));
  const merged = mergeSimpleIntervals(clipped);

  const free: Array<{ start: number; end: number }> = [];
  let cursor = rangeStart;
  for (const b of merged) {
    if (b.start > cursor) free.push({ start: cursor, end: b.start });
    cursor = Math.max(cursor, b.end);
  }
  if (cursor < rangeEnd) free.push({ start: cursor, end: rangeEnd });
  return free;
}

function intersectIntervals(
  aList: Array<{ start: number; end: number }>,
  bList: Array<{ start: number; end: number }>
): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  for (const a of aList) {
    for (const b of bList) {
      const s = Math.max(a.start, b.start);
      const e = Math.min(a.end, b.end);
      if (e > s) out.push({ start: s, end: e });
    }
  }
  return out;
}

function dominantBusyReason(
  sliceStart: number,
  sliceEnd: number,
  detailedBusy: BusyInterval[]
): BusyReason {
  const priority: Record<BusyReason, number> = {
    trip_away: 4,
    work: 3,
    sleep: 2,
    travel: 1,
  };
  let best: BusyReason = 'work';
  let bestScore = 0;
  for (const b of detailedBusy) {
    if (b.end > sliceStart && b.start < sliceEnd) {
      const score = priority[b.reason];
      if (score > bestScore) {
        bestScore = score;
        best = b.reason;
      }
    }
  }
  return best;
}

function formatMonthLabel(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/**
 * Computes all Version 2 Together insights in viewer's home time:
 * - Next time together (date, start, end, duration)
 * - Days both off (90-day scan + grouped stretches)
 * - Times only one person is home (next 14 days)
 * - Best holiday windows in the next 12 months (365-day scan)
 */
export function computeTogetherInsights(params: {
  nowMs: number;
  homeTimeZone: string;
  mySchedule: PersonScheduleInput;
  partnerSchedule: PersonScheduleInput;
}): TogetherInsights {
  const tz = params.homeTimeZone || DEFAULT_TIME_ZONE;
  const todayIso = getIsoDateInTimeZone(params.nowMs, tz);

  // Full 365-day collection (fast: pure integer day arithmetic + Map lookups)
  const YEAR_DAYS = 365;
  const myDetailed = collectPersonBusyIntervals(params.mySchedule, todayIso, YEAR_DAYS);
  const partnerDetailed = collectPersonBusyIntervals(params.partnerSchedule, todayIso, YEAR_DAYS);

  const myMerged = mergeSimpleIntervals(myDetailed);
  const partnerMerged = mergeSimpleIntervals(partnerDetailed);
  const combinedBusy = mergeSimpleIntervals([...myMerged, ...partnerMerged]);

  const upcomingTogetherWindows: TogetherWindow[] = [];
  const soloHomeWindows: SoloHomeWindow[] = [];
  const bothOffFlags: boolean[] = [];
  const conflictCountsPerDay: number[] = [];
  const dates: string[] = [];

  for (let offset = 0; offset < YEAR_DAYS; offset++) {
    const dateIso = addDays(todayIso, offset);
    dates.push(dateIso);

    const wakeStart = resolveWallClockToUtcMs(dateIso, '07:00', tz, true);
    const wakeEnd = resolveWallClockToUtcMs(dateIso, '23:00', tz, true);
    const daytimeEnd = resolveWallClockToUtcMs(dateIso, '22:00', tz, true);

    const myDayBusy = myMerged.filter((b) => b.end > wakeStart && b.start < daytimeEnd);
    const partnerDayBusy = partnerMerged.filter((b) => b.end > wakeStart && b.start < daytimeEnd);
    const bothOff = myDayBusy.length === 0 && partnerDayBusy.length === 0;
    bothOffFlags.push(bothOff);

    // Count distinct primary work/trip items touching this day (for leave-efficient holiday ranking)
    const primaryConflicts =
      (myDayBusy.length > 0 ? 1 : 0) + (partnerDayBusy.length > 0 ? 1 : 0);
    conflictCountsPerDay.push(primaryConflicts);

    // Next 30 days: compute detailed Together windows (and next 14 days for Solo Home windows)
    if (offset < 30 && wakeEnd > params.nowMs) {
      const togetherSlices = subtractIntervals(wakeStart, wakeEnd, combinedBusy);
      for (const slice of togetherSlices) {
        if (slice.end <= params.nowMs) continue;
        const isNow = slice.start <= params.nowMs && params.nowMs < slice.end;
        const remainingMin = Math.round((slice.end - params.nowMs) / MS_PER_MINUTE);
        const totalMin = Math.round((slice.end - slice.start) / MS_PER_MINUTE);
        if (isNow ? remainingMin < 30 : totalMin < 60) continue;

        upcomingTogetherWindows.push({
          isNow,
          date: dateIso,
          startUtcMs: slice.start,
          endUtcMs: slice.end,
          startTimeLabel: formatUtcInHomeTimeHHMM(slice.start, tz),
          endTimeLabel: formatUtcInHomeTimeHHMM(slice.end, tz),
          durationMinutes: totalMin,
          startsInMs: isNow ? 0 : Math.max(0, slice.start - params.nowMs),
          remainingMs: isNow ? Math.max(0, slice.end - params.nowMs) : 0,
          isFullDayOff: bothOff,
        });
      }

      if (offset < 14) {
        const myFree = subtractIntervals(wakeStart, wakeEnd, myMerged);
        const partnerFree = subtractIntervals(wakeStart, wakeEnd, partnerMerged);
        const myBusyDay = subtractIntervals(wakeStart, wakeEnd, myFree);
        const partnerBusyDay = subtractIntervals(wakeStart, wakeEnd, partnerFree);

        // Only you are home: you are free AND partner is busy
        for (const sl of intersectIntervals(myFree, partnerBusyDay)) {
          if (sl.end <= params.nowMs) continue;
          const dur = Math.round((sl.end - sl.start) / MS_PER_MINUTE);
          if (dur < 60) continue;
          soloHomeWindows.push({
            date: dateIso,
            whoIsHome: 'you',
            otherReason: dominantBusyReason(sl.start, sl.end, partnerDetailed),
            startUtcMs: sl.start,
            endUtcMs: sl.end,
            startTimeLabel: formatUtcInHomeTimeHHMM(sl.start, tz),
            endTimeLabel: formatUtcInHomeTimeHHMM(sl.end, tz),
            durationMinutes: dur,
          });
        }

        // Only partner is home: partner is free AND you are busy
        for (const sl of intersectIntervals(partnerFree, myBusyDay)) {
          if (sl.end <= params.nowMs) continue;
          const dur = Math.round((sl.end - sl.start) / MS_PER_MINUTE);
          if (dur < 60) continue;
          soloHomeWindows.push({
            date: dateIso,
            whoIsHome: 'partner',
            otherReason: dominantBusyReason(sl.start, sl.end, myDetailed),
            startUtcMs: sl.start,
            endUtcMs: sl.end,
            startTimeLabel: formatUtcInHomeTimeHHMM(sl.start, tz),
            endTimeLabel: formatUtcInHomeTimeHHMM(sl.end, tz),
            durationMinutes: dur,
          });
        }
      }
    }
  }

  soloHomeWindows.sort((a, b) => a.startUtcMs - b.startUtcMs);

  // Days both off (next 90 days) + grouped runs
  const bothOffDates: string[] = [];
  const bothOffRuns: BothOffRun[] = [];
  let idx = 0;
  while (idx < 90) {
    if (!bothOffFlags[idx]) {
      idx++;
      continue;
    }
    const startIdx = idx;
    bothOffDates.push(dates[idx]);
    while (idx + 1 < 90 && bothOffFlags[idx + 1]) {
      idx++;
      bothOffDates.push(dates[idx]);
    }
    bothOffRuns.push({
      startDate: dates[startIdx],
      endDate: dates[idx],
      lengthDays: idx - startIdx + 1,
      startsInDays: startIdx,
    });
    idx++;
  }

  // Best holiday windows across all 12 months (365 days)
  // Step 1: Every consecutive stretch of >= 2 days where BOTH are already off (0 shifts to cover)
  const naturalHolidayRuns: HolidayWindow[] = [];
  let hIdx = 0;
  while (hIdx < YEAR_DAYS) {
    if (!bothOffFlags[hIdx]) {
      hIdx++;
      continue;
    }
    const startIdx = hIdx;
    while (hIdx + 1 < YEAR_DAYS && bothOffFlags[hIdx + 1]) {
      hIdx++;
    }
    const len = hIdx - startIdx + 1;
    if (len >= 2) {
      naturalHolidayRuns.push({
        startDate: dates[startIdx],
        endDate: dates[hIdx],
        lengthDays: len,
        startsInDays: startIdx,
        shiftsToCover: 0,
        monthLabel: formatMonthLabel(dates[startIdx]),
      });
    }
    hIdx++;
  }

  naturalHolidayRuns.sort(
    (a, b) => b.lengthDays - a.lengthDays || a.startsInDays - b.startsInDays
  );

  // Step 2: If fewer than 6 natural multi-day windows exist, also discover best 5-day windows
  // requiring only 1–2 person-days of leave/swap (non-overlapping with natural runs)
  const holidayWindows12Months: HolidayWindow[] = [...naturalHolidayRuns.slice(0, 8)];

  if (holidayWindows12Months.length < 5) {
    const lowLeaveCandidates: HolidayWindow[] = [];
    const targetSpan = 5;
    for (let s = 0; s <= YEAR_DAYS - targetSpan; s++) {
      let conflicts = 0;
      for (let k = 0; k < targetSpan; k++) {
        conflicts += conflictCountsPerDay[s + k];
      }
      if (conflicts > 0 && conflicts <= 2) {
        const startDate = dates[s];
        const endDate = dates[s + targetSpan - 1];
        const overlapsExisting = holidayWindows12Months.some(
          (w) => !(endDate < w.startDate || startDate > w.endDate)
        );
        const overlapsCandidate = lowLeaveCandidates.some(
          (w) => Math.abs(diffDays(w.startDate, startDate)) < targetSpan
        );
        if (!overlapsExisting && !overlapsCandidate) {
          lowLeaveCandidates.push({
            startDate,
            endDate,
            lengthDays: targetSpan,
            startsInDays: s,
            shiftsToCover: conflicts,
            monthLabel: formatMonthLabel(startDate),
          });
        }
      }
    }
    lowLeaveCandidates.sort(
      (a, b) => a.shiftsToCover - b.shiftsToCover || a.startsInDays - b.startsInDays
    );
    for (const c of lowLeaveCandidates) {
      if (holidayWindows12Months.length >= 6) break;
      holidayWindows12Months.push(c);
    }
  }

  return {
    homeTimeZone: tz,
    todayIso,
    nextTogetherWindow: upcomingTogetherWindows[0] ?? null,
    upcomingTogetherWindows,
    bothOffDates,
    bothOffRuns,
    soloHomeWindows,
    holidayWindows12Months,
  };
}

function clipBusyToCombinedDay(
  items: BusyInterval[],
  dayStartMs: number,
  dayEndMs: number,
  homeTz: string,
  primaryOnly: boolean
): CombinedLaneBlock[] {
  const daySpanMs = Math.max(MS_PER_MINUTE, dayEndMs - dayStartMs);
  const out: CombinedLaneBlock[] = [];

  for (const item of items) {
    const isPrimary = item.reason === 'work' || item.reason === 'trip_away';
    if (primaryOnly !== isPrimary) continue;
    if (item.end <= dayStartMs || item.start >= dayEndMs) continue;

    const clippedStart = Math.max(item.start, dayStartMs);
    const clippedEnd = Math.min(item.end, dayEndMs);
    if (clippedEnd <= clippedStart) continue;

    out.push({
      id: `${item.sourceId || item.label}_${dayStartMs}`,
      label: item.label,
      reason: item.reason,
      isAwayFromHome: Boolean(item.isAwayFromHome),
      leftPct: ((clippedStart - dayStartMs) / daySpanMs) * 100,
      widthPct: ((clippedEnd - clippedStart) / daySpanMs) * 100,
      continuesFromPrev: item.start < dayStartMs,
      continuesToNext: item.end > dayEndMs,
      startTimeLabel: formatUtcInHomeTimeHHMM(item.start, homeTz),
      endTimeLabel: formatUtcInHomeTimeHHMM(item.end, homeTz),
      startDateHome: getIsoDateInTimeZone(item.start, homeTz),
      endDateHome: getIsoDateInTimeZone(item.end - 1000, homeTz),
      startUtcMs: item.start,
      endUtcMs: item.end,
    });
  }

  return out.sort((a, b) => a.leftPct - b.leftPct);
}

/**
 * Builds the Combined Two-Lane Calendar (one colour-coded lane per person + soft-teal Together overlap)
 * displayed in the viewer's home time zone.
 */
export function buildCombinedCalendarDays(params: {
  startDateIso: string;
  dayCount: number;
  todayIso: string;
  homeTimeZone: string;
  mySchedule: PersonScheduleInput;
  partnerSchedule: PersonScheduleInput;
  mergedSharedEvents: Array<SharedEvent & { ownerLabel: string }>;
}): CombinedCalendarDay[] {
  const tz = params.homeTimeZone || DEFAULT_TIME_ZONE;
  const myDetailed = collectPersonBusyIntervals(
    params.mySchedule,
    params.startDateIso,
    params.dayCount
  );
  const partnerDetailed = collectPersonBusyIntervals(
    params.partnerSchedule,
    params.startDateIso,
    params.dayCount
  );

  const myMerged = mergeSimpleIntervals(myDetailed);
  const partnerMerged = mergeSimpleIntervals(partnerDetailed);
  const combinedBusy = mergeSimpleIntervals([...myMerged, ...partnerMerged]);

  // Index shared events across every covered home date (supports multi-day holidays/trips)
  const eventsByDate = new Map<string, Array<SharedEvent & { ownerLabel: string }>>();
  for (const ev of params.mergedSharedEvents) {
    const startMs = parseUtcOrLocalTimestamp(ev.startAt, tz);
    const startIso = Number.isNaN(startMs)
      ? ev.startAt.slice(0, 10)
      : getIsoDateInTimeZone(startMs, tz);
    const endMs = ev.endAt ? parseUtcOrLocalTimestamp(ev.endAt, tz) : Number.NaN;
    const endIso =
      !Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs
        ? getIsoDateInTimeZone(endMs - 1, tz)
        : startIso;
    let cursorIso = startIso;
    for (let d = 0; d < 60; d++) {
      const list = eventsByDate.get(cursorIso) ?? [];
      list.push(ev);
      eventsByDate.set(cursorIso, list);
      if (cursorIso >= endIso) break;
      cursorIso = addDays(cursorIso, 1);
    }
  }

  const days: CombinedCalendarDay[] = [];
  for (let i = 0; i < params.dayCount; i++) {
    const dateIso = addDays(params.startDateIso, i);
    const dayStartMs = resolveWallClockToUtcMs(dateIso, '00:00', tz, true);
    const dayEndMs = resolveWallClockToUtcMs(addDays(dateIso, 1), '00:00', tz, true);
    const daySpanMs = Math.max(MS_PER_MINUTE, dayEndMs - dayStartMs);

    const wakeStart = resolveWallClockToUtcMs(dateIso, '07:00', tz, true);
    const wakeEnd = resolveWallClockToUtcMs(dateIso, '23:00', tz, true);
    const daytimeEnd = resolveWallClockToUtcMs(dateIso, '22:00', tz, true);

    const myDayBusy = myMerged.filter((b) => b.end > wakeStart && b.start < daytimeEnd);
    const partnerDayBusy = partnerMerged.filter((b) => b.end > wakeStart && b.start < daytimeEnd);
    const bothOff = myDayBusy.length === 0 && partnerDayBusy.length === 0;

    const togetherSlices = subtractIntervals(wakeStart, wakeEnd, combinedBusy).filter(
      (sl) => sl.end - sl.start >= 60 * MS_PER_MINUTE
    );

    const togetherBands: CombinedFreeBand[] = togetherSlices.map((sl) => ({
      leftPct: ((sl.start - dayStartMs) / daySpanMs) * 100,
      widthPct: ((sl.end - sl.start) / daySpanMs) * 100,
      startTimeLabel: formatUtcInHomeTimeHHMM(sl.start, tz),
      endTimeLabel: formatUtcInHomeTimeHHMM(sl.end, tz),
      durationMinutes: Math.round((sl.end - sl.start) / MS_PER_MINUTE),
      kind: 'together',
    }));

    days.push({
      date: dateIso,
      isToday: dateIso === params.todayIso,
      bothOff,
      myPrimaryBlocks: clipBusyToCombinedDay(myDetailed, dayStartMs, dayEndMs, tz, true),
      myBufferBlocks: clipBusyToCombinedDay(myDetailed, dayStartMs, dayEndMs, tz, false),
      partnerPrimaryBlocks: clipBusyToCombinedDay(partnerDetailed, dayStartMs, dayEndMs, tz, true),
      partnerBufferBlocks: clipBusyToCombinedDay(partnerDetailed, dayStartMs, dayEndMs, tz, false),
      togetherBands,
      sharedEvents: eventsByDate.get(dateIso) ?? [],
    });
  }

  return days;
}

export interface SwapWindowSlice {
  startTimeLabel: string;
  endTimeLabel: string;
  durationMinutes: number;
}

export interface SwapImpactDayDiff {
  date: string;
  beforeMinutes: number;
  afterMinutes: number;
  deltaMinutes: number;
  beforeWindows: SwapWindowSlice[];
  afterWindows: SwapWindowSlice[];
  beforeBothOff: boolean;
  afterBothOff: boolean;
  becameBothOff: boolean;
  lostBothOff: boolean;
}

export interface SwapTogetherImpact {
  scannedDates: string[];
  beforeTotalMinutes: number;
  afterTotalMinutes: number;
  deltaMinutes: number;
  gainedBothOffDates: string[];
  lostBothOffDates: string[];
  dayDiffs: SwapImpactDayDiff[];
  affectedDays: SwapImpactDayDiff[];
  beforeNextTogether: TogetherWindow | null;
  afterNextTogether: TogetherWindow | null;
}

export interface CandidateSwapChange {
  date: string;
  /** The candidate override for this date, or `null` to preview clearing an existing override */
  override: DayOverride | null;
}

function computeNextTogetherWindowQuick(
  nowMs: number,
  homeTimeZone: string,
  mySchedule: PersonScheduleInput,
  partnerSchedule: PersonScheduleInput,
  lookaheadDays: number = 30
): TogetherWindow | null {
  const todayIso = getIsoDateInTimeZone(nowMs, homeTimeZone);
  const myMerged = mergeSimpleIntervals(
    collectPersonBusyIntervals(mySchedule, todayIso, lookaheadDays)
  );
  const partnerMerged = mergeSimpleIntervals(
    collectPersonBusyIntervals(partnerSchedule, todayIso, lookaheadDays)
  );
  const combinedBusy = mergeSimpleIntervals([...myMerged, ...partnerMerged]);

  for (let offset = 0; offset < lookaheadDays; offset++) {
    const dateIso = addDays(todayIso, offset);
    const wakeStart = resolveWallClockToUtcMs(dateIso, '07:00', homeTimeZone, true);
    const wakeEnd = resolveWallClockToUtcMs(dateIso, '23:00', homeTimeZone, true);
    const daytimeEnd = resolveWallClockToUtcMs(dateIso, '22:00', homeTimeZone, true);
    if (wakeEnd <= nowMs) continue;

    const myDayBusy = myMerged.filter((b) => b.end > wakeStart && b.start < daytimeEnd);
    const partnerDayBusy = partnerMerged.filter((b) => b.end > wakeStart && b.start < daytimeEnd);
    const bothOff = myDayBusy.length === 0 && partnerDayBusy.length === 0;

    const slices = subtractIntervals(wakeStart, wakeEnd, combinedBusy);
    for (const slice of slices) {
      if (slice.end <= nowMs) continue;
      const isNow = slice.start <= nowMs && nowMs < slice.end;
      const remainingMin = Math.round((slice.end - nowMs) / MS_PER_MINUTE);
      const totalMin = Math.round((slice.end - slice.start) / MS_PER_MINUTE);
      if (isNow ? remainingMin < 30 : totalMin < 60) continue;

      return {
        isNow,
        date: dateIso,
        startUtcMs: slice.start,
        endUtcMs: slice.end,
        startTimeLabel: formatUtcInHomeTimeHHMM(slice.start, homeTimeZone),
        endTimeLabel: formatUtcInHomeTimeHHMM(slice.end, homeTimeZone),
        durationMinutes: totalMin,
        startsInMs: isNow ? 0 : Math.max(0, slice.start - nowMs),
        remainingMs: isNow ? Math.max(0, slice.end - nowMs) : 0,
        isFullDayOff: bothOff,
      };
    }
  }
  return null;
}

/**
 * Pure in-memory preview of how one or two proposed shift swaps change mutual free time
 * together (including travel buffers, overnight spillover, and post-night recovery sleep
 * on the following day). Never mutates or writes any Firestore data.
 */
export function computeSwapTogetherImpact(params: {
  nowMs: number;
  homeTimeZone: string;
  mySchedule: PersonScheduleInput;
  partnerSchedule: PersonScheduleInput;
  changes: CandidateSwapChange[];
}): SwapTogetherImpact {
  const tz = params.homeTimeZone || DEFAULT_TIME_ZONE;
  const validChanges = params.changes.filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c.date));
  if (validChanges.length === 0) {
    return {
      scannedDates: [],
      beforeTotalMinutes: 0,
      afterTotalMinutes: 0,
      deltaMinutes: 0,
      gainedBothOffDates: [],
      lostBothOffDates: [],
      dayDiffs: [],
      affectedDays: [],
      beforeNextTogether: null,
      afterNextTogether: null,
    };
  }

  const sortedDates = validChanges.map((c) => c.date).sort();
  const minDate = sortedDates[0];
  const maxDate = sortedDates[sortedDates.length - 1];

  // Scan from (minDate - 1) through (maxDate + 2) so overnight shifts and next-morning
  // post-night sleep recovery changes are fully captured.
  const scanStart = addDays(minDate, -1);
  const scanEnd = addDays(maxDate, 2);
  const spanDays = Math.min(45, diffDays(scanStart, scanEnd) + 1);

  const changeByDate = new Map<string, DayOverride | null>();
  for (const ch of validChanges) {
    changeByDate.set(ch.date, ch.override);
  }

  const nextOverrides: DayOverride[] = (params.mySchedule.dayOverrides ?? []).filter(
    (ov) => !changeByDate.has(ov.date)
  );
  for (const ch of validChanges) {
    if (ch.override) {
      nextOverrides.push(ch.override);
    }
  }

  const afterMySchedule: PersonScheduleInput = {
    ...params.mySchedule,
    dayOverrides: nextOverrides,
  };

  const partnerMerged = mergeSimpleIntervals(
    collectPersonBusyIntervals(params.partnerSchedule, scanStart, spanDays)
  );
  const myBeforeMerged = mergeSimpleIntervals(
    collectPersonBusyIntervals(params.mySchedule, scanStart, spanDays)
  );
  const myAfterMerged = mergeSimpleIntervals(
    collectPersonBusyIntervals(afterMySchedule, scanStart, spanDays)
  );

  const combinedBefore = mergeSimpleIntervals([...myBeforeMerged, ...partnerMerged]);
  const combinedAfter = mergeSimpleIntervals([...myAfterMerged, ...partnerMerged]);

  const scannedDates: string[] = [];
  const dayDiffs: SwapImpactDayDiff[] = [];
  const gainedBothOffDates: string[] = [];
  const lostBothOffDates: string[] = [];

  let beforeTotalMinutes = 0;
  let afterTotalMinutes = 0;

  for (let i = 0; i < spanDays; i++) {
    const dateIso = addDays(scanStart, i);
    scannedDates.push(dateIso);

    const wakeStart = resolveWallClockToUtcMs(dateIso, '07:00', tz, true);
    const wakeEnd = resolveWallClockToUtcMs(dateIso, '23:00', tz, true);
    const daytimeEnd = resolveWallClockToUtcMs(dateIso, '22:00', tz, true);

    const partnerDayBusy = partnerMerged.filter((b) => b.end > wakeStart && b.start < daytimeEnd);
    const myBeforeDayBusy = myBeforeMerged.filter((b) => b.end > wakeStart && b.start < daytimeEnd);
    const myAfterDayBusy = myAfterMerged.filter((b) => b.end > wakeStart && b.start < daytimeEnd);

    const beforeBothOff = myBeforeDayBusy.length === 0 && partnerDayBusy.length === 0;
    const afterBothOff = myAfterDayBusy.length === 0 && partnerDayBusy.length === 0;
    const becameBothOff = !beforeBothOff && afterBothOff;
    const lostBothOff = beforeBothOff && !afterBothOff;

    if (becameBothOff) gainedBothOffDates.push(dateIso);
    if (lostBothOff) lostBothOffDates.push(dateIso);

    const toSlices = (busy: Array<{ start: number; end: number }>): SwapWindowSlice[] =>
      subtractIntervals(wakeStart, wakeEnd, busy)
        .map((sl) => ({
          startTimeLabel: formatUtcInHomeTimeHHMM(sl.start, tz),
          endTimeLabel: formatUtcInHomeTimeHHMM(sl.end, tz),
          durationMinutes: Math.round((sl.end - sl.start) / MS_PER_MINUTE),
        }))
        .filter((sl) => sl.durationMinutes >= 30);

    const beforeWindows = toSlices(combinedBefore);
    const afterWindows = toSlices(combinedAfter);

    const beforeMinutes = beforeWindows.reduce((sum, w) => sum + w.durationMinutes, 0);
    const afterMinutes = afterWindows.reduce((sum, w) => sum + w.durationMinutes, 0);
    const deltaMinutes = afterMinutes - beforeMinutes;

    beforeTotalMinutes += beforeMinutes;
    afterTotalMinutes += afterMinutes;

    dayDiffs.push({
      date: dateIso,
      beforeMinutes,
      afterMinutes,
      deltaMinutes,
      beforeWindows,
      afterWindows,
      beforeBothOff,
      afterBothOff,
      becameBothOff,
      lostBothOff,
    });
  }

  const affectedDays = dayDiffs.filter(
    (d) =>
      d.deltaMinutes !== 0 ||
      d.becameBothOff ||
      d.lostBothOff ||
      changeByDate.has(d.date)
  );

  const beforeNextTogether = computeNextTogetherWindowQuick(
    params.nowMs,
    tz,
    params.mySchedule,
    params.partnerSchedule,
    30
  );
  const afterNextTogether = computeNextTogetherWindowQuick(
    params.nowMs,
    tz,
    afterMySchedule,
    params.partnerSchedule,
    30
  );

  return {
    scannedDates,
    beforeTotalMinutes,
    afterTotalMinutes,
    deltaMinutes: afterTotalMinutes - beforeTotalMinutes,
    gainedBothOffDates,
    lostBothOffDates,
    dayDiffs,
    affectedDays,
    beforeNextTogether,
    afterNextTogether,
  };
}

