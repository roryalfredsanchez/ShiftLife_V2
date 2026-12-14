import type {
  AvailabilityBuffers,
  DayOverride,
  ManualShift,
  PartnerShift,
  RotaConfig,
  RotaPattern,
  ShiftColor,
  ShiftType,
} from '../types';
import {
  addDays,
  DEFAULT_TIME_ZONE,
  generateRotaRange,
  getCalendarDateDstTransition,
  getIsoDateInTimeZone,
  resolveWallClockToUtcMs,
} from './rotaEngine';
import {
  collectPersonBusyIntervals,
  DEFAULT_AVAILABILITY_BUFFERS,
} from './togetherEngine';

export interface TimelineBlock {
  id: string;
  label: string;
  code: string;
  color: ShiftColor;
  startTime: string;
  endTime: string;
  startDate: string;
  endDate: string;
  crossesMidnight: boolean;
  /** Percentage offset from 00:00 (0..100) */
  leftPct: number;
  /** Percentage width across the 24h day span (0..100) */
  widthPct: number;
  /** True when the shift started on the previous calendar date (flush left at 00:00) */
  continuesFromPrev: boolean;
  /** True when the shift continues past 24:00 into the next calendar date (flush right at 24:00) */
  continuesToNext: boolean;
  /** True if this block is the user's current active shift or next upcoming shift */
  isHighlightShift: boolean;
  startUtcMs: number;
  endUtcMs: number;
  paidMinutes: number;
  unpaidBreakMinutes: number;
  dstDeltaMinutes: number;
}

export interface TimelineFreeBand {
  startUtcMs: number;
  endUtcMs: number;
  leftPct: number;
  widthPct: number;
  startLabel: string;
  endLabel: string;
  durationMinutes: number;
  isFullDayOff: boolean;
}

export interface TimelineDayRow {
  date: string;
  isToday: boolean;
  isOff: boolean;
  isLeave: boolean;
  leaveLabel: string | null;
  hasClashes: boolean;
  hasDstChange: boolean;
  /** 0..100 position of current time on Today's row, otherwise null */
  nowPct: number | null;
  myBlocks: TimelineBlock[];
  partnerBlocks: TimelineBlock[];
  mutualFreeBands: TimelineFreeBand[];
}

export interface DaysOffRunSummary {
  startDate: string;
  endDate: string;
  lengthDays: number;
  startsInDays: number;
  isCurrent: boolean;
}

interface RawSpan {
  id: string;
  label: string;
  code: string;
  color: ShiftColor;
  startTime: string;
  endTime: string;
  startDate: string;
  endDate: string;
  crossesMidnight: boolean;
  startUtcMs: number;
  endUtcMs: number;
  paidMinutes: number;
  unpaidBreakMinutes: number;
  dstDeltaMinutes: number;
}

const MS_PER_MINUTE = 60_000;

function formatUtcInTzHHMM(utcMs: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(utcMs));
  const h = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const m = parts.find((p) => p.type === 'minute')?.value ?? '00';
  return `${h === '24' ? '00' : h}:${m}`;
}

function parsePartnerShiftUtc(isoStr: string, fallbackTz: string): number {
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

function collectSpansForSchedule(
  nowMs: number,
  rotaConfig: RotaConfig | null,
  shiftTypes: ShiftType[],
  dayOverrides: DayOverride[],
  manualShifts: ManualShift[],
  partnerShifts: PartnerShift[],
  rotaPatterns: RotaPattern[] = [],
  fallbackScheduleTz?: string,
  displayTimeZone?: string
): RawSpan[] {
  const scheduleTz =
    rotaConfig?.timeZone ||
    rotaPatterns[0]?.timeZone ||
    fallbackScheduleTz ||
    DEFAULT_TIME_ZONE;
  const labelTz = displayTimeZone || scheduleTz;
  const scheduleToday = getIsoDateInTimeZone(nowMs, scheduleTz);
  // Generate -2 to +9 days in the schedule's own timezone so overnight spillover & cross-TZ shifts are captured
  const startDate = addDays(scheduleToday, -2);
  const days = generateRotaRange(
    startDate,
    12,
    rotaConfig,
    shiftTypes,
    dayOverrides,
    manualShifts,
    rotaPatterns,
    scheduleTz
  );

  const spans: RawSpan[] = [];
  for (const d of days) {
    for (const sh of d.shifts) {
      const dispStartDate = getIsoDateInTimeZone(sh.startUtcMs, labelTz);
      const dispEndDate = getIsoDateInTimeZone(sh.endUtcMs, labelTz);
      spans.push({
        id: sh.id,
        label: sh.label,
        code: sh.code,
        color: sh.color,
        startTime: formatUtcInTzHHMM(sh.startUtcMs, labelTz),
        endTime: formatUtcInTzHHMM(sh.endUtcMs, labelTz),
        startDate: dispStartDate,
        endDate: dispEndDate,
        crossesMidnight: dispEndDate !== dispStartDate,
        startUtcMs: sh.startUtcMs,
        endUtcMs: sh.endUtcMs,
        paidMinutes: sh.paidMinutes,
        unpaidBreakMinutes: sh.unpaidBreakMinutes,
        dstDeltaMinutes: sh.dstDeltaMinutes,
      });
    }
  }

  for (const ps of partnerShifts) {
    if (ps.shiftCategory === 'off') continue;
    const s = parsePartnerShiftUtc(ps.startAt, scheduleTz);
    const e = parsePartnerShiftUtc(ps.endAt, scheduleTz);
    if (!Number.isNaN(s) && !Number.isNaN(e) && e > s) {
      const startDate = getIsoDateInTimeZone(s, labelTz);
      const endDate = getIsoDateInTimeZone(e, labelTz);
      const gross = Math.round((e - s) / MS_PER_MINUTE);
      spans.push({
        id: `ps_${ps.id}`,
        label: ps.title,
        code: ps.title.slice(0, 3),
        color: ps.shiftCategory === 'night' ? 'indigo' : 'sky',
        startTime: formatUtcInTzHHMM(s, labelTz),
        endTime: formatUtcInTzHHMM(e, labelTz),
        startDate,
        endDate,
        crossesMidnight: endDate !== startDate,
        startUtcMs: s,
        endUtcMs: e,
        paidMinutes: gross,
        unpaidBreakMinutes: 0,
        dstDeltaMinutes: 0,
      });
    }
  }

  return spans;
}

function clipSpansToDay(
  spans: RawSpan[],
  dayStartMs: number,
  dayEndMs: number,
  highlightShiftKey: string | null
): TimelineBlock[] {
  const daySpanMs = Math.max(MS_PER_MINUTE, dayEndMs - dayStartMs);
  const blocks: TimelineBlock[] = [];

  for (const sp of spans) {
    if (sp.endUtcMs <= dayStartMs || sp.startUtcMs >= dayEndMs) continue;
    const clippedStart = Math.max(sp.startUtcMs, dayStartMs);
    const clippedEnd = Math.min(sp.endUtcMs, dayEndMs);
    if (clippedEnd <= clippedStart) continue;

    const leftPct = ((clippedStart - dayStartMs) / daySpanMs) * 100;
    const widthPct = ((clippedEnd - clippedStart) / daySpanMs) * 100;
    const spanKey = `${sp.startDate}_${sp.startUtcMs}_${sp.endUtcMs}`;

    blocks.push({
      id: `${sp.id}_${dayStartMs}`,
      label: sp.label,
      code: sp.code,
      color: sp.color,
      startTime: sp.startTime,
      endTime: sp.endTime,
      startDate: sp.startDate,
      endDate: sp.endDate,
      crossesMidnight: sp.crossesMidnight,
      leftPct,
      widthPct,
      continuesFromPrev: sp.startUtcMs < dayStartMs,
      continuesToNext: sp.endUtcMs > dayEndMs,
      isHighlightShift: highlightShiftKey !== null && spanKey === highlightShiftKey,
      startUtcMs: sp.startUtcMs,
      endUtcMs: sp.endUtcMs,
      paidMinutes: sp.paidMinutes,
      unpaidBreakMinutes: sp.unpaidBreakMinutes,
      dstDeltaMinutes: sp.dstDeltaMinutes,
    });
  }

  return blocks.sort((a, b) => a.leftPct - b.leftPct);
}

function mergeBusyIntervals(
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

/**
 * Builds the 7-day real-time timeline rows (00:00–24:00 in the user's local timezone),
 * splitting overnight shifts cleanly across midnight boundaries and computing mutual
 * daytime free bands (07:00–22:00) when a partner is linked.
 */
export function buildSevenDayTimeline(params: {
  nowMs: number;
  timeZone: string;
  myRotaConfig: RotaConfig | null;
  myRotaPatterns?: RotaPattern[];
  myShiftTypes: ShiftType[];
  myDayOverrides: DayOverride[];
  myManualShifts: ManualShift[];
  myPartnerShifts: PartnerShift[];
  highlightShift: { date: string; startUtcMs: number; endUtcMs: number } | null;
  hasPartner: boolean;
  partnerTimeZone?: string;
  partnerRotaConfig: RotaConfig | null;
  partnerRotaPatterns?: RotaPattern[];
  partnerShiftTypes: ShiftType[];
  partnerManualShifts: ManualShift[];
  partnerShifts: PartnerShift[];
  myBuffers?: AvailabilityBuffers;
  partnerBuffers?: AvailabilityBuffers;
}): TimelineDayRow[] {
  const tz = params.timeZone || DEFAULT_TIME_ZONE;
  const partnerTz =
    params.partnerTimeZone ||
    params.partnerRotaConfig?.timeZone ||
    params.partnerRotaPatterns?.[0]?.timeZone ||
    tz;
  const todayIso = getIsoDateInTimeZone(params.nowMs, tz);
  const myPatterns = params.myRotaPatterns ?? [];
  const partnerPatterns = params.partnerRotaPatterns ?? [];

  const myDays = generateRotaRange(
    todayIso,
    7,
    params.myRotaConfig,
    params.myShiftTypes,
    params.myDayOverrides,
    params.myManualShifts,
    myPatterns,
    tz
  );

  const mySpans = collectSpansForSchedule(
    params.nowMs,
    params.myRotaConfig,
    params.myShiftTypes,
    params.myDayOverrides,
    params.myManualShifts,
    params.myPartnerShifts,
    myPatterns,
    tz,
    tz
  );

  const partnerSpans = params.hasPartner
    ? collectSpansForSchedule(
        params.nowMs,
        params.partnerRotaConfig,
        params.partnerShiftTypes,
        [],
        params.partnerManualShifts,
        params.partnerShifts,
        partnerPatterns,
        partnerTz,
        tz
      )
    : [];

  const highlightKey = params.highlightShift
    ? `${params.highlightShift.date}_${params.highlightShift.startUtcMs}_${params.highlightShift.endUtcMs}`
    : null;

  const combinedBusy = params.hasPartner
    ? params.myBuffers || params.partnerBuffers
      ? mergeBusyIntervals([
          ...collectPersonBusyIntervals(
            {
              rotaConfig: params.myRotaConfig,
              rotaPatterns: myPatterns,
              shiftTypes: params.myShiftTypes,
              dayOverrides: params.myDayOverrides,
              manualShifts: params.myManualShifts,
              partnerShifts: params.myPartnerShifts,
              buffers: params.myBuffers ?? DEFAULT_AVAILABILITY_BUFFERS,
              homeTimeZone: tz,
            },
            todayIso,
            7
          ),
          ...collectPersonBusyIntervals(
            {
              rotaConfig: params.partnerRotaConfig,
              rotaPatterns: partnerPatterns,
              shiftTypes: params.partnerShiftTypes,
              manualShifts: params.partnerManualShifts,
              partnerShifts: params.partnerShifts,
              buffers: params.partnerBuffers ?? DEFAULT_AVAILABILITY_BUFFERS,
              homeTimeZone: partnerTz,
            },
            todayIso,
            7
          ),
        ])
      : mergeBusyIntervals([
          ...mySpans.map((s) => ({ start: s.startUtcMs, end: s.endUtcMs })),
          ...partnerSpans.map((s) => ({ start: s.startUtcMs, end: s.endUtcMs })),
        ])
    : [];

  return myDays.map((day, idx) => {
    const dayStartMs = resolveWallClockToUtcMs(day.date, '00:00', tz, true);
    const dayEndMs = resolveWallClockToUtcMs(addDays(day.date, 1), '00:00', tz, true);
    const daySpanMs = Math.max(MS_PER_MINUTE, dayEndMs - dayStartMs);

    const myBlocks = clipSpansToDay(mySpans, dayStartMs, dayEndMs, highlightKey);
    const partnerBlocks = params.hasPartner
      ? clipSpansToDay(partnerSpans, dayStartMs, dayEndMs, null)
      : [];

    const mutualFreeBands: TimelineFreeBand[] = [];
    if (params.hasPartner) {
      const wakeStart = resolveWallClockToUtcMs(day.date, '07:00', tz, true);
      const wakeEnd = resolveWallClockToUtcMs(day.date, '22:00', tz, true);
      const dayBusy = combinedBusy
        .filter((b) => b.end > wakeStart && b.start < wakeEnd)
        .map((b) => ({
          start: Math.max(b.start, wakeStart),
          end: Math.min(b.end, wakeEnd),
        }));

      const isFullDayOff = dayBusy.length === 0;
      let cursor = wakeStart;
      const slices: Array<{ start: number; end: number }> = [];
      for (const b of dayBusy) {
        if (b.start > cursor) slices.push({ start: cursor, end: b.start });
        cursor = Math.max(cursor, b.end);
      }
      if (cursor < wakeEnd) slices.push({ start: cursor, end: wakeEnd });

      for (const sl of slices) {
        const durationMinutes = Math.round((sl.end - sl.start) / MS_PER_MINUTE);
        if (durationMinutes < 60) continue;
        mutualFreeBands.push({
          startUtcMs: sl.start,
          endUtcMs: sl.end,
          leftPct: ((sl.start - dayStartMs) / daySpanMs) * 100,
          widthPct: ((sl.end - sl.start) / daySpanMs) * 100,
          startLabel: formatUtcInTzHHMM(sl.start, tz),
          endLabel: formatUtcInTzHHMM(sl.end, tz),
          durationMinutes,
          isFullDayOff,
        });
      }
    }

    const isToday = idx === 0;
    const nowPct =
      isToday && params.nowMs >= dayStartMs && params.nowMs <= dayEndMs
        ? ((params.nowMs - dayStartMs) / daySpanMs) * 100
        : null;

    const dst = getCalendarDateDstTransition(day.date, tz);

    return {
      date: day.date,
      isToday,
      isOff: day.isOff && myBlocks.length === 0,
      isLeave: day.isLeave,
      leaveLabel: day.isLeave ? day.label : null,
      hasClashes: day.hasClashes,
      hasDstChange: day.dstDeltaMinutes !== 0 || dst !== 'none',
      nowPct,
      myBlocks,
      partnerBlocks,
      mutualFreeBands,
    };
  });
}

/**
 * Finds the next `maxRuns` consecutive runs of days off within the next `lookaheadDays` days.
 */
export function findUpcomingDaysOffRuns(
  nowMs: number,
  rotaConfig: RotaConfig | null,
  shiftTypes: ShiftType[],
  dayOverrides: DayOverride[],
  manualShifts: ManualShift[],
  maxRuns: number = 3,
  lookaheadDays: number = 60,
  rotaPatterns: RotaPattern[] = [],
  partnerShifts: PartnerShift[] = [],
  fallbackTimeZone?: string
): DaysOffRunSummary[] {
  const tz =
    rotaConfig?.timeZone || rotaPatterns[0]?.timeZone || fallbackTimeZone || DEFAULT_TIME_ZONE;
  const todayIso = getIsoDateInTimeZone(nowMs, tz);
  const days = generateRotaRange(
    todayIso,
    lookaheadDays,
    rotaConfig,
    shiftTypes,
    dayOverrides,
    manualShifts,
    rotaPatterns,
    tz
  );

  // Mark calendar dates occupied by imported/crew partnerShifts (including multi-day trips)
  const partnerBusyDates = new Set<string>();
  for (const ps of partnerShifts) {
    if (ps.shiftCategory === 'off') continue;
    const s = parsePartnerShiftUtc(ps.startAt, tz);
    const e = parsePartnerShiftUtc(ps.endAt, tz);
    if (Number.isNaN(s) || Number.isNaN(e) || e <= s) continue;
    const startIso = getIsoDateInTimeZone(s, tz);
    partnerBusyDates.add(startIso);
    if (ps.kind === 'trip' || ps.isAwayFromHome || ps.shiftCategory === 'travel') {
      const endIso = getIsoDateInTimeZone(e - 60_000, tz);
      let cursor = startIso;
      let guard = 0;
      while (cursor < endIso && guard < 62) {
        cursor = addDays(cursor, 1);
        partnerBusyDates.add(cursor);
        guard++;
      }
    }
  }

  const isDayOff = (idx: number) => days[idx].isOff && !partnerBusyDates.has(days[idx].date);

  const runs: DaysOffRunSummary[] = [];
  let i = 0;

  while (i < days.length && runs.length < maxRuns) {
    if (!isDayOff(i)) {
      i++;
      continue;
    }
    const startIdx = i;
    while (i + 1 < days.length && isDayOff(i + 1)) {
      i++;
    }
    const endIdx = i;
    runs.push({
      startDate: days[startIdx].date,
      endDate: days[endIdx].date,
      lengthDays: endIdx - startIdx + 1,
      startsInDays: startIdx,
      isCurrent: startIdx === 0,
    });
    i++;
  }

  return runs;
}
