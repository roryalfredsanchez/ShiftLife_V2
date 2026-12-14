import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  CalendarArrowUp,
  CalendarHeart,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Copy,
  Eye,
  Home,
  Link2,
  Pencil,
  Plane,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Unlink,
  UserCheck,
  XCircle,
} from 'lucide-react';
import type {
  AvailabilityStatus,
  CoupleIdea,
  CurrencyCode,
  DayOverride,
  EventKind,
  HouseholdNote,
  ManualShift,
  PartnerAvailability,
  PartnerInvite,
  PartnerShift,
  Partnership,
  RotaConfig,
  RotaPattern,
  SharedBill,
  SharedEvent,
  SharedSavingsGoal,
  ShiftType,
  ShoppingItem,
  UserAccount,
} from '../types';
import {
  acceptPartnerInviteForConfirmation,
  confirmPartnerInviteAtomically,
  createEventOrReminder,
  createPartnerInvite,
  deleteEventOrReminder,
  deletePartnerShiftOnly,
  lookupPartnerInvite,
  revokePartnerInvite,
  saveShiftSwapBatch,
  toggleEventCompleted,
  unlinkPartnershipImmediately,
  updateAvailabilitySettings,
  type DayOverrideFormInput,
} from '../services/firestoreService';
import {
  addDays,
  DEFAULT_TIME_ZONE,
  formatCountdownParts,
  formatMinutesAsHours,
  getIsoDateInTimeZone,
  indexManualShiftsByDate,
  indexOverrides,
  indexShiftTypes,
  resolveRotaDay,
  resolveWallClockToUtcMs,
} from '../utils/rotaEngine';
import {
  buildCombinedCalendarDays,
  computeSwapTogetherImpact,
  computeTogetherInsights,
  extractAvailabilityBuffers,
  formatUtcInHomeDateTime,
  parseUtcOrLocalTimestamp,
  type BusyReason,
  type CandidateSwapChange,
} from '../utils/togetherEngine';
import { CombinedTogetherCalendar } from './CombinedTogetherCalendar';
import { CrewDutyAndImportModal } from './CrewDutyAndImportModal';
import { PartnerPrivacyPreview } from './PartnerPrivacyPreview';
import { SwapImpactPreviewCard } from './SwapImpactPreviewCard';
import { TogetherHubPanel } from './TogetherHubPanel';

interface Props {
  uid: string;
  account: UserAccount;
  myAvailability: PartnerAvailability | null;
  partnership: Partnership | null;
  extraPartnerships?: Partnership[];
  partnerDisplayName: string | null;
  partnerAvailability: PartnerAvailability | null;
  myRotaConfig: RotaConfig | null;
  myRotaPatterns: RotaPattern[];
  myShiftTypes: ShiftType[];
  myDayOverrides: DayOverride[];
  myManualShifts: ManualShift[];
  myShifts: PartnerShift[];
  partnerRotaConfig: RotaConfig | null;
  partnerRotaPatterns: RotaPattern[];
  partnerShiftTypes: ShiftType[];
  partnerManualShifts: ManualShift[];
  partnerShifts: PartnerShift[];
  mySharedEvents: SharedEvent[];
  partnerSharedEvents: SharedEvent[];
  myInvites: PartnerInvite[];
  acceptedInvites: PartnerInvite[];
  privateEventsCount: number;
  overtimeLogsCount?: number;
  wellbeingLogsCount?: number;
  privateMoneyCount?: number;
  privateLifeCount?: number;
  shoppingItems: ShoppingItem[];
  coupleIdeas: CoupleIdea[];
  householdNotes: HouseholdNote[];
  sharedBills?: SharedBill[];
  sharedSavingsGoals?: SharedSavingsGoal[];
  currency?: CurrencyCode;
  initialInviteCode: string | null;
  onClearInitialInvite: () => void;
  onOpenRosterImport: (tab?: 'screenshot' | 'ics' | 'codes') => void;
}

const HOME_TIME_ZONES = [
  'Europe/London',
  'UTC',
  'Europe/Dublin',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Madrid',
  'Europe/Rome',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Asia/Dubai',
  'Asia/Singapore',
  'Australia/Sydney',
];

const STATUS_OPTIONS: Array<{ value: AvailabilityStatus; label: string }> = [
  { value: 'free', label: 'Free' },
  { value: 'working', label: 'Working' },
  { value: 'sleeping', label: 'Sleeping' },
  { value: 'away', label: 'Away' },
];

const BUSY_REASON_TEXT: Record<BusyReason, string> = {
  trip_away: 'away on trip',
  work: 'on shift',
  sleep: 'post-night sleep',
  travel: 'travelling',
};

function formatShortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

function formatDateRange(startIso: string, endIso: string): string {
  if (startIso === endIso) return formatShortDate(startIso);
  return `${formatShortDate(startIso)} – ${formatShortDate(endIso)}`;
}

function formatInviteExpiry(invite: PartnerInvite, nowMs: number): string {
  const expMs = invite.expiresAt?.toMillis?.() ?? 0;
  if (!expMs) return 'Expires in 24h';
  const diff = expMs - nowMs;
  if (diff <= 0) return 'Expired';
  const hrs = Math.floor(diff / 3_600_000);
  const mins = Math.floor((diff % 3_600_000) / 60_000);
  if (hrs >= 1) return `Expires in ${hrs}h ${mins}m`;
  return `Expires in ${Math.max(1, mins)}m`;
}

export const TogetherView: React.FC<Props> = ({
  uid,
  account,
  myAvailability,
  partnership,
  extraPartnerships = [],
  partnerDisplayName,
  partnerAvailability,
  myRotaConfig,
  myRotaPatterns,
  myShiftTypes,
  myDayOverrides,
  myManualShifts,
  myShifts,
  partnerRotaConfig,
  partnerRotaPatterns,
  partnerShiftTypes,
  partnerManualShifts,
  partnerShifts,
  mySharedEvents,
  partnerSharedEvents,
  myInvites,
  acceptedInvites,
  privateEventsCount,
  overtimeLogsCount = 0,
  wellbeingLogsCount = 0,
  privateMoneyCount = 0,
  privateLifeCount = 0,
  shoppingItems,
  coupleIdeas,
  householdNotes,
  sharedBills = [],
  sharedSavingsGoals = [],
  currency = 'GBP',
  initialInviteCode,
  onClearInitialInvite,
  onOpenRosterImport,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showPrivacyPreview, setShowPrivacyPreview] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Crew duty / .ics import modal
  const [crewModal, setCrewModal] = useState<{
    open: boolean;
    tab: 'manual' | 'ics';
    editing: PartnerShift | null;
  }>({ open: false, tab: 'manual', editing: null });

  // Partner two-step linking state
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState(initialInviteCode || '');
  const [lookedUpInvite, setLookedUpInvite] = useState<PartnerInvite | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [confirmingCode, setConfirmingCode] = useState<string | null>(null);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [unlinking, setUnlinking] = useState(false);

  // Combined calendar 14-day window offset
  const [calendarOffsetDays, setCalendarOffsetDays] = useState(0);

  // Travel / sleep buffers & status settings editor
  const homeTz =
    myAvailability?.homeTimeZone ||
    myRotaConfig?.timeZone ||
    myRotaPatterns[0]?.timeZone ||
    DEFAULT_TIME_ZONE;
  const partnerHomeTz =
    partnerAvailability?.homeTimeZone ||
    partnerRotaConfig?.timeZone ||
    partnerRotaPatterns[0]?.timeZone ||
    homeTz;
  const myBuffers = useMemo(() => extractAvailabilityBuffers(myAvailability), [myAvailability]);
  const partnerBuffers = useMemo(
    () => extractAvailabilityBuffers(partnerAvailability),
    [partnerAvailability]
  );

  const [showBufferEditor, setShowBufferEditor] = useState(false);
  const [statusDraft, setStatusDraft] = useState<AvailabilityStatus>(
    myAvailability?.status ?? 'free'
  );
  const [tzDraft, setTzDraft] = useState(homeTz);
  const [travelBeforeDraft, setTravelBeforeDraft] = useState(myBuffers.travelBeforeMinutes);
  const [travelAfterDraft, setTravelAfterDraft] = useState(myBuffers.travelAfterMinutes);
  const [nightSleepHoursDraft, setNightSleepHoursDraft] = useState(
    Math.round((myBuffers.nightShiftSleepMinutes / 60) * 2) / 2
  );
  const [savingBuffers, setSavingBuffers] = useState(false);

  useEffect(() => {
    setStatusDraft(myAvailability?.status ?? 'free');
    setTzDraft(homeTz);
    setTravelBeforeDraft(myBuffers.travelBeforeMinutes);
    setTravelAfterDraft(myBuffers.travelAfterMinutes);
    setNightSleepHoursDraft(Math.round((myBuffers.nightShiftSleepMinutes / 60) * 2) / 2);
  }, [myAvailability, homeTz, myBuffers]);

  // Shared event / date plan / reminder form
  const todayIso = useMemo(() => getIsoDateInTimeZone(nowMs, homeTz), [nowMs, homeTz]);
  const [showAddShared, setShowAddShared] = useState(false);
  const [sharedKind, setSharedKind] = useState<EventKind>('date_plan');
  const [sharedTitle, setSharedTitle] = useState('');
  const [sharedDate, setSharedDate] = useState(todayIso);
  const [sharedStartTime, setSharedStartTime] = useState('19:00');
  const [sharedEndTime, setSharedEndTime] = useState('21:30');
  const [sharedLocation, setSharedLocation] = useState('');
  const [sharedNote, setSharedNote] = useState('');
  const [savingShared, setSavingShared] = useState(false);
  const [sharedError, setSharedError] = useState<string | null>(null);

  // Interactive Shift Swap Previewer (1-day or 2-day swap; saves NOTHING until confirmed)
  const offShiftType = useMemo(
    () => myShiftTypes.find((s) => s.isOff) ?? null,
    [myShiftTypes]
  );
  const firstWorkingShiftType = useMemo(
    () => myShiftTypes.find((s) => !s.isOff) ?? null,
    [myShiftTypes]
  );
  const myShiftTypesMap = useMemo(() => indexShiftTypes(myShiftTypes), [myShiftTypes]);
  const myOverridesMap = useMemo(() => indexOverrides(myDayOverrides), [myDayOverrides]);
  const myManualMap = useMemo(() => indexManualShiftsByDate(myManualShifts), [myManualShifts]);

  const [showSwapPreviewer, setShowSwapPreviewer] = useState(false);
  const [swapDate1, setSwapDate1] = useState(todayIso);
  const [swapTarget1, setSwapTarget1] = useState<string>('__OFF__');
  const [swapStart1, setSwapStart1] = useState('08:00');
  const [swapEnd1, setSwapEnd1] = useState('16:00');
  const [swapBreak1, setSwapBreak1] = useState(30);

  const [includeSecondDay, setIncludeSecondDay] = useState(false);
  const [swapDate2, setSwapDate2] = useState(() => addDays(todayIso, 2));
  const [swapTarget2, setSwapTarget2] = useState<string>('');
  const [swapStart2, setSwapStart2] = useState('08:00');
  const [swapEnd2, setSwapEnd2] = useState('16:00');
  const [swapBreak2, setSwapBreak2] = useState(30);
  const [savingSwap, setSavingSwap] = useState(false);
  const [swapError, setSwapError] = useState<string | null>(null);

  useEffect(() => {
    if (!swapTarget2 && firstWorkingShiftType) {
      setSwapTarget2(firstWorkingShiftType.id);
      setSwapStart2(firstWorkingShiftType.startTime || '08:00');
      setSwapEnd2(firstWorkingShiftType.endTime || '16:00');
      setSwapBreak2(firstWorkingShiftType.unpaidBreakMinutes);
    }
  }, [firstWorkingShiftType, swapTarget2]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(t);
  }, [notice]);

  // Immediately clear partner-scoped overlays and transient forms on unlink or account switch
  useEffect(() => {
    setShowSwapPreviewer(false);
    setConfirmUnlink(false);
    setShowAddShared(false);
    setShowPrivacyPreview(false);
    setLookedUpInvite(null);
    setLookupError(null);
    setSwapError(null);
    setSharedError(null);
  }, [partnership?.pairId, uid]);

  // Auto-lookup initial ?invite= code when signed in and not yet linked
  useEffect(() => {
    if (!initialInviteCode || partnership) return;
    setCodeInput(initialInviteCode);
    setLookingUp(true);
    setLookupError(null);
    lookupPartnerInvite(initialInviteCode)
      .then((inv) => {
        if (!inv) {
          setLookupError('This invite code was not found or has expired.');
        } else if (inv.inviterUid === uid) {
          setLookupError('That is your own invite code.');
        } else if (inv.status !== 'pending') {
          setLookupError('This invite code is no longer active.');
        } else {
          setLookedUpInvite(inv);
        }
      })
      .catch(() => setLookupError('Could not check that invite code.'))
      .finally(() => setLookingUp(false));
  }, [initialInviteCode, partnership, uid]);

  const partnerFirstName = useMemo(
    () => (partnerDisplayName ? partnerDisplayName.trim().split(/\s+/)[0] : 'Partner'),
    [partnerDisplayName]
  );

  // Active sent invites (unexpired pending + awaiting_confirmation)
  const awaitingMyConfirmation = useMemo(
    () =>
      myInvites.filter(
        (inv) =>
          inv.status === 'awaiting_confirmation' &&
          (inv.expiresAt?.toMillis?.() ?? Infinity) > nowMs
      ),
    [myInvites, nowMs]
  );

  const pendingSentInvites = useMemo(
    () =>
      myInvites.filter(
        (inv) => inv.status === 'pending' && (inv.expiresAt?.toMillis?.() ?? Infinity) > nowMs
      ),
    [myInvites, nowMs]
  );

  const myWaitingAcceptances = useMemo(
    () =>
      acceptedInvites.filter(
        (inv) =>
          inv.status === 'awaiting_confirmation' &&
          (inv.expiresAt?.toMillis?.() ?? Infinity) > nowMs
      ),
    [acceptedInvites, nowMs]
  );

  // Merged shared events (mine + partner's read-only)
  const mergedSharedEvents = useMemo(() => {
    const mine = mySharedEvents.map((ev) => ({
      ...ev,
      isMine: true,
      ownerLabel: 'You',
    }));
    const theirs = partnerSharedEvents.map((ev) => ({
      ...ev,
      isMine: false,
      ownerLabel: partnerFirstName,
    }));
    return [...mine, ...theirs].sort((a, b) => a.startAt.localeCompare(b.startAt));
  }, [mySharedEvents, partnerSharedEvents, partnerFirstName]);

  // Together engine computations
  const insights = useMemo(() => {
    if (!partnership) return null;
    return computeTogetherInsights({
      nowMs,
      homeTimeZone: homeTz,
      mySchedule: {
        rotaConfig: myRotaConfig,
        rotaPatterns: myRotaPatterns,
        shiftTypes: myShiftTypes,
        dayOverrides: myDayOverrides,
        manualShifts: myManualShifts,
        partnerShifts: myShifts,
        buffers: myBuffers,
        homeTimeZone: homeTz,
      },
      partnerSchedule: {
        rotaConfig: partnerRotaConfig,
        rotaPatterns: partnerRotaPatterns,
        shiftTypes: partnerShiftTypes,
        manualShifts: partnerManualShifts,
        partnerShifts,
        buffers: partnerBuffers,
        homeTimeZone: partnerHomeTz,
      },
    });
  }, [
    partnership,
    nowMs,
    homeTz,
    partnerHomeTz,
    myRotaConfig,
    myRotaPatterns,
    myShiftTypes,
    myDayOverrides,
    myManualShifts,
    myShifts,
    myBuffers,
    partnerRotaConfig,
    partnerRotaPatterns,
    partnerShiftTypes,
    partnerManualShifts,
    partnerShifts,
    partnerBuffers,
  ]);

  const calendarStartIso = useMemo(
    () => addDays(todayIso, calendarOffsetDays),
    [todayIso, calendarOffsetDays]
  );

  const combinedDays = useMemo(() => {
    if (!partnership) return [];
    return buildCombinedCalendarDays({
      startDateIso: calendarStartIso,
      dayCount: 14,
      todayIso,
      homeTimeZone: homeTz,
      mySchedule: {
        rotaConfig: myRotaConfig,
        rotaPatterns: myRotaPatterns,
        shiftTypes: myShiftTypes,
        dayOverrides: myDayOverrides,
        manualShifts: myManualShifts,
        partnerShifts: myShifts,
        buffers: myBuffers,
        homeTimeZone: homeTz,
      },
      partnerSchedule: {
        rotaConfig: partnerRotaConfig,
        rotaPatterns: partnerRotaPatterns,
        shiftTypes: partnerShiftTypes,
        manualShifts: partnerManualShifts,
        partnerShifts,
        buffers: partnerBuffers,
        homeTimeZone: partnerHomeTz,
      },
      mergedSharedEvents,
    });
  }, [
    partnership,
    calendarStartIso,
    todayIso,
    homeTz,
    partnerHomeTz,
    myRotaConfig,
    myRotaPatterns,
    myShiftTypes,
    myDayOverrides,
    myManualShifts,
    myShifts,
    myBuffers,
    partnerRotaConfig,
    partnerRotaPatterns,
    partnerShiftTypes,
    partnerManualShifts,
    partnerShifts,
    partnerBuffers,
    mergedSharedEvents,
  ]);

  const buildCandidateSwapFromForm = (
    dateIso: string,
    target: string,
    startTime: string,
    endTime: string,
    breakMins: number
  ): { change: CandidateSwapChange; formInput: DayOverrideFormInput } | null => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return null;
    const isExplicitOff = target === '__OFF__';
    const matchedType =
      !isExplicitOff && target && target !== '__CUSTOM__' ? myShiftTypesMap[target] : undefined;
    const isOff = isExplicitOff || Boolean(matchedType?.isOff);

    const effStart = isOff ? '' : startTime;
    const effEnd = isOff ? '' : endTime;
    const effBreak = isOff ? 0 : breakMins;
    if (!isOff && (!effStart || !effEnd)) return null;

    const shiftTypeId = isExplicitOff
      ? offShiftType?.id || ''
      : matchedType
        ? matchedType.id
        : '';
    const customLabel = isExplicitOff ? 'Swapped off' : '';

    const formInput: DayOverrideFormInput = {
      date: dateIso,
      overrideType: 'swap',
      shiftTypeId,
      customLabel,
      startTime: effStart,
      endTime: effEnd,
      unpaidBreakMinutes: effBreak,
      note: '',
    };

    const override: DayOverride = {
      id: dateIso,
      ownerId: uid,
      ...formInput,
    };

    return { change: { date: dateIso, override }, formInput };
  };

  const swapDay1Current = useMemo(() => {
    if (!showSwapPreviewer || !/^\d{4}-\d{2}-\d{2}$/.test(swapDate1)) return null;
    return resolveRotaDay(
      swapDate1,
      myRotaConfig,
      myShiftTypesMap,
      myOverridesMap,
      myManualMap,
      myRotaPatterns,
      homeTz
    );
  }, [
    showSwapPreviewer,
    swapDate1,
    myRotaConfig,
    myShiftTypesMap,
    myOverridesMap,
    myManualMap,
    myRotaPatterns,
    homeTz,
  ]);

  const swapDay2Current = useMemo(() => {
    if (!showSwapPreviewer || !includeSecondDay || !/^\d{4}-\d{2}-\d{2}$/.test(swapDate2)) {
      return null;
    }
    return resolveRotaDay(
      swapDate2,
      myRotaConfig,
      myShiftTypesMap,
      myOverridesMap,
      myManualMap,
      myRotaPatterns,
      homeTz
    );
  }, [
    showSwapPreviewer,
    includeSecondDay,
    swapDate2,
    myRotaConfig,
    myShiftTypesMap,
    myOverridesMap,
    myManualMap,
    myRotaPatterns,
    homeTz,
  ]);

  const swapPreviewBundle = useMemo(() => {
    if (!partnership || !showSwapPreviewer) return null;
    const built: Array<{ change: CandidateSwapChange; formInput: DayOverrideFormInput }> = [];
    const first = buildCandidateSwapFromForm(
      swapDate1,
      swapTarget1,
      swapStart1,
      swapEnd1,
      swapBreak1
    );
    if (first) built.push(first);
    if (includeSecondDay && swapDate2 !== swapDate1) {
      const second = buildCandidateSwapFromForm(
        swapDate2,
        swapTarget2,
        swapStart2,
        swapEnd2,
        swapBreak2
      );
      if (second) built.push(second);
    }
    if (built.length === 0) return null;

    const impact = computeSwapTogetherImpact({
      nowMs,
      homeTimeZone: homeTz,
      mySchedule: {
        rotaConfig: myRotaConfig,
        rotaPatterns: myRotaPatterns,
        shiftTypes: myShiftTypes,
        dayOverrides: myDayOverrides,
        manualShifts: myManualShifts,
        partnerShifts: myShifts,
        buffers: myBuffers,
        homeTimeZone: homeTz,
      },
      partnerSchedule: {
        rotaConfig: partnerRotaConfig,
        rotaPatterns: partnerRotaPatterns,
        shiftTypes: partnerShiftTypes,
        manualShifts: partnerManualShifts,
        partnerShifts,
        buffers: partnerBuffers,
        homeTimeZone: partnerHomeTz,
      },
      changes: built.map((b) => b.change),
    });

    return {
      impact,
      formInputs: built.map((b) => b.formInput),
      swappedDates: built.map((b) => b.change.date),
    };
  }, [
    partnership,
    showSwapPreviewer,
    swapDate1,
    swapTarget1,
    swapStart1,
    swapEnd1,
    swapBreak1,
    includeSecondDay,
    swapDate2,
    swapTarget2,
    swapStart2,
    swapEnd2,
    swapBreak2,
    nowMs,
    homeTz,
    myRotaConfig,
    myRotaPatterns,
    myShiftTypes,
    myDayOverrides,
    myManualShifts,
    myShifts,
    myBuffers,
    partnerRotaConfig,
    partnerRotaPatterns,
    partnerShiftTypes,
    partnerManualShifts,
    partnerShifts,
    partnerBuffers,
    partnerHomeTz,
    myShiftTypesMap,
    offShiftType,
    uid,
  ]);

  const handleSelectSwapTarget = (slot: 1 | 2, value: string) => {
    const matched = value !== '__OFF__' && value !== '__CUSTOM__' ? myShiftTypesMap[value] : null;
    if (slot === 1) {
      setSwapTarget1(value);
      if (matched && !matched.isOff) {
        setSwapStart1(matched.startTime || '08:00');
        setSwapEnd1(matched.endTime || '16:00');
        setSwapBreak1(matched.unpaidBreakMinutes);
      }
    } else {
      setSwapTarget2(value);
      if (matched && !matched.isOff) {
        setSwapStart2(matched.startTime || '08:00');
        setSwapEnd2(matched.endTime || '16:00');
        setSwapBreak2(matched.unpaidBreakMinutes);
      }
    }
  };

  const handleConfirmSaveSwap = async () => {
    if (!swapPreviewBundle || swapPreviewBundle.formInputs.length === 0) return;
    setSavingSwap(true);
    setSwapError(null);
    try {
      await saveShiftSwapBatch(uid, swapPreviewBundle.formInputs);
      const count = swapPreviewBundle.formInputs.length;
      setNotice(
        count === 1
          ? `Shift swap saved for ${formatShortDate(swapPreviewBundle.formInputs[0].date)}.`
          : `Saved ${count}-day shift swap.`
      );
      setShowSwapPreviewer(false);
    } catch (err) {
      setSwapError(err instanceof Error ? err.message : 'Unable to save shift swap.');
    } finally {
      setSavingSwap(false);
    }
  };

  const handleResetSwapPreview = () => {
    setSwapDate1(todayIso);
    setSwapTarget1('__OFF__');
    setIncludeSecondDay(false);
    setSwapDate2(addDays(todayIso, 2));
    setSwapError(null);
  };

  const upcomingMyDuties = useMemo(() => {
    const cutoff = nowMs - 24 * 3_600_000;
    return [...myShifts]
      .filter((s) => {
        const endMs = parseUtcOrLocalTimestamp(s.endAt, homeTz);
        return Number.isNaN(endMs) || endMs >= cutoff;
      })
      .sort((a, b) => a.startAt.localeCompare(b.startAt));
  }, [myShifts, nowMs, homeTz]);

  // Handlers
  const handleCreateInvite = async () => {
    setCreatingInvite(true);
    try {
      await createPartnerInvite(uid, account.displayName);
      setNotice('24-hour partner invite code created.');
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleCopyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCode(key);
      window.setTimeout(() => setCopiedCode(null), 2000);
    } catch {
      // Fallback ignored cleanly
    }
  };

  const handleLookupCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    setLookedUpInvite(null);
    const cleaned = codeInput.trim().toUpperCase();
    if (!cleaned) return;
    setLookingUp(true);
    try {
      const inv = await lookupPartnerInvite(cleaned);
      if (!inv) {
        setLookupError('Invite code not found or expired.');
      } else if (inv.inviterUid === uid) {
        setLookupError('You cannot use your own invite code.');
      } else if (inv.status !== 'pending') {
        setLookupError('This invite code has already been used or revoked.');
      } else if ((inv.expiresAt?.toMillis?.() ?? Infinity) <= Date.now()) {
        setLookupError('This invite code has expired (24-hour limit).');
      } else {
        setLookedUpInvite(inv);
      }
    } catch {
      setLookupError('Could not look up invite code.');
    } finally {
      setLookingUp(false);
    }
  };

  const handleAcceptInvite = async () => {
    if (!lookedUpInvite) return;
    setAccepting(true);
    setLookupError(null);
    try {
      await acceptPartnerInviteForConfirmation(uid, account.displayName, lookedUpInvite);
      setLookedUpInvite(null);
      setCodeInput('');
      onClearInitialInvite();
      setNotice(
        `Accepted ${lookedUpInvite.inviterDisplayName}’s code. Waiting for them to confirm.`
      );
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Could not accept invite.');
    } finally {
      setAccepting(false);
    }
  };

  const handleConfirmPartner = async (invite: PartnerInvite) => {
    setConfirmingCode(invite.inviteCode);
    try {
      await confirmPartnerInviteAtomically(uid, invite);
      setNotice(`Linked with ${invite.acceptedByDisplayName}.`);
    } finally {
      setConfirmingCode(null);
    }
  };

  const handleUnlink = async () => {
    if (!partnership) return;
    setUnlinking(true);
    try {
      await unlinkPartnershipImmediately(partnership.pairId, uid);
      for (const extra of extraPartnerships) {
        await unlinkPartnershipImmediately(extra.pairId, uid);
      }
      setConfirmUnlink(false);
      setNotice('Unlinked. Partner access stopped immediately.');
    } finally {
      setUnlinking(false);
    }
  };

  const handleSaveBuffers = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBuffers(true);
    try {
      await updateAvailabilitySettings(uid, account.displayName, {
        status: statusDraft,
        homeTimeZone: tzDraft,
        travelBeforeMinutes: travelBeforeDraft,
        travelAfterMinutes: travelAfterDraft,
        nightShiftSleepMinutes: Math.round(nightSleepHoursDraft * 60),
      });
      setShowBufferEditor(false);
      setNotice('Travel, sleep, and availability settings updated.');
    } finally {
      setSavingBuffers(false);
    }
  };

  const handleQuickStatusChange = async (nextStatus: AvailabilityStatus) => {
    setStatusDraft(nextStatus);
    await updateAvailabilitySettings(uid, account.displayName, {
      status: nextStatus,
      homeTimeZone: homeTz,
      travelBeforeMinutes: myBuffers.travelBeforeMinutes,
      travelAfterMinutes: myBuffers.travelAfterMinutes,
      nightShiftSleepMinutes: myBuffers.nightShiftSleepMinutes,
    });
  };

  const handleCreateSharedEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setSharedError(null);
    const trimmed = sharedTitle.trim();
    if (!trimmed) {
      setSharedError('Add a title for your shared plan or reminder.');
      return;
    }
    const startUtcMs = resolveWallClockToUtcMs(sharedDate, sharedStartTime, homeTz, true);
    let endUtcMs =
      sharedKind === 'reminder'
        ? startUtcMs
        : resolveWallClockToUtcMs(sharedDate, sharedEndTime, homeTz, true);
    if (sharedKind !== 'reminder' && endUtcMs <= startUtcMs) {
      endUtcMs = resolveWallClockToUtcMs(addDays(sharedDate, 1), sharedEndTime, homeTz, true);
    }

    setSavingShared(true);
    try {
      await createEventOrReminder(uid, {
        title: trimmed,
        kind: sharedKind,
        startAt: new Date(startUtcMs).toISOString(),
        endAt: sharedKind === 'reminder' ? '' : new Date(endUtcMs).toISOString(),
        location: sharedLocation.trim(),
        note: sharedNote.trim(),
        isShared: true,
      });
      setSharedTitle('');
      setSharedLocation('');
      setSharedNote('');
      setShowAddShared(false);
      setNotice('Shared item added.');
    } catch (err) {
      setSharedError(err instanceof Error ? err.message : 'Could not save shared item.');
    } finally {
      setSavingShared(false);
    }
  };

  // Dedicated "What my partner can see" screen
  if (showPrivacyPreview) {
    return (
      <PartnerPrivacyPreview
        isLinked={Boolean(partnership)}
        partnerDisplayName={partnerDisplayName}
        myAvailability={myAvailability}
        myRotaConfig={myRotaConfig}
        myRotaPatterns={myRotaPatterns}
        myShiftTypes={myShiftTypes}
        myManualShifts={myManualShifts}
        myPartnerShifts={myShifts}
        mySharedEvents={mySharedEvents}
        myDayOverrides={myDayOverrides}
        privateEventsCount={privateEventsCount}
        overtimeLogsCount={overtimeLogsCount}
        wellbeingLogsCount={wellbeingLogsCount}
        sharedShoppingCount={shoppingItems.length}
        sharedBillsCount={sharedBills.length}
        sharedSavingsCount={sharedSavingsGoals.length}
        privateMoneyCount={privateMoneyCount}
        privateLifeCount={privateLifeCount}
        onBack={() => setShowPrivacyPreview(false)}
      />
    );
  }

  const nextTogether = insights?.nextTogetherWindow ?? null;
  const nextTogetherCountdown = nextTogether
    ? formatCountdownParts(nextTogether.isNow ? nextTogether.remainingMs : nextTogether.startsInMs)
    : null;

  return (
    <div className="space-y-8 sm:space-y-10">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#0F172A] dark:text-[#F1F4F8]">
            Together
          </h1>
          {partnership && partnerDisplayName && (
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              Linked with{' '}
              <span className="font-medium text-[#0F172A] dark:text-[#F1F4F8]">
                {partnerDisplayName}
              </span>
              {partnerAvailability?.status ? (
                <span>
                  {' '}
                  ·{' '}
                  {STATUS_OPTIONS.find((s) => s.value === partnerAvailability.status)?.label ||
                    partnerAvailability.status}
                </span>
              ) : null}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPrivacyPreview(true)}
            className="tap-press min-h-[44px] px-3.5 rounded-xl border border-slate-900/10 dark:border-white/10 bg-white dark:bg-[#111B2E] text-xs sm:text-sm font-medium text-[#0F172A] dark:text-[#F1F4F8] inline-flex items-center gap-2 cursor-pointer"
          >
            <Eye className="w-4 h-4 text-teal-600 dark:text-teal-400" strokeWidth={1.75} />
            <span>What my partner can see</span>
          </button>

          {partnership && !confirmUnlink && (
            <button
              type="button"
              onClick={() => setConfirmUnlink(true)}
              aria-label="Unlink partner"
              className="tap-press min-h-[44px] px-3 rounded-xl text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Unlink className="w-4 h-4" strokeWidth={1.75} />
              <span className="hidden sm:inline">Unlink</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Toast Notice */}
      {notice && (
        <div
          role="status"
          className="px-4 py-3 rounded-xl bg-teal-500/12 border border-teal-500/25 text-sm text-teal-900 dark:text-teal-200 flex items-center justify-between gap-2"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-xs font-medium opacity-75 hover:opacity-100 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Unlink Confirmation Strip */}
      {partnership && confirmUnlink && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/25 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-rose-900 dark:text-rose-200">
            <p className="font-semibold">Unlink from {partnerDisplayName}?</p>
            <p className="text-xs opacity-85 mt-0.5">
              Access to each other’s schedules and shared items stops immediately.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmUnlink(false)}
              className="tap-press min-h-[40px] px-3.5 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.06] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={unlinking}
              onClick={handleUnlink}
              className="tap-press min-h-[40px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {unlinking ? 'Unlinking...' : 'Unlink now'}
            </button>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* UNLINKED: TWO-STEP 24-HOUR PARTNER LINKING                          */}
      {/* =================================================================== */}
      {!partnership && (
        <section aria-label="Link partner" className="space-y-6">
          {/* Action Needed: Partner accepted my code — Inviter must confirm */}
          {awaitingMyConfirmation.map((inv) => (
            <div
              key={inv.inviteCode}
              className="p-5 rounded-2xl bg-amber-500/10 border border-amber-500/35 space-y-4"
            >
              <div className="flex items-start gap-3">
                <UserCheck className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-base font-semibold text-[#0F172A] dark:text-[#F1F4F8]">
                    {inv.acceptedByDisplayName} accepted your invite
                  </p>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Confirm to link your accounts. Nothing is shared until you confirm.
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    Code {inv.inviteCode} · {formatInviteExpiry(inv, nowMs)}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={confirmingCode === inv.inviteCode}
                  onClick={() => handleConfirmPartner(inv)}
                  className="tap-press min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#0B1220] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-4 h-4" strokeWidth={2.2} />
                  <span>
                    {confirmingCode === inv.inviteCode ? 'Confirming...' : 'Confirm link'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => revokePartnerInvite(inv.inviteCode)}
                  className="tap-press min-h-[44px] px-4 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.06] cursor-pointer"
                >
                  Decline
                </button>
              </div>
            </div>
          ))}

          {/* Waiting for inviter to confirm (for partner who accepted a code) */}
          {myWaitingAcceptances.map((inv) => (
            <div
              key={inv.inviteCode}
              className="p-5 rounded-2xl bg-teal-500/[0.08] border border-teal-500/25 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F4F8]">
                  Waiting for {inv.inviterDisplayName} to confirm
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                  You accepted code {inv.inviteCode}. Once they confirm, your schedules will link
                  automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => revokePartnerInvite(inv.inviteCode)}
                className="tap-press min-h-[40px] px-3.5 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.06] cursor-pointer"
              >
                Cancel request
              </button>
            </div>
          ))}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Card 1: Invite partner */}
            <div className="p-5 rounded-2xl bg-white dark:bg-[#111B2E] border border-slate-900/[0.08] dark:border-white/[0.08] space-y-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-[#0F172A] dark:text-[#F1F4F8]">
                  Invite partner
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Create a one-time code that expires after 24 hours. They sign in, enter the code
                  and accept, then you confirm.
                </p>
              </div>

              {pendingSentInvites.length > 0 ? (
                <div className="space-y-3">
                  {pendingSentInvites.map((inv) => {
                    const shareUrl = `${window.location.origin}/?invite=${encodeURIComponent(
                      inv.inviteCode
                    )}`;
                    return (
                      <div
                        key={inv.inviteCode}
                        className="p-3.5 rounded-xl bg-slate-900/[0.04] dark:bg-white/[0.04] space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-lg font-semibold tracking-wider tabular-nums text-[#0F172A] dark:text-[#F1F4F8]">
                            {inv.inviteCode}
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            {formatInviteExpiry(inv, nowMs)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleCopyText(inv.inviteCode, `code_${inv.inviteCode}`)}
                            className="tap-press min-h-[40px] px-3 rounded-lg bg-white dark:bg-[#17233B] border border-slate-900/10 dark:border-white/10 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            {copiedCode === `code_${inv.inviteCode}` ? (
                              <Check className="w-3.5 h-3.5 text-teal-500" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {copiedCode === `code_${inv.inviteCode}` ? 'Copied' : 'Copy code'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopyText(shareUrl, `link_${inv.inviteCode}`)}
                            className="tap-press min-h-[40px] px-3 rounded-lg bg-white dark:bg-[#17233B] border border-slate-900/10 dark:border-white/10 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Link2 className="w-3.5 h-3.5" />
                            <span>
                              {copiedCode === `link_${inv.inviteCode}` ? 'Link copied' : 'Copy link'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => revokePartnerInvite(inv.inviteCode)}
                            className="tap-press min-h-[40px] px-2.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 inline-flex items-center gap-1 cursor-pointer ml-auto"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Revoke</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <button
                  type="button"
                  disabled={creatingInvite}
                  onClick={handleCreateInvite}
                  className="tap-press w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#0B1220] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Link2 className="w-4 h-4" strokeWidth={2} />
                  <span>{creatingInvite ? 'Creating code...' : 'Invite partner'}</span>
                </button>
              )}
            </div>

            {/* Card 2: Enter a partner code */}
            <div className="p-5 rounded-2xl bg-white dark:bg-[#111B2E] border border-slate-900/[0.08] dark:border-white/[0.08] space-y-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-[#0F172A] dark:text-[#F1F4F8]">
                  Have an invite code?
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Enter your partner’s 24-hour code and accept. They will receive a prompt to
                  confirm the link.
                </p>
              </div>

              <form onSubmit={handleLookupCode} className="flex gap-2">
                <input
                  type="text"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                  placeholder="SL-XXXX-XXXX"
                  aria-label="Partner invite code"
                  className="flex-1 min-w-0 min-h-[44px] px-3.5 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm font-medium tracking-wider tabular-nums uppercase text-[#0F172A] dark:text-[#F1F4F8]"
                />
                <button
                  type="submit"
                  disabled={lookingUp || !codeInput.trim()}
                  className="tap-press min-h-[44px] px-4 rounded-xl bg-slate-900/[0.08] dark:bg-white/[0.1] text-sm font-medium text-[#0F172A] dark:text-[#F1F4F8] cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  {lookingUp ? 'Checking...' : 'Check'}
                </button>
              </form>

              {lookupError && (
                <p role="alert" className="text-xs text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{lookupError}</span>
                </p>
              )}

              {lookedUpInvite && (
                <div className="p-3.5 rounded-xl bg-teal-500/[0.08] border border-teal-500/25 space-y-3">
                  <div className="text-xs text-slate-700 dark:text-slate-200">
                    <p className="font-semibold text-sm">
                      Invite from {lookedUpInvite.inviterDisplayName}
                    </p>
                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                      {formatInviteExpiry(lookedUpInvite, nowMs)} · Only shift/trip times,
                      availability, and explicitly Shared items are visible.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={accepting}
                    onClick={handleAcceptInvite}
                    className="tap-press w-full min-h-[44px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#0B1220] text-sm font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {accepting ? 'Sending acceptance...' : 'Accept invitation'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* =================================================================== */}
      {/* LINKED: TOGETHER HERO, COMBINED CALENDAR & ALL 4 INSIGHTS           */}
      {/* =================================================================== */}
      {partnership && insights && (
        <>
          {/* 1. NEXT TIME WE ARE TOGETHER */}
          <section aria-label="Next time we are together" className="space-y-4">
            <p className="text-sm text-slate-500 dark:text-slate-400">Next time we are together</p>

            {nextTogether && nextTogetherCountdown ? (
              <div className="space-y-4">
                <div className="space-y-1">
                  <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-teal-700 dark:text-teal-300 tabular-nums">
                    {nextTogether.isNow
                      ? 'Together now'
                      : `${formatShortDate(nextTogether.date)} · ${nextTogether.startTimeLabel}–${nextTogether.endTimeLabel}`}
                  </h2>
                  <p className="text-sm sm:text-base text-[#0F172A] dark:text-[#F1F4F8] tabular-nums">
                    {nextTogether.isNow ? (
                      <>
                        Free until {nextTogether.endTimeLabel} ({formatMinutesAsHours(
                          Math.round(nextTogether.remainingMs / 60_000)
                        )}{' '}
                        remaining)
                      </>
                    ) : (
                      <>
                        {formatMinutesAsHours(nextTogether.durationMinutes)} together
                        {nextTogether.isFullDayOff ? ' · Both off all day' : ''}
                      </>
                    )}
                  </p>
                </div>

                {!nextTogether.isNow && (
                  <div className="flex items-baseline gap-5 sm:gap-7">
                    {[
                      { val: nextTogetherCountdown.days, unit: 'd' },
                      { val: nextTogetherCountdown.hours, unit: 'h' },
                      { val: nextTogetherCountdown.minutes, unit: 'm' },
                    ].map((part) => (
                      <div key={part.unit} className="flex items-baseline gap-1">
                        <span className="text-3xl sm:text-4xl font-semibold tabular-nums text-[#0F172A] dark:text-[#F1F4F8] leading-none">
                          {String(part.val).padStart(2, '0')}
                        </span>
                        <span className="text-sm text-slate-400 dark:text-slate-500">
                          {part.unit}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  Both at home and off duty · includes travel ({myBuffers.travelBeforeMinutes}m/
                  {myBuffers.travelAfterMinutes}m) and post-night sleep (
                  {formatMinutesAsHours(myBuffers.nightShiftSleepMinutes)})
                </p>
              </div>
            ) : (
              <p className="text-base text-slate-500 dark:text-slate-400">
                No shared free window of at least 1 hour found in the next 30 days.
              </p>
            )}
          </section>

          {/* 2. COMBINED TWO-LANE CALENDAR */}
          <div className="pt-8 border-t border-slate-900/[0.07] dark:border-white/[0.07]">
            <CombinedTogetherCalendar
              days={combinedDays}
              partnerFirstName={partnerFirstName}
              homeTimeZone={homeTz}
              rangeLabel={formatDateRange(calendarStartIso, addDays(calendarStartIso, 13))}
              onPrevRange={() => setCalendarOffsetDays((d) => d - 14)}
              onTodayRange={() => setCalendarOffsetDays(0)}
              onNextRange={() => setCalendarOffsetDays((d) => d + 14)}
            />
          </div>

          {/* 2B. SHIFT SWAP IMPACT PREVIEWER (1-DAY OR 2-DAY SWAP) */}
          <section
            aria-label="Preview a shift swap"
            className="pt-8 border-t border-slate-900/[0.07] dark:border-white/[0.07] space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base sm:text-lg font-semibold tracking-tight text-[#0F172A] dark:text-[#F1F4F8] flex items-center gap-2">
                  <ArrowLeftRight className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                  <span>Preview a shift swap</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Test swapping one or two shifts to see the effect on your time together before
                  saving.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSwapPreviewer((v) => !v)}
                className="tap-press min-h-[44px] px-4 rounded-xl border border-slate-900/10 dark:border-white/10 bg-white dark:bg-[#111B2E] text-xs sm:text-sm font-medium text-[#0F172A] dark:text-[#F1F4F8] cursor-pointer"
              >
                {showSwapPreviewer ? 'Hide preview' : 'Try a swap'}
              </button>
            </div>

            {showSwapPreviewer && (
              <div className="rounded-2xl bg-white dark:bg-[#111B2E] border border-slate-900/[0.08] dark:border-white/[0.08] p-4 sm:p-5 space-y-5">
                {/* Day 1 Swap Controls */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#0F172A] dark:text-[#F1F4F8]">
                      Day 1
                    </span>
                    {swapDay1Current && (
                      <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        Currently:{' '}
                        <strong className="text-[#0F172A] dark:text-[#F1F4F8]">
                          {swapDay1Current.shifts.length > 0
                            ? `${swapDay1Current.shifts[0].label} (${swapDay1Current.shifts[0].startTime}–${swapDay1Current.shifts[0].endTime})`
                            : swapDay1Current.label}
                        </strong>
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Date
                      </label>
                      <input
                        type="date"
                        value={swapDate1}
                        onChange={(e) => setSwapDate1(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm tabular-nums text-[#0F172A] dark:text-[#F1F4F8]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Swap to
                      </label>
                      <select
                        value={swapTarget1}
                        onChange={(e) => handleSelectSwapTarget(1, e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm text-[#0F172A] dark:text-[#F1F4F8]"
                      >
                        <option value="__OFF__">Day off</option>
                        {myShiftTypes
                          .filter((s) => !s.isOff)
                          .map((st) => (
                            <option key={st.id} value={st.id}>
                              {st.name} ({st.startTime}–{st.endTime})
                            </option>
                          ))}
                        <option value="__CUSTOM__">Custom hours</option>
                      </select>
                    </div>
                  </div>

                  {swapTarget1 !== '__OFF__' && (
                    <div className="grid grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Start
                        </label>
                        <input
                          type="time"
                          value={swapStart1}
                          onChange={(e) => setSwapStart1(e.target.value)}
                          className="w-full min-h-[44px] px-2.5 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm tabular-nums text-[#0F172A] dark:text-[#F1F4F8]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          End
                        </label>
                        <input
                          type="time"
                          value={swapEnd1}
                          onChange={(e) => setSwapEnd1(e.target.value)}
                          className="w-full min-h-[44px] px-2.5 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm tabular-nums text-[#0F172A] dark:text-[#F1F4F8]"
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
                          value={swapBreak1}
                          onChange={(e) =>
                            setSwapBreak1(Math.max(0, Math.min(240, Number(e.target.value) || 0)))
                          }
                          className="w-full min-h-[44px] px-2.5 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm tabular-nums text-[#0F172A] dark:text-[#F1F4F8]"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Optional Day 2 Swap Toggle (for trading Day A off for Day B on) */}
                <div className="pt-3 border-t border-slate-900/[0.07] dark:border-white/[0.07] space-y-3">
                  <label className="flex items-center gap-2.5 cursor-pointer select-none min-h-[36px]">
                    <input
                      type="checkbox"
                      checked={includeSecondDay}
                      onChange={(e) => setIncludeSecondDay(e.target.checked)}
                      className="w-4 h-4 rounded accent-amber-500"
                    />
                    <span className="text-xs sm:text-sm font-medium text-[#0F172A] dark:text-[#F1F4F8]">
                      Also swap a second day (e.g. pick up a shift on another day)
                    </span>
                  </label>

                  {includeSecondDay && (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#0F172A] dark:text-[#F1F4F8]">
                          Day 2
                        </span>
                        {swapDay2Current && (
                          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            Currently:{' '}
                            <strong className="text-[#0F172A] dark:text-[#F1F4F8]">
                              {swapDay2Current.shifts.length > 0
                                ? `${swapDay2Current.shifts[0].label} (${swapDay2Current.shifts[0].startTime}–${swapDay2Current.shifts[0].endTime})`
                                : swapDay2Current.label}
                            </strong>
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Second date
                          </label>
                          <input
                            type="date"
                            value={swapDate2}
                            onChange={(e) => setSwapDate2(e.target.value)}
                            className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm tabular-nums text-[#0F172A] dark:text-[#F1F4F8]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Swap to
                          </label>
                          <select
                            value={swapTarget2 || '__CUSTOM__'}
                            onChange={(e) => handleSelectSwapTarget(2, e.target.value)}
                            className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm text-[#0F172A] dark:text-[#F1F4F8]"
                          >
                            <option value="__OFF__">Day off</option>
                            {myShiftTypes
                              .filter((s) => !s.isOff)
                              .map((st) => (
                                <option key={st.id} value={st.id}>
                                  {st.name} ({st.startTime}–{st.endTime})
                                </option>
                              ))}
                            <option value="__CUSTOM__">Custom hours</option>
                          </select>
                        </div>
                      </div>

                      {swapTarget2 !== '__OFF__' && (
                        <div className="grid grid-cols-3 gap-2.5">
                          <div>
                            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Start
                            </label>
                            <input
                              type="time"
                              value={swapStart2}
                              onChange={(e) => setSwapStart2(e.target.value)}
                              className="w-full min-h-[44px] px-2.5 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm tabular-nums text-[#0F172A] dark:text-[#F1F4F8]"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                              End
                            </label>
                            <input
                              type="time"
                              value={swapEnd2}
                              onChange={(e) => setSwapEnd2(e.target.value)}
                              className="w-full min-h-[44px] px-2.5 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm tabular-nums text-[#0F172A] dark:text-[#F1F4F8]"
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
                              value={swapBreak2}
                              onChange={(e) =>
                                setSwapBreak2(
                                  Math.max(0, Math.min(240, Number(e.target.value) || 0))
                                )
                              }
                              className="w-full min-h-[44px] px-2.5 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm tabular-nums text-[#0F172A] dark:text-[#F1F4F8]"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Live Impact Result */}
                <SwapImpactPreviewCard
                  impact={swapPreviewBundle?.impact ?? null}
                  partnerDisplayName={partnerDisplayName}
                  hasPartner={Boolean(partnership)}
                  swappedDates={swapPreviewBundle?.swappedDates ?? []}
                />

                {swapError && (
                  <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                    {swapError}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleResetSwapPreview}
                    className="tap-press min-h-[44px] px-3.5 rounded-xl border border-slate-900/10 dark:border-white/10 text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset preview</span>
                  </button>

                  <button
                    type="button"
                    disabled={savingSwap || !swapPreviewBundle}
                    onClick={() => void handleConfirmSaveSwap()}
                    className="tap-press min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#0B1220] text-sm font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {savingSwap
                      ? 'Saving swap...'
                      : includeSecondDay && swapDate2 !== swapDate1
                        ? 'Save 2-day swap'
                        : 'Save swap'}
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* 3. DAYS BOTH OFF + TIMES ONLY ONE OF US IS HOME */}
          <div className="pt-8 border-t border-slate-900/[0.07] dark:border-white/[0.07] grid grid-cols-1 md:grid-cols-2 gap-8">
            {/* Days we are both off */}
            <section aria-label="Days we are both off" className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base sm:text-lg font-semibold tracking-tight text-[#0F172A] dark:text-[#F1F4F8] flex items-center gap-2">
                  <Sun className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                  <span>Days we are both off</span>
                </h2>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {insights.bothOffDates.length} in next 90d
                </span>
              </div>

              {insights.bothOffRuns.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No full days off together in the next 90 days.
                </p>
              ) : (
                <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.06]">
                  {insights.bothOffRuns.slice(0, 6).map((run) => (
                    <div
                      key={run.startDate}
                      className="py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#0F172A] dark:text-[#F1F4F8] tabular-nums">
                          {formatDateRange(run.startDate, run.endDate)}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {run.startsInDays === 0
                            ? 'Today'
                            : run.startsInDays === 1
                              ? 'Tomorrow'
                              : `In ${run.startsInDays} days`}
                        </p>
                      </div>
                      <span className="text-sm font-semibold text-teal-700 dark:text-teal-300 tabular-nums shrink-0">
                        {run.lengthDays} {run.lengthDays === 1 ? 'day' : 'days'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Times only one of us is home */}
            <section aria-label="Times only one of us is home" className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base sm:text-lg font-semibold tracking-tight text-[#0F172A] dark:text-[#F1F4F8] flex items-center gap-2">
                  <Home className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                  <span>Only one of us is home</span>
                </h2>
                <span className="text-xs text-slate-500 dark:text-slate-400">Next 14 days</span>
              </div>

              {insights.soloHomeWindows.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No solo-home windows in the next 14 days.
                </p>
              ) : (
                <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.06]">
                  {insights.soloHomeWindows.slice(0, 6).map((w, idx) => (
                    <div
                      key={`${w.date}_${w.whoIsHome}_${idx}`}
                      className="py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#0F172A] dark:text-[#F1F4F8]">
                          {w.whoIsHome === 'you'
                            ? 'Only you are home'
                            : `Only ${partnerFirstName} is home`}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatShortDate(w.date)} · {w.startTimeLabel}–{w.endTimeLabel} (
                          {w.whoIsHome === 'you' ? partnerFirstName : 'You'}{' '}
                          {BUSY_REASON_TEXT[w.otherReason]})
                        </p>
                      </div>
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                        {formatMinutesAsHours(w.durationMinutes)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* 4. BEST HOLIDAY WINDOWS IN THE NEXT 12 MONTHS */}
          <section
            aria-label="Best holiday windows in the next 12 months"
            className="pt-8 border-t border-slate-900/[0.07] dark:border-white/[0.07] space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base sm:text-lg font-semibold tracking-tight text-[#0F172A] dark:text-[#F1F4F8] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                <span>Best holiday windows (next 12 months)</span>
              </h2>
            </div>

            {insights.holidayWindows12Months.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Add a repeating pattern or upcoming roster dates to discover holiday windows across
                the next 12 months.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {insights.holidayWindows12Months.slice(0, 6).map((hw) => (
                  <div
                    key={`${hw.startDate}_${hw.endDate}`}
                    className="p-4 rounded-2xl bg-white dark:bg-[#111B2E] border border-slate-900/[0.07] dark:border-white/[0.07] space-y-1.5"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-lg font-semibold text-teal-700 dark:text-teal-300 tabular-nums">
                        {hw.lengthDays} days
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {hw.monthLabel}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-[#0F172A] dark:text-[#F1F4F8] tabular-nums">
                      {formatDateRange(hw.startDate, hw.endDate)}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {hw.shiftsToCover === 0
                        ? 'Both off — no leave needed'
                        : `${hw.shiftsToCover} ${
                            hw.shiftsToCover === 1 ? 'shift' : 'shifts'
                          } to cover`}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 5. SHARED EVENTS, DATE PLANS & REMINDERS */}
          <section
            aria-label="Shared events, date plans and reminders"
            className="pt-8 border-t border-slate-900/[0.07] dark:border-white/[0.07] space-y-4"
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base sm:text-lg font-semibold tracking-tight text-[#0F172A] dark:text-[#F1F4F8] flex items-center gap-2">
                <CalendarHeart className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                <span>Shared plans &amp; reminders</span>
              </h2>
              <button
                type="button"
                onClick={() => setShowAddShared((v) => !v)}
                className="tap-press min-h-[40px] px-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#0B1220] text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" strokeWidth={2.2} />
                <span>Add shared plan</span>
              </button>
            </div>

            {showAddShared && (
              <form
                onSubmit={handleCreateSharedEvent}
                className="p-4 rounded-2xl bg-white dark:bg-[#111B2E] border border-slate-900/[0.08] dark:border-white/[0.08] space-y-3.5"
              >
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { id: 'date_plan', label: 'Date plan' },
                      { id: 'event', label: 'Shared event' },
                      { id: 'reminder', label: 'Reminder' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSharedKind(opt.id)}
                      className={`tap-press min-h-[38px] px-3.5 rounded-lg text-xs font-medium border cursor-pointer ${
                        sharedKind === opt.id
                          ? 'border-amber-500/70 bg-amber-500/12 text-[#0F172A] dark:text-[#F1F4F8]'
                          : 'border-slate-900/10 dark:border-white/10 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <input
                  type="text"
                  maxLength={120}
                  value={sharedTitle}
                  onChange={(e) => setSharedTitle(e.target.value)}
                  placeholder={
                    sharedKind === 'date_plan'
                      ? 'e.g. Dinner in town'
                      : sharedKind === 'reminder'
                        ? 'e.g. Pick up passport'
                        : 'e.g. Family lunch'
                  }
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm text-[#0F172A] dark:text-[#F1F4F8]"
                />

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="date"
                    aria-label="Date"
                    value={sharedDate}
                    onChange={(e) => setSharedDate(e.target.value)}
                    className="min-h-[44px] px-3 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm tabular-nums text-[#0F172A] dark:text-[#F1F4F8]"
                  />
                  <input
                    type="time"
                    aria-label="Start time"
                    value={sharedStartTime}
                    onChange={(e) => setSharedStartTime(e.target.value)}
                    className="min-h-[44px] px-3 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm tabular-nums text-[#0F172A] dark:text-[#F1F4F8]"
                  />
                  {sharedKind !== 'reminder' && (
                    <input
                      type="time"
                      aria-label="End time"
                      value={sharedEndTime}
                      onChange={(e) => setSharedEndTime(e.target.value)}
                      className="min-h-[44px] px-3 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm tabular-nums text-[#0F172A] dark:text-[#F1F4F8]"
                    />
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    maxLength={100}
                    value={sharedLocation}
                    onChange={(e) => setSharedLocation(e.target.value)}
                    placeholder="Location (optional)"
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm text-[#0F172A] dark:text-[#F1F4F8]"
                  />
                  <input
                    type="text"
                    maxLength={400}
                    value={sharedNote}
                    onChange={(e) => setSharedNote(e.target.value)}
                    placeholder="Shared note (optional)"
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm text-[#0F172A] dark:text-[#F1F4F8]"
                  />
                </div>

                {sharedError && (
                  <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                    {sharedError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddShared(false)}
                    className="tap-press min-h-[40px] px-3.5 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingShared}
                    className="tap-press min-h-[40px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#0B1220] text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {savingShared ? 'Saving...' : 'Share with partner'}
                  </button>
                </div>
              </form>
            )}

            {mergedSharedEvents.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No shared events, date plans, or reminders yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.06]">
                {mergedSharedEvents.map((ev) => {
                  const startMs = parseUtcOrLocalTimestamp(ev.startAt, homeTz);
                  const kindLabel =
                    ev.kind === 'date_plan'
                      ? 'Date plan'
                      : ev.kind === 'reminder'
                        ? 'Reminder'
                        : 'Event';
                  return (
                    <div
                      key={`${ev.ownerId}_${ev.id}`}
                      className="py-3 flex items-start justify-between gap-3"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        {ev.isMine ? (
                          <button
                            type="button"
                            onClick={() => toggleEventCompleted(uid, ev.id, true, !ev.completed)}
                            aria-label={ev.completed ? 'Mark incomplete' : 'Mark complete'}
                            className="tap-press mt-0.5 text-slate-400 hover:text-teal-500 cursor-pointer shrink-0"
                          >
                            {ev.completed ? (
                              <CheckCircle2 className="w-5 h-5 text-teal-500" />
                            ) : (
                              <Circle className="w-5 h-5" />
                            )}
                          </button>
                        ) : (
                          <span className="mt-0.5 text-slate-400 shrink-0" title="Read-only partner item">
                            {ev.completed ? (
                              <CheckCircle2 className="w-5 h-5 text-teal-500/70" />
                            ) : (
                              <Circle className="w-5 h-5 opacity-50" />
                            )}
                          </span>
                        )}

                        <div className="min-w-0">
                          <p
                            className={`text-sm font-medium ${
                              ev.completed
                                ? 'line-through text-slate-400 dark:text-slate-500'
                                : 'text-[#0F172A] dark:text-[#F1F4F8]'
                            }`}
                          >
                            {ev.title}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                            {!Number.isNaN(startMs)
                              ? formatUtcInHomeDateTime(startMs, homeTz)
                              : ev.startAt}{' '}
                            · {kindLabel} · {ev.ownerLabel}
                            {ev.location ? ` · ${ev.location}` : ''}
                          </p>
                          {ev.sharedNote && (
                            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                              {ev.sharedNote}
                            </p>
                          )}
                        </div>
                      </div>

                      {ev.isMine && (
                        <button
                          type="button"
                          onClick={() => deleteEventOrReminder(uid, ev.id, true)}
                          aria-label={`Delete ${ev.title}`}
                          className="tap-press min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 5. SHARED HOME HUB: GROCERY & SHOPPING LIST, DATE IDEAS & HOME BOARD */}
          <div className="pt-8 border-t border-slate-900/[0.07] dark:border-white/[0.07]">
            <TogetherHubPanel
              pairId={partnership.pairId}
              uid={uid}
              myDisplayName={account.displayName}
              partnerFirstName={partnerFirstName}
              homeTimeZone={homeTz}
              nextTogetherLengthHours={
                nextTogether ? Math.round((nextTogether.durationMinutes / 60) * 10) / 10 : null
              }
              shoppingItems={shoppingItems}
              coupleIdeas={coupleIdeas}
              householdNotes={householdNotes}
              sharedBills={sharedBills}
              sharedSavingsGoals={sharedSavingsGoals}
              currency={currency}
            />
          </div>
        </>
      )}

      {/* =================================================================== */}
      {/* MY DUTIES, MULTI-DAY TRIPS, .ICS IMPORT & TRAVEL / SLEEP BUFFERS    */}
      {/* (Always accessible so cabin/flight crew & shift workers can manage) */}
      {/* =================================================================== */}
      <section
        aria-label="Duties, trips and availability buffers"
        className="pt-8 border-t border-slate-900/[0.07] dark:border-white/[0.07] space-y-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-semibold tracking-tight text-[#0F172A] dark:text-[#F1F4F8]">
              Duties, multi-day trips &amp; roster import
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Import a screenshot or .ics calendar into your own schedule, or add trips away from home (stored in UTC).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setCrewModal({ open: true, tab: 'manual', editing: null })}
              className="tap-press min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-[#111B2E] border border-slate-900/10 dark:border-white/10 text-xs sm:text-sm font-medium text-[#0F172A] dark:text-[#F1F4F8] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plane className="w-4 h-4 text-amber-600 dark:text-amber-400" strokeWidth={1.75} />
              <span>Add duty / trip</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenRosterImport('screenshot')}
              className="tap-press min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-[#111B2E] border border-slate-900/10 dark:border-white/10 text-xs sm:text-sm font-medium text-[#0F172A] dark:text-[#F1F4F8] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <CalendarArrowUp className="w-4 h-4 text-teal-600 dark:text-teal-400" strokeWidth={1.75} />
              <span>Import screenshot / .ics</span>
            </button>
          </div>
        </div>

        {/* Upcoming Duties & Trips list */}
        {upcomingMyDuties.length > 0 && (
          <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.06] rounded-2xl bg-white dark:bg-[#111B2E] border border-slate-900/[0.07] dark:border-white/[0.07] px-4">
            {upcomingMyDuties.slice(0, 10).map((sh) => {
              const sMs = parseUtcOrLocalTimestamp(sh.startAt, homeTz);
              const eMs = parseUtcOrLocalTimestamp(sh.endAt, homeTz);
              return (
                <div
                  key={sh.id}
                  className="py-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#0F172A] dark:text-[#F1F4F8] truncate">
                      {sh.title}
                      {sh.isAwayFromHome || sh.kind === 'trip' ? (
                        <span className="text-xs font-normal text-violet-600 dark:text-violet-300">
                          {' '}
                          · Away from home
                        </span>
                      ) : null}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                      {!Number.isNaN(sMs) && !Number.isNaN(eMs)
                        ? `${formatUtcInHomeDateTime(sMs, homeTz)} → ${formatUtcInHomeDateTime(
                            eMs,
                            homeTz
                          )}`
                        : `${sh.startAt} → ${sh.endAt}`}
                      {sh.source === 'ics' ? ' · .ics' : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setCrewModal({ open: true, tab: 'manual', editing: sh })}
                      aria-label={`Edit ${sh.title}`}
                      className="tap-press min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-slate-400 hover:text-[#0F172A] dark:hover:text-[#F1F4F8] hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deletePartnerShiftOnly(uid, sh.id)}
                      aria-label={`Delete ${sh.title}`}
                      className="tap-press min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Travel Time, Post-Night Sleep & Live Availability Card */}
        <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-[#111B2E] border border-slate-900/[0.07] dark:border-white/[0.07] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F4F8] flex items-center gap-2">
                <Clock className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <span>My availability, travel &amp; night-shift sleep</span>
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {myBuffers.travelBeforeMinutes}m before · {myBuffers.travelAfterMinutes}m after ·{' '}
                {formatMinutesAsHours(myBuffers.nightShiftSleepMinutes)} sleep after nights ·{' '}
                {homeTz}
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowBufferEditor((v) => !v)}
              className="tap-press min-h-[40px] px-3.5 rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.06] text-xs font-medium text-[#0F172A] dark:text-[#F1F4F8] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>{showBufferEditor ? 'Close' : 'Adjust buffers'}</span>
            </button>
          </div>

          {/* Quick Live Status Selector */}
          <div className="flex flex-wrap items-center gap-2">
            {STATUS_OPTIONS.map((opt) => {
              const active = statusDraft === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleQuickStatusChange(opt.value)}
                  className={`tap-press min-h-[38px] px-3.5 rounded-lg text-xs font-medium border cursor-pointer ${
                    active
                      ? 'border-teal-500/70 bg-teal-500/12 text-teal-800 dark:text-teal-200'
                      : 'border-slate-900/10 dark:border-white/10 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {showBufferEditor && (
            <form
              onSubmit={handleSaveBuffers}
              className="pt-4 border-t border-slate-900/[0.07] dark:border-white/[0.07] space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="buf-tz"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Home time zone
                  </label>
                  <select
                    id="buf-tz"
                    value={tzDraft}
                    onChange={(e) => setTzDraft(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm text-[#0F172A] dark:text-[#F1F4F8]"
                  >
                    {HOME_TIME_ZONES.map((tzOpt) => (
                      <option key={tzOpt} value={tzOpt}>
                        {tzOpt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="buf-sleep"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Sleep after night shifts (hours)
                  </label>
                  <input
                    id="buf-sleep"
                    type="number"
                    min={0}
                    max={12}
                    step={0.5}
                    value={nightSleepHoursDraft}
                    onChange={(e) => setNightSleepHoursDraft(Number(e.target.value))}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm tabular-nums text-[#0F172A] dark:text-[#F1F4F8]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="buf-before"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Travel time before work (mins)
                  </label>
                  <input
                    id="buf-before"
                    type="number"
                    min={0}
                    max={240}
                    step={5}
                    value={travelBeforeDraft}
                    onChange={(e) => setTravelBeforeDraft(Number(e.target.value))}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm tabular-nums text-[#0F172A] dark:text-[#F1F4F8]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="buf-after"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Travel time after work (mins)
                  </label>
                  <input
                    id="buf-after"
                    type="number"
                    min={0}
                    max={240}
                    step={5}
                    value={travelAfterDraft}
                    onChange={(e) => setTravelAfterDraft(Number(e.target.value))}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F7FA] dark:bg-[#0B1220] border border-slate-900/10 dark:border-white/10 text-sm tabular-nums text-[#0F172A] dark:text-[#F1F4F8]"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingBuffers}
                  className="tap-press min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#0B1220] text-sm font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingBuffers ? 'Saving...' : 'Save settings'}
                </button>
              </div>
            </form>
          )}
        </div>
      </section>

      {/* Crew Duty / Trip / .ics Import Modal */}
      {crewModal.open && (
        <CrewDutyAndImportModal
          uid={uid}
          homeTimeZone={homeTz}
          existingPartnerShifts={myShifts}
          initialTab={crewModal.tab}
          editingShift={crewModal.editing}
          onClose={() => setCrewModal({ open: false, tab: 'manual', editing: null })}
          onSaved={(msg) => setNotice(msg)}
        />
      )}
    </div>
  );
};
