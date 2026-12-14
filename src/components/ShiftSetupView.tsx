import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarRange,
  Check,
  Clock,
  Moon,
  Pencil,
  Plus,
  Repeat,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  DayOverride,
  ManualShift,
  RotaConfig,
  RotaPattern,
  ShiftColor,
  ShiftType,
} from '../types';
import {
  deleteRotaConfig,
  deleteRotaPattern,
  deleteShiftType,
  saveRotaConfig,
  saveShiftType,
} from '../services/firestoreService';
import {
  computeWallClockShiftMetrics,
  DEFAULT_TIME_ZONE,
  detectPatternClashesWithManualShifts,
  detectPatternOverlaps,
  formatMinutesAsHours,
  generateRotaRange,
  getIsoDateInTimeZone,
} from '../utils/rotaEngine';
import { getShiftColorStyle, SHIFT_COLORS } from '../utils/shiftColors';

interface Props {
  uid: string;
  shiftTypes: ShiftType[];
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  isOnline: boolean;
  onPatternSaved?: () => void;
  onInspectDate?: (dateIso: string) => void;
  onOpenPatternBuilder: () => void;
  onEditPattern: (pattern: RotaPattern) => void;
  onOpenRosterImport: (tab?: 'screenshot' | 'ics' | 'codes') => void;
}

const BREAK_PRESETS = [0, 20, 30, 45, 60];

const TIME_ZONES = [
  { value: 'Europe/London', label: 'UK (Europe/London · GMT/BST)' },
  { value: 'Europe/Dublin', label: 'Ireland (Europe/Dublin)' },
  { value: 'Europe/Paris', label: 'Central Europe (Europe/Paris)' },
  { value: 'America/New_York', label: 'US Eastern (America/New_York)' },
  { value: 'America/Los_Angeles', label: 'US Pacific (America/Los_Angeles)' },
  { value: 'Australia/Sydney', label: 'Australia Eastern (Australia/Sydney)' },
  { value: 'Pacific/Auckland', label: 'New Zealand (Pacific/Auckland)' },
  { value: 'Asia/Tokyo', label: 'Japan (Asia/Tokyo · No DST)' },
  { value: 'UTC', label: 'UTC (No DST)' },
];

function formatPatternDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export const ShiftSetupView: React.FC<Props> = ({
  uid,
  shiftTypes,
  rotaConfig,
  rotaPatterns,
  dayOverrides,
  manualShifts,
  isOnline,
  onPatternSaved,
  onInspectDate,
  onOpenPatternBuilder,
  onEditPattern,
  onOpenRosterImport,
}) => {
  // Shift Type editor state
  const [editingTypeId, setEditingTypeId] = useState<string | null>(null);
  const [typeName, setTypeName] = useState('');
  const [typeCode, setTypeCode] = useState('');
  const [typeIsOff, setTypeIsOff] = useState(false);
  const [typeStartTime, setTypeStartTime] = useState('08:00');
  const [typeEndTime, setTypeEndTime] = useState('16:00');
  const [typeBreakMins, setTypeBreakMins] = useState(30);
  const [typeColor, setTypeColor] = useState<ShiftColor>('amber');
  const [savingType, setSavingType] = useState(false);
  const [typeError, setTypeError] = useState<string | null>(null);

  // Dated patterns delete state
  const [confirmDeletePatternId, setConfirmDeletePatternId] = useState<string | null>(null);
  const [deletingPatternId, setDeletingPatternId] = useState<string | null>(null);

  // Legacy single-pattern fine-tuning state (used only when 0 dated rotaPatterns exist)
  const [patternName, setPatternName] = useState(rotaConfig?.patternName || '');
  const [cycleStartDate, setCycleStartDate] = useState(
    rotaConfig?.cycleStartDate || getIsoDateInTimeZone(Date.now(), DEFAULT_TIME_ZONE)
  );
  const [timeZone, setTimeZone] = useState(rotaConfig?.timeZone || DEFAULT_TIME_ZONE);
  const [cycleDays, setCycleDays] = useState<string[]>(rotaConfig?.cycleDays || []);
  const [savingPattern, setSavingPattern] = useState(false);
  const [removingPattern, setRemovingPattern] = useState(false);
  const [confirmRemovePattern, setConfirmRemovePattern] = useState(false);
  const [patternSavedBanner, setPatternSavedBanner] = useState<string | null>(null);
  const [patternError, setPatternError] = useState<string | null>(null);

  const todayIso = getIsoDateInTimeZone(Date.now(), timeZone || DEFAULT_TIME_ZONE);

  const sortedPatterns = useMemo(
    () =>
      [...rotaPatterns].sort(
        (a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.id.localeCompare(b.id)
      ),
    [rotaPatterns]
  );

  const patternOverlaps = useMemo(() => detectPatternOverlaps(sortedPatterns), [sortedPatterns]);

  useEffect(() => {
    if (!rotaConfig) {
      setPatternName('');
      setCycleDays([]);
      return;
    }
    setPatternName(rotaConfig.patternName);
    setCycleStartDate(rotaConfig.cycleStartDate);
    setTimeZone(rotaConfig.timeZone || DEFAULT_TIME_ZONE);
    setCycleDays(rotaConfig.cycleDays);
  }, [rotaConfig]);

  const sortedShiftTypes = useMemo(() => {
    return [...shiftTypes].sort((a, b) => {
      if (a.isOff !== b.isOff) return a.isOff ? 1 : -1;
      return a.startTime.localeCompare(b.startTime) || a.name.localeCompare(b.name);
    });
  }, [shiftTypes]);

  const shiftTypesById = useMemo(() => {
    const map: Record<string, ShiftType> = {};
    for (const st of shiftTypes) map[st.id] = st;
    return map;
  }, [shiftTypes]);

  const draftMetrics = useMemo(() => {
    if (typeIsOff) return { crossesMidnight: false, naiveMinutes: 0, paidMinutes: 0 };
    const { crossesMidnight, naiveMinutes } = computeWallClockShiftMetrics(
      typeStartTime,
      typeEndTime
    );
    const paidMinutes = Math.max(0, naiveMinutes - Math.min(typeBreakMins, naiveMinutes));
    return { crossesMidnight, naiveMinutes, paidMinutes };
  }, [typeIsOff, typeStartTime, typeEndTime, typeBreakMins]);

  const draftConfig: RotaConfig | null = useMemo(() => {
    const validDays = cycleDays.filter((id) => Boolean(shiftTypesById[id]));
    if (validDays.length === 0 || !cycleStartDate) return null;
    return {
      ownerId: uid,
      patternName: patternName.trim() || 'My Pattern',
      cycleStartDate,
      cycleDays: validDays,
      timeZone,
    };
  }, [uid, patternName, cycleStartDate, cycleDays, timeZone, shiftTypesById]);

  const patternClashes = useMemo(
    () =>
      detectPatternClashesWithManualShifts(draftConfig, shiftTypes, dayOverrides, manualShifts),
    [draftConfig, shiftTypes, dayOverrides, manualShifts]
  );

  const previewDays = useMemo(() => {
    if (!draftConfig) return [];
    return generateRotaRange(
      draftConfig.cycleStartDate,
      14,
      draftConfig,
      shiftTypes,
      dayOverrides,
      manualShifts
    );
  }, [draftConfig, shiftTypes, dayOverrides, manualShifts]);

  const resetTypeForm = () => {
    setEditingTypeId(null);
    setTypeName('');
    setTypeCode('');
    setTypeIsOff(false);
    setTypeStartTime('08:00');
    setTypeEndTime('16:00');
    setTypeBreakMins(30);
    setTypeColor('amber');
    setTypeError(null);
  };

  const startEditingType = (st: ShiftType) => {
    setEditingTypeId(st.id);
    setTypeName(st.name);
    setTypeCode(st.code);
    setTypeIsOff(st.isOff);
    setTypeStartTime(st.startTime || '08:00');
    setTypeEndTime(st.endTime || '16:00');
    setTypeBreakMins(st.unpaidBreakMinutes);
    setTypeColor(st.color);
    setTypeError(null);
  };

  const handleSaveShiftType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setTypeError('Reconnect to save shift types.');
      return;
    }
    if (!typeName.trim()) {
      setTypeError('Enter a label for this shift type.');
      return;
    }
    setSavingType(true);
    setTypeError(null);
    try {
      await saveShiftType(uid, {
        id: editingTypeId ?? undefined,
        name: typeName.trim(),
        code: typeCode.trim() || typeName.trim().slice(0, 3).toUpperCase(),
        isOff: typeIsOff,
        startTime: typeIsOff ? '' : typeStartTime,
        endTime: typeIsOff ? '' : typeEndTime,
        unpaidBreakMinutes: typeIsOff ? 0 : typeBreakMins,
        color: typeColor,
      });
      resetTypeForm();
    } catch (err) {
      setTypeError(err instanceof Error ? err.message : 'Unable to save shift type.');
    } finally {
      setSavingType(false);
    }
  };

  const handleDeleteShiftType = async (st: ShiftType) => {
    if (!isOnline) return;
    await deleteShiftType(uid, st.id);
    setCycleDays((prev) => prev.filter((id) => id !== st.id));
    if (editingTypeId === st.id) resetTypeForm();
  };

  const handleAddCycleDay = () => {
    if (sortedShiftTypes.length === 0 || cycleDays.length >= 84) return;
    const lastId = cycleDays[cycleDays.length - 1] ?? sortedShiftTypes[0].id;
    setCycleDays((prev) => [...prev, lastId]);
  };

  const handleUpdateCycleDay = (index: number, shiftTypeId: string) => {
    setCycleDays((prev) => prev.map((id, i) => (i === index ? shiftTypeId : id)));
  };

  const handleRemoveCycleDay = (index: number) => {
    setCycleDays((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSavePattern = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setPatternError('Reconnect to save your repeating pattern.');
      return;
    }
    const validCycleDays = cycleDays.filter((id) => Boolean(shiftTypesById[id]));
    if (validCycleDays.length === 0) {
      setPatternError('Add at least one shift day, or turn off the repeating pattern.');
      return;
    }
    setSavingPattern(true);
    setPatternError(null);
    try {
      await saveRotaConfig(uid, {
        patternName: patternName.trim() || 'My Pattern',
        cycleStartDate,
        cycleDays: validCycleDays,
        timeZone,
      });
      setPatternSavedBanner(
        patternClashes.length > 0
          ? `Pattern saved — all ${manualShifts.length} manual shifts were kept intact (${patternClashes.length} clash warnings marked).`
          : 'Repeating pattern saved — calendar generated 12+ months ahead.'
      );
      setTimeout(() => setPatternSavedBanner(null), 5000);
      onPatternSaved?.();
    } catch (err) {
      setPatternError(err instanceof Error ? err.message : 'Unable to save pattern.');
    } finally {
      setSavingPattern(false);
    }
  };

  const handleRemovePattern = async () => {
    if (!isOnline) return;
    setRemovingPattern(true);
    setPatternError(null);
    try {
      await deleteRotaConfig(uid);
      setCycleDays([]);
      setConfirmRemovePattern(false);
      setPatternSavedBanner(
        manualShifts.length > 0
          ? `Repeating pattern turned off. All ${manualShifts.length} manual shifts remain untouched.`
          : 'Repeating pattern turned off. You can add shifts directly on the calendar.'
      );
      setTimeout(() => setPatternSavedBanner(null), 5000);
    } catch (err) {
      setPatternError(err instanceof Error ? err.message : 'Unable to remove pattern.');
    } finally {
      setRemovingPattern(false);
    }
  };

  const handleDeleteDatedPattern = async (pattern: RotaPattern) => {
    if (!isOnline) return;
    setDeletingPatternId(pattern.id);
    setPatternError(null);
    try {
      await deleteRotaPattern(uid, pattern.id);
      // If deleting the last saved pattern, also clear legacy rotaConfig/active so the calendar reflects removal
      if (sortedPatterns.length <= 1 && rotaConfig) {
        await deleteRotaConfig(uid);
      }
      setConfirmDeletePatternId(null);
      setPatternSavedBanner(
        manualShifts.length > 0
          ? `"${pattern.patternName}" removed. Your ${manualShifts.length} manual shifts were kept intact.`
          : `"${pattern.patternName}" removed.`
      );
      setTimeout(() => setPatternSavedBanner(null), 5000);
    } catch (err) {
      setPatternError(err instanceof Error ? err.message : 'Unable to delete pattern.');
    } finally {
      setDeletingPatternId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header with primary "Set up a repeating pattern" button */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Shift types &amp; optional repeating cycle
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-50 mt-0.5">
            Setup
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!isOnline}
            onClick={() => onOpenRosterImport('screenshot')}
            className="min-h-[46px] px-4 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] hover:bg-slate-100 dark:hover:bg-white/[0.05] text-slate-900 dark:text-slate-100 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Upload className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            <span>Import roster</span>
          </button>
          <button
            type="button"
            disabled={!isOnline}
            onClick={onOpenPatternBuilder}
            className="min-h-[46px] px-5 rounded-2xl bg-amber-500 hover:bg-amber-400 active:scale-[0.98] text-slate-950 text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Repeat className="w-4 h-4" />
            <span>Set up a repeating pattern</span>
          </button>
        </div>
      </div>

      {/* SECTION 1: SHIFT TYPES (Every shift has its own colour AND clear text label) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-50">
                Shift types
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Reusable shift labels, times, breaks, and colours.
              </p>
            </div>
            <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
              {shiftTypes.length} saved
            </span>
          </div>

          {sortedShiftTypes.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-white/[0.12] p-6 text-center space-y-1.5">
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                No shift types yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Add shift types here, or tap &ldquo;Set up a repeating pattern&rdquo; above to pick a
                starting preset and customise every shift before saving.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
              {sortedShiftTypes.map((st) => {
                const style = getShiftColorStyle(st.color);
                const metrics = st.isOff
                  ? null
                  : computeWallClockShiftMetrics(st.startTime, st.endTime);
                const paidMins = metrics
                  ? Math.max(0, metrics.naiveMinutes - st.unpaidBreakMinutes)
                  : 0;

                return (
                  <div
                    key={st.id}
                    className="py-3.5 flex items-center justify-between gap-3 first:pt-1 last:pb-1"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`px-3 py-1.5 rounded-xl border text-xs font-bold shrink-0 ${style.cellBg} ${style.cellBorder} ${style.codeText}`}
                      >
                        {st.name}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono-tabular font-semibold text-slate-500 dark:text-slate-400">
                            {st.code}
                          </span>
                          {metrics?.crossesMidnight && (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-300">
                              <Moon className="w-3 h-3" />
                              Overnight
                            </span>
                          )}
                        </div>
                        {st.isOff ? (
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Rest / Off day
                          </p>
                        ) : (
                          <p className="text-xs text-slate-600 dark:text-slate-300 font-mono-tabular">
                            {st.startTime}–{st.endTime} · {formatMinutesAsHours(paidMins)} paid
                            {st.unpaidBreakMinutes > 0
                              ? ` · ${st.unpaidBreakMinutes}m break`
                              : ''}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEditingType(st)}
                        aria-label={`Edit ${st.name}`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={!isOnline}
                        onClick={() => void handleDeleteShiftType(st)}
                        aria-label={`Delete ${st.name}`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-40"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Create / Edit Shift Type Form */}
        <form
          onSubmit={(e) => void handleSaveShiftType(e)}
          className="lg:col-span-5 rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-50">
              {editingTypeId ? 'Edit shift type' : 'Add shift type'}
            </h3>
            {editingTypeId && (
              <button
                type="button"
                onClick={resetTypeForm}
                className="text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 inline-flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                Cancel
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setTypeIsOff(false)}
              className={`min-h-[44px] rounded-xl text-sm font-semibold border transition-colors cursor-pointer ${
                !typeIsOff
                  ? 'bg-amber-500 text-slate-950 border-transparent'
                  : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
              }`}
            >
              Working shift
            </button>
            <button
              type="button"
              onClick={() => {
                setTypeIsOff(true);
                if (!typeName) setTypeName('Off');
                if (!typeCode) setTypeCode('OFF');
                setTypeColor('slate');
              }}
              className={`min-h-[44px] rounded-xl text-sm font-semibold border transition-colors cursor-pointer ${
                typeIsOff
                  ? 'bg-amber-500 text-slate-950 border-transparent'
                  : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
              }`}
            >
              Off / Rest day
            </button>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Label
              </label>
              <input
                required
                maxLength={40}
                value={typeName}
                onChange={(e) => setTypeName(e.target.value)}
                placeholder={typeIsOff ? 'Off' : 'Day, Night, Early, Late...'}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0D1321] px-3 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Code
              </label>
              <input
                maxLength={6}
                value={typeCode}
                onChange={(e) => setTypeCode(e.target.value.toUpperCase())}
                placeholder={typeIsOff ? 'OFF' : 'DAY'}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0D1321] px-3 text-sm font-mono-tabular uppercase text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {!typeIsOff && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Start time
                  </label>
                  <input
                    type="time"
                    required
                    value={typeStartTime}
                    onChange={(e) => setTypeStartTime(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0D1321] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    End time
                  </label>
                  <input
                    type="time"
                    required
                    value={typeEndTime}
                    onChange={(e) => setTypeEndTime(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0D1321] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    Unpaid break (minutes)
                  </label>
                  <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                    {typeBreakMins} min
                  </span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {BREAK_PRESETS.map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setTypeBreakMins(mins)}
                      className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold font-mono-tabular border cursor-pointer ${
                        typeBreakMins === mins
                          ? 'bg-amber-500 text-slate-950 border-amber-500'
                          : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {mins}m
                    </button>
                  ))}
                  <input
                    type="number"
                    min={0}
                    max={240}
                    value={typeBreakMins}
                    onChange={(e) =>
                      setTypeBreakMins(Math.max(0, Math.min(240, Number(e.target.value) || 0)))
                    }
                    aria-label="Custom unpaid break minutes"
                    className="w-20 min-h-[38px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0D1321] px-2.5 text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="rounded-xl bg-slate-100/80 dark:bg-[#171F33] px-3.5 py-2.5 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 font-mono-tabular">
                <Clock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>
                  {formatMinutesAsHours(draftMetrics.naiveMinutes)} total ·{' '}
                  <strong className="text-slate-900 dark:text-slate-100">
                    {formatMinutesAsHours(draftMetrics.paidMinutes)} paid
                  </strong>
                  {draftMetrics.crossesMidnight ? ' · Overnight (+1d)' : ''}
                </span>
              </div>
            </>
          )}

          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Shift colour
            </label>
            <div className="grid grid-cols-8 gap-2">
              {SHIFT_COLORS.map((c) => {
                const selected = typeColor === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setTypeColor(c.id)}
                    aria-label={c.label}
                    title={c.label}
                    className={`min-h-[38px] rounded-xl flex items-center justify-center cursor-pointer transition-transform ${c.swatch} ${
                      selected
                        ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white ring-offset-white dark:ring-offset-[#111726] scale-105'
                        : 'opacity-80 hover:opacity-100'
                    }`}
                  >
                    {selected && <Check className="w-4 h-4 text-white" />}
                  </button>
                );
              })}
            </div>
          </div>

          {typeError && (
            <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">
              {typeError}
            </p>
          )}

          <button
            type="submit"
            disabled={savingType || !isOnline}
            className="w-full min-h-[46px] rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            <span>
              {savingType
                ? 'Saving...'
                : editingTypeId
                  ? 'Update shift type'
                  : 'Save shift type'}
            </span>
          </button>
        </form>
      </section>

      {/* SECTION 2: MULTIPLE DATED ROTA PATTERNS (OPTIONAL) */}
      <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111B2E] p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-2">
              <CalendarRange className="w-4 h-4 text-amber-500" />
              <span>Saved rota patterns</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Save multiple patterns with start and end dates when your rota changes. Manual shifts
              are never deleted.
            </p>
          </div>

          <button
            type="button"
            disabled={!isOnline}
            onClick={onOpenPatternBuilder}
            className="min-h-[44px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>
              {sortedPatterns.length > 0 ? 'Add rota pattern' : 'Set up a repeating pattern'}
            </span>
          </button>
        </div>

        {patternOverlaps.length > 0 && (
          <div
            role="alert"
            className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3.5 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200"
          >
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Overlapping pattern dates</p>
              <p className="mt-0.5 text-amber-800 dark:text-amber-300">
                {patternOverlaps[0].patternA.patternName} and{' '}
                {patternOverlaps[0].patternB.patternName} overlap from{' '}
                <span className="font-mono-tabular">
                  {formatPatternDate(patternOverlaps[0].overlapStart)}
                </span>
                . The pattern with the later start date takes priority — edit the earlier pattern to
                set an end date.
              </p>
            </div>
          </div>
        )}

        {sortedPatterns.length > 0 ? (
          <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
            {sortedPatterns.map((pat) => {
              const isEnded = Boolean(pat.effectiveTo && pat.effectiveTo < todayIso);
              const isUpcoming = pat.effectiveFrom > todayIso;
              const statusLabel = isEnded ? 'Ended' : isUpcoming ? 'Upcoming' : 'Active now';
              const statusColor = isEnded
                ? 'text-slate-400 dark:text-slate-500'
                : isUpcoming
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-teal-600 dark:text-teal-400';

              return (
                <div
                  key={pat.id}
                  className="py-4 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                      <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-50 truncate">
                        {pat.patternName}
                      </h3>
                      <span className={`text-xs font-medium ${statusColor}`}>{statusLabel}</span>
                    </div>
                    <p className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                      {pat.effectiveTo
                        ? `${formatPatternDate(pat.effectiveFrom)} – ${formatPatternDate(pat.effectiveTo)}`
                        : `From ${formatPatternDate(pat.effectiveFrom)} · Ongoing`}{' '}
                      · {pat.cycleDays.length}-day cycle · {pat.timeZone}
                    </p>
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      {pat.cycleDays.slice(0, 14).map((tid, i) => {
                        const st = shiftTypesById[tid];
                        const style = getShiftColorStyle(st?.color ?? 'slate');
                        return (
                          <span
                            key={i}
                            title={st?.name || 'Shift'}
                            className={`px-1.5 py-0.5 rounded-md border text-[10px] font-mono-tabular font-semibold ${style.cellBg} ${style.cellBorder} ${style.codeText}`}
                          >
                            {st?.code || '—'}
                          </span>
                        );
                      })}
                      {pat.cycleDays.length > 14 && (
                        <span className="text-[11px] text-slate-400 pl-1">
                          +{pat.cycleDays.length - 14} more
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {confirmDeletePatternId === pat.id ? (
                      <div className="flex items-center gap-1.5 text-xs">
                        <button
                          type="button"
                          disabled={deletingPatternId === pat.id}
                          onClick={() => void handleDeleteDatedPattern(pat)}
                          className="min-h-[38px] px-3 rounded-xl bg-rose-600 text-white font-semibold cursor-pointer"
                        >
                          {deletingPatternId === pat.id ? 'Deleting...' : 'Delete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeletePatternId(null)}
                          className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() => onEditPattern(pat)}
                          className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() => setConfirmDeletePatternId(pat.id)}
                          aria-label={`Delete ${pat.patternName}`}
                          className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-40"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : !rotaConfig && cycleDays.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-white/[0.12] p-6 text-center space-y-2.5">
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              No repeating pattern saved
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Add shifts day by day on the Calendar, or add one or more dated repeating patterns
              with start and end dates.
            </p>
          </div>
        ) : (
          /* Legacy single rotaConfig editor (seamless transition to dated patterns) */
          <form onSubmit={(e) => void handleSavePattern(e)} className="space-y-6">
            <div className="rounded-2xl border border-teal-500/25 bg-teal-500/5 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Using a single ongoing pattern. Add an end date or schedule a future rota change at
                any time.
              </p>
              <button
                type="button"
                disabled={!isOnline}
                onClick={onOpenPatternBuilder}
                className="min-h-[38px] px-3 rounded-xl border border-teal-500/40 text-xs font-medium text-teal-700 dark:text-teal-300 hover:bg-teal-500/10 cursor-pointer shrink-0"
              >
                Add new dated pattern
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Pattern name
                </label>
                <input
                  maxLength={80}
                  value={patternName}
                  onChange={(e) => setPatternName(e.target.value)}
                  placeholder="e.g. My rota"
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0D1321] px-3.5 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Cycle start date (Day 1)
                </label>
                <input
                  type="date"
                  value={cycleStartDate}
                  onChange={(e) => setCycleStartDate(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0D1321] px-3.5 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Time zone
                </label>
                <select
                  value={timeZone}
                  onChange={(e) => setTimeZone(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0D1321] px-3 text-sm text-slate-900 dark:text-slate-100"
                >
                  {TIME_ZONES.map((tz) => (
                    <option key={tz.value} value={tz.value}>
                      {tz.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Cycle days ({cycleDays.length} {cycleDays.length === 1 ? 'day' : 'days'})
                </p>
                <button
                  type="button"
                  disabled={sortedShiftTypes.length === 0 || cycleDays.length >= 84}
                  onClick={handleAddCycleDay}
                  className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-white/[0.1] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.06] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add day</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                {cycleDays.map((selectedId, index) => {
                  const st = shiftTypesById[selectedId];
                  const style = getShiftColorStyle(st?.color ?? 'slate');

                  return (
                    <div
                      key={index}
                      className={`rounded-xl border p-2.5 flex items-center gap-2.5 ${style.cellBg} ${style.cellBorder}`}
                    >
                      <span className="text-xs font-bold font-mono-tabular text-slate-700 dark:text-slate-200 w-12 shrink-0">
                        Day {index + 1}
                      </span>
                      <select
                        aria-label={`Shift type for cycle day ${index + 1}`}
                        value={selectedId}
                        onChange={(e) => handleUpdateCycleDay(index, e.target.value)}
                        className="flex-1 min-w-0 min-h-[40px] rounded-lg border border-slate-200/80 dark:border-white/[0.1] bg-white dark:bg-[#0D1321] px-2.5 text-xs font-semibold text-slate-900 dark:text-slate-100"
                      >
                        {sortedShiftTypes.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.name}
                            {opt.isOff ? ' (Off)' : ` (${opt.startTime}–${opt.endTime})`}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => handleRemoveCycleDay(index)}
                        aria-label={`Remove cycle day ${index + 1}`}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-500 hover:text-rose-500 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {patternClashes.length > 0 && (
              <div
                role="alert"
                className="rounded-2xl border border-rose-500/45 bg-rose-500/10 p-4 space-y-2.5"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
                  <div className="space-y-1 min-w-0">
                    <p className="text-sm font-bold text-rose-900 dark:text-rose-200">
                      {patternClashes.length}{' '}
                      {patternClashes.length === 1 ? 'clash' : 'clashes'} with your saved manual
                      shifts
                    </p>
                    <p className="text-xs text-rose-800 dark:text-rose-300 leading-relaxed">
                      Saving or regenerating this pattern will <strong>never delete</strong> your
                      manual shifts. Both stay on your calendar with clash markers.
                    </p>
                  </div>
                </div>

                <ul className="space-y-1.5 pl-7 text-xs font-mono-tabular text-rose-900 dark:text-rose-200">
                  {patternClashes.slice(0, 5).map((c, idx) => (
                    <li key={idx} className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <strong>{c.date}</strong>: Pattern {c.shiftA.label} ({c.shiftA.startTime}–
                        {c.shiftA.endTime}) overlaps manual {c.shiftB.label} ({c.shiftB.startTime}–
                        {c.shiftB.endTime}) by {formatMinutesAsHours(c.overlapMinutes)}
                      </span>
                      {onInspectDate && (
                        <button
                          type="button"
                          onClick={() => onInspectDate(c.date)}
                          className="font-sans font-semibold text-rose-700 dark:text-rose-300 underline cursor-pointer"
                        >
                          Inspect
                        </button>
                      )}
                    </li>
                  ))}
                  {patternClashes.length > 5 && (
                    <li className="text-rose-700 dark:text-rose-300">
                      +{patternClashes.length - 5} more clashing dates
                    </li>
                  )}
                </ul>
              </div>
            )}

            {previewDays.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-slate-200/70 dark:border-white/[0.06]">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Preview from {cycleStartDate} (first 14 days)
                </p>
                <div className="grid grid-cols-7 gap-1.5">
                  {previewDays.map((d) => {
                    const style = getShiftColorStyle(d.color);
                    return (
                      <div
                        key={d.date}
                        className={`rounded-xl border p-2 text-center ${style.cellBg} ${style.cellBorder} ${
                          d.hasClashes ? 'ring-2 ring-rose-500' : ''
                        }`}
                      >
                        <p className="text-[10px] font-mono-tabular text-slate-500 dark:text-slate-400">
                          {d.date.slice(5)}
                        </p>
                        <p className={`text-[11px] font-bold truncate mt-0.5 ${style.codeText}`}>
                          {d.shifts.length > 1
                            ? `${d.shifts.length} shifts`
                            : d.shifts[0]?.label ?? d.label}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {patternError && (
              <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">
                {patternError}
              </p>
            )}

            {patternSavedBanner && (
              <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                {patternSavedBanner}
              </p>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-200/70 dark:border-white/[0.06]">
              <div>
                {rotaConfig && !confirmRemovePattern && (
                  <button
                    type="button"
                    disabled={!isOnline}
                    onClick={() => setConfirmRemovePattern(true)}
                    className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-white/[0.1] text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-rose-500 hover:border-rose-500/40 cursor-pointer disabled:opacity-40"
                  >
                    Turn off repeating pattern
                  </button>
                )}
                {rotaConfig && confirmRemovePattern && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-slate-600 dark:text-slate-300">
                      Turn off pattern? Your {manualShifts.length} manual shifts stay safe.
                    </span>
                    <button
                      type="button"
                      disabled={removingPattern}
                      onClick={() => void handleRemovePattern()}
                      className="min-h-[38px] px-3.5 rounded-xl bg-rose-600 text-white font-semibold cursor-pointer"
                    >
                      {removingPattern ? 'Removing...' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRemovePattern(false)}
                      className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={savingPattern || !isOnline || cycleDays.length === 0}
                className="min-h-[46px] px-6 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Check className="w-4 h-4" />
                <span>
                  {savingPattern
                    ? 'Saving...'
                    : patternClashes.length > 0
                      ? 'Save Pattern & Keep Manual Shifts'
                      : 'Save Repeating Pattern'}
                </span>
              </button>
            </div>
          </form>
        )}

        {sortedPatterns.length > 0 && patternSavedBanner && (
          <p className="text-xs font-medium text-teal-600 dark:text-teal-400">
            {patternSavedBanner}
          </p>
        )}
        {sortedPatterns.length > 0 && patternError && (
          <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">
            {patternError}
          </p>
        )}
      </section>
    </div>
  );
};
