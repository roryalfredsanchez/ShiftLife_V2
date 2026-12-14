import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarArrowUp,
  Check,
  FileUp,
  Globe,
  Plane,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { auth } from '../firebase';
import type { PartnerShift, ShiftCategory, ShiftKind } from '../types';
import {
  importIcsShiftsBatch,
  saveCrewDutyOrTrip,
} from '../services/firestoreService';
import {
  buildIcsImportPreview,
  parseIcsCalendar,
  type IcsPreviewItem,
} from '../utils/icsParser';
import {
  addDays,
  DEFAULT_TIME_ZONE,
  getIsoDateInTimeZone,
  resolveWallClockToUtcMs,
} from '../utils/rotaEngine';
import {
  formatUtcInHomeDateTime,
  formatUtcInHomeTimeHHMM,
  parseUtcOrLocalTimestamp,
} from '../utils/togetherEngine';

interface Props {
  uid: string;
  homeTimeZone: string;
  existingPartnerShifts: PartnerShift[];
  initialTab?: 'manual' | 'ics';
  editingShift?: PartnerShift | null;
  onClose: () => void;
  onSaved?: (message: string) => void;
}

function formatDurationLabel(ms: number): string {
  if (ms <= 0) return '0m';
  const totalMins = Math.round(ms / 60_000);
  const days = Math.floor(totalMins / (24 * 60));
  const hours = Math.floor((totalMins % (24 * 60)) / 60);
  const mins = totalMins % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (mins > 0 && days === 0) parts.push(`${mins}m`);
  return parts.join(' ') || '0m';
}

export const CrewDutyAndImportModal: React.FC<Props> = ({
  uid,
  homeTimeZone,
  existingPartnerShifts,
  initialTab = 'manual',
  editingShift = null,
  onClose,
  onSaved,
}) => {
  const tz = homeTimeZone || DEFAULT_TIME_ZONE;
  const todayIso = useMemo(() => getIsoDateInTimeZone(Date.now(), tz), [tz]);

  const [tab, setTab] = useState<'manual' | 'ics'>(editingShift ? 'manual' : initialTab);

  // Manual duty / multi-day trip state
  const initialStartMs = editingShift ? parseUtcOrLocalTimestamp(editingShift.startAt, tz) : NaN;
  const initialEndMs = editingShift ? parseUtcOrLocalTimestamp(editingShift.endAt, tz) : NaN;

  const [entryKind, setEntryKind] = useState<ShiftKind>(editingShift?.kind ?? 'trip');
  const [title, setTitle] = useState(editingShift?.title ?? '');
  const [departDate, setDepartDate] = useState(
    !Number.isNaN(initialStartMs) ? getIsoDateInTimeZone(initialStartMs, tz) : todayIso
  );
  const [departTime, setDepartTime] = useState(
    !Number.isNaN(initialStartMs) ? formatUtcInHomeTimeHHMM(initialStartMs, tz) : '07:00'
  );
  const [returnDate, setReturnDate] = useState(
    !Number.isNaN(initialEndMs)
      ? getIsoDateInTimeZone(initialEndMs, tz)
      : addDays(todayIso, 2)
  );
  const [returnTime, setReturnTime] = useState(
    !Number.isNaN(initialEndMs) ? formatUtcInHomeTimeHHMM(initialEndMs, tz) : '18:00'
  );
  const [isAwayFromHome, setIsAwayFromHome] = useState(
    editingShift ? Boolean(editingShift.isAwayFromHome || editingShift.kind === 'trip') : true
  );
  const [shiftCategory, setShiftCategory] = useState<ShiftCategory>(
    editingShift?.shiftCategory ?? 'travel'
  );
  const [location, setLocation] = useState(editingShift?.location ?? '');
  const [savingManual, setSavingManual] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);

  // ICS file / feed import state
  const [feedUrl, setFeedUrl] = useState('');
  const [fetchingFeed, setFetchingFeed] = useState(false);
  const [icsError, setIcsError] = useState<string | null>(null);
  const [icsSourceLabel, setIcsSourceLabel] = useState<string | null>(null);
  const [previewItems, setPreviewItems] = useState<IcsPreviewItem[]>([]);
  const [skippedMeta, setSkippedMeta] = useState<{ cancelled: number; invalid: number } | null>(
    null
  );
  const [savingIcs, setSavingIcs] = useState(false);

  const manualRange = useMemo(() => {
    if (!departDate || !departTime || !returnDate || !returnTime) return null;
    const startUtcMs = resolveWallClockToUtcMs(departDate, departTime, tz, true);
    const endUtcMs = resolveWallClockToUtcMs(returnDate, returnTime, tz, true);
    return {
      startUtcMs,
      endUtcMs,
      valid: !Number.isNaN(startUtcMs) && !Number.isNaN(endUtcMs) && endUtcMs > startUtcMs,
      durationMs: endUtcMs - startUtcMs,
      startUtcIso: !Number.isNaN(startUtcMs) ? new Date(startUtcMs).toISOString() : '',
      endUtcIso: !Number.isNaN(endUtcMs) ? new Date(endUtcMs).toISOString() : '',
    };
  }, [departDate, departTime, returnDate, returnTime, tz]);

  const handleKindSwitch = (nextKind: ShiftKind) => {
    setEntryKind(nextKind);
    if (nextKind === 'trip') {
      setIsAwayFromHome(true);
      setShiftCategory('travel');
      if (returnDate <= departDate) {
        setReturnDate(addDays(departDate, 2));
      }
    } else {
      setIsAwayFromHome(false);
      setShiftCategory('day');
      setReturnDate(departDate);
      setReturnTime('19:00');
    }
  };

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualError(null);
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setManualError('Enter a simple label (for example, "LHR–JFK trip" or "Early duty").');
      return;
    }
    if (!manualRange || !manualRange.valid) {
      setManualError('Return date and time must be after departure.');
      return;
    }

    setSavingManual(true);
    try {
      await saveCrewDutyOrTrip(uid, {
        id: editingShift?.id,
        title: trimmedTitle,
        kind: entryKind,
        shiftCategory: isAwayFromHome ? 'travel' : shiftCategory,
        startAtUtc: manualRange.startUtcIso,
        endAtUtc: manualRange.endUtcIso,
        location: location.trim() || (isAwayFromHome ? 'Away from home' : ''),
        isAwayFromHome,
      });
      onSaved?.(editingShift ? 'Duty updated.' : 'Duty saved in UTC.');
      onClose();
    } catch (err) {
      setManualError(err instanceof Error ? err.message : 'Could not save entry.');
    } finally {
      setSavingManual(false);
    }
  };

  const processIcsRawText = (rawText: string, sourceLabel: string) => {
    setIcsError(null);
    if (!rawText.includes('BEGIN:VCALENDAR')) {
      setIcsError('This does not look like a valid .ics calendar file.');
      return;
    }
    const parsed = parseIcsCalendar(rawText, tz);
    if (parsed.entries.length === 0) {
      setIcsError('No valid calendar entries were found in this file.');
      return;
    }
    const preview = buildIcsImportPreview(parsed.entries, existingPartnerShifts);
    setPreviewItems(preview);
    setSkippedMeta({ cancelled: parsed.skippedCancelled, invalid: parsed.skippedInvalid });
    setIcsSourceLabel(sourceLabel);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIcsError(null);
    if (file.size > 2 * 1024 * 1024) {
      setIcsError('Calendar file is larger than 2 MB.');
      return;
    }
    try {
      const text = await file.text();
      processIcsRawText(text, file.name);
    } catch {
      setIcsError('Could not read the selected file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleFetchFeed = async (e: React.FormEvent) => {
    e.preventDefault();
    setIcsError(null);
    const trimmed = feedUrl.trim();
    if (!trimmed) {
      setIcsError('Paste an https:// or webcal:// calendar feed link.');
      return;
    }
    setFetchingFeed(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        setIcsError('Please sign in again before fetching a calendar feed.');
        return;
      }
      const res = await fetch('/api/fetch-ics', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          'X-Requested-With': 'ShiftLife-ICS-Import',
        },
        body: JSON.stringify({ url: trimmed }),
      });
      const data = (await res.json().catch(() => null)) as
        | { icsText?: string; error?: string }
        | null;

      if (!res.ok || !data?.icsText) {
        setIcsError(data?.error || 'Could not load that calendar feed.');
        return;
      }
      processIcsRawText(data.icsText, 'Calendar feed');
    } catch {
      setIcsError('Network error while loading the calendar feed.');
    } finally {
      setFetchingFeed(false);
    }
  };

  const previewCounts = useMemo(() => {
    let newCount = 0;
    let updatedCount = 0;
    let unchangedCount = 0;
    let selectedActionable = 0;

    for (const item of previewItems) {
      if (item.status === 'new') newCount++;
      else if (item.status === 'updated') updatedCount++;
      else unchangedCount++;
      if (item.selected && item.status !== 'unchanged') selectedActionable++;
    }
    return { newCount, updatedCount, unchangedCount, selectedActionable };
  }, [previewItems]);

  const handleTogglePreviewSelect = (docId: string) => {
    setPreviewItems((prev) =>
      prev.map((item) =>
        item.entry.docId === docId ? { ...item, selected: !item.selected } : item
      )
    );
  };

  const handleEditPreviewTitle = (docId: string, nextTitle: string) => {
    setPreviewItems((prev) =>
      prev.map((item) =>
        item.entry.docId === docId
          ? {
              ...item,
              entry: { ...item.entry, title: nextTitle.slice(0, 80) },
              status: item.status === 'unchanged' ? 'updated' : item.status,
              selected: true,
            }
          : item
      )
    );
  };

  const handleTogglePreviewAway = (docId: string) => {
    setPreviewItems((prev) =>
      prev.map((item) => {
        if (item.entry.docId !== docId) return item;
        const nextAway = !item.entry.isAwayFromHome;
        return {
          ...item,
          entry: {
            ...item.entry,
            isAwayFromHome: nextAway,
            kind: nextAway ? 'trip' : 'shift',
            shiftCategory: nextAway ? 'travel' : 'day',
            location: nextAway ? 'Away from home' : '',
          },
          status: item.status === 'unchanged' ? 'updated' : item.status,
          selected: true,
        };
      })
    );
  };

  const handleSavePreview = async () => {
    setSavingIcs(true);
    setIcsError(null);
    try {
      const result = await importIcsShiftsBatch(uid, previewItems);
      const summaryText =
        result.created === 0 && result.updated === 0
          ? 'Everything was already up to date.'
          : `Imported ${result.created} new and updated ${result.updated} existing entries.`;
      onSaved?.(summaryText);
      onClose();
    } catch (err) {
      setIcsError(err instanceof Error ? err.message : 'Could not save imported entries.');
    } finally {
      setSavingIcs(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Add duty, trip, or import calendar"
    >
      <div className="w-full sm:max-w-xl max-h-[92vh] bg-[#F4F7FA] dark:bg-[#0E1729] border border-slate-900/10 dark:border-white/10 rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 pt-5 pb-3 border-b border-slate-900/[0.07] dark:border-white/[0.07] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[#0F172A] dark:text-[#F1F4F8]">
              {editingShift ? 'Edit duty or trip' : 'Duties, trips & roster import'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              Shown in {tz} · stored in UTC
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="tap-press min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Switcher */}
        {!editingShift && (
          <div className="px-5 pt-3">
            <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-900/[0.06] dark:bg-white/[0.05]">
              <button
                type="button"
                onClick={() => setTab('manual')}
                className={`tap-press min-h-[40px] rounded-lg text-sm font-medium flex items-center justify-center gap-2 cursor-pointer ${
                  tab === 'manual'
                    ? 'bg-white dark:bg-[#17233B] text-[#0F172A] dark:text-[#F1F4F8] shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Plane className="w-4 h-4" strokeWidth={1.75} />
                <span>Manual duty or trip</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('ics')}
                className={`tap-press min-h-[40px] rounded-lg text-sm font-medium flex items-center justify-center gap-2 cursor-pointer ${
                  tab === 'ics'
                    ? 'bg-white dark:bg-[#17233B] text-[#0F172A] dark:text-[#F1F4F8] shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <CalendarArrowUp className="w-4 h-4" strokeWidth={1.75} />
                <span>Import .ics / feed</span>
              </button>
            </div>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {tab === 'manual' ? (
            <form id="manual-crew-form" onSubmit={handleSaveManual} className="space-y-4">
              {/* Type toggle */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => handleKindSwitch('trip')}
                  className={`tap-press min-h-[48px] px-3.5 py-2.5 rounded-xl border text-left cursor-pointer ${
                    entryKind === 'trip'
                      ? 'border-amber-500/70 bg-amber-500/10 text-[#0F172A] dark:text-[#F1F4F8]'
                      : 'border-slate-900/10 dark:border-white/10 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <p className="text-sm font-semibold">Multi-day trip</p>
                  <p className="text-xs opacity-75">Overnight stay away</p>
                </button>
                <button
                  type="button"
                  onClick={() => handleKindSwitch('shift')}
                  className={`tap-press min-h-[48px] px-3.5 py-2.5 rounded-xl border text-left cursor-pointer ${
                    entryKind === 'shift'
                      ? 'border-amber-500/70 bg-amber-500/10 text-[#0F172A] dark:text-[#F1F4F8]'
                      : 'border-slate-900/10 dark:border-white/10 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <p className="text-sm font-semibold">Single duty</p>
                  <p className="text-xs opacity-75">Day, night, or standby</p>
                </button>
              </div>

              {/* Simple label */}
              <div>
                <label
                  htmlFor="crew-title"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                >
                  Label
                </label>
                <input
                  id="crew-title"
                  type="text"
                  maxLength={100}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={entryKind === 'trip' ? 'e.g. LHR–JFK 3-day trip' : 'e.g. Early flight duty'}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-[#131F36] border border-slate-900/10 dark:border-white/10 text-sm text-[#0F172A] dark:text-[#F1F4F8] focus:outline-none focus:border-amber-500"
                />
              </div>

              {/* Departure */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="crew-depart-date"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                  >
                    Departure date ({tz.split('/').pop()?.replace('_', ' ')})
                  </label>
                  <input
                    id="crew-depart-date"
                    type="date"
                    value={departDate}
                    onChange={(e) => {
                      setDepartDate(e.target.value);
                      if (returnDate < e.target.value) setReturnDate(e.target.value);
                    }}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#131F36] border border-slate-900/10 dark:border-white/10 text-sm tabular-nums text-[#0F172A] dark:text-[#F1F4F8]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="crew-depart-time"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                  >
                    Departure time
                  </label>
                  <input
                    id="crew-depart-time"
                    type="time"
                    value={departTime}
                    onChange={(e) => setDepartTime(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#131F36] border border-slate-900/10 dark:border-white/10 text-sm tabular-nums text-[#0F172A] dark:text-[#F1F4F8]"
                  />
                </div>
              </div>

              {/* Return */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="crew-return-date"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                  >
                    Return date
                  </label>
                  <input
                    id="crew-return-date"
                    type="date"
                    value={returnDate}
                    min={departDate}
                    onChange={(e) => setReturnDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#131F36] border border-slate-900/10 dark:border-white/10 text-sm tabular-nums text-[#0F172A] dark:text-[#F1F4F8]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="crew-return-time"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                  >
                    Return time
                  </label>
                  <input
                    id="crew-return-time"
                    type="time"
                    value={returnTime}
                    onChange={(e) => setReturnTime(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#131F36] border border-slate-900/10 dark:border-white/10 text-sm tabular-nums text-[#0F172A] dark:text-[#F1F4F8]"
                  />
                </div>
              </div>

              {/* Away from home & duty type */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-white dark:bg-[#131F36] border border-slate-900/[0.07] dark:border-white/[0.07]">
                <label className="flex items-center gap-3 cursor-pointer min-h-[40px]">
                  <input
                    type="checkbox"
                    checked={isAwayFromHome}
                    onChange={(e) => {
                      setIsAwayFromHome(e.target.checked);
                      if (e.target.checked) {
                        setEntryKind('trip');
                        setShiftCategory('travel');
                      }
                    }}
                    className="w-5 h-5 rounded accent-amber-500"
                  />
                  <div>
                    <p className="text-sm font-medium text-[#0F172A] dark:text-[#F1F4F8]">
                      Away from home overnight
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Blocks the whole span from shared Together time
                    </p>
                  </div>
                </label>

                {!isAwayFromHome && (
                  <select
                    aria-label="Duty type"
                    value={shiftCategory}
                    onChange={(e) => setShiftCategory(e.target.value as ShiftCategory)}
                    className="min-h-[40px] px-3 rounded-lg bg-[#F4F7FA] dark:bg-[#0E1729] border border-slate-900/10 dark:border-white/10 text-xs font-medium text-[#0F172A] dark:text-[#F1F4F8]"
                  >
                    <option value="day">Day duty</option>
                    <option value="night">Night duty (adds sleep buffer)</option>
                    <option value="on_call">Standby</option>
                  </select>
                )}
              </div>

              {/* Optional short location */}
              <div>
                <label
                  htmlFor="crew-location"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                >
                  Base or route (optional)
                </label>
                <input
                  id="crew-location"
                  type="text"
                  maxLength={100}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="e.g. Heathrow T5 or New York layover"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-[#131F36] border border-slate-900/10 dark:border-white/10 text-sm text-[#0F172A] dark:text-[#F1F4F8] focus:outline-none focus:border-amber-500"
                />
              </div>

              {/* UTC storage confirmation summary */}
              {manualRange?.valid && (
                <div className="px-3.5 py-2.5 rounded-xl bg-slate-900/[0.04] dark:bg-white/[0.04] text-xs text-slate-600 dark:text-slate-300 tabular-nums flex items-center justify-between gap-2">
                  <span>Duration: {formatDurationLabel(manualRange.durationMs)}</span>
                  <span className="text-slate-500 dark:text-slate-400">
                    UTC: {manualRange.startUtcIso.slice(11, 16)}Z → {manualRange.endUtcIso.slice(11, 16)}Z
                  </span>
                </div>
              )}

              {manualError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{manualError}</span>
                </div>
              )}
            </form>
          ) : (
            <div className="space-y-5">
              {/* Privacy guarantee */}
              <div className="p-3.5 rounded-xl bg-teal-500/[0.08] border border-teal-500/20 flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  Imports only start/end times and a simple label. Never asks for an employer login.
                  Re-importing updates existing entries without duplicating them.
                </p>
              </div>

              {/* Source 1: Upload .ics file */}
              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Option 1 · Upload a calendar file (.ics)
                </p>
                <label className="tap-press min-h-[52px] px-4 py-3 rounded-xl border border-dashed border-slate-400/50 dark:border-white/20 bg-white/70 dark:bg-[#131F36]/70 hover:border-amber-500/60 flex items-center justify-center gap-2.5 text-sm font-medium text-[#0F172A] dark:text-[#F1F4F8] cursor-pointer">
                  <FileUp className="w-4 h-4 text-amber-600 dark:text-amber-400" strokeWidth={1.8} />
                  <span>Choose .ics file</span>
                  <input
                    type="file"
                    accept=".ics,text/calendar"
                    onChange={handleFileUpload}
                    className="sr-only"
                  />
                </label>
              </div>

              {/* Source 2: Calendar feed URL */}
              <form onSubmit={handleFetchFeed} className="space-y-2">
                <label
                  htmlFor="ics-feed-url"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400"
                >
                  Option 2 · Load from a read-only calendar feed link
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Globe className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="ics-feed-url"
                      type="url"
                      value={feedUrl}
                      onChange={(e) => setFeedUrl(e.target.value)}
                      placeholder="https://... or webcal://..."
                      className="w-full min-h-[44px] pl-9 pr-3 rounded-xl bg-white dark:bg-[#131F36] border border-slate-900/10 dark:border-white/10 text-sm text-[#0F172A] dark:text-[#F1F4F8] focus:outline-none focus:border-amber-500"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={fetchingFeed}
                    className="tap-press min-h-[44px] px-4 rounded-xl bg-slate-900/[0.08] dark:bg-white/[0.1] hover:bg-slate-900/[0.12] dark:hover:bg-white/[0.14] text-sm font-medium text-[#0F172A] dark:text-[#F1F4F8] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className={`w-4 h-4 ${fetchingFeed ? 'animate-spin' : ''}`} />
                    <span>{fetchingFeed ? 'Loading' : 'Preview'}</span>
                  </button>
                </div>
              </form>

              {icsError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{icsError}</span>
                </div>
              )}

              {/* Preview Before Saving */}
              {previewItems.length > 0 && (
                <div className="space-y-3 pt-2 border-t border-slate-900/[0.07] dark:border-white/[0.07]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F4F8]">
                        Preview ({icsSourceLabel})
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {previewCounts.newCount} new · {previewCounts.updatedCount} updated ·{' '}
                        {previewCounts.unchangedCount} already saved
                        {skippedMeta && skippedMeta.cancelled > 0
                          ? ` · ${skippedMeta.cancelled} cancelled skipped`
                          : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewItems([]);
                        setIcsSourceLabel(null);
                      }}
                      className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>

                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {previewItems.map((item) => {
                      const statusText =
                        item.status === 'new'
                          ? 'New'
                          : item.status === 'updated'
                            ? 'Updated'
                            : 'Unchanged';
                      const statusClass =
                        item.status === 'new'
                          ? 'text-teal-700 dark:text-teal-300'
                          : item.status === 'updated'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-slate-400 dark:text-slate-500';

                      return (
                        <div
                          key={item.entry.docId}
                          className={`p-3 rounded-xl border ${
                            item.selected && item.status !== 'unchanged'
                              ? 'border-slate-900/15 dark:border-white/15 bg-white dark:bg-[#131F36]'
                              : 'border-slate-900/[0.06] dark:border-white/[0.06] bg-white/50 dark:bg-[#131F36]/50 opacity-75'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <input
                              type="checkbox"
                              aria-label={`Include ${item.entry.title}`}
                              checked={item.selected}
                              disabled={item.status === 'unchanged'}
                              onChange={() => handleTogglePreviewSelect(item.entry.docId)}
                              className="w-4 h-4 mt-1 rounded accent-amber-500 shrink-0"
                            />
                            <div className="flex-1 min-w-0 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <input
                                  type="text"
                                  aria-label="Entry label"
                                  value={item.entry.title}
                                  onChange={(e) =>
                                    handleEditPreviewTitle(item.entry.docId, e.target.value)
                                  }
                                  className="flex-1 min-w-0 bg-transparent text-sm font-medium text-[#0F172A] dark:text-[#F1F4F8] border-b border-transparent focus:border-amber-500 focus:outline-none"
                                />
                                <span className={`text-xs font-medium shrink-0 ${statusClass}`}>
                                  {statusText}
                                </span>
                              </div>
                              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                                {formatUtcInHomeDateTime(item.entry.startUtcMs, tz)} →{' '}
                                {formatUtcInHomeDateTime(item.entry.endUtcMs, tz)} (
                                {formatDurationLabel(item.entry.endUtcMs - item.entry.startUtcMs)})
                              </p>
                              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={item.entry.isAwayFromHome}
                                  onChange={() => handleTogglePreviewAway(item.entry.docId)}
                                  className="w-3.5 h-3.5 rounded accent-amber-500"
                                />
                                <span>Away from home overnight</span>
                              </label>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-4 border-t border-slate-900/[0.07] dark:border-white/[0.07] flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="tap-press min-h-[44px] px-4 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
          >
            Cancel
          </button>

          {tab === 'manual' ? (
            <button
              type="submit"
              form="manual-crew-form"
              disabled={savingManual || !manualRange?.valid}
              className="tap-press min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#0B1220] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-40"
            >
              <Check className="w-4 h-4" strokeWidth={2.2} />
              <span>{savingManual ? 'Saving...' : editingShift ? 'Save changes' : 'Save entry'}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={savingIcs || previewCounts.selectedActionable === 0}
              onClick={handleSavePreview}
              className="tap-press min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#0B1220] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-40"
            >
              <Check className="w-4 h-4" strokeWidth={2.2} />
              <span>
                {savingIcs
                  ? 'Saving...'
                  : previewCounts.selectedActionable > 0
                    ? `Save ${previewCounts.selectedActionable} ${
                        previewCounts.selectedActionable === 1 ? 'entry' : 'entries'
                      }`
                    : 'Nothing new to save'}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
