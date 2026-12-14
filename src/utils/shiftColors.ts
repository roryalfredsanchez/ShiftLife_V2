import type { ShiftColor } from '../types';

export interface ShiftColorStyle {
  id: ShiftColor;
  label: string;
  swatch: string;
  cellBg: string;
  cellBorder: string;
  codeText: string;
  accentText: string;
  dot: string;
}

export const SHIFT_COLORS: ShiftColorStyle[] = [
  {
    id: 'amber',
    label: 'Amber',
    swatch: 'bg-amber-500',
    cellBg: 'bg-amber-500/12 dark:bg-amber-500/15',
    cellBorder: 'border-amber-500/35 dark:border-amber-400/35',
    codeText: 'text-amber-700 dark:text-amber-300',
    accentText: 'text-amber-600 dark:text-amber-400',
    dot: 'bg-amber-500 dark:bg-amber-400',
  },
  {
    id: 'sky',
    label: 'Sky',
    swatch: 'bg-sky-500',
    cellBg: 'bg-sky-500/12 dark:bg-sky-500/15',
    cellBorder: 'border-sky-500/35 dark:border-sky-400/35',
    codeText: 'text-sky-700 dark:text-sky-300',
    accentText: 'text-sky-600 dark:text-sky-400',
    dot: 'bg-sky-500 dark:bg-sky-400',
  },
  {
    id: 'indigo',
    label: 'Indigo',
    swatch: 'bg-indigo-500',
    cellBg: 'bg-indigo-500/12 dark:bg-indigo-500/18',
    cellBorder: 'border-indigo-500/35 dark:border-indigo-400/40',
    codeText: 'text-indigo-700 dark:text-indigo-300',
    accentText: 'text-indigo-600 dark:text-indigo-400',
    dot: 'bg-indigo-500 dark:bg-indigo-400',
  },
  {
    id: 'emerald',
    label: 'Emerald',
    swatch: 'bg-emerald-500',
    cellBg: 'bg-emerald-500/12 dark:bg-emerald-500/15',
    cellBorder: 'border-emerald-500/35 dark:border-emerald-400/35',
    codeText: 'text-emerald-700 dark:text-emerald-300',
    accentText: 'text-emerald-600 dark:text-emerald-400',
    dot: 'bg-emerald-500 dark:bg-emerald-400',
  },
  {
    id: 'rose',
    label: 'Rose',
    swatch: 'bg-rose-500',
    cellBg: 'bg-rose-500/12 dark:bg-rose-500/15',
    cellBorder: 'border-rose-500/35 dark:border-rose-400/35',
    codeText: 'text-rose-700 dark:text-rose-300',
    accentText: 'text-rose-600 dark:text-rose-400',
    dot: 'bg-rose-500 dark:bg-rose-400',
  },
  {
    id: 'violet',
    label: 'Violet',
    swatch: 'bg-violet-500',
    cellBg: 'bg-violet-500/12 dark:bg-violet-500/15',
    cellBorder: 'border-violet-500/35 dark:border-violet-400/35',
    codeText: 'text-violet-700 dark:text-violet-300',
    accentText: 'text-violet-600 dark:text-violet-400',
    dot: 'bg-violet-500 dark:bg-violet-400',
  },
  {
    id: 'teal',
    label: 'Teal',
    swatch: 'bg-teal-500',
    cellBg: 'bg-teal-500/12 dark:bg-teal-500/15',
    cellBorder: 'border-teal-500/35 dark:border-teal-400/35',
    codeText: 'text-teal-700 dark:text-teal-300',
    accentText: 'text-teal-600 dark:text-teal-400',
    dot: 'bg-teal-500 dark:bg-teal-400',
  },
  {
    id: 'slate',
    label: 'Slate',
    swatch: 'bg-slate-400 dark:bg-slate-500',
    cellBg: 'bg-slate-100/80 dark:bg-slate-800/40',
    cellBorder: 'border-slate-200 dark:border-slate-800',
    codeText: 'text-slate-600 dark:text-slate-400',
    accentText: 'text-slate-500 dark:text-slate-400',
    dot: 'bg-slate-400 dark:bg-slate-500',
  },
];

const COLOR_MAP: Record<ShiftColor, ShiftColorStyle> = SHIFT_COLORS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<ShiftColor, ShiftColorStyle>
);

export function getShiftColorStyle(color: ShiftColor): ShiftColorStyle {
  return COLOR_MAP[color] ?? COLOR_MAP.slate;
}
