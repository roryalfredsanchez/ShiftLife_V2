import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  ListPlus,
  Moon,
  Plus,
  Trash2,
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
import { saveManualShiftsBatch, type ManualShiftFormInput } from '../services/firestoreService';
import {
  addDays,
  computeWallClockShiftMetrics,
  DEFAULT_TIME_ZONE,
  detectClashesForCandidateShift,
  formatMinutesAsHours,
  getIsoDateInTimeZone,
} from '../utils/rotaEngine';
import { getShiftColorStyle, SHIFT_COLORS } from '../utils/shiftColors';

interface Props {
  uid: string;
  shiftTypes: ShiftType[];
  rotaConfig: RotaConfig | null;
  rotaPatterns?: RotaPattern[];
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  isOnline: boolean;
  initialDate?: string;
  onClose: () => void;
}

interface IrregularRow {
  key: string;
  date: string;
  title: string;
  code: string;
  startTime: string;
  endTime: string;
  unpaidBreakMinutes: number;
  color: ShiftColor;
}

const WEEKDAYS_MON_FIRST = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const QuickAddIrregularModal: React.FC<Props> = ({
  uid,
  shiftTypes,
  rotaConfig,
  rotaPatterns = [],
  dayOverrides,
  manualShifts,
  isOnline,
  initialDate,
  onClose,
}) => {
  const timeZone = rotaConfig?.timeZone || DEFAULT_TIME_ZONE;
  const todayIso = useMemo(() => getIsoDateInTimeZone(Date.now(), timeZone), [timeZone]);
  const startIso = initialDate || todayIso;

  const workingTemplates = useMemo(() => shiftTypes.filter((s) => !s.isOff), [shiftTypes]);

  const [mode, setMode] = useState<'multi_date' | 'irregular_list'>('multi_date');

  // --- Mode 1: Multi-date tap picker ---
  const [pickerYear, setPickerYear] = useState<number>(() => Number(startIso.slice(0, 4)));
  const [pickerMonth, setPickerMonth] = useState<number>(() => Number(startIso.slice(5, 7)));
  const [selectedDates, setSelectedDates] = useState<string[]>([startIso]);

  const [title, setTitle] = useState<string>(workingTemplates[0]?.name || 'Shift');
  const [code, setCode] = useState<string>(workingTemplates[0]?.code || 'SHF');
  const [startTime, setStartTime] = useState<string>(workingTemplates[0]?.startTime || '09:00');
  const [endTime, setEndTime] = useState<string>(workingTemplates[0]?.endTime || '17:00');
  const [breakMins, setBreakMins] = useState<number>(
    workingTemplates[0]?.unpaidBreakMinutes ?? 30
  );
  const [color, setColor] = useState<ShiftColor>(workingTemplates[0]?.color || 'sky');

  // --- Mode 2: Irregular list (neutral single starting row — no assumed rota) ---
  const [rows, setRows] = useState<IrregularRow[]>(() => [
    {
      key: 'row_1',
      date: startIso,
      title: workingTemplates[0]?.name || 'Shift',
      code: workingTemplates[0]?.code || 'SHF',
      startTime: workingTemplates[0]?.startTime || '09:00',
      endTime: workingTemplates[0]?.endTime || '17:00',
      unpaidBreakMinutes: workingTemplates[0]?.unpaidBreakMinutes ?? 30,
      color: workingTemplates[0]?.color || 'sky',
    },
  ]);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const applyTemplateToMulti = (st: ShiftType) => {
    setTitle(st.name);
    setCode(st.code);
    setStartTime(st.startTime || '09:00');
    setEndTime(st.endTime || '17:00');
    setBreakMins(st.unpaidBreakMinutes);
    setColor(st.color);
  };

  const monthLabel = useMemo(() => {
    return new Intl.DateTimeFormat('en-GB', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(pickerYear, pickerMonth - 1, 1)));
  }, [pickerYear, pickerMonth]);

  const pickerGrid = useMemo(() => {
    const firstUtc = new Date(Date.UTC(pickerYear, pickerMonth - 1, 1));
    const daysInMonth = new Date(Date.UTC(pickerYear, pickerMonth, 0)).getUTCDate();
    const startWeekday = (firstUtc.getUTCDay() + 6) % 7;
    const blanks = Array.from({ length: startWeekday }, (_, i) => i);
    const dates: string[] = [];
    for (let d = 1; d <= daysInMonth; d++) {
      dates.push(
        `${pickerYear}-${String(pickerMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      );
    }
    return { blanks, dates };
  }, [pickerYear, pickerMonth]);

  const shiftPickerMonth = (delta: number) => {
    const dt = new Date(Date.UTC(pickerYear, pickerMonth - 1 + delta, 1));
    setPickerYear(dt.getUTCFullYear());
    setPickerMonth(dt.getUTCMonth() + 1);
  };

  const toggleDate = (iso: string) => {
    setSelectedDates((prev) =>
      prev.includes(iso) ? prev.filter((d) => d !== iso) : [...prev, iso].sort()
    );
  };

  const multiMetrics = useMemo(() => {
    const { crossesMidnight, naiveMinutes } = computeWallClockShiftMetrics(startTime, endTime);
    const paidMinutes = Math.max(0, naiveMinutes - Math.min(breakMins, naiveMinutes));
    return { crossesMidnight, naiveMinutes, paidMinutes };
  }, [startTime, endTime, breakMins]);

  const candidateItems: ManualShiftFormInput[] = useMemo(() => {
    if (mode === 'multi_date') {
      return selectedDates.map((d) => ({
        date: d,
        title: title.trim() || 'Shift',
        code: code.trim() || title.trim().slice(0, 3).toUpperCase() || 'SHF',
        startTime,
        endTime,
        unpaidBreakMinutes: breakMins,
        color,
      }));
    }
    return rows.map((r) => ({
      date: r.date,
      title: r.title.trim() || 'Shift',
      code: r.code.trim() || r.title.trim().slice(0, 3).toUpperCase() || 'SHF',
      startTime: r.startTime,
      endTime: r.endTime,
      unpaidBreakMinutes: r.unpaidBreakMinutes,
      color: r.color,
    }));
  }, [mode, selectedDates, title, code, startTime, endTime, breakMins, color, rows]);

  const previewClashes = useMemo(() => {
    const found: Array<{ date: string; existingLabel: string; overlapMinutes: number }> = [];
    for (const item of candidateItems) {
      if (!item.date || !item.startTime || !item.endTime) continue;
      const clashes = detectClashesForCandidateShift(
        item,
        rotaConfig,
        shiftTypes,
        dayOverrides,
        manualShifts,
        undefined,
        rotaPatterns
      );
      for (const c of clashes) {
        found.push({
          date: item.date,
          existingLabel: `${c.shiftA.label} (${c.shiftA.startTime}–${c.shiftA.endTime})`,
          overlapMinutes: c.overlapMinutes,
        });
      }
    }
    return found;
  }, [candidateItems, rotaConfig, shiftTypes, dayOverrides, manualShifts, rotaPatterns]);

  const handleAddRow = (sameDateAsLast = false) => {
    const last = rows[rows.length - 1];
    const nextDate = last ? (sameDateAsLast ? last.date : addDays(last.date, 1)) : todayIso;
    setRows((prev) => [
      ...prev,
      {
        key: `row_${Date.now()}_${prev.length}`,
        date: nextDate,
        title: last?.title || 'Shift',
        code: last?.code || 'SHF',
        startTime: sameDateAsLast ? '18:00' : last?.startTime || '09:00',
        endTime: sameDateAsLast ? '22:00' : last?.endTime || '17:00',
        unpaidBreakMinutes: last?.unpaidBreakMinutes ?? 30,
        color: sameDateAsLast ? 'violet' : last?.color || 'sky',
      },
    ]);
  };

  const handleUpdateRow = (key: string, patch: Partial<IrregularRow>) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const handleRemoveRow = (key: string) => {
    setRows((prev) => prev.filter((r) => r.key !== key));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setErrorMsg('Reconnect to save new shifts.');
      return;
    }
    if (candidateItems.length === 0) {
      setErrorMsg('Select at least one day to add.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      await saveManualShiftsBatch(uid, candidateItems);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save shifts.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full max-w-2xl max-h-[94vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#111726] p-5 sm:p-6 space-y-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-200/70 dark:border-white/[0.07]">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-50">
              Add shifts
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Add one-off, overnight, or multiple shifts on any day.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick add"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setMode('multi_date')}
            className={`min-h-[44px] px-3 rounded-2xl text-xs sm:text-sm font-semibold border inline-flex items-center justify-center gap-2 cursor-pointer transition-colors ${
              mode === 'multi_date'
                ? 'bg-amber-500 text-slate-950 border-transparent'
                : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
            }`}
          >
            <CalendarPlus className="w-4 h-4 shrink-0" />
            <span>Tap multiple dates</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('irregular_list')}
            className={`min-h-[44px] px-3 rounded-2xl text-xs sm:text-sm font-semibold border inline-flex items-center justify-center gap-2 cursor-pointer transition-colors ${
              mode === 'irregular_list'
                ? 'bg-amber-500 text-slate-950 border-transparent'
                : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
            }`}
          >
            <ListPlus className="w-4 h-4 shrink-0" />
            <span>Different hours per day</span>
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
          {mode === 'multi_date' ? (
            <>
              {workingTemplates.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Fill from your shift types
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {workingTemplates.map((st) => {
                      const style = getShiftColorStyle(st.color);
                      return (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => applyTemplateToMulti(st)}
                          className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 cursor-pointer hover:opacity-90 ${style.cellBg} ${style.cellBorder} ${style.codeText}`}
                        >
                          <span className={`w-2 h-2 rounded-full ${style.dot}`} />
                          <span>
                            {st.name} ({st.startTime}–{st.endTime})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Shift label
                  </label>
                  <input
                    required
                    maxLength={60}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Day shift, Evening cover"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Short code
                  </label>
                  <input
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    placeholder="SHF"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm font-mono-tabular uppercase text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Start
                  </label>
                  <input
                    type="time"
                    required
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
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
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-2.5 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Unpaid break (m)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={240}
                    value={breakMins}
                    onChange={(e) =>
                      setBreakMins(Math.max(0, Math.min(240, Number(e.target.value) || 0)))
                    }
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-2.5 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 font-mono-tabular">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-amber-500" />
                  {formatMinutesAsHours(multiMetrics.paidMinutes)} paid
                  {multiMetrics.crossesMidnight && (
                    <span className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 font-sans font-semibold ml-1">
                      <Moon className="w-3 h-3" />
                      Overnight (+1 day)
                    </span>
                  )}
                </span>

                <div className="flex items-center gap-1.5">
                  {SHIFT_COLORS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setColor(c.id)}
                      aria-label={c.label}
                      className={`w-6 h-6 rounded-lg flex items-center justify-center cursor-pointer ${c.swatch} ${
                        color === c.id
                          ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white ring-offset-white dark:ring-offset-[#111726]'
                          : 'opacity-75 hover:opacity-100'
                      }`}
                    >
                      {color === c.id && <Check className="w-3.5 h-3.5 text-white" />}
                    </button>
                  ))}
                </div>
              </div>

              {/* Multi-Date Tap Mini-Calendar */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#0B0F1A] p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => shiftPickerMonth(-1)}
                    aria-label="Previous month"
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <div className="text-center">
                    <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      {monthLabel}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Tap dates to select ({selectedDates.length} selected)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => shiftPickerMonth(1)}
                    aria-label="Next month"
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {WEEKDAYS_MON_FIRST.map((w) => (
                    <span key={w}>{w}</span>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-1">
                  {pickerGrid.blanks.map((b) => (
                    <div key={`b-${b}`} className="min-h-[40px]" />
                  ))}
                  {pickerGrid.dates.map((iso) => {
                    const selected = selectedDates.includes(iso);
                    const isToday = iso === todayIso;
                    return (
                      <button
                        key={iso}
                        type="button"
                        onClick={() => toggleDate(iso)}
                        className={`min-h-[40px] rounded-xl text-xs font-bold font-mono-tabular transition-colors cursor-pointer ${
                          selected
                            ? 'bg-amber-500 text-slate-950'
                            : isToday
                              ? 'border border-amber-500/60 bg-white dark:bg-[#111726] text-amber-600 dark:text-amber-400'
                              : 'bg-white dark:bg-[#111726] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06]'
                        }`}
                      >
                        {Number(iso.slice(8))}
                      </button>
                    );
                  })}
                </div>

                {selectedDates.length > 0 && (
                  <div className="flex items-center justify-between pt-1 text-xs text-slate-500 dark:text-slate-400">
                    <span className="truncate font-mono-tabular">
                      {selectedDates.slice(0, 4).join(', ')}
                      {selectedDates.length > 4 ? ` +${selectedDates.length - 4} more` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedDates([])}
                      className="text-rose-600 dark:text-rose-400 font-semibold hover:underline cursor-pointer shrink-0 ml-2"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : (
            /* Mode 2: Different Hours Per Day / Multiple Shifts Same Day */
            <div className="space-y-3">
              <div className="space-y-2.5">
                {rows.map((row, idx) => {
                  const metrics = computeWallClockShiftMetrics(row.startTime, row.endTime);
                  return (
                    <div
                      key={row.key}
                      className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#0B0F1A] p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                          Shift {idx + 1}
                          {metrics.crossesMidnight ? ' · Overnight (+1 day)' : ''}
                        </span>
                        <div className="flex items-center gap-2">
                          {workingTemplates.length > 0 && (
                            <select
                              aria-label="Apply shift template"
                              value=""
                              onChange={(e) => {
                                const st = workingTemplates.find((s) => s.id === e.target.value);
                                if (st) {
                                  handleUpdateRow(row.key, {
                                    title: st.name,
                                    code: st.code,
                                    startTime: st.startTime,
                                    endTime: st.endTime,
                                    unpaidBreakMinutes: st.unpaidBreakMinutes,
                                    color: st.color,
                                  });
                                }
                              }}
                              className="min-h-[34px] rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#111726] px-2 text-xs text-slate-700 dark:text-slate-200"
                            >
                              <option value="">Use shift type...</option>
                              {workingTemplates.map((st) => (
                                <option key={st.id} value={st.id}>
                                  {st.name} ({st.startTime}–{st.endTime})
                                </option>
                              ))}
                            </select>
                          )}
                          {rows.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveRow(row.key)}
                              aria-label={`Remove row ${idx + 1}`}
                              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-500 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-12 gap-2">
                        <input
                          type="date"
                          required
                          value={row.date}
                          onChange={(e) => handleUpdateRow(row.key, { date: e.target.value })}
                          className="sm:col-span-4 min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#111726] px-2.5 text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                        />
                        <input
                          required
                          maxLength={60}
                          value={row.title}
                          onChange={(e) =>
                            handleUpdateRow(row.key, {
                              title: e.target.value,
                              code: e.target.value.slice(0, 3).toUpperCase(),
                            })
                          }
                          placeholder="Shift label"
                          className="sm:col-span-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#111726] px-2.5 text-xs text-slate-900 dark:text-slate-100"
                        />
                        <input
                          type="time"
                          required
                          value={row.startTime}
                          onChange={(e) => handleUpdateRow(row.key, { startTime: e.target.value })}
                          className="sm:col-span-2 min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#111726] px-2 text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                        />
                        <input
                          type="time"
                          required
                          value={row.endTime}
                          onChange={(e) => handleUpdateRow(row.key, { endTime: e.target.value })}
                          className="sm:col-span-2 min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#111726] px-2 text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                        />
                        <input
                          type="number"
                          min={0}
                          max={240}
                          value={row.unpaidBreakMinutes}
                          onChange={(e) =>
                            handleUpdateRow(row.key, {
                              unpaidBreakMinutes: Math.max(
                                0,
                                Math.min(240, Number(e.target.value) || 0)
                              ),
                            })
                          }
                          title="Unpaid break (minutes)"
                          aria-label="Break minutes"
                          className="col-span-2 sm:col-span-1 min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#111726] px-2 text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleAddRow(false)}
                  className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-white/[0.1] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.05] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add next day</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleAddRow(true)}
                  className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-white/[0.1] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.05] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add 2nd shift same day</span>
                </button>
              </div>
            </div>
          )}

          {/* Live Clash Warning */}
          {previewClashes.length > 0 && (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-3.5 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-bold text-rose-700 dark:text-rose-300">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  {previewClashes.length} timing{' '}
                  {previewClashes.length === 1 ? 'clash' : 'clashes'} detected with your existing
                  schedule
                </span>
              </div>
              <ul className="space-y-0.5 text-xs text-rose-800 dark:text-rose-200 font-mono-tabular">
                {previewClashes.slice(0, 4).map((c, i) => (
                  <li key={i}>
                    {c.date}: overlaps {c.existingLabel} by {formatMinutesAsHours(c.overlapMinutes)}
                  </li>
                ))}
                {previewClashes.length > 4 && (
                  <li>+{previewClashes.length - 4} more clashes</li>
                )}
              </ul>
              <p className="text-xs text-rose-700/90 dark:text-rose-300/90">
                You can still add them — both shifts will be kept and flagged so nothing is lost.
              </p>
            </div>
          )}

          {errorMsg && (
            <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">
              {errorMsg}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200/70 dark:border-white/[0.07]">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-white/[0.1] text-sm font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !isOnline || candidateItems.length === 0}
              className="min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold cursor-pointer disabled:opacity-50"
            >
              {saving
                ? 'Saving...'
                : `Add ${candidateItems.length} ${candidateItems.length === 1 ? 'shift' : 'shifts'}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
