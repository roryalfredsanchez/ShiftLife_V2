import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Lock,
  Moon,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  DayOverride,
  DayOverrideType,
  ManualShift,
  PartnerAvailability,
  PartnerShift,
  ResolvedRotaDay,
  RotaConfig,
  RotaPattern,
  ShiftColor,
  ShiftType,
} from '../types';
import {
  deleteDayOverride,
  deleteManualShift,
  deletePartnerShiftOnly,
  saveDayOverride,
  saveManualShift,
} from '../services/firestoreService';
import {
  computeShiftInterval,
  DEFAULT_TIME_ZONE,
  detectClashesForCandidateShift,
  formatMinutesAsHours,
  getCalendarDateDstTransition,
  getIsoDateInTimeZone,
  indexManualShiftsByDate,
  indexOverrides,
  indexShiftTypes,
  resolveEffectivePatternForDate,
  resolveRotaDay,
} from '../utils/rotaEngine';
import {
  computeSwapTogetherImpact,
  extractAvailabilityBuffers,
  formatUtcInHomeDateTime,
  formatUtcInHomeTimeHHMM,
  parseUtcOrLocalTimestamp,
} from '../utils/togetherEngine';
import { getShiftColorStyle, SHIFT_COLORS } from '../utils/shiftColors';
import { SwapImpactPreviewCard } from './SwapImpactPreviewCard';

interface Props {
  uid: string;
  shiftTypes: ShiftType[];
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  myPartnerShifts?: PartnerShift[];
  homeTimeZone?: string;
  hasPartner?: boolean;
  partnerDisplayName?: string | null;
  myAvailability?: PartnerAvailability | null;
  partnerAvailability?: PartnerAvailability | null;
  partnerRotaConfig?: RotaConfig | null;
  partnerRotaPatterns?: RotaPattern[];
  partnerShiftTypes?: ShiftType[];
  partnerManualShifts?: ManualShift[];
  partnerShifts?: PartnerShift[];
  isOnline: boolean;
  initialSelectedDate: string | null;
  onClearInitialSelectedDate: () => void;
  onOpenQuickAdd: (initialDate?: string) => void;
  onOpenRosterImport?: (tab?: 'screenshot' | 'ics' | 'codes') => void;
}

const WEEKDAYS_MON_FIRST = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const OVERRIDE_OPTIONS: Array<{
  type: DayOverrideType;
  label: string;
  hint: string;
}> = [
  { type: 'swap', label: 'Swap', hint: 'Trade pattern shift or swap to Off' },
  { type: 'annual_leave', label: 'Annual leave', hint: 'Booked holiday (private)' },
  { type: 'sickness', label: 'Sickness', hint: 'Sick day (private)' },
  { type: 'overtime', label: 'Overtime', hint: 'Pattern overtime replacement' },
];

interface MonthOption {
  year: number;
  month: number;
  key: string;
  label: string;
}

function buildMonthRange(centerYear: number, centerMonth: number): MonthOption[] {
  const list: MonthOption[] = [];
  for (let offset = -3; offset <= 18; offset++) {
    const dt = new Date(Date.UTC(centerYear, centerMonth - 1 + offset, 1));
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + 1;
    const key = `${y}-${String(m).padStart(2, '0')}`;
    const label = new Intl.DateTimeFormat('en-GB', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(dt);
    list.push({ year: y, month: m, key, label });
  }
  return list;
}

function formatFullDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export const ShiftCalendarView: React.FC<Props> = ({
  uid,
  shiftTypes,
  rotaConfig,
  rotaPatterns,
  dayOverrides,
  manualShifts,
  myPartnerShifts = [],
  homeTimeZone,
  hasPartner = false,
  partnerDisplayName = null,
  myAvailability = null,
  partnerAvailability = null,
  partnerRotaConfig = null,
  partnerRotaPatterns = [],
  partnerShiftTypes = [],
  partnerManualShifts = [],
  partnerShifts = [],
  isOnline,
  initialSelectedDate,
  onClearInitialSelectedDate,
  onOpenQuickAdd,
  onOpenRosterImport,
}) => {
  const timeZone = homeTimeZone || rotaConfig?.timeZone || DEFAULT_TIME_ZONE;
  const hasAnyPattern = Boolean(rotaConfig) || rotaPatterns.length > 0;
  const todayIso = useMemo(() => getIsoDateInTimeZone(Date.now(), timeZone), [timeZone]);
  const [todayYear, todayMonth] = useMemo(() => {
    const [y, m] = todayIso.split('-').map(Number);
    return [y, m];
  }, [todayIso]);

  const monthOptions = useMemo(
    () => buildMonthRange(todayYear, todayMonth),
    [todayYear, todayMonth]
  );

  const [monthIdx, setMonthIdx] = useState<number>(3);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [sheetTab, setSheetTab] = useState<'manual' | 'override'>('manual');

  // --- Manual / One-Off shift form inside Day Sheet ---
  const [editingManualId, setEditingManualId] = useState<string | null>(null);
  const [msTitle, setMsTitle] = useState('Shift');
  const [msCode, setMsCode] = useState('SHF');
  const [msStartTime, setMsStartTime] = useState('09:00');
  const [msEndTime, setMsEndTime] = useState('17:00');
  const [msBreakMins, setMsBreakMins] = useState(30);
  const [msColor, setMsColor] = useState<ShiftColor>('sky');
  const [savingMs, setSavingMs] = useState(false);
  const [msError, setMsError] = useState<string | null>(null);

  // --- Override form inside Day Sheet ---
  const [ovType, setOvType] = useState<DayOverrideType>('annual_leave');
  const [ovShiftTypeId, setOvShiftTypeId] = useState<string>('');
  const [ovCustomLabel, setOvCustomLabel] = useState<string>('');
  const [ovStartTime, setOvStartTime] = useState<string>('08:00');
  const [ovEndTime, setOvEndTime] = useState<string>('16:00');
  const [ovBreakMins, setOvBreakMins] = useState<number>(30);
  const [ovNote, setOvNote] = useState<string>('');
  const [savingOv, setSavingOv] = useState(false);
  const [ovError, setOvError] = useState<string | null>(null);

  const typesMap = useMemo(() => indexShiftTypes(shiftTypes), [shiftTypes]);
  const overridesMap = useMemo(() => indexOverrides(dayOverrides), [dayOverrides]);
  const manualMap = useMemo(() => indexManualShiftsByDate(manualShifts), [manualShifts]);
  const workingTemplates = useMemo(() => shiftTypes.filter((s) => !s.isOff), [shiftTypes]);

  const importedByDate = useMemo(() => {
    const map: Record<string, PartnerShift[]> = {};
    for (const ps of myPartnerShifts) {
      const startMs = parseUtcOrLocalTimestamp(ps.startAt, timeZone);
      const endMs = parseUtcOrLocalTimestamp(ps.endAt, timeZone);
      if (Number.isNaN(startMs)) continue;
      const startIso = getIsoDateInTimeZone(startMs, timeZone);
      const endIso = !Number.isNaN(endMs) ? getIsoDateInTimeZone(endMs, timeZone) : startIso;
      if (!map[startIso]) map[startIso] = [];
      map[startIso].push(ps);
      // For multi-day trips, also tag intermediate days so calendar reflects away days
      if (ps.isAwayFromHome || ps.kind === 'trip') {
        let cursorMs = startMs + 24 * 60 * 60_000;
        let safety = 0;
        while (!Number.isNaN(endMs) && cursorMs <= endMs && safety < 31) {
          const dIso = getIsoDateInTimeZone(cursorMs, timeZone);
          if (dIso !== startIso) {
            if (!map[dIso]) map[dIso] = [];
            if (!map[dIso].some((x) => x.id === ps.id)) map[dIso].push(ps);
          }
          if (dIso >= endIso) break;
          cursorMs += 24 * 60 * 60_000;
          safety++;
        }
      }
    }
    return map;
  }, [myPartnerShifts, timeZone]);

  useEffect(() => {
    if (!initialSelectedDate) return;
    const key = initialSelectedDate.slice(0, 7);
    const idx = monthOptions.findIndex((m) => m.key === key);
    if (idx >= 0) setMonthIdx(idx);
    setSelectedDate(initialSelectedDate);
    onClearInitialSelectedDate();
  }, [initialSelectedDate, monthOptions, onClearInitialSelectedDate]);

  const activeMonth = monthOptions[monthIdx] ?? monthOptions[3];

  const calendarGrid = useMemo(() => {
    const { year, month } = activeMonth;
    const firstUtc = new Date(Date.UTC(year, month - 1, 1));
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const startWeekday = (firstUtc.getUTCDay() + 6) % 7;

    const leadingBlanks = Array.from({ length: startWeekday }, (_, i) => i);
    const days: ResolvedRotaDay[] = [];

    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      days.push(
        resolveRotaDay(iso, rotaConfig, typesMap, overridesMap, manualMap, rotaPatterns, timeZone)
      );
    }

    return { leadingBlanks, days };
  }, [activeMonth, rotaConfig, typesMap, overridesMap, manualMap, rotaPatterns, timeZone]);

  const monthStats = useMemo(() => {
    let shiftCount = 0;
    let offCount = 0;
    let paidMinutes = 0;
    let manualCount = 0;
    let clashDays = 0;
    let dstNote: string | null = null;

    for (const d of calendarGrid.days) {
      if (d.shifts.length === 0) {
        offCount++;
      } else {
        shiftCount += d.shifts.length;
        paidMinutes += d.paidMinutes;
      }
      manualCount += d.manualShiftCount;
      if (d.hasClashes) clashDays++;
      const calDst = getCalendarDateDstTransition(d.date, timeZone);
      if (calDst === 'spring_forward') {
        dstNote = `Clocks forward on ${Number(d.date.split('-')[2])} ${activeMonth.label.split(' ')[0]}`;
      } else if (calDst === 'autumn_fall_back') {
        dstNote = `Clocks back on ${Number(d.date.split('-')[2])} ${activeMonth.label.split(' ')[0]}`;
      }
    }
    return { shiftCount, offCount, paidMinutes, manualCount, clashDays, dstNote };
  }, [calendarGrid.days, timeZone, activeMonth.label]);

  const selectedDay = useMemo(() => {
    if (!selectedDate) return null;
    return resolveRotaDay(
      selectedDate,
      rotaConfig,
      typesMap,
      overridesMap,
      manualMap,
      rotaPatterns,
      timeZone
    );
  }, [selectedDate, rotaConfig, typesMap, overridesMap, manualMap, rotaPatterns, timeZone]);

  const activePatternForSelectedDate = useMemo(() => {
    if (!selectedDate) return null;
    return resolveEffectivePatternForDate(selectedDate, rotaConfig, rotaPatterns);
  }, [selectedDate, rotaConfig, rotaPatterns]);

  const activePatternForMonth = useMemo(() => {
    const midIso = `${activeMonth.year}-${String(activeMonth.month).padStart(2, '0')}-15`;
    return resolveEffectivePatternForDate(midIso, rotaConfig, rotaPatterns);
  }, [activeMonth, rotaConfig, rotaPatterns]);

  useEffect(() => {
    if (!selectedDate) return;
    const firstWorking = workingTemplates[0];
    setEditingManualId(null);
    setMsTitle(firstWorking?.name || 'Shift');
    setMsCode(firstWorking?.code || 'SHF');
    setMsStartTime(firstWorking?.startTime || '09:00');
    setMsEndTime(firstWorking?.endTime || '17:00');
    setMsBreakMins(firstWorking?.unpaidBreakMinutes ?? 30);
    setMsColor(firstWorking?.color || 'sky');
    setMsError(null);

    const existingOv = overridesMap[selectedDate];
    setOvError(null);
    if (existingOv) {
      setOvType(existingOv.overrideType);
      setOvShiftTypeId(existingOv.shiftTypeId);
      setOvCustomLabel(existingOv.customLabel);
      setOvStartTime(existingOv.startTime || '08:00');
      setOvEndTime(existingOv.endTime || '16:00');
      setOvBreakMins(existingOv.unpaidBreakMinutes);
      setOvNote(existingOv.note);
    } else {
      setOvType(hasAnyPattern ? 'swap' : 'annual_leave');
      setOvShiftTypeId(firstWorking?.id || '');
      setOvCustomLabel('');
      setOvStartTime(firstWorking?.startTime || '08:00');
      setOvEndTime(firstWorking?.endTime || '16:00');
      setOvBreakMins(firstWorking?.unpaidBreakMinutes ?? 30);
      setOvNote('');
    }
    setSheetTab('manual');
  }, [selectedDate, overridesMap, workingTemplates, hasAnyPattern]);

  const startEditingManual = (ms: ManualShift) => {
    setEditingManualId(ms.id);
    setMsTitle(ms.title);
    setMsCode(ms.code);
    setMsStartTime(ms.startTime);
    setMsEndTime(ms.endTime);
    setMsBreakMins(ms.unpaidBreakMinutes);
    setMsColor(ms.color);
    setMsError(null);
    setSheetTab('manual');
  };

  const manualIntervalPreview = useMemo(() => {
    if (!selectedDate || !msStartTime || !msEndTime) return null;
    try {
      return computeShiftInterval(selectedDate, msStartTime, msEndTime, msBreakMins, timeZone);
    } catch {
      return null;
    }
  }, [selectedDate, msStartTime, msEndTime, msBreakMins, timeZone]);

  const manualCandidateClashes = useMemo(() => {
    if (!selectedDate || !msStartTime || !msEndTime) return [];
    return detectClashesForCandidateShift(
      {
        date: selectedDate,
        title: msTitle.trim() || 'Shift',
        code: msCode.trim() || 'SHF',
        startTime: msStartTime,
        endTime: msEndTime,
        unpaidBreakMinutes: msBreakMins,
        color: msColor,
      },
      rotaConfig,
      shiftTypes,
      dayOverrides,
      manualShifts,
      editingManualId ?? undefined,
      rotaPatterns
    );
  }, [
    selectedDate,
    msTitle,
    msCode,
    msStartTime,
    msEndTime,
    msBreakMins,
    msColor,
    rotaConfig,
    rotaPatterns,
    shiftTypes,
    dayOverrides,
    manualShifts,
    editingManualId,
  ]);

  const handleSaveManualShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDate || !isOnline) return;
    setSavingMs(true);
    setMsError(null);
    try {
      await saveManualShift(uid, {
        id: editingManualId ?? undefined,
        date: selectedDate,
        title: msTitle.trim() || 'Shift',
        code: msCode.trim() || msTitle.trim().slice(0, 3).toUpperCase() || 'SHF',
        startTime: msStartTime,
        endTime: msEndTime,
        unpaidBreakMinutes: msBreakMins,
        color: msColor,
      });
      setEditingManualId(null);
    } catch (err) {
      setMsError(err instanceof Error ? err.message : 'Unable to save shift.');
    } finally {
      setSavingMs(false);
    }
  };

  const handleDeleteManualShift = async (shiftId: string) => {
    if (!isOnline) return;
    await deleteManualShift(uid, shiftId);
    if (editingManualId === shiftId) setEditingManualId(null);
  };

  const handleSelectOverrideShiftType = (id: string) => {
    setOvShiftTypeId(id);
    const st = typesMap[id];
    if (st) {
      setOvStartTime(st.isOff ? '' : st.startTime);
      setOvEndTime(st.isOff ? '' : st.endTime);
      setOvBreakMins(st.isOff ? 0 : st.unpaidBreakMinutes);
    }
  };

  const overrideIntervalPreview = useMemo(() => {
    if (!selectedDate || ovType === 'annual_leave' || ovType === 'sickness') return null;
    if (ovType === 'swap' && ovShiftTypeId && typesMap[ovShiftTypeId]?.isOff) return null;
    if (!ovStartTime || !ovEndTime) return null;
    try {
      return computeShiftInterval(selectedDate, ovStartTime, ovEndTime, ovBreakMins, timeZone);
    } catch {
      return null;
    }
  }, [selectedDate, ovType, ovShiftTypeId, typesMap, ovStartTime, ovEndTime, ovBreakMins, timeZone]);

  const myBuffers = useMemo(() => extractAvailabilityBuffers(myAvailability), [myAvailability]);
  const partnerBuffers = useMemo(
    () => extractAvailabilityBuffers(partnerAvailability),
    [partnerAvailability]
  );

  // Live in-memory swap impact preview on time together (saves NOTHING until user clicks Save swap)
  const swapTogetherImpact = useMemo(() => {
    if (!hasPartner || !selectedDate || sheetTab !== 'override' || ovType !== 'swap') {
      return null;
    }
    const isSwappedToOff = Boolean(ovShiftTypeId && typesMap[ovShiftTypeId]?.isOff);
    if (!isSwappedToOff && (!ovStartTime || !ovEndTime)) {
      return null;
    }
    const candidateOverride: DayOverride = {
      id: selectedDate,
      ownerId: uid,
      date: selectedDate,
      overrideType: 'swap',
      shiftTypeId: ovShiftTypeId,
      customLabel: ovCustomLabel.trim(),
      startTime: isSwappedToOff ? '' : ovStartTime,
      endTime: isSwappedToOff ? '' : ovEndTime,
      unpaidBreakMinutes: isSwappedToOff ? 0 : ovBreakMins,
      note: ovNote.trim(),
    };
    return computeSwapTogetherImpact({
      nowMs: Date.now(),
      homeTimeZone: timeZone,
      mySchedule: {
        rotaConfig,
        rotaPatterns,
        shiftTypes,
        dayOverrides,
        manualShifts,
        partnerShifts: myPartnerShifts,
        buffers: myBuffers,
        homeTimeZone: timeZone,
      },
      partnerSchedule: {
        rotaConfig: partnerRotaConfig,
        rotaPatterns: partnerRotaPatterns,
        shiftTypes: partnerShiftTypes,
        manualShifts: partnerManualShifts,
        partnerShifts,
        buffers: partnerBuffers,
        homeTimeZone: partnerAvailability?.homeTimeZone || partnerRotaConfig?.timeZone || timeZone,
      },
      changes: [{ date: selectedDate, override: candidateOverride }],
    });
  }, [
    hasPartner,
    selectedDate,
    sheetTab,
    ovType,
    ovShiftTypeId,
    typesMap,
    ovStartTime,
    ovEndTime,
    ovBreakMins,
    ovCustomLabel,
    ovNote,
    uid,
    timeZone,
    rotaConfig,
    rotaPatterns,
    shiftTypes,
    dayOverrides,
    manualShifts,
    myPartnerShifts,
    myBuffers,
    partnerRotaConfig,
    partnerRotaPatterns,
    partnerShiftTypes,
    partnerManualShifts,
    partnerShifts,
    partnerBuffers,
    partnerAvailability?.homeTimeZone,
  ]);

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDate || !isOnline) return;
    setSavingOv(true);
    setOvError(null);
    try {
      const isSwappedToOff = ovType === 'swap' && ovShiftTypeId && typesMap[ovShiftTypeId]?.isOff;
      await saveDayOverride(uid, {
        date: selectedDate,
        overrideType: ovType,
        shiftTypeId: ovType === 'swap' || ovType === 'overtime' ? ovShiftTypeId : '',
        customLabel: ovCustomLabel.trim(),
        startTime:
          ovType === 'annual_leave' || ovType === 'sickness' || isSwappedToOff ? '' : ovStartTime,
        endTime:
          ovType === 'annual_leave' || ovType === 'sickness' || isSwappedToOff ? '' : ovEndTime,
        unpaidBreakMinutes:
          ovType === 'annual_leave' || ovType === 'sickness' || isSwappedToOff ? 0 : ovBreakMins,
        note: ovNote.trim(),
      });
      setSelectedDate(null);
    } catch (err) {
      setOvError(err instanceof Error ? err.message : 'Unable to save override.');
    } finally {
      setSavingOv(false);
    }
  };

  const handleRevertOverride = async () => {
    if (!selectedDate || !isOnline) return;
    setSavingOv(true);
    setOvError(null);
    try {
      await deleteDayOverride(uid, selectedDate);
    } catch (err) {
      setOvError(err instanceof Error ? err.message : 'Unable to revert override.');
    } finally {
      setSavingOv(false);
    }
  };

  const selectedDayManualDocs = selectedDate ? manualMap[selectedDate] ?? [] : [];

  return (
    <div className="space-y-5">
      {/* Header + Month Controls + Add Shifts */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {activePatternForMonth ? `${activePatternForMonth.patternName} · ` : 'Flexible schedule · '}
            {timeZone}
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-50 mt-0.5">
            {activeMonth.label}
          </h1>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={!isOnline}
            onClick={() => onOpenQuickAdd()}
            className="min-h-[44px] px-4 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <CalendarPlus className="w-4 h-4" />
            <span>Add shifts</span>
          </button>

          {onOpenRosterImport && (
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => onOpenRosterImport('screenshot')}
              className="min-h-[44px] px-3.5 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] text-slate-800 dark:text-slate-100 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-white/[0.05] cursor-pointer disabled:opacity-40"
            >
              <Upload className="w-4 h-4 text-teal-600 dark:text-teal-400" />
              <span>Import roster</span>
            </button>
          )}

          <button
            type="button"
            disabled={monthIdx <= 0}
            onClick={() => setMonthIdx((i) => Math.max(0, i - 1))}
            aria-label="Previous month"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05] cursor-pointer disabled:opacity-35"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <select
            aria-label="Select month (up to 18 months ahead)"
            value={monthIdx}
            onChange={(e) => setMonthIdx(Number(e.target.value))}
            className="min-h-[44px] rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] px-3 text-sm font-semibold text-slate-900 dark:text-slate-100 cursor-pointer"
          >
            {monthOptions.map((opt, idx) => (
              <option key={opt.key} value={idx}>
                {opt.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={monthIdx >= monthOptions.length - 1}
            onClick={() => setMonthIdx((i) => Math.min(monthOptions.length - 1, i + 1))}
            aria-label="Next month"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05] cursor-pointer disabled:opacity-35"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          {monthIdx !== 3 && (
            <button
              type="button"
              onClick={() => setMonthIdx(3)}
              className="min-h-[44px] px-3.5 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] text-xs font-semibold text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 cursor-pointer"
            >
              Today
            </button>
          )}
        </div>
      </div>

      {/* Monthly Summary Readout */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300 px-0.5">
        <span className="font-mono-tabular font-bold text-slate-900 dark:text-slate-50">
          {monthStats.shiftCount} {monthStats.shiftCount === 1 ? 'shift' : 'shifts'}
        </span>
        <span className="text-slate-300 dark:text-slate-700">·</span>
        <span className="font-mono-tabular font-bold text-slate-900 dark:text-slate-50">
          {formatMinutesAsHours(monthStats.paidMinutes)} paid
        </span>
        <span className="text-slate-300 dark:text-slate-700">·</span>
        <span className="font-mono-tabular">{monthStats.offCount} days off</span>
        {monthStats.manualCount > 0 && (
          <>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span className="font-medium text-amber-600 dark:text-amber-400">
              {monthStats.manualCount} added manually
            </span>
          </>
        )}
        {monthStats.clashDays > 0 && (
          <>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span className="font-bold text-rose-600 dark:text-rose-400 inline-flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" />
              {monthStats.clashDays}{' '}
              {monthStats.clashDays === 1 ? 'day with clash' : 'days with clashes'}
            </span>
          </>
        )}
        {monthStats.dstNote && (
          <>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span className="font-medium text-slate-600 dark:text-slate-300">
              {monthStats.dstNote}
            </span>
          </>
        )}
      </div>

      {/* Month Calendar Grid */}
      <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-2.5 sm:p-5 space-y-2">
        <div className="grid grid-cols-7 gap-1 sm:gap-2">
          {WEEKDAYS_MON_FIRST.map((wd) => (
            <div
              key={wd}
              className="text-center text-[11px] font-semibold text-slate-500 dark:text-slate-400 py-1"
            >
              {wd}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1 sm:gap-2">
          {calendarGrid.leadingBlanks.map((b) => (
            <div key={`blank-${b}`} className="min-h-[72px] sm:min-h-[96px]" />
          ))}

          {calendarGrid.days.map((day) => {
            const style = getShiftColorStyle(day.color);
            const isToday = day.date === todayIso;
            const dayNum = Number(day.date.split('-')[2]);
            const calDst = getCalendarDateDstTransition(day.date, timeZone);
            const dayImported = importedByDate[day.date] ?? [];
            const totalItems = day.shifts.length + dayImported.length;
            const hasMulti = totalItems > 1;

            return (
              <button
                key={day.date}
                type="button"
                onClick={() => setSelectedDate(day.date)}
                className={`min-h-[72px] sm:min-h-[96px] p-1.5 sm:p-2 rounded-2xl border text-left flex flex-col justify-between transition-all hover:scale-[1.01] cursor-pointer overflow-hidden ${style.cellBg} ${style.cellBorder} ${
                  day.hasClashes
                    ? 'ring-2 ring-rose-500 dark:ring-rose-400'
                    : isToday
                      ? 'ring-2 ring-amber-500 dark:ring-amber-400 ring-offset-1 ring-offset-white dark:ring-offset-[#111726]'
                      : ''
                }`}
              >
                <div className="flex items-start justify-between gap-0.5 w-full">
                  <span
                    className={`text-xs sm:text-sm font-bold font-mono-tabular leading-none ${
                      isToday
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {dayNum}
                  </span>
                  <div className="flex items-center gap-0.5">
                    {day.hasClashes && (
                      <AlertTriangle
                        aria-label="Shift clash"
                        className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-rose-600 dark:text-rose-400"
                      />
                    )}
                    {!day.hasClashes && (day.isOverridden || day.manualShiftCount > 0 || dayImported.length > 0) && (
                      <span
                        title={
                          dayImported.length > 0
                            ? `${dayImported.length} imported duty/trip`
                            : day.manualShiftCount > 0
                              ? `${day.manualShiftCount} manual shift(s)`
                              : `Overridden: ${day.overrideType}`
                        }
                        className={`w-1.5 h-1.5 rounded-full ${
                          dayImported.length > 0
                            ? 'bg-teal-500 dark:bg-teal-400'
                            : 'bg-amber-500 dark:bg-amber-400'
                        }`}
                      />
                    )}
                    {(day.dstDeltaMinutes !== 0 || calDst !== 'none') && (
                      <span
                        title="Clock change (DST)"
                        className="text-[9px] font-bold font-mono-tabular text-amber-700 dark:text-amber-300 leading-none"
                      >
                        DST
                      </span>
                    )}
                  </div>
                </div>

                {/* Shift colour + explicit text label on every day */}
                <div className="space-y-0.5 w-full min-w-0">
                  {hasMulti ? (
                    <>
                      {day.shifts.slice(0, 2).map((sh) => {
                        const sStyle = getShiftColorStyle(sh.color);
                        return (
                          <div key={sh.id} className="flex items-center gap-1 min-w-0">
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${sStyle.dot}`} />
                            <span
                              className={`text-[10px] sm:text-[11px] font-bold truncate leading-tight ${sStyle.codeText}`}
                            >
                              {sh.label}
                            </span>
                          </div>
                        );
                      })}
                      {day.shifts.length < 2 &&
                        dayImported.slice(0, 2 - day.shifts.length).map((ps) => (
                          <div key={ps.id} className="flex items-center gap-1 min-w-0">
                            <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-teal-500" />
                            <span className="text-[10px] sm:text-[11px] font-bold truncate leading-tight text-teal-800 dark:text-teal-300">
                              {ps.title}
                            </span>
                          </div>
                        ))}
                      {totalItems > 2 && (
                        <p className="text-[9px] font-bold font-mono-tabular text-slate-500 dark:text-slate-400 leading-none">
                          +{totalItems - 2} more
                        </p>
                      )}
                    </>
                  ) : day.shifts.length === 1 ? (
                    <>
                      <div className="flex items-center gap-1 min-w-0">
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${style.dot}`} />
                        <span
                          className={`text-[10px] sm:text-xs font-bold truncate leading-tight ${style.codeText}`}
                        >
                          {day.shifts[0].label}
                        </span>
                      </div>
                      <p className="hidden sm:block text-[10px] font-mono-tabular text-slate-600 dark:text-slate-300 truncate pl-2.5">
                        {day.shifts[0].startTime}–{day.shifts[0].endTime}
                      </p>
                    </>
                  ) : dayImported.length === 1 ? (
                    <>
                      <div className="flex items-center gap-1 min-w-0">
                        <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-teal-500" />
                        <span className="text-[10px] sm:text-xs font-bold truncate leading-tight text-teal-800 dark:text-teal-300">
                          {dayImported[0].title}
                        </span>
                      </div>
                      <p className="hidden sm:block text-[10px] font-mono-tabular text-slate-600 dark:text-slate-300 truncate pl-2.5">
                        {(() => {
                          const s = parseUtcOrLocalTimestamp(dayImported[0].startAt, timeZone);
                          const e = parseUtcOrLocalTimestamp(dayImported[0].endAt, timeZone);
                          if (Number.isNaN(s) || Number.isNaN(e)) return '';
                          return `${formatUtcInHomeTimeHHMM(s, timeZone)}–${formatUtcInHomeTimeHHMM(e, timeZone)}`;
                        })()}
                      </p>
                    </>
                  ) : (
                    <>
                      <p
                        className={`text-[10px] sm:text-xs font-semibold truncate leading-tight ${style.codeText}`}
                      >
                        {day.isLeave ? day.label : hasAnyPattern ? day.label : ''}
                      </p>
                      {!hasAnyPattern && !day.isLeave && (
                        <p className="hidden sm:block text-[10px] text-slate-400 dark:text-slate-500 truncate">
                          Tap to add
                        </p>
                      )}
                    </>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Shift Types Colour + Label Key */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400 px-1">
        <div className="flex flex-wrap items-center gap-2">
          {shiftTypes.map((st) => {
            const style = getShiftColorStyle(st.color);
            return (
              <div
                key={st.id}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border ${style.cellBg} ${style.cellBorder}`}
              >
                <span className={`w-2 h-2 rounded-full ${style.dot}`} />
                <span className={`font-semibold ${style.codeText}`}>{st.name}</span>
                {!st.isOff && (
                  <span className="font-mono-tabular text-slate-600 dark:text-slate-300">
                    {st.startTime}–{st.endTime}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        <span>Tap any day to add, edit, or override shifts.</span>
      </div>

      {/* SINGLE-DAY DETAILS, MULTI-SHIFT & OVERRIDE SHEET */}
      {selectedDate && selectedDay && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full max-w-lg max-h-[93vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#111726] p-5 sm:p-6 space-y-5">
            {/* Sheet header */}
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-200/70 dark:border-white/[0.07]">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-50">
                  {formatFullDate(selectedDate)}
                </h2>
                {activePatternForSelectedDate && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {activePatternForSelectedDate.patternName}:{' '}
                    <strong className="text-slate-700 dark:text-slate-200">
                      {selectedDay.baseShiftLabel || 'None'}
                    </strong>
                    {selectedDay.cycleIndex !== null
                      ? ` (Day ${selectedDay.cycleIndex + 1} of ${activePatternForSelectedDate.cycleDays.length})`
                      : ''}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedDate(null)}
                aria-label="Close day details"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Clash Warning Banner */}
            {selectedDay.hasClashes && (
              <div
                role="alert"
                className="rounded-2xl border border-rose-500/45 bg-rose-500/10 p-3.5 space-y-1.5"
              >
                <div className="flex items-center gap-2 text-xs font-bold text-rose-700 dark:text-rose-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Shift clash detected</span>
                </div>
                {selectedDay.clashes.map((c, idx) => (
                  <p
                    key={idx}
                    className="text-xs text-rose-800 dark:text-rose-200 font-mono-tabular leading-snug"
                  >
                    {c.shiftA.label} ({c.shiftA.startTime}–{c.shiftA.endTime}
                    {c.shiftA.date !== selectedDate ? ` from ${c.shiftA.date}` : ''}) overlaps{' '}
                    {c.shiftB.label} ({c.shiftB.startTime}–{c.shiftB.endTime}) by{' '}
                    <strong>{formatMinutesAsHours(c.overlapMinutes)}</strong>
                  </p>
                ))}
              </div>
            )}

            {/* Imported Roster Shifts / Trips on This Date */}
            {(importedByDate[selectedDate] ?? []).length > 0 && (
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-teal-700 dark:text-teal-300">
                  Imported shifts &amp; duties ({(importedByDate[selectedDate] ?? []).length})
                </span>
                {(importedByDate[selectedDate] ?? []).map((ps) => {
                  const sMs = parseUtcOrLocalTimestamp(ps.startAt, timeZone);
                  const eMs = parseUtcOrLocalTimestamp(ps.endAt, timeZone);
                  return (
                    <div
                      key={ps.id}
                      className="rounded-2xl border border-teal-500/30 bg-teal-500/[0.07] p-3.5 flex items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="w-2 h-2 rounded-full shrink-0 bg-teal-500" />
                          <span className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                            {ps.title}
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            · {ps.source === 'screenshot' ? 'Screenshot' : ps.source === 'ics' ? '.ics' : 'Duty'}
                            {ps.isAwayFromHome ? ' · Away from home' : ''}
                          </span>
                        </div>
                        {!Number.isNaN(sMs) && !Number.isNaN(eMs) && (
                          <p className="text-xs font-mono-tabular text-slate-600 dark:text-slate-300 mt-1">
                            {formatUtcInHomeDateTime(sMs, timeZone)} →{' '}
                            {formatUtcInHomeDateTime(eMs, timeZone)}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={!isOnline}
                        onClick={() => void deletePartnerShiftOnly(uid, ps.id)}
                        aria-label={`Delete ${ps.title}`}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-40 shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Existing Shifts List on This Date */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-500 dark:text-slate-400">
                  Scheduled shifts ({selectedDay.shifts.length})
                </span>
                {selectedDay.paidMinutes > 0 && (
                  <span className="font-mono-tabular font-semibold text-slate-700 dark:text-slate-200">
                    {formatMinutesAsHours(selectedDay.paidMinutes)} paid total
                  </span>
                )}
              </div>

              {selectedDay.shifts.length === 0 ? (
                <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0B0F1A] px-3.5 py-3 text-xs text-slate-500 dark:text-slate-400">
                  {selectedDay.isLeave
                    ? `Marked as ${selectedDay.label}. Add a one-off shift below or revert leave.`
                    : 'No pattern or manual shifts on this date yet. Add a shift below.'}
                </div>
              ) : (
                <div className="space-y-2">
                  {selectedDay.shifts.map((sh) => {
                    const style = getShiftColorStyle(sh.color);
                    const manualDoc = sh.manualShiftId
                      ? selectedDayManualDocs.find((m) => m.id === sh.manualShiftId)
                      : undefined;

                    return (
                      <div
                        key={sh.id}
                        className={`rounded-2xl border p-3.5 flex items-center justify-between gap-2.5 ${style.cellBg} ${style.cellBorder}`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`w-2 h-2 rounded-full shrink-0 ${style.dot}`} />
                            <span className={`text-sm font-bold truncate ${style.codeText}`}>
                              {sh.label}
                            </span>
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              · {sh.source === 'manual' ? 'Manual' : sh.source === 'override' ? 'Override' : 'Pattern'}
                            </span>
                          </div>
                          <p className="text-xs font-mono-tabular text-slate-600 dark:text-slate-300 mt-1">
                            {sh.startTime}–{sh.endTime}
                            {sh.crossesMidnight ? ` (ends ${sh.endDate})` : ''} ·{' '}
                            {formatMinutesAsHours(sh.paidMinutes)} paid
                            {sh.unpaidBreakMinutes > 0 ? ` · ${sh.unpaidBreakMinutes}m break` : ''}
                          </p>
                          {sh.dstDeltaMinutes !== 0 && (
                            <p className="text-xs font-medium text-amber-700 dark:text-amber-300 flex items-center gap-1 mt-0.5">
                              <Moon className="w-3 h-3" />
                              Clock change (
                              {sh.dstDeltaMinutes > 0
                                ? `+${formatMinutesAsHours(sh.dstDeltaMinutes)}`
                                : `-${formatMinutesAsHours(Math.abs(sh.dstDeltaMinutes))}`}{' '}
                              elapsed)
                            </p>
                          )}
                        </div>

                        {manualDoc && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => startEditingManual(manualDoc)}
                              aria-label={`Edit ${manualDoc.title}`}
                              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-white/10 cursor-pointer"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={!isOnline}
                              onClick={() => void handleDeleteManualShift(manualDoc.id)}
                              aria-label={`Delete ${manualDoc.title}`}
                              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer disabled:opacity-40"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Action Mode Switcher inside Day Sheet */}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setSheetTab('manual')}
                className={`min-h-[44px] rounded-2xl text-xs font-bold border transition-colors cursor-pointer ${
                  sheetTab === 'manual'
                    ? 'bg-amber-500 text-slate-950 border-transparent'
                    : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                }`}
              >
                {editingManualId
                  ? 'Edit shift'
                  : selectedDay.shifts.length > 0
                    ? 'Add another shift'
                    : 'Add one-off shift'}
              </button>
              <button
                type="button"
                onClick={() => setSheetTab('override')}
                className={`min-h-[44px] rounded-2xl text-xs font-bold border transition-colors cursor-pointer ${
                  sheetTab === 'override'
                    ? 'bg-amber-500 text-slate-950 border-transparent'
                    : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                }`}
              >
                Leave / pattern override
              </button>
            </div>

            {sheetTab === 'manual' ? (
              <form onSubmit={(e) => void handleSaveManualShift(e)} className="space-y-3.5">
                {workingTemplates.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {workingTemplates.map((st) => {
                      const style = getShiftColorStyle(st.color);
                      return (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => {
                            setMsTitle(st.name);
                            setMsCode(st.code);
                            setMsStartTime(st.startTime || '09:00');
                            setMsEndTime(st.endTime || '17:00');
                            setMsBreakMins(st.unpaidBreakMinutes);
                            setMsColor(st.color);
                          }}
                          className={`min-h-[36px] px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${style.cellBg} ${style.cellBorder} ${style.codeText}`}
                        >
                          <span className={`w-2 h-2 rounded-full ${style.dot}`} />
                          <span>
                            {st.name} {st.startTime}–{st.endTime}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2.5">
                  <div className="col-span-2">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Shift label
                    </label>
                    <input
                      required
                      maxLength={60}
                      value={msTitle}
                      onChange={(e) => setMsTitle(e.target.value)}
                      placeholder="e.g. Evening cover, Split shift"
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Short code
                    </label>
                    <input
                      maxLength={6}
                      value={msCode}
                      onChange={(e) => setMsCode(e.target.value.toUpperCase())}
                      placeholder="SHF"
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm font-mono-tabular uppercase text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Start
                    </label>
                    <input
                      type="time"
                      required
                      value={msStartTime}
                      onChange={(e) => setMsStartTime(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-2.5 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      End
                    </label>
                    <input
                      type="time"
                      required
                      value={msEndTime}
                      onChange={(e) => setMsEndTime(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-2.5 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Break (m)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={240}
                      value={msBreakMins}
                      onChange={(e) =>
                        setMsBreakMins(Math.max(0, Math.min(240, Number(e.target.value) || 0)))
                      }
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-2.5 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                {manualIntervalPreview && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-tabular text-slate-600 dark:text-slate-300">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-amber-500" />
                      {formatMinutesAsHours(manualIntervalPreview.paidMinutes)} paid
                      {manualIntervalPreview.crossesMidnight ? ' · Overnight (+1d)' : ''}
                      {manualIntervalPreview.dstDeltaMinutes !== 0
                        ? ` · DST ${manualIntervalPreview.dstDeltaMinutes > 0 ? `+${formatMinutesAsHours(manualIntervalPreview.dstDeltaMinutes)}` : `-${formatMinutesAsHours(Math.abs(manualIntervalPreview.dstDeltaMinutes))}`}`
                        : ''}
                    </span>

                    <div className="flex items-center gap-1">
                      {SHIFT_COLORS.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setMsColor(c.id)}
                          aria-label={c.label}
                          className={`w-6 h-6 rounded-lg flex items-center justify-center cursor-pointer ${c.swatch} ${
                            msColor === c.id
                              ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white ring-offset-white dark:ring-offset-[#111726]'
                              : 'opacity-75'
                          }`}
                        >
                          {msColor === c.id && <Check className="w-3 h-3 text-white" />}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {manualCandidateClashes.length > 0 && (
                  <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    <span>
                      Overlaps {manualCandidateClashes[0].shiftA.label} (
                      {manualCandidateClashes[0].shiftA.startTime}–
                      {manualCandidateClashes[0].shiftA.endTime}) by{' '}
                      <strong>
                        {formatMinutesAsHours(manualCandidateClashes[0].overlapMinutes)}
                      </strong>
                      . You can still save — both shifts will be kept.
                    </span>
                  </div>
                )}

                {msError && (
                  <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">
                    {msError}
                  </p>
                )}

                <div className="flex items-center justify-between gap-2 pt-1">
                  {editingManualId ? (
                    <button
                      type="button"
                      onClick={() => setEditingManualId(null)}
                      className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-white/[0.1] text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Cancel edit
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        const dt = selectedDate;
                        setSelectedDate(null);
                        onOpenQuickAdd(dt);
                      }}
                      className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      Add multiple days instead
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={savingMs || !isOnline}
                    className="min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="w-4 h-4" />
                    <span>
                      {savingMs
                        ? 'Saving...'
                        : editingManualId
                          ? 'Update shift'
                          : 'Add shift to day'}
                    </span>
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={(e) => void handleSaveOverride(e)} className="space-y-4">
                <div className="grid grid-cols-2 gap-2">
                  {OVERRIDE_OPTIONS.map((opt) => {
                    const active = ovType === opt.type;
                    return (
                      <button
                        key={opt.type}
                        type="button"
                        onClick={() => setOvType(opt.type)}
                        className={`min-h-[50px] px-3 py-2 rounded-2xl border text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-amber-500 text-slate-950 border-transparent'
                            : 'border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.04]'
                        }`}
                      >
                        <p className="text-xs font-bold">{opt.label}</p>
                        <p
                          className={`text-[11px] ${
                            active
                              ? 'text-slate-900/80'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {opt.hint}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {(ovType === 'swap' || ovType === 'overtime') && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        {ovType === 'swap'
                          ? 'Swap to shift type (or custom times)'
                          : 'Base on shift type (optional)'}
                      </label>
                      <select
                        value={ovShiftTypeId}
                        onChange={(e) => handleSelectOverrideShiftType(e.target.value)}
                        className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm text-slate-900 dark:text-slate-100"
                      >
                        <option value="">Custom hours</option>
                        {shiftTypes.map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.name}
                            {st.isOff ? ' (Off)' : ` (${st.startTime}–${st.endTime})`}
                          </option>
                        ))}
                      </select>
                    </div>

                    {!(ovType === 'swap' && ovShiftTypeId && typesMap[ovShiftTypeId]?.isOff) && (
                      <div className="grid grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Start
                          </label>
                          <input
                            type="time"
                            required
                            value={ovStartTime}
                            onChange={(e) => setOvStartTime(e.target.value)}
                            className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-2.5 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            End
                          </label>
                          <input
                            type="time"
                            required
                            value={ovEndTime}
                            onChange={(e) => setOvEndTime(e.target.value)}
                            className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-2.5 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Break (m)
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={240}
                            value={ovBreakMins}
                            onChange={(e) =>
                              setOvBreakMins(
                                Math.max(0, Math.min(240, Number(e.target.value) || 0))
                              )
                            }
                            className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-2.5 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>
                    )}

                    {overrideIntervalPreview && (
                      <div className="rounded-xl bg-slate-50 dark:bg-[#0B0F1A] border border-slate-200 dark:border-white/[0.08] px-3 py-2 text-xs font-mono-tabular text-slate-600 dark:text-slate-300 flex items-center gap-2">
                        <Clock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        <span>
                          {formatMinutesAsHours(overrideIntervalPreview.paidMinutes)} paid
                          {overrideIntervalPreview.crossesMidnight ? ' · Overnight (+1d)' : ''}
                          {overrideIntervalPreview.dstDeltaMinutes !== 0
                            ? ` · DST ${overrideIntervalPreview.dstDeltaMinutes > 0 ? `+${formatMinutesAsHours(overrideIntervalPreview.dstDeltaMinutes)}` : `-${formatMinutesAsHours(Math.abs(overrideIntervalPreview.dstDeltaMinutes))}`}`
                            : ''}
                        </span>
                      </div>
                    )}
                  </>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Label (optional)
                  </label>
                  <input
                    maxLength={60}
                    value={ovCustomLabel}
                    onChange={(e) => setOvCustomLabel(e.target.value)}
                    placeholder={
                      ovType === 'annual_leave'
                        ? 'Annual leave'
                        : ovType === 'sickness'
                          ? 'Sickness'
                          : ovType === 'overtime'
                            ? 'Overtime'
                            : 'Swapped shift'
                    }
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3.5 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Private note (optional)
                  </label>
                  <input
                    maxLength={400}
                    value={ovNote}
                    onChange={(e) => setOvNote(e.target.value)}
                    placeholder="Only visible to you"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3.5 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>

                {ovType === 'swap' && (
                  <SwapImpactPreviewCard
                    impact={swapTogetherImpact}
                    partnerDisplayName={partnerDisplayName}
                    hasPartner={hasPartner}
                    swappedDates={selectedDate ? [selectedDate] : []}
                    compact
                  />
                )}

                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>
                    Overrides (including sickness, leave and notes) are private and never delete
                    your manual shifts.
                  </span>
                </div>

                {ovError && (
                  <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">
                    {ovError}
                  </p>
                )}

                <div className="flex items-center justify-between gap-2 pt-2">
                  {selectedDay.isOverridden ? (
                    <button
                      type="button"
                      disabled={savingOv || !isOnline}
                      onClick={() => void handleRevertOverride()}
                      className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05] text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>Revert override</span>
                    </button>
                  ) : (
                    <div />
                  )}

                  <button
                    type="submit"
                    disabled={savingOv || !isOnline}
                    className="min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold cursor-pointer disabled:opacity-50"
                  >
                    {savingOv
                      ? 'Saving...'
                      : ovType === 'swap'
                        ? 'Save swap'
                        : 'Save override'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
