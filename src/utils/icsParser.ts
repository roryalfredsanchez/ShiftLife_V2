import type { PartnerShift, ShiftCategory, ShiftKind } from '../types';
import {
  addDays,
  DEFAULT_TIME_ZONE,
  getIsoDateInTimeZone,
  getWallClockPartsInTimeZone,
  resolveWallClockToUtcMs,
} from './rotaEngine';

export interface ParsedIcsEntry {
  docId: string;
  externalUid: string;
  title: string;
  kind: ShiftKind;
  shiftCategory: ShiftCategory;
  startUtcIso: string;
  endUtcIso: string;
  startUtcMs: number;
  endUtcMs: number;
  isAwayFromHome: boolean;
  location: string;
  isFloatingTime?: boolean;
}

export type IcsPreviewStatus = 'new' | 'updated' | 'unchanged';

export interface IcsPreviewItem {
  entry: ParsedIcsEntry;
  status: IcsPreviewStatus;
  existingShiftId?: string;
  selected: boolean;
}

export interface IcsParseResult {
  entries: ParsedIcsEntry[];
  skippedCancelled: number;
  skippedInvalid: number;
}

// Common Windows / Outlook / airline roster TZID aliases -> IANA timezone names
const WINDOWS_TZ_MAP: Record<string, string> = {
  'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'UTC',
  'UTC': 'UTC',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Central Europe Standard Time': 'Europe/Prague',
  'Central European Standard Time': 'Europe/Warsaw',
  'Romance Standard Time': 'Europe/Paris',
  'E. Europe Standard Time': 'Europe/Bucharest',
  'FLE Standard Time': 'Europe/Helsinki',
  'GTB Standard Time': 'Europe/Athens',
  'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Atlantic Standard Time': 'America/Halifax',
  'Arabian Standard Time': 'Asia/Dubai',
  'Arab Standard Time': 'Asia/Riyadh',
  'India Standard Time': 'Asia/Kolkata',
  'Singapore Standard Time': 'Asia/Singapore',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'China Standard Time': 'Asia/Shanghai',
  'AUS Eastern Standard Time': 'Australia/Sydney',
  'New Zealand Standard Time': 'Pacific/Auckland',
  'South Africa Standard Time': 'Africa/Johannesburg',
};

function isValidIanaTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function normalizeIcsTimeZone(rawTzid: string | undefined, fallbackHomeTz: string): string {
  if (!rawTzid) return fallbackHomeTz;
  const cleaned = rawTzid.replace(/^["']|["']$/g, '').trim();
  if (!cleaned) return fallbackHomeTz;
  if (WINDOWS_TZ_MAP[cleaned]) return WINDOWS_TZ_MAP[cleaned];
  if (isValidIanaTimeZone(cleaned)) return cleaned;
  // Strip common prefix like /citadel.org/ or /mozilla.org/20050126_1/
  const slashParts = cleaned.split('/').filter(Boolean);
  if (slashParts.length >= 2) {
    const candidate = `${slashParts[slashParts.length - 2]}/${slashParts[slashParts.length - 1]}`;
    if (isValidIanaTimeZone(candidate)) return candidate;
  }
  return fallbackHomeTz;
}

/**
 * Unfolds RFC 5545 folded lines (CRLF/LF followed by a single space or tab).
 */
function unfoldIcsLines(raw: string): string[] {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = normalized.split('\n');
  const unfolded: string[] = [];

  for (const line of rawLines) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += line.slice(1);
    } else {
      unfolded.push(line);
    }
  }
  return unfolded;
}

function unescapeIcsText(val: string): string {
  return val
    .replace(/\\n/gi, ' ')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

/**
 * Privacy-first label sanitizer:
 * Strips URLs, email addresses, extra whitespace, and clamps to 80 chars so only
 * a simple human-readable label is ever imported.
 */
export function sanitizeSimpleLabel(rawSummary: string): string {
  const unescaped = unescapeIcsText(rawSummary || '');
  const stripped = unescaped
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!stripped) return 'Duty';
  return stripped.slice(0, 80);
}

/**
 * Deterministic 64-bit hex hash (double FNV-1a) for Firestore-safe document IDs (`ics_...`).
 * Guarantees idempotent re-imports without duplicate documents.
 */
export function makeDeterministicIcsDocId(externalUid: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < externalUid.length; i++) {
    const c = externalUid.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x01000193);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `ics_${p1}${p2}`;
}

function parseIcsDurationMs(raw: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(
    raw.trim()
  );
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  const weeks = Number(m[2] || 0);
  const days = Number(m[3] || 0);
  const hours = Number(m[4] || 0);
  const minutes = Number(m[5] || 0);
  const seconds = Number(m[6] || 0);
  const totalSec =
    weeks * 7 * 86400 + days * 86400 + hours * 3600 + minutes * 60 + seconds;
  return totalSec > 0 ? sign * totalSec * 1000 : null;
}

function parseIcsDateTime(
  value: string,
  params: Record<string, string>,
  fallbackHomeTz: string
): { utcMs: number; isDateOnly: boolean } | null {
  const v = value.trim();

  // 1. All-day date: YYYYMMDD
  const dateOnlyMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (dateOnlyMatch || params.VALUE === 'DATE') {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(v);
    if (!m) return null;
    const isoDate = `${m[1]}-${m[2]}-${m[3]}`;
    const utcMs = resolveWallClockToUtcMs(isoDate, '00:00', fallbackHomeTz, true);
    return { utcMs, isDateOnly: true };
  }

  // 2. Date-time: YYYYMMDDTHHMMSS[Z]
  const dtMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i.exec(v);
  if (!dtMatch) return null;

  const [, y, mo, d, hh, mm, ss, zFlag] = dtMatch;
  if (zFlag) {
    const utcMs = Date.UTC(
      Number(y),
      Number(mo) - 1,
      Number(d),
      Number(hh),
      Number(mm),
      Number(ss)
    );
    return { utcMs, isDateOnly: false };
  }

  // TZID or floating local time -> convert to exact UTC using target timezone
  const tz = normalizeIcsTimeZone(params.TZID, fallbackHomeTz);
  const isoDate = `${y}-${mo}-${d}`;
  const baseMs = resolveWallClockToUtcMs(isoDate, `${hh}:${mm}`, tz, true);
  return { utcMs: baseMs + Number(ss) * 1000, isDateOnly: false };
}

function parsePropertyLine(line: string): {
  name: string;
  params: Record<string, string>;
  value: string;
} | null {
  // Find first colon outside quoted parameter values
  let inQuotes = false;
  let colonIdx = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ':' && !inQuotes) {
      colonIdx = i;
      break;
    }
  }
  if (colonIdx <= 0) return null;

  const header = line.slice(0, colonIdx);
  const value = line.slice(colonIdx + 1);
  const parts = header.split(';');
  const name = parts[0].trim().toUpperCase();
  const params: Record<string, string> = {};

  for (let i = 1; i < parts.length; i++) {
    const eqIdx = parts[i].indexOf('=');
    if (eqIdx > 0) {
      const k = parts[i].slice(0, eqIdx).trim().toUpperCase();
      const v = parts[i].slice(eqIdx + 1).trim().replace(/^"|"$/g, '');
      params[k] = v;
    }
  }

  return { name, params, value };
}

function classifyImportedDuty(
  title: string,
  startUtcMs: number,
  endUtcMs: number,
  homeTimeZone: string
): { kind: ShiftKind; shiftCategory: ShiftCategory; isAwayFromHome: boolean } {
  const durationHours = (endUtcMs - startUtcMs) / 3_600_000;
  const lower = title.toLowerCase();

  // Explicitly off-duty calendar entries (e.g. "OFF", "Rest Day", "DO")
  if (/^(off|day off|rest|rest day|do|d\/o)\b/i.test(lower)) {
    return { kind: 'shift', shiftCategory: 'off', isAwayFromHome: false };
  }

  const startDateHome = getIsoDateInTimeZone(startUtcMs, homeTimeZone);
  const endDateHome = getIsoDateInTimeZone(endUtcMs - 1000, homeTimeZone);
  const startParts = getWallClockPartsInTimeZone(startUtcMs, homeTimeZone);
  const endParts = getWallClockPartsInTimeZone(endUtcMs, homeTimeZone);

  // Multi-day trip / layover / overnight away from home
  if (
    durationHours >= 20 ||
    /\b(trip|layover|nightstop|night stop|overnight stay|away|rotation|tour|pairing)\b/i.test(lower)
  ) {
    return { kind: 'trip', shiftCategory: 'travel', isAwayFromHome: true };
  }

  if (/\b(standby|sby|on[- ]?call|reserve)\b/i.test(lower)) {
    return { kind: 'shift', shiftCategory: 'on_call', isAwayFromHome: false };
  }

  // Overnight night duty (starts evening/night, ends next morning)
  const crossesMidnight = endDateHome !== startDateHome;
  if (
    /\b(night|red[- ]?eye)\b/i.test(lower) ||
    (crossesMidnight && (startParts.hour >= 18 || endParts.hour <= 11))
  ) {
    return { kind: 'shift', shiftCategory: 'night', isAwayFromHome: false };
  }

  return { kind: 'shift', shiftCategory: 'day', isAwayFromHome: false };
}

/**
 * Parses an `.ics` calendar file or feed string into UTC-normalized duties & trips.
 * Privacy-first: imports ONLY start/end times (in UTC) and a simple sanitized label.
 */
export function parseIcsCalendar(
  rawIcsText: string,
  homeTimeZone: string = DEFAULT_TIME_ZONE
): IcsParseResult {
  const lines = unfoldIcsLines(rawIcsText);
  const entries: ParsedIcsEntry[] = [];
  const seenDocIds = new Set<string>();
  let skippedCancelled = 0;
  let skippedInvalid = 0;

  let inEvent = false;
  let eventProps: Array<{ name: string; params: Record<string, string>; value: string }> = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === 'BEGIN:VEVENT') {
      inEvent = true;
      eventProps = [];
      continue;
    }
    if (trimmed === 'END:VEVENT') {
      if (inEvent) {
        const propMap = new Map<string, { params: Record<string, string>; value: string }>();
        for (const p of eventProps) {
          if (!propMap.has(p.name)) {
            propMap.set(p.name, { params: p.params, value: p.value });
          }
        }

        const statusVal = propMap.get('STATUS')?.value.trim().toUpperCase();
        if (statusVal === 'CANCELLED') {
          skippedCancelled++;
          inEvent = false;
          continue;
        }

        const dtStartProp = propMap.get('DTSTART');
        if (!dtStartProp) {
          skippedInvalid++;
          inEvent = false;
          continue;
        }

        const parsedStart = parseIcsDateTime(
          dtStartProp.value,
          dtStartProp.params,
          homeTimeZone
        );
        if (!parsedStart) {
          skippedInvalid++;
          inEvent = false;
          continue;
        }

        let endUtcMs: number | null = null;
        const dtEndProp = propMap.get('DTEND');
        if (dtEndProp) {
          const parsedEnd = parseIcsDateTime(dtEndProp.value, dtEndProp.params, homeTimeZone);
          if (parsedEnd) endUtcMs = parsedEnd.utcMs;
        }

        if (endUtcMs === null) {
          const durProp = propMap.get('DURATION');
          const durMs = durProp ? parseIcsDurationMs(durProp.value) : null;
          if (durMs && durMs > 0) {
            endUtcMs = parsedStart.utcMs + durMs;
          } else if (parsedStart.isDateOnly) {
            const startDate = getIsoDateInTimeZone(parsedStart.utcMs, homeTimeZone);
            endUtcMs = resolveWallClockToUtcMs(addDays(startDate, 1), '00:00', homeTimeZone, true);
          } else {
            // Default 1h fallback if neither DTEND nor DURATION is present
            endUtcMs = parsedStart.utcMs + 60 * 60 * 1000;
          }
        }

        if (endUtcMs <= parsedStart.utcMs) {
          skippedInvalid++;
          inEvent = false;
          continue;
        }

        const title = sanitizeSimpleLabel(propMap.get('SUMMARY')?.value || 'Duty');
        const rawUid = propMap.get('UID')?.value.trim() || '';
        const recurrenceId = propMap.get('RECURRENCE-ID')?.value.trim() || '';
        const externalUidRaw = rawUid
          ? recurrenceId
            ? `${rawUid}::${recurrenceId}`
            : rawUid
          : `anon::${parsedStart.utcMs}::${endUtcMs}::${title}`;
        const externalUid = externalUidRaw.slice(0, 128);
        const docId = makeDeterministicIcsDocId(externalUid);

        if (seenDocIds.has(docId)) {
          inEvent = false;
          continue;
        }
        seenDocIds.add(docId);

        const classified = classifyImportedDuty(
          title,
          parsedStart.utcMs,
          endUtcMs,
          homeTimeZone
        );

        const isFloatingTime =
          !parsedStart.isDateOnly &&
          !/Z$/i.test(dtStartProp.value.trim()) &&
          !dtStartProp.params.TZID;

        entries.push({
          docId,
          externalUid,
          title,
          kind: classified.kind,
          shiftCategory: classified.shiftCategory,
          startUtcIso: new Date(parsedStart.utcMs).toISOString(),
          endUtcIso: new Date(endUtcMs).toISOString(),
          startUtcMs: parsedStart.utcMs,
          endUtcMs,
          isAwayFromHome: classified.isAwayFromHome,
          location: classified.isAwayFromHome ? 'Away from home' : '',
          isFloatingTime,
        });
      }
      inEvent = false;
      continue;
    }

    if (inEvent && line.length > 0) {
      const parsed = parsePropertyLine(line);
      if (parsed) eventProps.push(parsed);
    }
  }

  entries.sort((a, b) => a.startUtcMs - b.startUtcMs);
  return { entries, skippedCancelled, skippedInvalid };
}

/**
 * Compares parsed ICS entries against existing `partnerShifts` so re-importing
 * updates changed entries in place without creating duplicates.
 */
export function buildIcsImportPreview(
  entries: ParsedIcsEntry[],
  existingPartnerShifts: PartnerShift[]
): IcsPreviewItem[] {
  const byDocId = new Map<string, PartnerShift>();
  const byExternalUid = new Map<string, PartnerShift>();

  for (const s of existingPartnerShifts) {
    byDocId.set(s.id, s);
    if (s.externalUid) byExternalUid.set(s.externalUid, s);
  }

  return entries.map((entry) => {
    const existing = byDocId.get(entry.docId) ?? byExternalUid.get(entry.externalUid);
    if (!existing) {
      return { entry, status: 'new' as const, selected: true };
    }

    const existingStartMs = Date.parse(existing.startAt);
    const existingEndMs = Date.parse(existing.endAt);
    const unchanged =
      existing.title === entry.title &&
      existingStartMs === entry.startUtcMs &&
      existingEndMs === entry.endUtcMs &&
      existing.kind === entry.kind &&
      Boolean(existing.isAwayFromHome) === entry.isAwayFromHome;

    return {
      entry: { ...entry, docId: existing.id },
      status: unchanged ? ('unchanged' as const) : ('updated' as const),
      existingShiftId: existing.id,
      selected: !unchanged,
    };
  });
}
