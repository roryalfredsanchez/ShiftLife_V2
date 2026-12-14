import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CalendarArrowUp,
  Camera,
  Check,
  FileUp,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { auth } from '../firebase';
import type {
  PartnerShift,
  RosterCode,
  RosterUncertaintyFlag,
  ShiftCategory,
} from '../types';
import {
  commitRosterImportBatch,
  deleteRosterCode,
  saveRosterCode,
} from '../services/firestoreService';
import { parseIcsCalendar } from '../utils/icsParser';
import {
  applyRosterCodeToDraft,
  buildDraftsFromIcs,
  buildDraftsFromScreenshot,
  normalizeRosterCode,
  recomputeDraftMatches,
  resolveDraftUtcRange,
  type RawGeminiRosterEntry,
  type RosterDraftItem,
} from '../utils/rosterImport';
import {
  addDays,
  DEFAULT_TIME_ZONE,
  getIsoDateInTimeZone,
} from '../utils/rotaEngine';
import { formatUtcInHomeDateTime } from '../utils/togetherEngine';

interface Props {
  uid: string;
  homeTimeZone: string;
  existingPartnerShifts: PartnerShift[];
  rosterCodes: RosterCode[];
  initialTab?: 'screenshot' | 'ics' | 'codes';
  onClose: () => void;
  onSaved?: (message: string) => void;
}

const COMMON_TIME_ZONES = [
  'Europe/London',
  'UTC',
  'Europe/Dublin',
  'Europe/Paris',
  'Europe/Madrid',
  'Europe/Amsterdam',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Asia/Dubai',
  'Asia/Singapore',
  'Australia/Sydney',
];

const UNCERTAINTY_LABELS: Record<RosterUncertaintyFlag, string> = {
  date: 'Check date',
  time: 'Check times',
  timezone: 'Check time zone',
  unknown_code: 'Unknown code',
};

const CATEGORY_OPTIONS: Array<{ value: ShiftCategory; label: string }> = [
  { value: 'day', label: 'Day shift' },
  { value: 'night', label: 'Night shift' },
  { value: 'swing', label: 'Late / swing' },
  { value: 'on_call', label: 'Standby / on call' },
  { value: 'travel', label: 'Trip / away' },
];

const MAX_SCREENSHOT_BYTES = 8 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Downscales large Retina screenshots (max 1600px longest side, JPEG 0.85) in-browser
 * so uploads shrink from 4-8 MB to ~250-500 KB and Gemini Vision responds much faster.
 */
async function compressScreenshotForScan(
  file: File
): Promise<{ base64: string; mimeType: string; finalBytes: number }> {
  if (file.size <= 350 * 1024) {
    const base64 = await readFileAsBase64(file);
    return { base64, mimeType: file.type, finalBytes: file.size };
  }

  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('Could not decode image'));
        image.src = objectUrl;
      });

      const MAX_DIM = 1600;
      const scale = Math.min(1, MAX_DIM / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
      const targetH = Math.max(1, Math.round(img.naturalHeight * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);

      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      const commaIdx = dataUrl.indexOf(',');
      const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      const approxBytes = Math.round((base64.length * 3) / 4);
      if (approxBytes < file.size) {
        return { base64, mimeType: 'image/jpeg', finalBytes: approxBytes };
      }
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    // Graceful fallback to original bytes if canvas is unavailable
  }

  const base64 = await readFileAsBase64(file);
  return { base64, mimeType: file.type, finalBytes: file.size };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const RosterImportModal: React.FC<Props> = ({
  uid,
  homeTimeZone,
  existingPartnerShifts,
  rosterCodes,
  initialTab = 'screenshot',
  onClose,
  onSaved,
}) => {
  const homeTz = homeTimeZone || DEFAULT_TIME_ZONE;
  const todayIso = useMemo(() => getIsoDateInTimeZone(Date.now(), homeTz), [homeTz]);

  const timeZoneOptions = useMemo(() => {
    const set = new Set<string>([homeTz, 'UTC', ...COMMON_TIME_ZONES]);
    return Array.from(set);
  }, [homeTz]);

  const [tab, setTab] = useState<'screenshot' | 'ics' | 'codes'>(initialTab);

  // Screenshot scan state (kept strictly in memory; cleared right after scan & on unmount)
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewThumbUrl, setPreviewThumbUrl] = useState<string | null>(null);
  const [referenceYearMonth, setReferenceYearMonth] = useState<string>(todayIso.slice(0, 7));
  const [scanTimeZone, setScanTimeZone] = useState<string>(homeTz);
  const [scanning, setScanning] = useState(false);
  const [scanStage, setScanStage] = useState<'idle' | 'optimising' | 'reading' | 'matching'>('idle');
  const [scanElapsedSec, setScanElapsedSec] = useState(0);
  const [scanSizeNote, setScanSizeNote] = useState<string>('');
  const [scanError, setScanError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const previewListRef = useRef<HTMLDivElement | null>(null);

  // Calendar (.ics) state
  const [feedUrl, setFeedUrl] = useState('');
  const [fetchingFeed, setFetchingFeed] = useState(false);
  const [icsError, setIcsError] = useState<string | null>(null);

  // Unified editable preview state (NOTHING saved to Firestore until Confirm)
  const [drafts, setDrafts] = useState<RosterDraftItem[]>([]);
  const [previewOriginLabel, setPreviewOriginLabel] = useState<string>('');
  const [detectedHintBanner, setDetectedHintBanner] = useState<string>('');
  const [previewFilter, setPreviewFilter] = useState<'all' | 'review'>('all');
  const [savingImport, setSavingImport] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Inline "Teach code" state for a preview row
  const [teachingDraftId, setTeachingDraftId] = useState<string | null>(null);
  const [teachCode, setTeachCode] = useState('');
  const [teachLabel, setTeachLabel] = useState('');
  const [teachIsOff, setTeachIsOff] = useState(false);
  const [teachIsAway, setTeachIsAway] = useState(false);
  const [teachStartTime, setTeachStartTime] = useState('07:00');
  const [teachEndTime, setTeachEndTime] = useState('15:00');
  const [teachCategory, setTeachCategory] = useState<ShiftCategory>('day');
  const [savingTeach, setSavingTeach] = useState(false);
  const [teachError, setTeachError] = useState<string | null>(null);

  // "My roster codes" tab form state
  const [editingCodeId, setEditingCodeId] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [codeLabelInput, setCodeLabelInput] = useState('');
  const [codeIsOffInput, setCodeIsOffInput] = useState(false);
  const [codeIsAwayInput, setCodeIsAwayInput] = useState(false);
  const [codeStartInput, setCodeStartInput] = useState('07:00');
  const [codeEndInput, setCodeEndInput] = useState('15:00');
  const [codeCategoryInput, setCodeCategoryInput] = useState<ShiftCategory>('day');
  const [savingCode, setSavingCode] = useState(false);
  const [codeFormError, setCodeFormError] = useState<string | null>(null);
  const [deletingCodeId, setDeletingCodeId] = useState<string | null>(null);

  // Local mirror of learned codes so inline teaching updates immediately even before snapshot ticks
  const [localCodes, setLocalCodes] = useState<RosterCode[]>(rosterCodes);
  useEffect(() => {
    setLocalCodes(rosterCodes);
  }, [rosterCodes]);

  // Live elapsed timer while scanning so user clearly sees progress
  useEffect(() => {
    if (!scanning) {
      setScanElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setScanElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [scanning]);

  // Ensure any in-memory file reference, preview object URL, or active scan is dropped on unmount
  useEffect(() => {
    return () => {
      scanAbortRef.current?.abort();
      setSelectedFile(null);
    };
  }, []);

  useEffect(() => {
    if (!selectedFile) {
      setPreviewThumbUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setPreviewThumbUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [selectedFile]);

  // Re-evaluate duplicate/update matching if existingPartnerShifts changes while preview is open
  useEffect(() => {
    setDrafts((prev) =>
      prev.length > 0 ? recomputeDraftMatches(prev, existingPartnerShifts, homeTz, false) : prev
    );
  }, [existingPartnerShifts, homeTz]);

  const sortedCodes = useMemo(
    () => [...localCodes].sort((a, b) => a.code.localeCompare(b.code)),
    [localCodes]
  );

  // Preview statistics & validation
  const previewStats = useMemo(() => {
    let newCount = 0;
    let updatedCount = 0;
    let unchangedCount = 0;
    let offCount = 0;
    let needsReviewCount = 0;
    let selectedActionableCount = 0;
    let selectedInvalidCount = 0;
    let unselectedInvalidCount = 0;
    let selectedUncertainCount = 0;

    for (const d of drafts) {
      const range = resolveDraftUtcRange(d);
      const isRowInvalid = !d.isOff && !range.valid;
      const hasReviewFlag = d.uncertainties.length > 0 || isRowInvalid;

      if (d.isOff) {
        offCount++;
      } else if (d.matchStatus === 'new') {
        newCount++;
      } else if (d.matchStatus === 'updated') {
        updatedCount++;
      } else {
        unchangedCount++;
      }

      if (hasReviewFlag) needsReviewCount++;

      if (d.selected && !d.isOff && d.matchStatus !== 'unchanged') {
        selectedActionableCount++;
        if (isRowInvalid) selectedInvalidCount++;
        if (d.uncertainties.length > 0) selectedUncertainCount++;
      } else if (!d.selected && isRowInvalid) {
        unselectedInvalidCount++;
      }
    }

    return {
      newCount,
      updatedCount,
      unchangedCount,
      offCount,
      needsReviewCount,
      selectedActionableCount,
      selectedInvalidCount,
      unselectedInvalidCount,
      selectedUncertainCount,
    };
  }, [drafts]);

  const visibleDrafts = useMemo(() => {
    if (previewFilter === 'review') {
      return drafts.filter((d) => {
        const range = resolveDraftUtcRange(d);
        return d.uncertainties.length > 0 || (!d.isOff && !range.valid);
      });
    }
    return drafts;
  }, [drafts, previewFilter]);

  const handleSelectScreenshotFile = (file: File | null) => {
    setScanError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setScanError('Please choose a PNG, JPEG, or WebP screenshot.');
      setSelectedFile(null);
      return;
    }
    if (file.size > MAX_SCREENSHOT_BYTES) {
      setScanError('Screenshot must be under 8 MB.');
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
  };

  const handleCancelScan = () => {
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    setScanning(false);
    setScanStage('idle');
    setScanSizeNote('');
    setScanError('Scan cancelled.');
  };

  const handleScanScreenshot = async () => {
    if (!selectedFile) {
      setScanError('Choose a roster screenshot first.');
      return;
    }
    setScanError(null);
    setSaveError(null);
    setScanning(true);
    setScanStage('optimising');
    setScanSizeNote('');

    const controller = new AbortController();
    scanAbortRef.current = controller;

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        setScanError('Please sign in again before scanning a screenshot.');
        return;
      }

      const originalSize = selectedFile.size;
      const fileName = selectedFile.name;
      const compressed = await compressScreenshotForScan(selectedFile);
      if (controller.signal.aborted) return;

      if (compressed.finalBytes < originalSize) {
        setScanSizeNote(
          `Optimised ${formatBytes(originalSize)} → ${formatBytes(compressed.finalBytes)} for faster scan`
        );
      }

      // Immediately release File selection reference so the screenshot isn't retained in component state
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';

      setScanStage('reading');

      const res = await fetch('/api/parse-roster-screenshot', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          'X-Requested-With': 'ShiftLife-Roster-Import',
        },
        body: JSON.stringify({
          imageBase64: compressed.base64,
          mimeType: compressed.mimeType,
          homeTimeZone: scanTimeZone,
          referenceYearMonth,
          knownCodes: localCodes.map((c) => ({
            code: c.code,
            label: c.label,
            isOff: c.isOff,
            isAwayFromHome: c.isAwayFromHome,
            startTime: c.startTime,
            endTime: c.endTime,
            shiftCategory: c.shiftCategory,
          })),
        }),
      });

      const data = (await res.json().catch(() => null)) as {
        detectedTimeZoneHint?: string;
        detectedMonthHint?: string;
        entries?: RawGeminiRosterEntry[];
        error?: string;
      } | null;

      if (!res.ok || !data) {
        setScanError(data?.error || 'Could not read shifts from that screenshot.');
        return;
      }

      setScanStage('matching');

      const rawEntries = Array.isArray(data.entries) ? data.entries : [];
      if (rawEntries.length === 0) {
        setScanError(
          'No shifts were detected in that image. Try a clearer crop of your roster table or calendar.'
        );
        return;
      }

      const built = buildDraftsFromScreenshot({
        rawEntries,
        homeTimeZone: scanTimeZone,
        detectedTimeZoneHint: data.detectedTimeZoneHint,
        rosterCodes: localCodes,
        existingPartnerShifts,
      });

      setDrafts(built);
      setPreviewOriginLabel(`Screenshot · ${fileName}`);
      const hintParts: string[] = [];
      if (data.detectedMonthHint) hintParts.push(`Month: ${data.detectedMonthHint}`);
      if (data.detectedTimeZoneHint) {
        hintParts.push(`Detected time zone: ${data.detectedTimeZoneHint}`);
      } else {
        hintParts.push(`Time zone not shown on image — assumed ${scanTimeZone}`);
      }
      setDetectedHintBanner(hintParts.join(' · '));
      setPreviewFilter('all');
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        return;
      }
      setScanError(
        err instanceof Error ? err.message : 'Network error while reading the screenshot.'
      );
    } finally {
      scanAbortRef.current = null;
      setScanning(false);
      setScanStage('idle');
    }
  };

  const processIcsRawText = (rawText: string, sourceLabel: string) => {
    setIcsError(null);
    setSaveError(null);
    if (!rawText.includes('BEGIN:VCALENDAR')) {
      setIcsError('This does not look like a valid .ics calendar file.');
      return;
    }
    const parsed = parseIcsCalendar(rawText, homeTz);
    if (parsed.entries.length === 0) {
      setIcsError('No valid calendar entries were found in that file.');
      return;
    }

    const built = buildDraftsFromIcs({
      entries: parsed.entries,
      homeTimeZone: homeTz,
      rosterCodes: localCodes,
      existingPartnerShifts,
    });

    setDrafts(built);
    setPreviewOriginLabel(`Calendar · ${sourceLabel}`);
    const metaParts: string[] = [`Times shown in ${homeTz}`];
    if (parsed.skippedCancelled > 0) {
      metaParts.push(`${parsed.skippedCancelled} cancelled skipped`);
    }
    if (parsed.skippedInvalid > 0) {
      metaParts.push(`${parsed.skippedInvalid} invalid skipped`);
    }
    setDetectedHintBanner(metaParts.join(' · '));
    setPreviewFilter('all');
  };

  const handleIcsFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIcsError(null);
    if (file.size > 2 * 1024 * 1024) {
      setIcsError('Calendar file is larger than 2 MB.');
      e.target.value = '';
      return;
    }
    try {
      const text = await file.text();
      processIcsRawText(text, file.name);
    } catch {
      setIcsError('Could not read the selected calendar file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleFetchIcsFeed = async (e: React.FormEvent) => {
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
        setIcsError('Please sign in again before loading a calendar feed.');
        return;
      }
      const res = await fetch('/api/fetch-ics', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          'X-Requested-With': 'ShiftLife-Roster-Import',
        },
        body: JSON.stringify({ url: trimmed }),
      });
      const data = (await res.json().catch(() => null)) as {
        icsText?: string;
        error?: string;
      } | null;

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

  const updateDraft = (
    draftId: string,
    updater: (draft: RosterDraftItem) => RosterDraftItem
  ) => {
    setSaveError(null);
    setDrafts((prev) => {
      const next = prev.map((d) => {
        if (d.draftId !== draftId) return d;
        const wasInvalid = !d.isOff && !resolveDraftUtcRange(d).valid;
        const updated = updater(d);
        // Auto-clear uncertainty flags that the user has now resolved
        const range = resolveDraftUtcRange(updated);
        const dateRe = /^\d{4}-\d{2}-\d{2}$/;
        const cleanedUncertainties = updated.uncertainties.filter((flag) => {
          if (flag === 'date' && dateRe.test(updated.startDate) && dateRe.test(updated.endDate)) {
            return false;
          }
          if (flag === 'time' && (updated.isOff || range.valid)) {
            return false;
          }
          return true;
        });
        // If an incomplete row just became valid (user filled in missing date/time), auto-select it
        const becameValid = wasInvalid && !updated.isOff && range.valid;
        const userExplicitlyChangedSelection = updated.selected !== d.selected;
        return {
          ...updated,
          selected:
            becameValid && !userExplicitlyChangedSelection ? true : updated.selected,
          uncertainties: cleanedUncertainties,
          uncertaintyNote: cleanedUncertainties.length === 0 ? '' : updated.uncertaintyNote,
        };
      });
      return recomputeDraftMatches(next, existingPartnerShifts, homeTz, false);
    });
  };

  const handleUncheckInvalidRows = () => {
    setSaveError(null);
    setDrafts((prev) =>
      prev.map((d) => {
        const range = resolveDraftUtcRange(d);
        if (d.selected && !d.isOff && !range.valid) {
          return { ...d, selected: false };
        }
        return d;
      })
    );
  };

  const handleShowFlaggedRows = () => {
    setPreviewFilter('review');
    previewListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const confirmRowTimeZone = (draftId: string, nextTz?: string) => {
    updateDraft(draftId, (d) => ({
      ...d,
      timeZone: nextTz ?? d.timeZone,
      uncertainties: d.uncertainties.filter((u) => u !== 'timezone'),
    }));
  };

  const removeDraftRow = (draftId: string) => {
    setDrafts((prev) =>
      recomputeDraftMatches(
        prev.filter((d) => d.draftId !== draftId),
        existingPartnerShifts,
        homeTz,
        false
      )
    );
  };

  const handleAddBlankDraft = () => {
    const newId = `draft_manual_${Date.now()}`;
    const extUid = `ss:${todayIso}:${drafts.length}`;
    const blank: RosterDraftItem = {
      draftId: newId,
      source: tab === 'ics' ? 'ics' : 'screenshot',
      rawCode: '',
      label: 'Shift',
      startDate: todayIso,
      startTime: '07:00',
      endDate: todayIso,
      endTime: '15:00',
      timeZone: homeTz,
      kind: 'shift',
      shiftCategory: 'day',
      isOff: false,
      isAwayFromHome: false,
      uncertainties: [],
      uncertaintyNote: '',
      matchStatus: 'new',
      externalUid: extUid,
      docId: `ss_${Date.now().toString(36)}`,
      selected: true,
    };
    setDrafts((prev) => recomputeDraftMatches([...prev, blank], existingPartnerShifts, homeTz, false));
  };

  // Inline "Teach code" workflow
  const openInlineTeach = (draft: RosterDraftItem) => {
    const initialCode = normalizeRosterCode(draft.rawCode || draft.label);
    setTeachingDraftId(draft.draftId);
    setTeachCode(initialCode);
    setTeachLabel(draft.label || initialCode);
    setTeachIsOff(draft.isOff);
    setTeachIsAway(draft.isAwayFromHome);
    setTeachStartTime(draft.startTime || '07:00');
    setTeachEndTime(draft.endTime || '15:00');
    setTeachCategory(draft.shiftCategory === 'off' ? 'day' : draft.shiftCategory);
    setTeachError(null);
  };

  const handleSaveInlineTeach = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeachError(null);
    const cleanCode = normalizeRosterCode(teachCode);
    if (!cleanCode) {
      setTeachError('Enter the short code as it appears on your roster (for example, E1 or SBY).');
      return;
    }
    if (!teachLabel.trim()) {
      setTeachError('Enter a simple label for this code (for example, Early or Standby).');
      return;
    }

    setSavingTeach(true);
    try {
      const saved = await saveRosterCode(uid, {
        code: cleanCode,
        label: teachLabel.trim(),
        isOff: teachIsOff,
        isAwayFromHome: teachIsAway,
        startTime: teachIsOff ? '' : teachStartTime,
        endTime: teachIsOff ? '' : teachEndTime,
        shiftCategory: teachIsOff ? 'off' : teachIsAway ? 'travel' : teachCategory,
      });

      setLocalCodes((prev) => {
        const filtered = prev.filter((c) => c.id !== saved.id);
        return [...filtered, saved];
      });

      // Apply the newly taught code to EVERY matching row in the preview
      setDrafts((prev) => {
        const applied = prev.map((d) => {
          const matchesCode =
            normalizeRosterCode(d.rawCode) === cleanCode ||
            d.draftId === teachingDraftId;
          if (!matchesCode) return d;
          return applyRosterCodeToDraft(
            { ...d, rawCode: d.rawCode || cleanCode },
            saved
          );
        });
        return recomputeDraftMatches(applied, existingPartnerShifts, homeTz, false);
      });

      setTeachingDraftId(null);
    } catch (err) {
      setTeachError(err instanceof Error ? err.message : 'Could not save roster code.');
    } finally {
      setSavingTeach(false);
    }
  };

  // Standalone "My roster codes" tab CRUD
  const resetCodeForm = () => {
    setEditingCodeId(null);
    setCodeInput('');
    setCodeLabelInput('');
    setCodeIsOffInput(false);
    setCodeIsAwayInput(false);
    setCodeStartInput('07:00');
    setCodeEndInput('15:00');
    setCodeCategoryInput('day');
    setCodeFormError(null);
  };

  const startEditingCode = (rc: RosterCode) => {
    setEditingCodeId(rc.id);
    setCodeInput(rc.code);
    setCodeLabelInput(rc.label);
    setCodeIsOffInput(rc.isOff);
    setCodeIsAwayInput(rc.isAwayFromHome);
    setCodeStartInput(rc.startTime || '07:00');
    setCodeEndInput(rc.endTime || '15:00');
    setCodeCategoryInput(rc.shiftCategory === 'off' ? 'day' : rc.shiftCategory);
    setCodeFormError(null);
  };

  const handleSaveCodeFromTab = async (e: React.FormEvent) => {
    e.preventDefault();
    setCodeFormError(null);
    const cleanCode = normalizeRosterCode(codeInput);
    if (!cleanCode) {
      setCodeFormError('Enter a roster code (e.g. E1, N2, SBY, OFF).');
      return;
    }
    if (!codeLabelInput.trim()) {
      setCodeFormError('Enter a simple label (e.g. Early, Night, Standby, Off).');
      return;
    }

    setSavingCode(true);
    try {
      const saved = await saveRosterCode(uid, {
        id: editingCodeId || undefined,
        code: cleanCode,
        label: codeLabelInput.trim(),
        isOff: codeIsOffInput,
        isAwayFromHome: codeIsAwayInput,
        startTime: codeIsOffInput ? '' : codeStartInput,
        endTime: codeIsOffInput ? '' : codeEndInput,
        shiftCategory: codeIsOffInput ? 'off' : codeIsAwayInput ? 'travel' : codeCategoryInput,
      });

      setLocalCodes((prev) => {
        const filtered = prev.filter((c) => c.id !== saved.id);
        return [...filtered, saved];
      });

      // Also apply immediately to any matching preview rows if a preview is currently loaded
      if (drafts.length > 0) {
        setDrafts((prev) => {
          const applied = prev.map((d) =>
            normalizeRosterCode(d.rawCode) === cleanCode ? applyRosterCodeToDraft(d, saved) : d
          );
          return recomputeDraftMatches(applied, existingPartnerShifts, homeTz, false);
        });
      }

      resetCodeForm();
    } catch (err) {
      setCodeFormError(err instanceof Error ? err.message : 'Could not save roster code.');
    } finally {
      setSavingCode(false);
    }
  };

  const handleDeleteCode = async (codeId: string) => {
    setDeletingCodeId(codeId);
    try {
      await deleteRosterCode(uid, codeId);
      setLocalCodes((prev) => prev.filter((c) => c.id !== codeId));
      if (editingCodeId === codeId) resetCodeForm();
    } catch (err) {
      setCodeFormError(err instanceof Error ? err.message : 'Could not delete roster code.');
    } finally {
      setDeletingCodeId(null);
    }
  };

  const handleConfirmSave = async () => {
    setSaveError(null);
    if (previewStats.selectedInvalidCount > 0) {
      setSaveError(
        `Fix the dates and times on ${previewStats.selectedInvalidCount} selected ${
          previewStats.selectedInvalidCount === 1 ? 'shift' : 'shifts'
        } (or uncheck them) before saving.`
      );
      return;
    }
    if (previewStats.selectedActionableCount === 0) {
      setSaveError('Select at least one new or updated shift to save.');
      return;
    }

    setSavingImport(true);
    try {
      const result = await commitRosterImportBatch(uid, drafts);
      const parts: string[] = [];
      if (result.created > 0) {
        parts.push(`${result.created} new ${result.created === 1 ? 'shift' : 'shifts'} saved`);
      }
      if (result.updated > 0) {
        parts.push(`${result.updated} existing updated`);
      }
      const msg =
        parts.length > 0
          ? `Roster imported: ${parts.join(', ')}.`
          : 'Your schedule was already up to date.';
      onSaved?.(msg);
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save imported shifts.');
    } finally {
      setSavingImport(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="roster-import-title"
    >
      <div className="flex max-h-[94dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-slate-200/80 bg-[#F4F7FA] text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-[#0E1729] dark:text-slate-100 sm:rounded-3xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-slate-800/80">
          <div>
            <h2
              id="roster-import-title"
              className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-50"
            >
              Import your roster
            </h2>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Into your own schedule only · Keeps only times and a simple label · Screenshots are never stored
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close roster import"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Navigation tabs */}
        <div className="grid grid-cols-3 gap-1.5 border-b border-slate-200/80 bg-slate-100/80 px-4 py-2.5 dark:border-slate-800/80 dark:bg-[#111C31]">
          <button
            type="button"
            onClick={() => setTab('screenshot')}
            className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium transition sm:text-sm ${
              tab === 'screenshot'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-[#1A2742] dark:text-slate-50'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Camera className="h-4 w-4 text-amber-500" />
            <span>Screenshot</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('ics')}
            className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium transition sm:text-sm ${
              tab === 'ics'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-[#1A2742] dark:text-slate-50'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <CalendarArrowUp className="h-4 w-4 text-teal-500" />
            <span>Calendar (.ics)</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('codes')}
            className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium transition sm:text-sm ${
              tab === 'codes'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-[#1A2742] dark:text-slate-50'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <BookOpen className="h-4 w-4 text-sky-500" />
            <span>My codes ({localCodes.length})</span>
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* TAB 1: SCREENSHOT */}
          {tab === 'screenshot' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-[#131F36]">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                    <Sparkles className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      Upload a screenshot of your roster
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      We read shift dates, times, and codes into an editable preview. The image is discarded immediately and never saved.
                    </p>
                  </div>
                </div>

                {/* File picker */}
                <div className="mt-4">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => handleSelectScreenshotFile(e.target.files?.[0] ?? null)}
                    className="sr-only"
                    id="roster-screenshot-file"
                  />
                  <label
                    htmlFor="roster-screenshot-file"
                    className="flex min-h-[92px] cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50/80 px-4 py-4 text-center transition hover:border-amber-500/70 hover:bg-amber-50/40 dark:border-slate-700 dark:bg-[#0E1729]/60 dark:hover:border-amber-400/60 dark:hover:bg-amber-500/5"
                  >
                    {selectedFile && previewThumbUrl ? (
                      <div className="flex w-full items-center gap-3 text-left">
                        <img
                          src={previewThumbUrl}
                          alt="Selected roster screenshot preview"
                          className="h-16 w-16 shrink-0 rounded-xl border border-slate-200/80 object-cover dark:border-slate-700"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {selectedFile.name}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {formatBytes(selectedFile.size)} · Ready to scan · Tap to swap image
                          </p>
                        </div>
                      </div>
                    ) : (
                      <>
                        <FileUp className="h-5 w-5 text-amber-500" />
                        <div className="mt-1.5">
                          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                            Choose a screenshot
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            PNG, JPEG, or WebP · Automatically optimised for fast scanning
                          </p>
                        </div>
                      </>
                    )}
                  </label>
                </div>

                {/* Month & Time Zone context */}
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      Roster month (helps read day numbers)
                    </span>
                    <input
                      type="month"
                      value={referenceYearMonth}
                      onChange={(e) => setReferenceYearMonth(e.target.value)}
                      disabled={scanning}
                      className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm tabular-nums text-slate-900 focus:border-amber-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      Default time zone if not shown
                    </span>
                    <select
                      value={scanTimeZone}
                      onChange={(e) => setScanTimeZone(e.target.value)}
                      disabled={scanning}
                      className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-amber-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                    >
                      {timeZoneOptions.map((tzOpt) => (
                        <option key={tzOpt} value={tzOpt}>
                          {tzOpt}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {localCodes.length > 0 && !scanning && (
                  <p className="mt-3 text-xs text-teal-700 dark:text-teal-300">
                    Using your {localCodes.length} taught roster{' '}
                    {localCodes.length === 1 ? 'code' : 'codes'} to decode abbreviations automatically.
                  </p>
                )}

                {scanning && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="mt-4 rounded-2xl border border-amber-500/30 bg-amber-500/[0.08] p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <Loader2 className="h-4 w-4 animate-spin text-amber-500" />
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {scanStage === 'optimising'
                            ? 'Optimising screenshot…'
                            : scanStage === 'reading'
                              ? 'Reading dates and shift times…'
                              : 'Matching your roster codes…'}
                        </span>
                      </div>
                      <span className="text-xs font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                        {scanElapsedSec}s
                      </span>
                    </div>

                    {/* Visual step progress bar */}
                    <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-amber-500 via-amber-400 to-teal-400 transition-all duration-500"
                        style={{
                          width:
                            scanStage === 'optimising'
                              ? '24%'
                              : scanStage === 'reading'
                                ? `${Math.min(86, 40 + scanElapsedSec * 5)}%`
                                : '96%',
                        }}
                      />
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                      <span>
                        {scanSizeNote || 'Working on your screenshot — usually takes 3–8 seconds.'}
                      </span>
                      <button
                        type="button"
                        onClick={handleCancelScan}
                        className="min-h-[34px] rounded-lg px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-500/10 dark:text-rose-300"
                      >
                        Cancel scan
                      </button>
                    </div>
                  </div>
                )}

                {scanError && (
                  <div className="mt-3 flex items-start gap-2 rounded-xl bg-rose-500/10 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{scanError}</span>
                  </div>
                )}

                {!scanning && (
                  <button
                    type="button"
                    onClick={handleScanScreenshot}
                    disabled={!selectedFile}
                    className="tap-press mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-slate-950 shadow-md shadow-amber-500/20 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Sparkles className="h-4 w-4" />
                    <span>Read screenshot into preview</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: CALENDAR (.ICS) */}
          {tab === 'ics' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-[#131F36]">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Import a calendar file (.ics)
                </p>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                  Export your roster as an .ics file or paste a read-only calendar feed link. Never asks for an employer login.
                </p>

                <div className="mt-3">
                  <label className="flex min-h-[68px] cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-300 bg-slate-50/80 px-4 py-3 text-sm font-medium text-slate-800 transition hover:border-teal-500/70 dark:border-slate-700 dark:bg-[#0E1729]/60 dark:text-slate-200">
                    <FileUp className="h-4 w-4 text-teal-500" />
                    <span>Choose .ics calendar file</span>
                    <input
                      type="file"
                      accept=".ics,text/calendar"
                      onChange={handleIcsFileUpload}
                      className="sr-only"
                    />
                  </label>
                </div>

                <form onSubmit={handleFetchIcsFeed} className="mt-4 space-y-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    Or load a read-only calendar feed link
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      type="url"
                      value={feedUrl}
                      onChange={(e) => setFeedUrl(e.target.value)}
                      placeholder="https://… or webcal://…"
                      className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={fetchingFeed}
                      className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 text-sm font-medium text-white transition hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-700 dark:hover:bg-slate-600"
                    >
                      {fetchingFeed ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <RefreshCw className="h-4 w-4" />
                      )}
                      <span>Load feed</span>
                    </button>
                  </div>
                </form>

                {icsError && (
                  <div className="mt-3 flex items-start gap-2 rounded-xl bg-rose-500/10 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{icsError}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: MY ROSTER CODES */}
          {tab === 'codes' && (
            <div className="space-y-4">
              <form
                onSubmit={handleSaveCodeFromTab}
                className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-[#131F36]"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {editingCodeId ? 'Edit roster code' : 'Teach a roster code'}
                  </h3>
                  {editingCodeId && (
                    <button
                      type="button"
                      onClick={resetCodeForm}
                      className="text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                    >
                      Cancel edit
                    </button>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                  Private to your account. When a screenshot or calendar shows this code, ShiftLife applies your label and times automatically.
                </p>

                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      Roster code
                    </span>
                    <input
                      type="text"
                      value={codeInput}
                      onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                      placeholder="e.g. E1, N2, SBY, OFF"
                      maxLength={24}
                      className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      Simple label
                    </span>
                    <input
                      type="text"
                      value={codeLabelInput}
                      onChange={(e) => setCodeLabelInput(e.target.value)}
                      placeholder="e.g. Early, Night, Standby, Off"
                      maxLength={60}
                      className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                    />
                  </label>
                </div>

                <div className="mt-3 flex flex-wrap gap-4">
                  <label className="flex min-h-[36px] cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={codeIsOffInput}
                      onChange={(e) => {
                        setCodeIsOffInput(e.target.checked);
                        if (e.target.checked) setCodeIsAwayInput(false);
                      }}
                      className="h-4 w-4 rounded border-slate-400 accent-amber-500"
                    />
                    <span>Day off / rest</span>
                  </label>
                  {!codeIsOffInput && (
                    <label className="flex min-h-[36px] cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={codeIsAwayInput}
                        onChange={(e) => setCodeIsAwayInput(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-400 accent-amber-500"
                      />
                      <span>Away from home (trip / layover)</span>
                    </label>
                  )}
                </div>

                {!codeIsOffInput && (
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                        Default start
                      </span>
                      <input
                        type="time"
                        value={codeStartInput}
                        onChange={(e) => setCodeStartInput(e.target.value)}
                        className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm tabular-nums text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                        Default end
                      </span>
                      <input
                        type="time"
                        value={codeEndInput}
                        onChange={(e) => setCodeEndInput(e.target.value)}
                        className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm tabular-nums text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                        Type
                      </span>
                      <select
                        value={codeIsAwayInput ? 'travel' : codeCategoryInput}
                        onChange={(e) => setCodeCategoryInput(e.target.value as ShiftCategory)}
                        disabled={codeIsAwayInput}
                        className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-amber-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                      >
                        {CATEGORY_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}

                {codeFormError && (
                  <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">{codeFormError}</p>
                )}

                <button
                  type="submit"
                  disabled={savingCode}
                  className="mt-4 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
                >
                  {savingCode ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  <span>{editingCodeId ? 'Update roster code' : 'Save roster code'}</span>
                </button>
              </form>

              <div className="space-y-2">
                <h3 className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Saved codes ({sortedCodes.length})
                </h3>
                {sortedCodes.length === 0 ? (
                  <p className="rounded-2xl border border-slate-200/80 bg-white px-4 py-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-[#131F36] dark:text-slate-400">
                    No roster codes taught yet. Add your shorthand codes here or teach them directly inside a screenshot preview.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {sortedCodes.map((rc) => (
                      <div
                        key={rc.id}
                        className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 dark:border-slate-800 dark:bg-[#131F36]"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-semibold tabular-nums text-slate-900 dark:bg-slate-800 dark:text-slate-100">
                              {rc.code}
                            </span>
                            <span className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                              {rc.label}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                            {rc.isOff
                              ? 'Day off / rest'
                              : `${rc.startTime || '—'} – ${rc.endTime || '—'}${
                                  rc.isAwayFromHome ? ' · Away from home' : ''
                                }`}
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => startEditingCode(rc)}
                            className="min-h-[38px] rounded-xl px-3 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteCode(rc.id)}
                            disabled={deletingCodeId === rc.id}
                            aria-label={`Delete code ${rc.code}`}
                            className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 transition hover:bg-rose-500/10 hover:text-rose-500"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* UNIFIED EDITABLE PREVIEW (shown for Screenshot or .ics) */}
          {tab !== 'codes' && drafts.length > 0 && (
            <div ref={previewListRef} className="space-y-3">
              {/* Reassurance & summary banner */}
              <div className="rounded-2xl border border-teal-500/30 bg-teal-500/10 px-4 py-3 text-xs text-teal-900 dark:text-teal-200">
                <div className="flex items-start gap-2">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      Nothing has been saved yet · {previewOriginLabel}
                    </p>
                    <p className="mt-0.5 text-teal-800/90 dark:text-teal-300/90">
                      {previewStats.newCount} new · {previewStats.updatedCount} updates ·{' '}
                      {previewStats.unchangedCount} already saved
                      {previewStats.needsReviewCount > 0
                        ? ` · ${previewStats.needsReviewCount} flagged to review`
                        : ''}
                    </p>
                    {detectedHintBanner && (
                      <p className="mt-0.5 text-teal-800/80 dark:text-teal-300/80">
                        {detectedHintBanner}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Filter + Add row controls */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPreviewFilter('all')}
                    className={`min-h-[36px] rounded-xl px-3 text-xs font-medium transition ${
                      previewFilter === 'all'
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                        : 'bg-slate-200/70 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    All ({drafts.length})
                  </button>
                  {previewStats.needsReviewCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setPreviewFilter('review')}
                      className={`min-h-[36px] rounded-xl px-3 text-xs font-medium transition ${
                        previewFilter === 'review'
                          ? 'bg-amber-500 text-slate-950'
                          : 'bg-amber-500/15 text-amber-800 hover:bg-amber-500/25 dark:text-amber-300'
                      }`}
                    >
                      Needs review ({previewStats.needsReviewCount})
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleAddBlankDraft}
                    className="flex min-h-[36px] items-center gap-1 rounded-xl bg-slate-200/70 px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add row</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDrafts([]);
                      setPreviewOriginLabel('');
                      setDetectedHintBanner('');
                      setSaveError(null);
                    }}
                    className="min-h-[36px] rounded-xl px-2.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                  >
                    Clear preview
                  </button>
                </div>
              </div>

              {/* Editable draft rows */}
              <div className="space-y-3">
                {visibleDrafts.map((draft) => {
                  const range = resolveDraftUtcRange(draft);
                  const isRowInvalid = !draft.isOff && !range.valid;
                  const hasFlag = draft.uncertainties.length > 0 || isRowInvalid;
                  const isTeachingThis = teachingDraftId === draft.draftId;
                  const showHomeTimeConversion =
                    !draft.isOff && range.valid && draft.timeZone !== homeTz;

                  return (
                    <div
                      key={draft.draftId}
                      className={`rounded-2xl border p-4 transition ${
                        hasFlag
                          ? 'border-amber-500/50 bg-amber-50/40 dark:border-amber-400/40 dark:bg-amber-500/[0.06]'
                          : 'border-slate-200/80 bg-white dark:border-slate-800 dark:bg-[#131F36]'
                      }`}
                    >
                      {/* Top bar: Checkbox, status badge, code badge, delete */}
                      <div className="flex items-start justify-between gap-2">
                        <label className="flex min-h-[36px] cursor-pointer items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={draft.selected}
                            disabled={draft.matchStatus === 'unchanged'}
                            onChange={(e) =>
                              updateDraft(draft.draftId, (d) => ({
                                ...d,
                                selected: e.target.checked,
                              }))
                            }
                            className="h-5 w-5 rounded border-slate-400 accent-amber-500"
                          />
                          <div className="flex flex-wrap items-center gap-1.5">
                            {draft.matchStatus === 'new' && (
                              <span className="rounded-lg bg-teal-500/15 px-2 py-0.5 text-xs font-medium text-teal-800 dark:text-teal-300">
                                New
                              </span>
                            )}
                            {draft.matchStatus === 'updated' && (
                              <span className="rounded-lg bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">
                                Updates {draft.matchedExistingSummary || 'existing shift'}
                              </span>
                            )}
                            {draft.matchStatus === 'unchanged' && (
                              <span className="rounded-lg bg-slate-200/80 px-2 py-0.5 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                                Already saved
                              </span>
                            )}
                            {draft.rawCode && (
                              <span className="rounded-lg bg-slate-200/70 px-2 py-0.5 text-xs font-semibold tabular-nums text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                Code: {draft.rawCode}
                              </span>
                            )}
                          </div>
                        </label>

                        <button
                          type="button"
                          onClick={() => removeDraftRow(draft.draftId)}
                          aria-label="Remove row from preview"
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:bg-rose-500/10 hover:text-rose-500"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      {/* Uncertainty flags & Teach code button */}
                      {hasFlag && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          {draft.uncertainties.map((flag) => (
                            <span
                              key={flag}
                              className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-2 py-0.5 text-xs font-medium text-amber-900 dark:text-amber-200"
                            >
                              <AlertTriangle className="h-3 w-3" />
                              <span>
                                {flag === 'unknown_code' && draft.rawCode
                                  ? `Unknown code: ${draft.rawCode}`
                                  : UNCERTAINTY_LABELS[flag]}
                              </span>
                            </span>
                          ))}
                          {isRowInvalid && !draft.uncertainties.includes('time') && (
                            <span className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 px-2 py-0.5 text-xs font-medium text-rose-700 dark:text-rose-300">
                              <AlertTriangle className="h-3 w-3" />
                              <span>End must be after start</span>
                            </span>
                          )}
                          {draft.uncertainties.includes('timezone') && (
                            <button
                              type="button"
                              onClick={() => confirmRowTimeZone(draft.draftId)}
                              className="rounded-lg bg-slate-900/10 px-2 py-0.5 text-xs font-medium text-slate-800 transition hover:bg-slate-900/20 dark:bg-white/10 dark:text-slate-200 dark:hover:bg-white/20"
                            >
                              Confirm {draft.timeZone}
                            </button>
                          )}
                        </div>
                      )}

                      {draft.uncertaintyNote && (
                        <p className="mt-1.5 text-xs text-amber-900/80 dark:text-amber-200/80">
                          {draft.uncertaintyNote}
                        </p>
                      )}

                      {/* Editable fields */}
                      <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <label className="block">
                          <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                            Simple label
                          </span>
                          <input
                            type="text"
                            value={draft.label}
                            maxLength={100}
                            onChange={(e) =>
                              updateDraft(draft.draftId, (d) => ({ ...d, label: e.target.value }))
                            }
                            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                          />
                        </label>

                        <label className="block">
                          <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                            Time zone
                          </span>
                          <select
                            value={draft.timeZone}
                            onChange={(e) => confirmRowTimeZone(draft.draftId, e.target.value)}
                            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                          >
                            {!timeZoneOptions.includes(draft.timeZone) && (
                              <option value={draft.timeZone}>{draft.timeZone}</option>
                            )}
                            {timeZoneOptions.map((tzOpt) => (
                              <option key={tzOpt} value={tzOpt}>
                                {tzOpt}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      {/* Off / Away toggles + Type */}
                      <div className="mt-2.5 flex flex-wrap items-center gap-4">
                        <label className="flex min-h-[34px] cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={draft.isOff}
                            onChange={(e) =>
                              updateDraft(draft.draftId, (d) => ({
                                ...d,
                                isOff: e.target.checked,
                                shiftCategory: e.target.checked ? 'off' : 'day',
                                selected: e.target.checked ? false : true,
                              }))
                            }
                            className="h-4 w-4 rounded border-slate-400 accent-amber-500"
                          />
                          <span>Day off (skip saving)</span>
                        </label>

                        {!draft.isOff && (
                          <label className="flex min-h-[34px] cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                            <input
                              type="checkbox"
                              checked={draft.isAwayFromHome}
                              onChange={(e) =>
                                updateDraft(draft.draftId, (d) => ({
                                  ...d,
                                  isAwayFromHome: e.target.checked,
                                  kind: e.target.checked ? 'trip' : 'shift',
                                  shiftCategory: e.target.checked ? 'travel' : 'day',
                                }))
                              }
                              className="h-4 w-4 rounded border-slate-400 accent-amber-500"
                            />
                            <span>Away from home</span>
                          </label>
                        )}
                      </div>

                      {/* Dates & Times */}
                      {!draft.isOff && (
                        <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                          <label className="block">
                            <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                              Start date
                            </span>
                            <input
                              type="date"
                              value={draft.startDate}
                              onChange={(e) => {
                                const nextStart = e.target.value;
                                updateDraft(draft.draftId, (d) => ({
                                  ...d,
                                  startDate: nextStart,
                                  endDate:
                                    !d.endDate || d.endDate < nextStart
                                      ? d.endTime && d.startTime && d.endTime <= d.startTime
                                        ? addDays(nextStart, 1)
                                        : nextStart
                                      : d.endDate,
                                }));
                              }}
                              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs tabular-nums text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                            />
                          </label>

                          <label className="block">
                            <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                              Start time
                            </span>
                            <input
                              type="time"
                              value={draft.startTime}
                              onChange={(e) => {
                                const nextStartTime = e.target.value;
                                updateDraft(draft.draftId, (d) => ({
                                  ...d,
                                  startTime: nextStartTime,
                                  endDate:
                                    d.startDate &&
                                    nextStartTime &&
                                    d.endTime &&
                                    d.endDate === d.startDate &&
                                    d.endTime <= nextStartTime
                                      ? addDays(d.startDate, 1)
                                      : d.endDate,
                                }));
                              }}
                              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs tabular-nums text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                            />
                          </label>

                          <label className="block">
                            <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                              End date
                            </span>
                            <input
                              type="date"
                              value={draft.endDate}
                              onChange={(e) =>
                                updateDraft(draft.draftId, (d) => ({
                                  ...d,
                                  endDate: e.target.value,
                                }))
                              }
                              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs tabular-nums text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                            />
                          </label>

                          <label className="block">
                            <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                              End time
                            </span>
                            <input
                              type="time"
                              value={draft.endTime}
                              onChange={(e) => {
                                const nextEndTime = e.target.value;
                                updateDraft(draft.draftId, (d) => ({
                                  ...d,
                                  endTime: nextEndTime,
                                  endDate:
                                    d.startDate &&
                                    d.startTime &&
                                    nextEndTime &&
                                    d.endDate === d.startDate &&
                                    nextEndTime <= d.startTime
                                      ? addDays(d.startDate, 1)
                                      : d.endDate,
                                }));
                              }}
                              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs tabular-nums text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                            />
                          </label>
                        </div>
                      )}

                      {/* Converted home time preview + category + Teach code action */}
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                        {!draft.isOff ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              aria-label="Shift type"
                              value={draft.isAwayFromHome ? 'travel' : draft.shiftCategory}
                              disabled={draft.isAwayFromHome}
                              onChange={(e) =>
                                updateDraft(draft.draftId, (d) => ({
                                  ...d,
                                  shiftCategory: e.target.value as ShiftCategory,
                                }))
                              }
                              className="min-h-[34px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-700 focus:border-amber-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-200"
                            >
                              {CATEGORY_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>

                            {showHomeTimeConversion && (
                              <span className="inline-flex items-center gap-1 text-xs tabular-nums text-teal-700 dark:text-teal-300">
                                <Globe className="h-3.5 w-3.5" />
                                <span>
                                  Home ({homeTz}):{' '}
                                  {formatUtcInHomeDateTime(range.startUtcMs, homeTz)} →{' '}
                                  {formatUtcInHomeDateTime(range.endUtcMs, homeTz)}
                                </span>
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            Off days are left open on your calendar.
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            isTeachingThis ? setTeachingDraftId(null) : openInlineTeach(draft)
                          }
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-sky-500/15 px-3 text-xs font-medium text-sky-800 transition hover:bg-sky-500/25 dark:text-sky-300"
                        >
                          <BookOpen className="h-3.5 w-3.5" />
                          <span>
                            {draft.rawCode ? `Teach code "${draft.rawCode}"` : 'Teach as roster code'}
                          </span>
                        </button>
                      </div>

                      {/* Inline "Teach code" mini-editor */}
                      {isTeachingThis && (
                        <form
                          onSubmit={handleSaveInlineTeach}
                          className="mt-3 space-y-2.5 rounded-xl border border-sky-500/30 bg-sky-500/[0.07] p-3"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-sky-900 dark:text-sky-200">
                              Save roster code & apply to all matching rows
                            </span>
                            <button
                              type="button"
                              onClick={() => setTeachingDraftId(null)}
                              className="text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                            >
                              Cancel
                            </button>
                          </div>

                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <input
                              type="text"
                              value={teachCode}
                              onChange={(e) => setTeachCode(e.target.value.toUpperCase())}
                              placeholder="Code (e.g. E1)"
                              maxLength={24}
                              className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                            />
                            <input
                              type="text"
                              value={teachLabel}
                              onChange={(e) => setTeachLabel(e.target.value)}
                              placeholder="Meaning (e.g. Early)"
                              maxLength={60}
                              className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                            />
                          </div>

                          <div className="flex flex-wrap items-center gap-3">
                            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                              <input
                                type="checkbox"
                                checked={teachIsOff}
                                onChange={(e) => {
                                  setTeachIsOff(e.target.checked);
                                  if (e.target.checked) setTeachIsAway(false);
                                }}
                                className="h-4 w-4 accent-amber-500"
                              />
                              <span>Day off</span>
                            </label>
                            {!teachIsOff && (
                              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                                <input
                                  type="checkbox"
                                  checked={teachIsAway}
                                  onChange={(e) => setTeachIsAway(e.target.checked)}
                                  className="h-4 w-4 accent-amber-500"
                                />
                                <span>Away from home</span>
                              </label>
                            )}
                          </div>

                          {!teachIsOff && (
                            <div className="grid grid-cols-3 gap-2">
                              <input
                                type="time"
                                value={teachStartTime}
                                onChange={(e) => setTeachStartTime(e.target.value)}
                                className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-2 text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                              />
                              <input
                                type="time"
                                value={teachEndTime}
                                onChange={(e) => setTeachEndTime(e.target.value)}
                                className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-2 text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                              />
                              <select
                                value={teachIsAway ? 'travel' : teachCategory}
                                disabled={teachIsAway}
                                onChange={(e) => setTeachCategory(e.target.value as ShiftCategory)}
                                className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                              >
                                {CATEGORY_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          {teachError && (
                            <p className="text-xs text-rose-600 dark:text-rose-400">{teachError}</p>
                          )}

                          <button
                            type="submit"
                            disabled={savingTeach}
                            className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-3 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:opacity-50"
                          >
                            {savingTeach ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Check className="h-3.5 w-3.5" />
                            )}
                            <span>Save code & apply to preview</span>
                          </button>
                        </form>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Sticky confirmation footer when preview has items */}
        {tab !== 'codes' && drafts.length > 0 && (
          <div className="border-t border-slate-200/80 bg-white/95 px-5 py-3.5 dark:border-slate-800/80 dark:bg-[#111C31]/95">
            {saveError && (
              <div className="mb-2.5 flex items-start gap-2 rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{saveError}</span>
              </div>
            )}

            {!saveError && previewStats.selectedInvalidCount > 0 && (
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {previewStats.selectedInvalidCount} selected{' '}
                    {previewStats.selectedInvalidCount === 1 ? 'shift needs' : 'shifts need'} a
                    valid date and start/end time before saving.
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleShowFlaggedRows}
                    className="rounded-lg bg-rose-500/20 px-2.5 py-1 text-xs font-semibold text-rose-900 transition hover:bg-rose-500/30 dark:text-rose-100"
                  >
                    Show flagged
                  </button>
                  <button
                    type="button"
                    onClick={handleUncheckInvalidRows}
                    className="rounded-lg bg-slate-900/10 px-2.5 py-1 text-xs font-semibold text-slate-900 transition hover:bg-slate-900/20 dark:bg-white/15 dark:text-white dark:hover:bg-white/25"
                  >
                    Skip incomplete
                  </button>
                </div>
              </div>
            )}

            {!saveError &&
              previewStats.selectedInvalidCount === 0 &&
              previewStats.selectedActionableCount === 0 && (
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      {previewStats.unselectedInvalidCount > 0
                        ? `${previewStats.unselectedInvalidCount} ${
                            previewStats.unselectedInvalidCount === 1 ? 'row is' : 'rows are'
                          } missing start/end times. Fill in times or tap "Teach code" above so ShiftLife knows when ${
                            previewStats.unselectedInvalidCount === 1 ? 'it runs' : 'they run'
                          }.`
                        : previewStats.unchangedCount > 0 &&
                            previewStats.newCount === 0 &&
                            previewStats.updatedCount === 0
                          ? 'All detected shifts are already saved and up to date on your schedule.'
                          : previewStats.offCount > 0 && previewStats.offCount === drafts.length
                            ? 'All detected rows are marked as days off, so there are no working shifts to save.'
                            : 'Tick at least one shift above to save it to your schedule.'}
                    </span>
                  </div>
                  {previewStats.unselectedInvalidCount > 0 && (
                    <button
                      type="button"
                      onClick={handleShowFlaggedRows}
                      className="rounded-lg bg-amber-500/20 px-2.5 py-1 text-xs font-semibold text-amber-950 transition hover:bg-amber-500/30 dark:text-amber-100"
                    >
                      Show rows needing times
                    </button>
                  )}
                </div>
              )}

            {!saveError &&
              previewStats.selectedInvalidCount === 0 &&
              previewStats.selectedActionableCount > 0 &&
              previewStats.unselectedInvalidCount > 0 && (
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-700 dark:text-amber-300">
                  <span>
                    {previewStats.unselectedInvalidCount} incomplete{' '}
                    {previewStats.unselectedInvalidCount === 1 ? 'row' : 'rows'} (missing times)
                    unchecked — you can save the {previewStats.selectedActionableCount} ready{' '}
                    {previewStats.selectedActionableCount === 1 ? 'shift' : 'shifts'} now or teach
                    their codes above.
                  </span>
                  <button
                    type="button"
                    onClick={handleShowFlaggedRows}
                    className="font-semibold underline underline-offset-2 hover:text-amber-900 dark:hover:text-amber-100"
                  >
                    Review
                  </button>
                </div>
              )}

            {previewStats.selectedUncertainCount > 0 &&
              !saveError &&
              previewStats.selectedInvalidCount === 0 &&
              previewStats.selectedActionableCount > 0 && (
                <p className="mb-2 text-xs text-amber-700 dark:text-amber-300">
                  {previewStats.selectedUncertainCount} selected{' '}
                  {previewStats.selectedUncertainCount === 1 ? 'row still has' : 'rows still have'}{' '}
                  a review flag — double-check before confirming.
                </p>
              )}

            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[46px] rounded-xl px-4 text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSave}
                disabled={
                  savingImport ||
                  previewStats.selectedActionableCount === 0 ||
                  previewStats.selectedInvalidCount > 0
                }
                className="flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 text-sm font-semibold text-slate-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {savingImport ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Saving to your schedule…</span>
                  </>
                ) : (
                  <>
                    <Check className="h-4 w-4" />
                    <span>
                      Confirm & save {previewStats.selectedActionableCount}{' '}
                      {previewStats.selectedActionableCount === 1 ? 'shift' : 'shifts'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
