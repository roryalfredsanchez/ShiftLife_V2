import type { CurrencyCode, PartnerShift } from '../types';

export const CURRENCY_SYMBOLS: Record<CurrencyCode, string> = {
  USD: '$',
  GBP: '£',
  EUR: '€',
  AUD: 'A$',
  CAD: 'C$',
};

export function formatMoney(amount: number, currency: CurrencyCode = 'USD'): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0);
}

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysIsoDate(baseDate: string, deltaDays: number): string {
  const [y, m, d] = baseDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

export function formatLocalDateTimeInput(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const h = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d}T${h}:${min}`;
}

export function computeHoursBetween(startAt: string, endAt: string): number {
  const s = new Date(startAt).getTime();
  const e = new Date(endAt).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return 0;
  return Math.round(((e - s) / (1000 * 60 * 60)) * 100) / 100;
}

export function computeSleepDuration(bedtime: string, wakeTime: string): number {
  const [bh, bm] = bedtime.split(':').map(Number);
  const [wh, wm] = wakeTime.split(':').map(Number);
  if (![bh, bm, wh, wm].every(Number.isFinite)) return 7;
  let startMins = bh * 60 + bm;
  let endMins = wh * 60 + wm;
  if (endMins <= startMins) endMins += 24 * 60;
  return Math.max(0.25, Math.min(24, Math.round(((endMins - startMins) / 60) * 10) / 10));
}

export function computeEstimatedShiftPay(
  totalHours: number,
  hourlyRate: number,
  overtimeHours: number,
  overtimeMultiplier: number,
  shiftAllowance: number
): number {
  const clampedOt = Math.max(0, Math.min(totalHours, overtimeHours));
  const regularHours = Math.max(0, totalHours - clampedOt);
  const raw =
    regularHours * hourlyRate +
    clampedOt * hourlyRate * overtimeMultiplier +
    shiftAllowance;
  return Math.max(0, Math.round(raw * 100) / 100);
}

export function formatTimeRange(startAt: string, endAt?: string): string {
  const s = new Date(startAt);
  if (Number.isNaN(s.getTime())) return startAt;
  const timeFmt = new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  if (!endAt) return timeFmt.format(s);
  const e = new Date(endAt);
  if (Number.isNaN(e.getTime())) return timeFmt.format(s);
  const sameDay = s.toDateString() === e.toDateString();
  return sameDay
    ? `${timeFmt.format(s)} – ${timeFmt.format(e)}`
    : `${timeFmt.format(s)} – ${timeFmt.format(e)} (+1d)`;
}

export function formatShortDate(isoOrDateTime: string): string {
  const datePart = isoOrDateTime.slice(0, 10);
  const [y, m, d] = datePart.split('-').map(Number);
  if (!y || !m || !d) return isoOrDateTime;
  const dt = new Date(y, m - 1, d);
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(dt);
}

export function formatRelativeCountdown(startAt: string, endAt: string): string {
  const now = Date.now();
  const s = new Date(startAt).getTime();
  const e = new Date(endAt).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e)) return '';
  if (now >= s && now <= e) {
    const minsLeft = Math.max(1, Math.round((e - now) / 60000));
    const hrs = Math.floor(minsLeft / 60);
    const rem = minsLeft % 60;
    return hrs > 0 ? `In progress · ${hrs}h ${rem}m left` : `In progress · ${rem}m left`;
  }
  if (s > now) {
    const minsUntil = Math.max(1, Math.round((s - now) / 60000));
    const hrs = Math.floor(minsUntil / 60);
    const days = Math.floor(hrs / 24);
    if (days >= 1) return `Starts in ${days}d ${hrs % 24}h`;
    if (hrs >= 1) return `Starts in ${hrs}h ${minsUntil % 60}m`;
    return `Starts in ${minsUntil}m`;
  }
  return 'Completed';
}

export function calculateHabitStreak(dates: string[], referenceTodayIso?: string): number {
  if (dates.length === 0) return 0;
  const uniqueSorted = Array.from(new Set(dates)).sort().reverse();
  const today = referenceTodayIso || todayIsoDate();
  const yesterday = addDaysIsoDate(today, -1);
  if (uniqueSorted[0] !== today && uniqueSorted[0] !== yesterday) return 0;

  let streak = 1;
  let expected = addDaysIsoDate(uniqueSorted[0], -1);
  for (let i = 1; i < uniqueSorted.length; i++) {
    if (uniqueSorted[i] === expected) {
      streak++;
      expected = addDaysIsoDate(expected, -1);
    } else {
      break;
    }
  }
  return streak;
}

export interface MutualFreeWindow {
  dateLabel: string;
  startLabel: string;
  endLabel: string;
  durationHours: number;
}

/**
 * Finds daytime/evening windows (07:00–22:00) over the next 7 days when NEITHER
 * user nor their linked partner has a scheduled shift or trip.
 */
export function findMutualFreeWindows(
  myShifts: PartnerShift[],
  partnerShifts: PartnerShift[]
): MutualFreeWindow[] {
  const allBusy = [...myShifts, ...partnerShifts]
    .filter((s) => s.shiftCategory !== 'off')
    .map((s) => ({
      start: new Date(s.startAt).getTime(),
      end: new Date(s.endAt).getTime(),
    }))
    .filter((b) => Number.isFinite(b.start) && Number.isFinite(b.end) && b.end > b.start);

  const windows: MutualFreeWindow[] = [];
  const base = todayIsoDate();

  for (let offset = 0; offset < 7; offset++) {
    const iso = addDaysIsoDate(base, offset);
    const [y, m, d] = iso.split('-').map(Number);
    const dayStart = new Date(y, m - 1, d, 7, 0, 0).getTime();
    const dayEnd = new Date(y, m - 1, d, 22, 0, 0).getTime();

    const clipped = allBusy
      .filter((b) => b.end > dayStart && b.start < dayEnd)
      .map((b) => ({ start: Math.max(dayStart, b.start), end: Math.min(dayEnd, b.end) }))
      .sort((a, b) => a.start - b.start);

    // Merge overlapping busy spans
    const merged: Array<{ start: number; end: number }> = [];
    for (const span of clipped) {
      const prev = merged[merged.length - 1];
      if (!prev || span.start > prev.end) merged.push({ ...span });
      else prev.end = Math.max(prev.end, span.end);
    }

    let cursor = dayStart;
    for (const span of merged) {
      if (span.start - cursor >= 2 * 60 * 60 * 1000) {
        windows.push(buildFreeWindow(iso, cursor, span.start));
      }
      cursor = Math.max(cursor, span.end);
    }
    if (dayEnd - cursor >= 2 * 60 * 60 * 1000) {
      windows.push(buildFreeWindow(iso, cursor, dayEnd));
    }
  }

  return windows.slice(0, 8);
}

function buildFreeWindow(iso: string, startMs: number, endMs: number): MutualFreeWindow {
  const fmt = new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return {
    dateLabel: formatShortDate(iso),
    startLabel: fmt.format(new Date(startMs)),
    endLabel: fmt.format(new Date(endMs)),
    durationHours: Math.round(((endMs - startMs) / (1000 * 60 * 60)) * 10) / 10,
  };
}

export function makeSafeId(prefix: string): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

export function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const raw = Array.from(bytes, (b) => chars[b % chars.length]).join('');
  return `SHFT-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

export function makePairId(uid1: string, uid2: string): string {
  return uid1 < uid2 ? `${uid1}_${uid2}` : `${uid2}_${uid1}`;
}

export function clampStr(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

export function clampNum(val: number, min: number, max: number): number {
  const n = Number.isFinite(val) ? val : min;
  return Math.max(min, Math.min(max, n));
}
