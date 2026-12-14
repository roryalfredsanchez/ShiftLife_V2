import type { ShiftColor, ShiftType } from '../types';

export type PatternPresetId = '4on4off' | '6on3off' | '5on2off' | '223' | 'custom';

export interface DraftShiftType {
  /** Stable local ID (matches an existing ShiftType.id if reused, or a new generated ID on save) */
  id: string;
  isExisting: boolean;
  name: string;
  code: string;
  isOff: boolean;
  startTime: string; // HH:MM or '' when isOff
  endTime: string;   // HH:MM or '' when isOff
  unpaidBreakMinutes: number;
  color: ShiftColor;
}

export interface PatternPresetDefinition {
  id: PatternPresetId;
  title: string;
  summary: string;
  cycleLengthLabel: string;
  defaultPatternName: string;
  shiftTypes: Omit<DraftShiftType, 'isExisting'>[];
  /** Ordered shiftType IDs matching `shiftTypes` above */
  cycleDays: string[];
}

/**
 * Equal, neutral repeating pattern presets representing diverse shift-work schedules.
 * Every preset is loaded strictly as an editable local draft — nothing is saved until
 * the user reviews or customises shift names, times, breaks, colours, and cycle days.
 */
export const PATTERN_PRESETS: PatternPresetDefinition[] = [
  {
    id: '4on4off',
    title: '4 on, 4 off',
    summary: '2 Day, 2 Night, 4 Off',
    cycleLengthLabel: '8-day cycle',
    defaultPatternName: '4 On / 4 Off',
    shiftTypes: [
      {
        id: 'preset_day',
        name: 'Day',
        code: 'DAY',
        isOff: false,
        startTime: '07:00',
        endTime: '19:00',
        unpaidBreakMinutes: 60,
        color: 'amber',
      },
      {
        id: 'preset_night',
        name: 'Night',
        code: 'NGT',
        isOff: false,
        startTime: '19:00',
        endTime: '07:00',
        unpaidBreakMinutes: 60,
        color: 'indigo',
      },
      {
        id: 'preset_off',
        name: 'Off',
        code: 'OFF',
        isOff: true,
        startTime: '',
        endTime: '',
        unpaidBreakMinutes: 0,
        color: 'slate',
      },
    ],
    cycleDays: [
      'preset_day',
      'preset_day',
      'preset_night',
      'preset_night',
      'preset_off',
      'preset_off',
      'preset_off',
      'preset_off',
    ],
  },
  {
    id: '6on3off',
    title: '6 on, 3 off',
    summary: '2 Early, 2 Late, 2 Night, 3 Off',
    cycleLengthLabel: '9-day cycle',
    defaultPatternName: '6 On / 3 Off',
    shiftTypes: [
      {
        id: 'preset_early',
        name: 'Early',
        code: 'EAR',
        isOff: false,
        startTime: '06:00',
        endTime: '14:00',
        unpaidBreakMinutes: 30,
        color: 'amber',
      },
      {
        id: 'preset_late',
        name: 'Late',
        code: 'LAT',
        isOff: false,
        startTime: '14:00',
        endTime: '22:00',
        unpaidBreakMinutes: 30,
        color: 'sky',
      },
      {
        id: 'preset_night',
        name: 'Night',
        code: 'NGT',
        isOff: false,
        startTime: '22:00',
        endTime: '06:00',
        unpaidBreakMinutes: 30,
        color: 'indigo',
      },
      {
        id: 'preset_off',
        name: 'Off',
        code: 'OFF',
        isOff: true,
        startTime: '',
        endTime: '',
        unpaidBreakMinutes: 0,
        color: 'slate',
      },
    ],
    cycleDays: [
      'preset_early',
      'preset_early',
      'preset_late',
      'preset_late',
      'preset_night',
      'preset_night',
      'preset_off',
      'preset_off',
      'preset_off',
    ],
  },
  {
    id: '5on2off',
    title: '5 on, 2 off',
    summary: '5 Shift days, 2 Off',
    cycleLengthLabel: '7-day cycle',
    defaultPatternName: '5 On / 2 Off',
    shiftTypes: [
      {
        id: 'preset_shift',
        name: 'Day',
        code: 'DAY',
        isOff: false,
        startTime: '08:00',
        endTime: '16:30',
        unpaidBreakMinutes: 30,
        color: 'sky',
      },
      {
        id: 'preset_off',
        name: 'Off',
        code: 'OFF',
        isOff: true,
        startTime: '',
        endTime: '',
        unpaidBreakMinutes: 0,
        color: 'slate',
      },
    ],
    cycleDays: [
      'preset_shift',
      'preset_shift',
      'preset_shift',
      'preset_shift',
      'preset_shift',
      'preset_off',
      'preset_off',
    ],
  },
  {
    id: '223',
    title: '2-2-3',
    summary: '2 On, 2 Off, 3 On, 2 Off, 2 On, 3 Off',
    cycleLengthLabel: '14-day cycle',
    defaultPatternName: '2-2-3 Rotation',
    shiftTypes: [
      {
        id: 'preset_shift',
        name: 'Day',
        code: 'DAY',
        isOff: false,
        startTime: '07:00',
        endTime: '19:00',
        unpaidBreakMinutes: 60,
        color: 'teal',
      },
      {
        id: 'preset_off',
        name: 'Off',
        code: 'OFF',
        isOff: true,
        startTime: '',
        endTime: '',
        unpaidBreakMinutes: 0,
        color: 'slate',
      },
    ],
    cycleDays: [
      'preset_shift',
      'preset_shift',
      'preset_off',
      'preset_off',
      'preset_shift',
      'preset_shift',
      'preset_shift',
      'preset_off',
      'preset_off',
      'preset_shift',
      'preset_shift',
      'preset_off',
      'preset_off',
      'preset_off',
    ],
  },
  {
    id: 'custom',
    title: 'Custom pattern',
    summary: 'Build any length from scratch',
    cycleLengthLabel: 'Any length',
    defaultPatternName: 'My Pattern',
    shiftTypes: [
      {
        id: 'preset_shift',
        name: 'Shift',
        code: 'SHF',
        isOff: false,
        startTime: '08:00',
        endTime: '16:00',
        unpaidBreakMinutes: 30,
        color: 'amber',
      },
      {
        id: 'preset_off',
        name: 'Off',
        code: 'OFF',
        isOff: true,
        startTime: '',
        endTime: '',
        unpaidBreakMinutes: 0,
        color: 'slate',
      },
    ],
    cycleDays: ['preset_shift', 'preset_off'],
  },
];

/**
 * Hydrates a preset into an editable local draft, intelligently matching existing
 * user shift types by name/off-flag when available so we don't create duplicates,
 * while still allowing full editing of every shift type and time before saving.
 */
export function buildDraftFromPreset(
  presetId: PatternPresetId,
  existingTypes: ShiftType[]
): {
  patternName: string;
  draftShiftTypes: DraftShiftType[];
  cycleDays: string[];
} {
  const preset = PATTERN_PRESETS.find((p) => p.id === presetId) ?? PATTERN_PRESETS[0];

  const idMap = new Map<string, string>();
  const draftTypes: DraftShiftType[] = [];
  const usedExistingIds = new Set<string>();

  for (const tpl of preset.shiftTypes) {
    const matched = existingTypes.find(
      (ex) =>
        !usedExistingIds.has(ex.id) &&
        ex.isOff === tpl.isOff &&
        (ex.name.trim().toLowerCase() === tpl.name.trim().toLowerCase() ||
          (tpl.isOff && ex.isOff))
    );

    if (matched) {
      usedExistingIds.add(matched.id);
      idMap.set(tpl.id, matched.id);
      draftTypes.push({
        id: matched.id,
        isExisting: true,
        name: matched.name,
        code: matched.code,
        isOff: matched.isOff,
        startTime: matched.startTime,
        endTime: matched.endTime,
        unpaidBreakMinutes: matched.unpaidBreakMinutes,
        color: matched.color,
      });
    } else {
      const freshId = `draft_${tpl.id}_${Math.random().toString(36).slice(2, 7)}`;
      idMap.set(tpl.id, freshId);
      draftTypes.push({
        ...tpl,
        id: freshId,
        isExisting: false,
      });
    }
  }

  // Also include any other existing shift types so the user can assign them to cycle days
  for (const ex of existingTypes) {
    if (!usedExistingIds.has(ex.id)) {
      draftTypes.push({
        id: ex.id,
        isExisting: true,
        name: ex.name,
        code: ex.code,
        isOff: ex.isOff,
        startTime: ex.startTime,
        endTime: ex.endTime,
        unpaidBreakMinutes: ex.unpaidBreakMinutes,
        color: ex.color,
      });
    }
  }

  const cycleDays = preset.cycleDays.map((tplId) => idMap.get(tplId) ?? draftTypes[0].id);

  return {
    patternName: preset.defaultPatternName,
    draftShiftTypes: draftTypes,
    cycleDays,
  };
}
