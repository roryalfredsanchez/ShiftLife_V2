import type {
  PartnerShift,
  RosterCode,
  RosterUncertaintyFlag,
  ShiftCategory,
  ShiftKind,
} from '../types';
import {
  makeDeterministicIcsDocId,
  sanitizeSimpleLabel,
  type ParsedIcsEntry,
} from './icsParser';
import {
  addDays,
  DEFAULT_TIME_ZONE,
  getIsoDateInTimeZone,
  resolveWallClockToUtcMs,
} from './rotaEngine';
import { formatUtcInHomeTimeHHMM, parseUtcOrLocalTimestamp } from './togetherEngine';

export interface RawGeminiRosterEntry {
  rawCode: string;
  label: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  detectedTimeZone: string;
  kind: 'shift' | 'trip';
  shiftCategory: ShiftCategory;
  isOff: boolean;
  isAwayFromHome: boolean;
  uncertainties: RosterUncertaintyFlag[];
  uncertaintyNote: string;
}

export interface RosterDraftItem {
  draftId: string;
  source: 'screenshot' | 'ics';
  rawCode: string;
  label: string;
  startDate: string; // YYYY-MM-DD
  startTime: string; // HH:MM or ''
  endDate: string; // YYYY-MM-DD
  endTime: string; // HH:MM or ''
  timeZone: string; // IANA or 'UTC'
  kind: ShiftKind;
  shiftCategory: ShiftCategory;
  isOff: boolean;
  isAwayFromHome: boolean;
  uncertainties: RosterUncertaintyFlag[];
  uncertaintyNote: string;
  matchStatus: 'new' | 'updated' | 'unchanged';
  matchedShiftId?: string;
  matchedExistingSummary?: string;
  externalUid: string;
  docId: string;
  selected: boolean;
}

export function normalizeRosterCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_/+\-. ]/g, '')
    .slice(0, 24);
}

export function makeRosterCodeDocId(code: string): string {
  const norm = normalizeRosterCode(code);
  const slug = norm.replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();
  const hash = makeDeterministicIcsDocId(`code:${norm}`).slice(4, 12);
  return `rc_${slug.slice(0, 24) || 'code'}_${hash}`;
}

function isValidTimeZoneName(tz: string): boolean {
  if (!tz) return false;
  if (tz.toUpperCase() === 'UTC' || tz.toUpperCase() === 'GMT') return true;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function resolveDraftUtcRange(draft: Pick<
  RosterDraftItem,
  'startDate' | 'startTime' | 'endDate' | 'endTime' | 'timeZone' | 'isOff'
>): { startUtcMs: number; endUtcMs: number; valid: boolean } {
  if (draft.isOff) {
    return { startUtcMs: Number.NaN, endUtcMs: Number.NaN, valid: true };
  }
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (
    !dateRe.test(draft.startDate) ||
    !dateRe.test(draft.endDate) ||
    !timeRe.test(draft.startTime) ||
    !timeRe.test(draft.endTime)
  ) {
    return { startUtcMs: Number.NaN, endUtcMs: Number.NaN, valid: false };
  }
  const tz = isValidTimeZoneName(draft.timeZone) ? draft.timeZone : DEFAULT_TIME_ZONE;
  const startUtcMs = resolveWallClockToUtcMs(draft.startDate, draft.startTime, tz, true);
  const endUtcMs = resolveWallClockToUtcMs(draft.endDate, draft.endTime, tz, true);
  return {
    startUtcMs,
    endUtcMs,
    valid: !Number.isNaN(startUtcMs) && !Number.isNaN(endUtcMs) && endUtcMs > startUtcMs,
  };
}

function buildCodeLookup(rosterCodes: RosterCode[]): Map<string, RosterCode> {
  const map = new Map<string, RosterCode>();
  for (const rc of rosterCodes) {
    const key = normalizeRosterCode(rc.code);
    if (key) map.set(key, rc);
  }
  return map;
}

function normalizeClientHHMM(
  raw: string,
  allowMidnight24: boolean
): { hhmm: string; rolledNextDay: boolean } {
  const s = (raw || '').trim();
  if (!s) return { hhmm: '', rolledNextDay: false };
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s);
  if (!m) return { hhmm: '', rolledNextDay: false };
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (allowMidnight24 && h === 24 && min === 0) {
    return { hhmm: '00:00', rolledNextDay: true };
  }
  if (h < 0 || h > 23 || min < 0 || min > 59) return { hhmm: '', rolledNextDay: false };
  return {
    hhmm: `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`,
    rolledNextDay: false,
  };
}

/**
 * Applies a single user-taught RosterCode definition onto a draft entry,
 * updating label, times, category, away/off flags, and clearing unknown_code uncertainty.
 */
export function applyRosterCodeToDraft(
  draft: RosterDraftItem,
  rosterCode: RosterCode
): RosterDraftItem {
  const nextIsOff = Boolean(rosterCode.isOff);
  const nextStartTime = nextIsOff ? '' : rosterCode.startTime || draft.startTime;
  const nextEndTime = nextIsOff ? '' : rosterCode.endTime || draft.endTime;
  let nextEndDate = draft.endDate || draft.startDate;
  if (!nextIsOff && draft.startDate && nextStartTime && nextEndTime) {
    if (!rosterCode.isAwayFromHome || nextEndDate < draft.startDate) {
      nextEndDate = nextEndTime <= nextStartTime ? addDays(draft.startDate, 1) : draft.startDate;
    }
  }

  const nextUncertainties = draft.uncertainties.filter((u) => {
    if (u === 'unknown_code') return false;
    if (u === 'time' && (nextIsOff || (nextStartTime && nextEndTime))) return false;
    return true;
  });

  const nextDraft: RosterDraftItem = {
    ...draft,
    label: sanitizeSimpleLabel(rosterCode.label),
    isOff: nextIsOff,
    isAwayFromHome: Boolean(rosterCode.isAwayFromHome),
    kind: rosterCode.isAwayFromHome ? 'trip' : 'shift',
    shiftCategory: nextIsOff ? 'off' : rosterCode.shiftCategory,
    startTime: nextStartTime,
    endTime: nextEndTime,
    endDate: nextEndDate,
    uncertainties: nextUncertainties,
    uncertaintyNote: nextUncertainties.length === 0 ? '' : draft.uncertaintyNote,
    selected: nextIsOff ? false : draft.selected,
  };

  if (!nextIsOff && resolveDraftUtcRange(nextDraft).valid) {
    nextDraft.selected = true;
  }

  return nextDraft;
}

/**
 * Converts raw Gemini screenshot extractions into editable drafts,
 * applies any already-learned roster codes, and runs deterministic uncertainty checks.
 */
export function buildDraftsFromScreenshot(params: {
  rawEntries: RawGeminiRosterEntry[];
  homeTimeZone: string;
  detectedTimeZoneHint?: string;
  rosterCodes: RosterCode[];
  existingPartnerShifts: PartnerShift[];
}): RosterDraftItem[] {
  const homeTz = params.homeTimeZone || DEFAULT_TIME_ZONE;
  const codeLookup = buildCodeLookup(params.rosterCodes);
  const hintTz =
    params.detectedTimeZoneHint && isValidTimeZoneName(params.detectedTimeZoneHint)
      ? params.detectedTimeZoneHint.toUpperCase() === 'GMT'
        ? 'UTC'
        : params.detectedTimeZoneHint
      : '';

  const slotCountByDate = new Map<string, number>();

  const initialDrafts: RosterDraftItem[] = params.rawEntries.map((raw, idx) => {
    const rawCode = normalizeRosterCode(raw.rawCode || '');
    const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(raw.startDate) ? raw.startDate : '';
    const slot = dateKey ? slotCountByDate.get(dateKey) ?? 0 : idx;
    if (dateKey) slotCountByDate.set(dateKey, slot + 1);

    const entryTzRaw = raw.detectedTimeZone?.trim() || '';
    const resolvedTz = isValidTimeZoneName(entryTzRaw)
      ? entryTzRaw.toUpperCase() === 'GMT'
        ? 'UTC'
        : entryTzRaw
      : hintTz || homeTz;

    const isOff = Boolean(raw.isOff) || raw.shiftCategory === 'off';
    const normStart = isOff ? { hhmm: '', rolledNextDay: false } : normalizeClientHHMM(raw.startTime, false);
    const normEnd = isOff ? { hhmm: '', rolledNextDay: false } : normalizeClientHHMM(raw.endTime, true);
    let endDateKey = /^\d{4}-\d{2}-\d{2}$/.test(raw.endDate) ? raw.endDate : dateKey;

    if (!isOff && dateKey && normStart.hhmm && normEnd.hhmm) {
      if (
        !endDateKey ||
        endDateKey < dateKey ||
        (endDateKey === dateKey && (normEnd.rolledNextDay || normEnd.hhmm <= normStart.hhmm))
      ) {
        endDateKey = addDays(dateKey, 1);
      }
    }

    const uncertainties = new Set<RosterUncertaintyFlag>(raw.uncertainties || []);
    if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(endDateKey || dateKey)) {
      uncertainties.add('date');
    }
    if (!entryTzRaw && !hintTz && !isOff) {
      uncertainties.add('timezone');
    }
    if (!isOff && (!normStart.hhmm || !normEnd.hhmm)) {
      uncertainties.add('time');
    }

    const externalUid = dateKey
      ? `ss:${dateKey}:${slot}`
      : `ss:unknown:${idx}:${rawCode || 'duty'}`;
    const docId = `ss_${makeDeterministicIcsDocId(externalUid).slice(4)}`;

    let draft: RosterDraftItem = {
      draftId: `draft_ss_${idx}_${externalUid}`,
      source: 'screenshot',
      rawCode,
      label: sanitizeSimpleLabel(raw.label || rawCode || 'Duty'),
      startDate: dateKey,
      startTime: normStart.hhmm,
      endDate: endDateKey,
      endTime: normEnd.hhmm,
      timeZone: resolvedTz,
      kind: raw.kind === 'trip' || raw.isAwayFromHome ? 'trip' : 'shift',
      shiftCategory: isOff ? 'off' : raw.shiftCategory,
      isOff,
      isAwayFromHome: Boolean(raw.isAwayFromHome) || raw.kind === 'trip',
      uncertainties: Array.from(uncertainties),
      uncertaintyNote: raw.uncertaintyNote || '',
      matchStatus: 'new',
      externalUid,
      docId,
      selected: !isOff,
    };

    // Apply user-taught roster code automatically if matched
    const candidateCode = rawCode || (draft.label.length <= 8 ? normalizeRosterCode(draft.label) : '');
    const learned = candidateCode ? codeLookup.get(candidateCode) : undefined;
    if (learned) {
      draft = applyRosterCodeToDraft(draft, learned);
    } else if (rawCode && !draft.isOff && (!draft.startTime || !draft.endTime)) {
      if (!draft.uncertainties.includes('unknown_code')) {
        draft.uncertainties.push('unknown_code');
      }
    }

    // Do not auto-select incomplete rows (missing date/time) so valid shifts can still be saved immediately.
    // Once the user enters times or teaches the code, the row is automatically selected.
    if (!draft.isOff && !resolveDraftUtcRange(draft).valid) {
      draft = { ...draft, selected: false };
    }

    return draft;
  });

  return recomputeDraftMatches(initialDrafts, params.existingPartnerShifts, homeTz, true);
}

/**
 * Converts parsed `.ics` entries into unified editable drafts with timezone & unknown-code flagging.
 */
export function buildDraftsFromIcs(params: {
  entries: ParsedIcsEntry[];
  homeTimeZone: string;
  rosterCodes: RosterCode[];
  existingPartnerShifts: PartnerShift[];
}): RosterDraftItem[] {
  const homeTz = params.homeTimeZone || DEFAULT_TIME_ZONE;
  const codeLookup = buildCodeLookup(params.rosterCodes);

  const initialDrafts: RosterDraftItem[] = params.entries.map((entry, idx) => {
    const startDate = getIsoDateInTimeZone(entry.startUtcMs, homeTz);
    const endDate = getIsoDateInTimeZone(entry.endUtcMs, homeTz);
    const startTime = formatUtcInHomeTimeHHMM(entry.startUtcMs, homeTz);
    const endTime = formatUtcInHomeTimeHHMM(entry.endUtcMs, homeTz);
    const isOff = entry.shiftCategory === 'off';

    const uncertainties: RosterUncertaintyFlag[] = [];
    const notes: string[] = [];

    if (entry.isFloatingTime) {
      uncertainties.push('timezone');
      notes.push('No time zone in file; assumed home time.');
    }

    // Detect short opaque code labels like "E1" or "SBY"
    const normalizedTitle = normalizeRosterCode(entry.title);
    const looksLikeShortCode =
      /^[A-Z0-9]{1,6}$/.test(entry.title.trim()) &&
      !/^(OFF|DAY|REST|WORK|DUTY|TRIP|LATE|EARLY|NIGHT)$/i.test(entry.title.trim());

    let draft: RosterDraftItem = {
      draftId: `draft_ics_${idx}_${entry.docId}`,
      source: 'ics',
      rawCode: looksLikeShortCode ? normalizedTitle : '',
      label: sanitizeSimpleLabel(entry.title),
      startDate,
      startTime: isOff ? '' : startTime,
      endDate,
      endTime: isOff ? '' : endTime,
      timeZone: homeTz,
      kind: entry.kind,
      shiftCategory: entry.shiftCategory,
      isOff,
      isAwayFromHome: entry.isAwayFromHome,
      uncertainties,
      uncertaintyNote: notes.join(' '),
      matchStatus: 'new',
      externalUid: entry.externalUid,
      docId: entry.docId,
      selected: !isOff,
    };

    const learned = normalizedTitle ? codeLookup.get(normalizedTitle) : undefined;
    if (learned) {
      draft = {
        ...draft,
        label: sanitizeSimpleLabel(learned.label),
        isOff: learned.isOff,
        isAwayFromHome: learned.isAwayFromHome || draft.isAwayFromHome,
        kind: learned.isAwayFromHome || draft.isAwayFromHome ? 'trip' : 'shift',
        shiftCategory: learned.isOff ? 'off' : learned.shiftCategory,
      };
    } else if (looksLikeShortCode && !isOff) {
      draft.uncertainties.push('unknown_code');
      draft.uncertaintyNote =
        (draft.uncertaintyNote ? `${draft.uncertaintyNote} ` : '') +
        `Code "${normalizedTitle}" isn't taught yet.`;
    }

    return draft;
  });

  return recomputeDraftMatches(initialDrafts, params.existingPartnerShifts, homeTz, true);
}

/**
 * Matches draft entries against existing `partnerShifts` so re-importing updates
 * existing entries in place instead of creating duplicates.
 */
export function recomputeDraftMatches(
  drafts: RosterDraftItem[],
  existingPartnerShifts: PartnerShift[],
  homeTimeZone: string,
  resetSelectionForUnchanged = false
): RosterDraftItem[] {
  const homeTz = homeTimeZone || DEFAULT_TIME_ZONE;
  const claimedExistingIds = new Set<string>();

  const existingParsed = existingPartnerShifts.map((s) => {
    const startMs = parseUtcOrLocalTimestamp(s.startAt, homeTz);
    const endMs = parseUtcOrLocalTimestamp(s.endAt, homeTz);
    const homeDate = !Number.isNaN(startMs) ? getIsoDateInTimeZone(startMs, homeTz) : '';
    return { shift: s, startMs, endMs, homeDate };
  });

  return drafts.map((draft) => {
    const range = resolveDraftUtcRange(draft);

    // 1. Exact docId or externalUid match
    let matched = existingParsed.find(
      (ex) =>
        !claimedExistingIds.has(ex.shift.id) &&
        (ex.shift.id === draft.docId ||
          (draft.externalUid && ex.shift.externalUid === draft.externalUid))
    );

    // 2. Fallback match for screenshot / roster re-imports on the same home date (updates changed times/codes without duplicating)
    if (!matched && draft.startDate && !draft.isOff) {
      matched = existingParsed.find((ex) => {
        if (claimedExistingIds.has(ex.shift.id)) return false;
        if (ex.homeDate !== draft.startDate) return false;
        if (ex.shift.source === draft.source) return true;
        if (range.valid && !Number.isNaN(ex.startMs) && !Number.isNaN(ex.endMs)) {
          const overlapMs = Math.min(range.endUtcMs, ex.endMs) - Math.max(range.startUtcMs, ex.startMs);
          if (overlapMs >= 30 * 60_000) return true;
        }
        return false;
      });
    }

    if (!matched) {
      return {
        ...draft,
        matchStatus: 'new',
        matchedShiftId: undefined,
        matchedExistingSummary: undefined,
      };
    }

    claimedExistingIds.add(matched.shift.id);
    const ex = matched.shift;
    const cleanTitle = sanitizeSimpleLabel(draft.label);

    const isIdentical =
      !draft.isOff &&
      range.valid &&
      ex.title === cleanTitle &&
      matched.startMs === range.startUtcMs &&
      matched.endMs === range.endUtcMs &&
      ex.kind === draft.kind &&
      ex.shiftCategory === draft.shiftCategory &&
      Boolean(ex.isAwayFromHome) === draft.isAwayFromHome;

    const existingSummary =
      !Number.isNaN(matched.startMs) && !Number.isNaN(matched.endMs)
        ? `${ex.title} (${formatUtcInHomeTimeHHMM(matched.startMs, homeTz)}–${formatUtcInHomeTimeHHMM(
            matched.endMs,
            homeTz
          )})`
        : ex.title;

    return {
      ...draft,
      docId: ex.id,
      matchStatus: isIdentical ? 'unchanged' : 'updated',
      matchedShiftId: ex.id,
      matchedExistingSummary: existingSummary,
      selected: resetSelectionForUnchanged
        ? isIdentical || draft.isOff
          ? false
          : draft.selected
        : draft.selected,
    };
  });
}
