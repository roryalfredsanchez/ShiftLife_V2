import type {
  DashboardSummary,
  DayOverride,
  DaysOffRun,
  DstTransitionType,
  LiveShiftStatus,
  ManualShift,
  PartnerShift,
  ResolvedRotaDay,
  ResolvedShiftInstance,
  RotaConfig,
  RotaPattern,
  ShiftClash,
  ShiftColor,
  ShiftType,
  TogetherWindow,
} from '../types';

export const DEFAULT_TIME_ZONE = 'Europe/London';
const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

// Cached Intl.DateTimeFormat instances per timezone for fast 12+ month generation
const dtfCache = new Map<string, Intl.DateTimeFormat>();

function getPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = dtfCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    dtfCache.set(timeZone, fmt);
  }
  return fmt;
}

interface WallClockParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function getWallClockPartsInTimeZone(
  utcMs: number,
  timeZone: string = DEFAULT_TIME_ZONE
): WallClockParts {
  const parts = getPartsFormatter(timeZone).formatToParts(new Date(utcMs));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const p of parts) {
    switch (p.type) {
      case 'year':
        year = Number(p.value);
        break;
      case 'month':
        month = Number(p.value);
        break;
      case 'day':
        day = Number(p.value);
        break;
      case 'hour':
        hour = Number(p.value) % 24;
        break;
      case 'minute':
        minute = Number(p.value);
        break;
      case 'second':
        second = Number(p.value);
        break;
    }
  }
  return { year, month, day, hour, minute, second };
}

/**
 * Returns timezone offset in minutes east of UTC at a given UTC instant.
 * Example for Europe/London: 0 in winter (GMT), +60 in summer (BST).
 */
export function getTimeZoneOffsetMinutes(
  utcMs: number,
  timeZone: string = DEFAULT_TIME_ZONE
): number {
  const p = getWallClockPartsInTimeZone(utcMs, timeZone);
  const asUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtcMs - utcMs) / MS_PER_MINUTE);
}

/**
 * Returns YYYY-MM-DD for a UTC instant in the target IANA timezone.
 */
export function getIsoDateInTimeZone(
  utcMs: number,
  timeZone: string = DEFAULT_TIME_ZONE
): string {
  const p = getWallClockPartsInTimeZone(utcMs, timeZone);
  const y = String(p.year).padStart(4, '0');
  const m = String(p.month).padStart(2, '0');
  const d = String(p.day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseIsoDate(iso: string): { year: number; month: number; day: number } {
  const [y, m, d] = iso.split('-').map(Number);
  return { year: y, month: m, day: d };
}

export function parseTimeHHMM(time: string): { hour: number; minute: number } | null {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const [h, m] = time.split(':').map(Number);
  return { hour: h, minute: m };
}

/**
 * Pure UTC integer day index so calendar arithmetic NEVER drifts across DST transitions.
 */
export function isoDateToDayNumber(iso: string): number {
  const { year, month, day } = parseIsoDate(iso);
  return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

export function dayNumberToIsoDate(dayNum: number): string {
  const dt = new Date(dayNum * MS_PER_DAY);
  const y = String(dt.getUTCFullYear()).padStart(4, '0');
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(iso: string, deltaDays: number): string {
  return dayNumberToIsoDate(isoDateToDayNumber(iso) + deltaDays);
}

export function diffDays(fromIso: string, toIso: string): number {
  return isoDateToDayNumber(toIso) - isoDateToDayNumber(fromIso);
}

/**
 * Converts a wall-clock date + time (YYYY-MM-DD + HH:MM) in a specific IANA timezone
 * (default: Europe/London) to an exact UTC epoch timestamp in milliseconds.
 */
export function resolveWallClockToUtcMs(
  dateIso: string,
  timeHHMM: string,
  timeZone: string = DEFAULT_TIME_ZONE,
  preferEarlier: boolean = true
): number {
  const { year, month, day } = parseIsoDate(dateIso);
  const parsedTime = parseTimeHHMM(timeHHMM);
  if (!parsedTime) {
    throw new Error(`Invalid HH:MM time: "${timeHHMM}"`);
  }
  const { hour, minute } = parsedTime;
  const naiveUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);

  // Two-step approximation ensures probes straddle the target local instant in ALL IANA
  // time zones from UTC-12 to UTC+14 (including Pacific/Auckland UTC+13 and Kiritimati UTC+14).
  const initialOffset = getTimeZoneOffsetMinutes(naiveUtcMs, timeZone);
  const approxUtcMs = naiveUtcMs - initialOffset * MS_PER_MINUTE;

  const offsetBefore = getTimeZoneOffsetMinutes(approxUtcMs - 12 * 60 * MS_PER_MINUTE, timeZone);
  const offsetAfter = getTimeZoneOffsetMinutes(approxUtcMs + 12 * 60 * MS_PER_MINUTE, timeZone);

  const candidateA = naiveUtcMs - offsetBefore * MS_PER_MINUTE;
  const candidateB = naiveUtcMs - offsetAfter * MS_PER_MINUTE;

  const matchesTarget = (utcMs: number): boolean => {
    const p = getWallClockPartsInTimeZone(utcMs, timeZone);
    return (
      p.year === year &&
      p.month === month &&
      p.day === day &&
      p.hour === hour &&
      p.minute === minute
    );
  };

  const aMatches = matchesTarget(candidateA);
  const bMatches = candidateB !== candidateA && matchesTarget(candidateB);

  if (aMatches && bMatches) {
    return preferEarlier
      ? Math.min(candidateA, candidateB)
      : Math.max(candidateA, candidateB);
  }
  if (aMatches) return candidateA;
  if (bMatches) return candidateB;

  // Non-existent wall-clock time during a spring-forward gap: advance by the DST jump.
  return candidateA;
}

/**
 * Checks whether a calendar date in the given timezone experiences a clock change.
 * Compares the offset at 23:59 of the previous local date against 23:59 of dateIso so
 * all time zones (including UTC+10/+11/+13 and midnight-transition zones) resolve accurately.
 */
export function getCalendarDateDstTransition(
  dateIso: string,
  timeZone: string = DEFAULT_TIME_ZONE
): DstTransitionType {
  const prevEndUtc = resolveWallClockToUtcMs(addDays(dateIso, -1), '23:59', timeZone, false);
  const currEndUtc = resolveWallClockToUtcMs(dateIso, '23:59', timeZone, false);
  const offsetStart = getTimeZoneOffsetMinutes(prevEndUtc, timeZone);
  const offsetEnd = getTimeZoneOffsetMinutes(currEndUtc, timeZone);
  if (offsetEnd > offsetStart) return 'spring_forward';
  if (offsetEnd < offsetStart) return 'autumn_fall_back';
  return 'none';
}

/**
 * Computes naive wall-clock duration in minutes (ignoring DST) and whether end crosses midnight.
 */
export function computeWallClockShiftMetrics(
  startTime: string,
  endTime: string
): { crossesMidnight: boolean; naiveMinutes: number } {
  const s = parseTimeHHMM(startTime);
  const e = parseTimeHHMM(endTime);
  if (!s || !e) return { crossesMidnight: false, naiveMinutes: 0 };
  const sMin = s.hour * 60 + s.minute;
  const eMin = e.hour * 60 + e.minute;
  const crossesMidnight = eMin <= sMin;
  const naiveMinutes = crossesMidnight ? 24 * 60 - sMin + eMin : eMin - sMin;
  return { crossesMidnight, naiveMinutes };
}

/**
 * Computes exact UTC start/end timestamps, actual elapsed minutes, paid minutes, and
 * DST delta for a working shift on `dateIso` in `timeZone`.
 */
export function computeShiftInterval(
  dateIso: string,
  startTime: string,
  endTime: string,
  unpaidBreakMinutes: number,
  timeZone: string = DEFAULT_TIME_ZONE
): {
  endDate: string;
  crossesMidnight: boolean;
  startUtcMs: number;
  endUtcMs: number;
  grossMinutes: number;
  unpaidBreakMinutes: number;
  paidMinutes: number;
  dstTransition: DstTransitionType;
  dstDeltaMinutes: number;
} {
  const { crossesMidnight, naiveMinutes } = computeWallClockShiftMetrics(startTime, endTime);
  const endDate = crossesMidnight ? addDays(dateIso, 1) : dateIso;

  const startUtcMs = resolveWallClockToUtcMs(dateIso, startTime, timeZone, true);
  let endUtcMs = resolveWallClockToUtcMs(endDate, endTime, timeZone, true);
  if (endUtcMs <= startUtcMs) {
    endUtcMs = resolveWallClockToUtcMs(endDate, endTime, timeZone, false);
  }

  const grossMinutes = Math.max(0, Math.round((endUtcMs - startUtcMs) / MS_PER_MINUTE));
  const safeBreak = Math.max(0, Math.min(unpaidBreakMinutes, grossMinutes));
  const paidMinutes = Math.max(0, grossMinutes - safeBreak);

  const dstDeltaMinutes = grossMinutes - naiveMinutes;
  let dstTransition: DstTransitionType = 'none';
  if (dstDeltaMinutes < -15) dstTransition = 'spring_forward';
  else if (dstDeltaMinutes > 15) dstTransition = 'autumn_fall_back';

  return {
    endDate,
    crossesMidnight,
    startUtcMs,
    endUtcMs,
    grossMinutes,
    unpaidBreakMinutes: safeBreak,
    paidMinutes,
    dstTransition,
    dstDeltaMinutes,
  };
}

export function indexShiftTypes(shiftTypes: ShiftType[]): Record<string, ShiftType> {
  const map: Record<string, ShiftType> = {};
  for (const st of shiftTypes) {
    map[st.id] = st;
  }
  return map;
}

export function indexOverrides(overrides: DayOverride[]): Record<string, DayOverride> {
  const map: Record<string, DayOverride> = {};
  for (const ov of overrides) {
    map[ov.date] = ov;
  }
  return map;
}

export function indexManualShiftsByDate(
  manualShifts: ManualShift[]
): Record<string, ManualShift[]> {
  const map: Record<string, ManualShift[]> = {};
  for (const ms of manualShifts) {
    if (!map[ms.date]) map[ms.date] = [];
    map[ms.date].push(ms);
  }
  return map;
}

export function buildManualShiftInstance(
  ms: ManualShift,
  timeZone: string = DEFAULT_TIME_ZONE
): ResolvedShiftInstance | null {
  if (!parseTimeHHMM(ms.startTime) || !parseTimeHHMM(ms.endTime)) return null;
  const interval = computeShiftInterval(
    ms.date,
    ms.startTime,
    ms.endTime,
    ms.unpaidBreakMinutes,
    timeZone
  );
  return {
    id: `manual_${ms.id}`,
    source: 'manual',
    manualShiftId: ms.id,
    shiftTypeId: null,
    date: ms.date,
    label: ms.title,
    code: ms.code,
    color: ms.color,
    startTime: ms.startTime,
    endTime: ms.endTime,
    endDate: interval.endDate,
    crossesMidnight: interval.crossesMidnight,
    startUtcMs: interval.startUtcMs,
    endUtcMs: interval.endUtcMs,
    grossMinutes: interval.grossMinutes,
    unpaidBreakMinutes: interval.unpaidBreakMinutes,
    paidMinutes: interval.paidMinutes,
    dstTransition: interval.dstTransition,
    dstDeltaMinutes: interval.dstDeltaMinutes,
    isOvertime: false,
    overrideType: null,
    timeZone,
  };
}

interface RawDayResolution {
  cycleIndex: number | null;
  baseShiftLabel: string | null;
  patternLabel: string;
  patternCode: string;
  patternColor: ShiftColor;
  patternShiftTypeId: string | null;
  isLeave: boolean;
  isSickness: boolean;
  isOvertime: boolean;
  isOverridden: boolean;
  overrideType: DayOverride['overrideType'] | null;
  overrideNote: string;
  patternOrOverrideShift: ResolvedShiftInstance | null;
  manualInstances: ResolvedShiftInstance[];
  allShifts: ResolvedShiftInstance[];
  timeZone: string;
}

/**
 * Resolves which repeating pattern applies on `dateIso`.
 * - If the user has saved one or more dated `rotaPatterns`, chooses the pattern whose
 *   `[effectiveFrom, effectiveTo]` range covers `dateIso` (if overlapping, latest `effectiveFrom` wins).
 *   Returns `null` for dates outside all saved pattern ranges.
 * - If no dated `rotaPatterns` exist, falls back to the legacy single `rotaConfig/active`.
 */
export function resolveEffectivePatternForDate(
  dateIso: string,
  fallbackConfig: RotaConfig | null,
  rotaPatterns: RotaPattern[] = []
): RotaConfig | null {
  const validPatterns = rotaPatterns.filter(
    (p) => p.cycleDays.length > 0 && Boolean(p.effectiveFrom) && Boolean(p.cycleStartDate)
  );
  if (validPatterns.length === 0) {
    return fallbackConfig;
  }

  const matching = validPatterns.filter(
    (p) => dateIso >= p.effectiveFrom && (!p.effectiveTo || dateIso <= p.effectiveTo)
  );
  if (matching.length === 0) {
    return null;
  }

  matching.sort((a, b) => {
    if (a.effectiveFrom !== b.effectiveFrom) {
      return b.effectiveFrom.localeCompare(a.effectiveFrom);
    }
    return b.id.localeCompare(a.id);
  });

  return matching[0];
}

export interface PatternOverlap {
  patternA: RotaPattern;
  patternB: RotaPattern;
  overlapStart: string;
  overlapEnd: string | null;
}

/**
 * Finds overlapping date ranges across saved dated rota patterns so the UI can warn the user.
 */
export function detectPatternOverlaps(rotaPatterns: RotaPattern[]): PatternOverlap[] {
  const sorted = [...rotaPatterns].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  const overlaps: PatternOverlap[] = [];

  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i];
      const b = sorted[j];
      const aEnd = a.effectiveTo || '9999-12-31';
      const bEnd = b.effectiveTo || '9999-12-31';
      const start = a.effectiveFrom >= b.effectiveFrom ? a.effectiveFrom : b.effectiveFrom;
      const end = aEnd <= bEnd ? aEnd : bEnd;
      if (start <= end) {
        overlaps.push({
          patternA: a,
          patternB: b,
          overlapStart: start,
          overlapEnd: end === '9999-12-31' ? null : end,
        });
      }
    }
  }

  return overlaps;
}

/**
 * Resolves the underlying scheduled pattern shift on `dateIso` (ignoring overrides).
 * Useful for computing exact shift hours covered by an Annual Leave day.
 */
export function resolveBasePatternShiftForDate(
  dateIso: string,
  config: RotaConfig | null,
  shiftTypesById: Record<string, ShiftType>,
  rotaPatterns: RotaPattern[] = []
): { shiftType: ShiftType; paidMinutes: number; grossMinutes: number } | null {
  const activePattern = resolveEffectivePatternForDate(dateIso, config, rotaPatterns);
  if (!activePattern || activePattern.cycleDays.length === 0 || !activePattern.cycleStartDate) {
    return null;
  }
  const len = activePattern.cycleDays.length;
  const delta = diffDays(activePattern.cycleStartDate, dateIso);
  const cycleIndex = ((delta % len) + len) % len;
  const typeId = activePattern.cycleDays[cycleIndex];
  const baseType = shiftTypesById[typeId] ?? null;
  if (!baseType || baseType.isOff || !parseTimeHHMM(baseType.startTime) || !parseTimeHHMM(baseType.endTime)) {
    return null;
  }
  const interval = computeShiftInterval(
    dateIso,
    baseType.startTime,
    baseType.endTime,
    baseType.unpaidBreakMinutes,
    activePattern.timeZone || DEFAULT_TIME_ZONE
  );
  return {
    shiftType: baseType,
    paidMinutes: interval.paidMinutes,
    grossMinutes: interval.grossMinutes,
  };
}

function resolveRawDay(
  dateIso: string,
  config: RotaConfig | null,
  shiftTypesById: Record<string, ShiftType>,
  overridesByDate: Record<string, DayOverride>,
  manualByDate: Record<string, ManualShift[]>,
  rotaPatterns: RotaPattern[] = [],
  fallbackTimeZone?: string
): RawDayResolution {
  const activePattern = resolveEffectivePatternForDate(dateIso, config, rotaPatterns);
  const timeZone =
    activePattern?.timeZone ||
    config?.timeZone ||
    rotaPatterns[0]?.timeZone ||
    fallbackTimeZone ||
    DEFAULT_TIME_ZONE;

  // 1. Optional repeating pattern resolution (dated patterns or legacy active config)
  let cycleIndex: number | null = null;
  let baseType: ShiftType | null = null;
  if (activePattern && activePattern.cycleDays.length > 0 && activePattern.cycleStartDate) {
    const len = activePattern.cycleDays.length;
    const delta = diffDays(activePattern.cycleStartDate, dateIso);
    cycleIndex = ((delta % len) + len) % len;
    const typeId = activePattern.cycleDays[cycleIndex];
    baseType = shiftTypesById[typeId] ?? null;
  }

  const baseShiftLabel = baseType ? baseType.name : null;
  const override = overridesByDate[dateIso] ?? null;

  let shiftTypeId: string | null = baseType?.id ?? null;
  let label = baseType?.name ?? 'Off';
  let code = baseType?.code ?? '—';
  let color: ShiftColor = baseType?.color ?? 'slate';
  let isPatternWorking = baseType ? !baseType.isOff : false;
  let isLeave = false;
  let isSickness = false;
  let isOvertime = false;
  let startTime = baseType && !baseType.isOff ? baseType.startTime : '';
  let endTime = baseType && !baseType.isOff ? baseType.endTime : '';
  let unpaidBreakMinutes = baseType && !baseType.isOff ? baseType.unpaidBreakMinutes : 0;

  // 2. Single-day override (without breaking base pattern)
  if (override) {
    const linkedType = override.shiftTypeId ? shiftTypesById[override.shiftTypeId] ?? null : null;

    switch (override.overrideType) {
      case 'sickness': {
        shiftTypeId = null;
        label = override.customLabel.trim() || 'Sickness';
        code = 'SICK';
        color = 'rose';
        isPatternWorking = false;
        isLeave = true;
        isSickness = true;
        startTime = '';
        endTime = '';
        unpaidBreakMinutes = 0;
        break;
      }
      case 'annual_leave': {
        shiftTypeId = null;
        label = override.customLabel.trim() || 'Annual Leave';
        code = 'AL';
        color = 'emerald';
        isPatternWorking = false;
        isLeave = true;
        isSickness = false;
        startTime = '';
        endTime = '';
        unpaidBreakMinutes = 0;
        break;
      }
      case 'swap': {
        if (linkedType) {
          shiftTypeId = linkedType.id;
          isPatternWorking = !linkedType.isOff;
          label = override.customLabel.trim() || `${linkedType.name} (Swap)`;
          code = linkedType.code;
          color = linkedType.color;
          startTime = linkedType.isOff ? '' : override.startTime || linkedType.startTime;
          endTime = linkedType.isOff ? '' : override.endTime || linkedType.endTime;
          unpaidBreakMinutes = linkedType.isOff
            ? 0
            : override.unpaidBreakMinutes || linkedType.unpaidBreakMinutes;
        } else if (override.startTime && override.endTime) {
          shiftTypeId = null;
          isPatternWorking = true;
          label = override.customLabel.trim() || 'Swapped Shift';
          code = 'SWP';
          color = 'sky';
          startTime = override.startTime;
          endTime = override.endTime;
          unpaidBreakMinutes = override.unpaidBreakMinutes;
        } else {
          shiftTypeId = null;
          isPatternWorking = false;
          label = override.customLabel.trim() || 'Swapped Off';
          code = 'OFF';
          color = 'slate';
          startTime = '';
          endTime = '';
          unpaidBreakMinutes = 0;
        }
        break;
      }
      case 'overtime': {
        isPatternWorking = true;
        isOvertime = true;
        shiftTypeId = linkedType?.id ?? null;
        label = override.customLabel.trim() || (linkedType ? `${linkedType.name} OT` : 'Overtime');
        code = 'OT';
        color = linkedType?.color ?? 'amber';
        startTime = override.startTime || linkedType?.startTime || '08:00';
        endTime = override.endTime || linkedType?.endTime || '16:00';
        unpaidBreakMinutes =
          override.unpaidBreakMinutes > 0
            ? override.unpaidBreakMinutes
            : linkedType?.unpaidBreakMinutes ?? 0;
        break;
      }
    }
  }

  let patternOrOverrideShift: ResolvedShiftInstance | null = null;
  if (isPatternWorking && parseTimeHHMM(startTime) && parseTimeHHMM(endTime)) {
    const interval = computeShiftInterval(
      dateIso,
      startTime,
      endTime,
      unpaidBreakMinutes,
      timeZone
    );
    patternOrOverrideShift = {
      id: override ? `override_${dateIso}` : `pattern_${dateIso}`,
      source: override ? 'override' : 'pattern',
      shiftTypeId,
      date: dateIso,
      label,
      code,
      color,
      startTime,
      endTime,
      endDate: interval.endDate,
      crossesMidnight: interval.crossesMidnight,
      startUtcMs: interval.startUtcMs,
      endUtcMs: interval.endUtcMs,
      grossMinutes: interval.grossMinutes,
      unpaidBreakMinutes: interval.unpaidBreakMinutes,
      paidMinutes: interval.paidMinutes,
      dstTransition: interval.dstTransition,
      dstDeltaMinutes: interval.dstDeltaMinutes,
      isOvertime,
      overrideType: override?.overrideType ?? null,
      timeZone,
    };
  }

  // 3. Independent manual / one-off shifts on this date (0, 1, or many!)
  const manualList = manualByDate[dateIso] ?? [];
  const manualInstances: ResolvedShiftInstance[] = [];
  for (const ms of manualList) {
    const inst = buildManualShiftInstance(ms, timeZone);
    if (inst) manualInstances.push(inst);
  }

  const allShifts: ResolvedShiftInstance[] = [
    ...(patternOrOverrideShift ? [patternOrOverrideShift] : []),
    ...manualInstances,
  ].sort((a, b) => a.startUtcMs - b.startUtcMs || a.id.localeCompare(b.id));

  return {
    cycleIndex,
    baseShiftLabel,
    patternLabel: baseType || override ? label : 'Unscheduled',
    patternCode: baseType || override ? code : '—',
    patternColor: color,
    patternShiftTypeId: shiftTypeId,
    isLeave,
    isSickness,
    isOvertime,
    isOverridden: Boolean(override),
    overrideType: override?.overrideType ?? null,
    overrideNote: override?.note ?? '',
    patternOrOverrideShift,
    manualInstances,
    allShifts,
    timeZone,
  };
}

/**
 * Checks whether two resolved shift intervals overlap in real UTC time.
 * Works accurately across midnight and UK clock changes (GMT/BST).
 */
export function computeIntervalOverlapMinutes(
  a: Pick<ResolvedShiftInstance, 'startUtcMs' | 'endUtcMs'>,
  b: Pick<ResolvedShiftInstance, 'startUtcMs' | 'endUtcMs'>
): number {
  const start = Math.max(a.startUtcMs, b.startUtcMs);
  const end = Math.min(a.endUtcMs, b.endUtcMs);
  if (end <= start) return 0;
  return Math.round((end - start) / MS_PER_MINUTE);
}

/**
 * Detects clashes involving any shifts starting on `dateIso` (including cross-midnight
 * overlaps from yesterday's overnight shifts or into tomorrow's early shifts).
 */
function detectClashesForDay(
  dateIso: string,
  dayShifts: ResolvedShiftInstance[],
  prevDayShifts: ResolvedShiftInstance[],
  nextDayShifts: ResolvedShiftInstance[]
): ShiftClash[] {
  if (dayShifts.length === 0) return [];
  const clashes: ShiftClash[] = [];
  const seenPairs = new Set<string>();

  const recordIfClash = (a: ResolvedShiftInstance, b: ResolvedShiftInstance) => {
    if (a.id === b.id) return;
    const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
    if (seenPairs.has(key)) return;
    const overlapMinutes = computeIntervalOverlapMinutes(a, b);
    if (overlapMinutes > 0) {
      seenPairs.add(key);
      const [first, second] = a.startUtcMs <= b.startUtcMs ? [a, b] : [b, a];
      clashes.push({
        date: dateIso,
        shiftA: first,
        shiftB: second,
        overlapMinutes,
      });
    }
  };

  // Same-day pairs
  for (let i = 0; i < dayShifts.length; i++) {
    for (let j = i + 1; j < dayShifts.length; j++) {
      recordIfClash(dayShifts[i], dayShifts[j]);
    }
  }

  // Yesterday's overnight shifts spilling into today
  for (const prev of prevDayShifts) {
    if (!prev.crossesMidnight) continue;
    for (const cur of dayShifts) {
      recordIfClash(prev, cur);
    }
  }

  // Today's overnight shifts spilling into tomorrow
  for (const cur of dayShifts) {
    if (!cur.crossesMidnight) continue;
    for (const nxt of nextDayShifts) {
      recordIfClash(cur, nxt);
    }
  }

  return clashes;
}

/**
 * Resolves a single calendar date against optional RotaConfig, ShiftTypes, DayOverrides,
 * and independent ManualShifts (supporting multiple shifts per day & clash detection).
 */
export function resolveRotaDay(
  dateIso: string,
  config: RotaConfig | null,
  shiftTypesById: Record<string, ShiftType>,
  overridesByDate: Record<string, DayOverride>,
  manualByDate: Record<string, ManualShift[]> = {},
  rotaPatterns: RotaPattern[] = [],
  fallbackTimeZone?: string
): ResolvedRotaDay {
  const raw = resolveRawDay(
    dateIso,
    config,
    shiftTypesById,
    overridesByDate,
    manualByDate,
    rotaPatterns,
    fallbackTimeZone
  );
  const prevRaw = resolveRawDay(
    addDays(dateIso, -1),
    config,
    shiftTypesById,
    overridesByDate,
    manualByDate,
    rotaPatterns,
    fallbackTimeZone
  );
  const nextRaw = resolveRawDay(
    addDays(dateIso, 1),
    config,
    shiftTypesById,
    overridesByDate,
    manualByDate,
    rotaPatterns,
    fallbackTimeZone
  );

  const clashes = detectClashesForDay(dateIso, raw.allShifts, prevRaw.allShifts, nextRaw.allShifts);

  if (raw.allShifts.length > 0) {
    const primary = raw.allShifts[0];
    const grossMinutes = raw.allShifts.reduce((acc, s) => acc + s.grossMinutes, 0);
    const unpaidBreakMinutes = raw.allShifts.reduce((acc, s) => acc + s.unpaidBreakMinutes, 0);
    const paidMinutes = raw.allShifts.reduce((acc, s) => acc + s.paidMinutes, 0);
    const dstDeltaMinutes = raw.allShifts.reduce((acc, s) => acc + s.dstDeltaMinutes, 0);
    const crossesMidnight = raw.allShifts.some((s) => s.crossesMidnight);
    const lastShift = raw.allShifts[raw.allShifts.length - 1];

    let dstTransition: DstTransitionType = 'none';
    if (dstDeltaMinutes < -15) dstTransition = 'spring_forward';
    else if (dstDeltaMinutes > 15) dstTransition = 'autumn_fall_back';

    return {
      date: dateIso,
      cycleIndex: raw.cycleIndex,
      shiftTypeId: primary.shiftTypeId,
      label:
        raw.allShifts.length === 1
          ? primary.label
          : `${primary.label} +${raw.allShifts.length - 1}`,
      code: raw.allShifts.length === 1 ? primary.code : `${raw.allShifts.length}x`,
      color: primary.color,
      isOff: false,
      isLeave: raw.isLeave,
      isSickness: raw.isSickness,
      isOvertime: raw.allShifts.some((s) => s.isOvertime),
      isOverridden: raw.isOverridden,
      overrideType: raw.overrideType,
      overrideNote: raw.overrideNote,
      baseShiftLabel: raw.baseShiftLabel,
      startTime: primary.startTime,
      endTime: lastShift.endTime,
      endDate: lastShift.endDate,
      crossesMidnight,
      startUtcMs: primary.startUtcMs,
      endUtcMs: lastShift.endUtcMs,
      grossMinutes,
      unpaidBreakMinutes,
      paidMinutes,
      dstTransition,
      dstDeltaMinutes,
      timeZone: raw.timeZone,
      shifts: raw.allShifts,
      manualShiftCount: raw.manualInstances.length,
      clashes,
      hasClashes: clashes.length > 0,
    };
  }

  return {
    date: dateIso,
    cycleIndex: raw.cycleIndex,
    shiftTypeId: raw.patternShiftTypeId,
    label: raw.patternLabel,
    code: raw.patternCode,
    color: raw.patternColor,
    isOff: true,
    isLeave: raw.isLeave,
    isSickness: raw.isSickness,
    isOvertime: false,
    isOverridden: raw.isOverridden,
    overrideType: raw.overrideType,
    overrideNote: raw.overrideNote,
    baseShiftLabel: raw.baseShiftLabel,
    startTime: '',
    endTime: '',
    endDate: dateIso,
    crossesMidnight: false,
    startUtcMs: null,
    endUtcMs: null,
    grossMinutes: 0,
    unpaidBreakMinutes: 0,
    paidMinutes: 0,
    dstTransition: getCalendarDateDstTransition(dateIso, raw.timeZone),
    dstDeltaMinutes: 0,
    timeZone: raw.timeZone,
    shifts: [],
    manualShiftCount: 0,
    clashes: [],
    hasClashes: false,
  };
}

/**
 * Generates an ordered array of resolved days starting at `startDateIso` for `dayCount` days.
 */
export function generateRotaRange(
  startDateIso: string,
  dayCount: number,
  config: RotaConfig | null,
  shiftTypes: ShiftType[],
  overrides: DayOverride[],
  manualShifts: ManualShift[] = [],
  rotaPatterns: RotaPattern[] = [],
  fallbackTimeZone?: string
): ResolvedRotaDay[] {
  const typesMap = indexShiftTypes(shiftTypes);
  const overridesMap = indexOverrides(overrides);
  const manualMap = indexManualShiftsByDate(manualShifts);
  const startNum = isoDateToDayNumber(startDateIso);
  const result: ResolvedRotaDay[] = [];

  for (let i = 0; i < dayCount; i++) {
    const dateIso = dayNumberToIsoDate(startNum + i);
    result.push(
      resolveRotaDay(dateIso, config, typesMap, overridesMap, manualMap, rotaPatterns, fallbackTimeZone)
    );
  }
  return result;
}

/**
 * Detects EVERY clash between a candidate repeating pattern (when creating, editing, or
 * regenerating a pattern) and ALL existing manual shifts (same-day AND overnight cross-midnight).
 * Respects optional `effectiveRange` bounds for dated patterns.
 * Never mutates or deletes any manual shifts!
 */
export function detectPatternClashesWithManualShifts(
  candidateConfig: RotaConfig | null,
  shiftTypes: ShiftType[],
  overrides: DayOverride[],
  manualShifts: ManualShift[],
  effectiveRange?: { effectiveFrom?: string; effectiveTo?: string }
): ShiftClash[] {
  if (!candidateConfig || candidateConfig.cycleDays.length === 0 || manualShifts.length === 0) {
    return [];
  }

  const timeZone = candidateConfig.timeZone || DEFAULT_TIME_ZONE;
  const typesMap = indexShiftTypes(shiftTypes);
  const overridesMap = indexOverrides(overrides);
  const emptyManual: Record<string, ManualShift[]> = {};

  const clashes: ShiftClash[] = [];
  const seen = new Set<string>();

  for (const ms of manualShifts) {
    const manualInst = buildManualShiftInstance(ms, timeZone);
    if (!manualInst) continue;

    // Check candidate pattern/override shift on date - 1, date, and date + 1
    const neighborDates = [addDays(ms.date, -1), ms.date, addDays(ms.date, 1)];
    for (const d of neighborDates) {
      if (effectiveRange?.effectiveFrom && d < effectiveRange.effectiveFrom) continue;
      if (effectiveRange?.effectiveTo && d > effectiveRange.effectiveTo) continue;
      const raw = resolveRawDay(d, candidateConfig, typesMap, overridesMap, emptyManual);
      const patInst = raw.patternOrOverrideShift;
      if (!patInst) continue;

      const overlapMinutes = computeIntervalOverlapMinutes(patInst, manualInst);
      if (overlapMinutes > 0) {
        const key = `${patInst.id}|${manualInst.id}`;
        if (!seen.has(key)) {
          seen.add(key);
          clashes.push({
            date: ms.date,
            shiftA: patInst,
            shiftB: manualInst,
            overlapMinutes,
          });
        }
      }
    }
  }

  return clashes.sort((a, b) => a.shiftB.startUtcMs - b.shiftB.startUtcMs);
}

/**
 * Detects clashes for a candidate new/edited manual shift against existing pattern,
 * overrides, and other manual shifts (same-day & overnight cross-midnight).
 */
export function detectClashesForCandidateShift(
  candidate: {
    date: string;
    title: string;
    code: string;
    startTime: string;
    endTime: string;
    unpaidBreakMinutes: number;
    color: ShiftColor;
  },
  config: RotaConfig | null,
  shiftTypes: ShiftType[],
  overrides: DayOverride[],
  manualShifts: ManualShift[],
  ignoreManualShiftId?: string,
  rotaPatterns: RotaPattern[] = [],
  fallbackTimeZone?: string
): ShiftClash[] {
  const timeZone =
    config?.timeZone || rotaPatterns[0]?.timeZone || fallbackTimeZone || DEFAULT_TIME_ZONE;
  const candidateInst = buildManualShiftInstance(
    {
      id: ignoreManualShiftId || '__candidate__',
      ownerId: '',
      ...candidate,
    },
    timeZone
  );
  if (!candidateInst) return [];

  const typesMap = indexShiftTypes(shiftTypes);
  const overridesMap = indexOverrides(overrides);
  const filteredManual = ignoreManualShiftId
    ? manualShifts.filter((m) => m.id !== ignoreManualShiftId)
    : manualShifts;
  const manualMap = indexManualShiftsByDate(filteredManual);

  const neighborDates = [addDays(candidate.date, -1), candidate.date, addDays(candidate.date, 1)];
  const clashes: ShiftClash[] = [];
  const seen = new Set<string>();

  for (const d of neighborDates) {
    const raw = resolveRawDay(
      d,
      config,
      typesMap,
      overridesMap,
      manualMap,
      rotaPatterns,
      fallbackTimeZone
    );
    for (const existing of raw.allShifts) {
      const overlapMinutes = computeIntervalOverlapMinutes(existing, candidateInst);
      if (overlapMinutes > 0 && !seen.has(existing.id)) {
        seen.add(existing.id);
        clashes.push({
          date: candidate.date,
          shiftA: existing,
          shiftB: candidateInst,
          overlapMinutes,
        });
      }
    }
  }

  return clashes.sort((a, b) => a.shiftA.startUtcMs - b.shiftA.startUtcMs);
}

/**
 * Finds the next (or currently active) consecutive run of days off (0 working shifts).
 * Works cleanly whether a repeating pattern is active OR only manual/irregular shifts exist.
 */
export function findNextDaysOffRun(
  todayDate: string,
  config: RotaConfig | null,
  typesMap: Record<string, ShiftType>,
  overridesMap: Record<string, DayOverride>,
  manualMap: Record<string, ManualShift[]>,
  activeShift: ResolvedShiftInstance | null,
  hasAnySchedule: boolean,
  maxLookaheadDays: number = 366,
  rotaPatterns: RotaPattern[] = [],
  fallbackTimeZone?: string
): DaysOffRun | null {
  if (!hasAnySchedule) return null;

  const todayDay = resolveRotaDay(
    todayDate,
    config,
    typesMap,
    overridesMap,
    manualMap,
    rotaPatterns,
    fallbackTimeZone
  );

  if (todayDay.isOff && (!activeShift || activeShift.date !== todayDate)) {
    let runStart = todayDate;
    for (let back = 1; back <= 30; back++) {
      const prev = addDays(todayDate, -back);
      if (
        resolveRotaDay(prev, config, typesMap, overridesMap, manualMap, rotaPatterns, fallbackTimeZone)
          .isOff
      ) {
        runStart = prev;
      } else {
        break;
      }
    }
    let runEnd = todayDate;
    for (let fwd = 1; fwd <= 90; fwd++) {
      const next = addDays(todayDate, fwd);
      if (
        resolveRotaDay(next, config, typesMap, overridesMap, manualMap, rotaPatterns, fallbackTimeZone)
          .isOff
      ) {
        runEnd = next;
      } else {
        break;
      }
    }
    return {
      startDate: runStart,
      endDate: runEnd,
      lengthDays: diffDays(runStart, runEnd) + 1,
      startsInDays: 0,
      isCurrent: !activeShift,
    };
  }

  let foundStart: string | null = null;
  let foundEnd: string | null = null;

  for (let offset = 1; offset <= maxLookaheadDays; offset++) {
    const dateIso = addDays(todayDate, offset);
    const resolved = resolveRotaDay(
      dateIso,
      config,
      typesMap,
      overridesMap,
      manualMap,
      rotaPatterns,
      fallbackTimeZone
    );
    if (resolved.isOff) {
      if (!foundStart) {
        foundStart = dateIso;
        foundEnd = dateIso;
      } else {
        foundEnd = dateIso;
      }
    } else if (foundStart) {
      break;
    }
  }

  if (!foundStart || !foundEnd) return null;

  return {
    startDate: foundStart,
    endDate: foundEnd,
    lengthDays: diffDays(foundStart, foundEnd) + 1,
    startsInDays: diffDays(todayDate, foundStart),
    isCurrent: false,
  };
}

/**
 * Computes the complete Dashboard state at `nowMs`, supporting:
 * - Multiple dated repeating patterns (or optional legacy config / manual shifts alone!)
 * - Multiple shifts on a single day (e.g. morning + evening or day + overnight)
 * - Live overnight shift status crossing midnight & UK DST
 * - Upcoming clash alerts
 */
export function computeDashboardSummary(
  nowMs: number,
  config: RotaConfig | null,
  shiftTypes: ShiftType[],
  overrides: DayOverride[],
  manualShifts: ManualShift[] = [],
  rotaPatterns: RotaPattern[] = [],
  fallbackTimeZone?: string
): DashboardSummary {
  const timeZone =
    config?.timeZone || rotaPatterns[0]?.timeZone || fallbackTimeZone || DEFAULT_TIME_ZONE;
  const todayDate = getIsoDateInTimeZone(nowMs, timeZone);
  const yesterdayDate = addDays(todayDate, -1);

  const typesMap = indexShiftTypes(shiftTypes);
  const overridesMap = indexOverrides(overrides);
  const manualMap = indexManualShiftsByDate(manualShifts);

  const hasPattern =
    shiftTypes.length > 0 &&
    (rotaPatterns.some((p) => p.cycleDays.length > 0) ||
      Boolean(config && config.cycleDays.length > 0));
  const hasAnySchedule = hasPattern || manualShifts.length > 0 || overrides.length > 0;

  const yesterdayDay = resolveRotaDay(
    yesterdayDate,
    config,
    typesMap,
    overridesMap,
    manualMap,
    rotaPatterns,
    timeZone
  );
  const todayDay = resolveRotaDay(
    todayDate,
    config,
    typesMap,
    overridesMap,
    manualMap,
    rotaPatterns,
    timeZone
  );

  // Check ALL shifts from yesterday and today for any currently active shift
  const candidateActiveShifts = [...yesterdayDay.shifts, ...todayDay.shifts];
  const activeShift =
    candidateActiveShifts.find((s) => nowMs >= s.startUtcMs && nowMs < s.endUtcMs) ?? null;

  let currentStatus: LiveShiftStatus = 'off';
  let statusHeadline = 'Off Duty';
  let statusDetail = !hasAnySchedule
    ? 'Add one-off shifts or build an optional repeating pattern'
    : todayDay.isOff
      ? `Scheduled ${todayDay.label.toLowerCase()} today`
      : (() => {
          const upcomingToday = todayDay.shifts.find((s) => s.startUtcMs > nowMs);
          if (upcomingToday) {
            return `${upcomingToday.label} starts at ${upcomingToday.startTime}`;
          }
          const lastDone = todayDay.shifts[todayDay.shifts.length - 1];
          return lastDone ? `${lastDone.label} finished at ${lastDone.endTime}` : 'Off today';
        })();

  if (activeShift) {
    currentStatus = 'on_shift';
    statusHeadline = 'On Shift';
    statusDetail = activeShift.crossesMidnight
      ? `${activeShift.label} (${activeShift.startTime} – ${activeShift.endTime} overnight)`
      : `${activeShift.label} (${activeShift.startTime} – ${activeShift.endTime})`;
  } else if (todayDay.isLeave) {
    currentStatus = 'on_leave';
    statusHeadline = todayDay.isSickness ? 'On Leave · Sickness' : 'On Leave';
    statusDetail = todayDay.overrideNote
      ? `${todayDay.label} · ${todayDay.overrideNote}`
      : `${todayDay.label} all day`;
  }

  const activeShiftRemainingMs = activeShift ? Math.max(0, activeShift.endUtcMs - nowMs) : null;

  // Next 7 days starting today
  const next7Days: ResolvedRotaDay[] = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(todayDate, i);
    next7Days.push(
      resolveRotaDay(d, config, typesMap, overridesMap, manualMap, rotaPatterns, timeZone)
    );
  }

  // Next upcoming working shift across pattern, overrides, and manual shifts (handles multi-shift days!)
  let nextShift: ResolvedShiftInstance | null = null;
  if (hasAnySchedule) {
    for (let i = 0; i <= 366; i++) {
      const day =
        i < next7Days.length
          ? next7Days[i]
          : resolveRotaDay(
              addDays(todayDate, i),
              config,
              typesMap,
              overridesMap,
              manualMap,
              rotaPatterns,
              timeZone
            );
      const found = day.shifts.find((s) => s.startUtcMs > nowMs);
      if (found) {
        nextShift = found;
        break;
      }
    }
    // Also check any manual shift scheduled further than 366 days ahead if none found within a year
    if (!nextShift && manualShifts.length > 0) {
      const futureManual = manualShifts
        .map((m) => buildManualShiftInstance(m, timeZone))
        .filter((inst): inst is ResolvedShiftInstance => Boolean(inst && inst.startUtcMs > nowMs))
        .sort((a, b) => a.startUtcMs - b.startUtcMs);
      nextShift = futureManual[0] ?? null;
    }
  }

  const nextShiftStartsInMs = nextShift ? Math.max(0, nextShift.startUtcMs - nowMs) : null;

  // Collect upcoming clashes in the next 30 days (deduplicated)
  const upcomingClashes: ShiftClash[] = [];
  const seenClashKeys = new Set<string>();
  for (let i = 0; i < 30; i++) {
    const day =
      i < next7Days.length
        ? next7Days[i]
        : resolveRotaDay(
            addDays(todayDate, i),
            config,
            typesMap,
            overridesMap,
            manualMap,
            rotaPatterns,
            timeZone
          );
    for (const c of day.clashes) {
      const k =
        c.shiftA.id < c.shiftB.id
          ? `${c.shiftA.id}|${c.shiftB.id}`
          : `${c.shiftB.id}|${c.shiftA.id}`;
      if (!seenClashKeys.has(k)) {
        seenClashKeys.add(k);
        upcomingClashes.push(c);
      }
    }
  }

  const nextDaysOffRun = findNextDaysOffRun(
    todayDate,
    config,
    typesMap,
    overridesMap,
    manualMap,
    activeShift,
    hasAnySchedule,
    366,
    rotaPatterns,
    timeZone
  );

  return {
    nowMs,
    todayDate,
    timeZone,
    hasAnySchedule,
    currentStatus,
    statusHeadline,
    statusDetail,
    activeShift,
    activeShiftRemainingMs,
    todayDay,
    nextShift,
    nextShiftStartsInMs,
    next7Days,
    nextDaysOffRun,
    upcomingClashes,
  };
}

/**
 * Formats milliseconds into crisp countdown pieces (e.g. "2d 05h 14m 09s" or "03h 42m 18s").
 */
export function formatCountdownParts(ms: number): {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  compact: string;
} {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  const compact =
    days > 0
      ? `${days}d ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`
      : `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;

  return { days, hours, minutes, seconds, compact };
}

export function formatMinutesAsHours(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export interface ScheduleInputsForTogether {
  rotaConfig: RotaConfig | null;
  rotaPatterns?: RotaPattern[];
  shiftTypes: ShiftType[];
  dayOverrides?: DayOverride[];
  manualShifts: ManualShift[];
  partnerShifts?: PartnerShift[];
  homeTimeZone?: string;
}

function formatUtcMsAsHHMM(utcMs: number, timeZone: string): string {
  const p = getWallClockPartsInTimeZone(utcMs, timeZone);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

function parseScheduleDateTimeToUtcMs(isoStr: string, fallbackTimeZone: string): number {
  const trimmed = isoStr.trim();
  if (!trimmed) return Number.NaN;
  // Explicit UTC ('Z') or numeric offset ('+01:00', '-0500') — parse directly
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    return Date.parse(trimmed);
  }
  // Wall-clock timestamp without offset (e.g. '2026-12-14T19:00') — resolve in schedule's timezone
  const localMatch = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?/.exec(trimmed);
  if (localMatch) {
    const baseMs = resolveWallClockToUtcMs(localMatch[1], localMatch[2], fallbackTimeZone, true);
    const secs = localMatch[3] ? Number(localMatch[3]) : 0;
    return baseMs + secs * 1000;
  }
  return Date.parse(trimmed);
}

function collectBusyIntervalsForSchedule(
  schedule: ScheduleInputsForTogether,
  nowMs: number,
  lookaheadDays: number
): Array<{ start: number; end: number }> {
  const intervals: Array<{ start: number; end: number }> = [];
  const scheduleTz =
    schedule.homeTimeZone ||
    schedule.rotaConfig?.timeZone ||
    schedule.rotaPatterns?.[0]?.timeZone ||
    DEFAULT_TIME_ZONE;
  const scheduleTodayIso = getIsoDateInTimeZone(nowMs, scheduleTz);
  const typesMap = indexShiftTypes(schedule.shiftTypes);
  const overridesMap = indexOverrides(schedule.dayOverrides ?? []);
  const manualMap = indexManualShiftsByDate(schedule.manualShifts);

  // Include 2 days prior and 2 extra days ahead in the schedule's OWN timezone so overnight shifts
  // and cross-timezone partners (e.g. America/Los_Angeles + Australia/Sydney) are never clipped.
  for (let offset = -2; offset <= lookaheadDays + 2; offset++) {
    const d = addDays(scheduleTodayIso, offset);
    const raw = resolveRawDay(
      d,
      schedule.rotaConfig,
      typesMap,
      overridesMap,
      manualMap,
      schedule.rotaPatterns ?? [],
      scheduleTz
    );
    for (const sh of raw.allShifts) {
      intervals.push({ start: sh.startUtcMs, end: sh.endUtcMs });
    }
  }

  for (const ps of schedule.partnerShifts ?? []) {
    const s = parseScheduleDateTimeToUtcMs(ps.startAt, scheduleTz);
    const e = parseScheduleDateTimeToUtcMs(ps.endAt, scheduleTz);
    if (!Number.isNaN(s) && !Number.isNaN(e) && e > s) {
      intervals.push({ start: s, end: e });
    }
  }

  return intervals;
}

function mergeIntervals(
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
 * Computes upcoming mutual free windows (07:00–22:00 local daytime) when BOTH the user
 * and their linked partner are off shift, combining repeating patterns, overrides,
 * manual one-off/overnight shifts, and partner shifts across any combination of time zones.
 */
export function findUpcomingTogetherWindows(
  nowMs: number,
  mySchedule: ScheduleInputsForTogether,
  partnerSchedule: ScheduleInputsForTogether,
  lookaheadDays: number = 30,
  minWindowMinutes: number = 90
): TogetherWindow[] {
  const timeZone =
    mySchedule.homeTimeZone ||
    mySchedule.rotaConfig?.timeZone ||
    mySchedule.rotaPatterns?.[0]?.timeZone ||
    DEFAULT_TIME_ZONE;
  const todayIso = getIsoDateInTimeZone(nowMs, timeZone);

  const combinedBusy = mergeIntervals([
    ...collectBusyIntervalsForSchedule(mySchedule, nowMs, lookaheadDays),
    ...collectBusyIntervalsForSchedule(partnerSchedule, nowMs, lookaheadDays),
  ]);

  const windows: TogetherWindow[] = [];

  for (let offset = 0; offset < lookaheadDays; offset++) {
    const dateIso = addDays(todayIso, offset);
    const dayStart = resolveWallClockToUtcMs(dateIso, '07:00', timeZone);
    const dayEnd = resolveWallClockToUtcMs(dateIso, '22:00', timeZone);
    if (dayEnd <= nowMs) continue;

    // Intersect merged busy blocks with this day's 07:00–22:00 window
    const dayBusy = combinedBusy
      .filter((b) => b.end > dayStart && b.start < dayEnd)
      .map((b) => ({
        start: Math.max(b.start, dayStart),
        end: Math.min(b.end, dayEnd),
      }));

    const isFullDayOff = dayBusy.length === 0;

    // Subtract busy slices from [dayStart, dayEnd]
    const freeSlices: Array<{ start: number; end: number }> = [];
    let cursor = dayStart;
    for (const b of dayBusy) {
      if (b.start > cursor) {
        freeSlices.push({ start: cursor, end: b.start });
      }
      cursor = Math.max(cursor, b.end);
    }
    if (cursor < dayEnd) {
      freeSlices.push({ start: cursor, end: dayEnd });
    }

    for (const slice of freeSlices) {
      if (slice.end <= nowMs) continue;
      const isNow = slice.start <= nowMs && nowMs < slice.end;
      const effectiveDurationMin = Math.round(
        ((isNow ? slice.end - nowMs : slice.end - slice.start) / MS_PER_MINUTE)
      );
      const totalDurationMin = Math.round((slice.end - slice.start) / MS_PER_MINUTE);

      // Require >= 30m left if currently together, or >= minWindowMinutes for future windows
      if (isNow ? effectiveDurationMin < 30 : totalDurationMin < minWindowMinutes) {
        continue;
      }

      windows.push({
        isNow,
        date: dateIso,
        startUtcMs: slice.start,
        endUtcMs: slice.end,
        startTimeLabel: formatUtcMsAsHHMM(slice.start, timeZone),
        endTimeLabel: formatUtcMsAsHHMM(slice.end, timeZone),
        durationMinutes: totalDurationMin,
        startsInMs: isNow ? 0 : Math.max(0, slice.start - nowMs),
        remainingMs: isNow ? Math.max(0, slice.end - nowMs) : 0,
        isFullDayOff,
      });
    }
  }

  return windows;
}

export function computeNextTogetherWindow(
  nowMs: number,
  mySchedule: ScheduleInputsForTogether,
  partnerSchedule: ScheduleInputsForTogether,
  lookaheadDays: number = 30
): TogetherWindow | null {
  const windows = findUpcomingTogetherWindows(nowMs, mySchedule, partnerSchedule, lookaheadDays);
  return windows[0] ?? null;
}
