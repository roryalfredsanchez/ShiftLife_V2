import { deleteUser, reauthenticateWithPopup, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  type DocumentData,
  getDoc,
  getDocs,
  limit,
  query,
  type QueryDocumentSnapshot,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';
import type {
  AvailabilityStatus,
  BillSplitMode,
  Budget,
  CoupleIdea,
  CoupleIdeaCategory,
  CoupleIdeaDuration,
  CurrencyCode,
  DayOverride,
  DayOverrideType,
  EventKind,
  ExerciseActivityType,
  ExerciseIntensity,
  ExercisePlan,
  Goal,
  GroceryCategory,
  Habit,
  HouseholdNote,
  HouseholdNoteKind,
  LeaveAllowanceConfig,
  LeaveAllowanceUnit,
  LifeProject,
  LifeTask,
  ManualShift,
  MoneyEntry,
  MoneyEntryType,
  OvertimeCompensation,
  OvertimeLog,
  PartnerAvailability,
  PartnerInvite,
  PartnerShift,
  Partnership,
  PayMode,
  PaySettings,
  PrivateEvent,
  PrivateNote,
  PrivateShiftDetail,
  PrivateShoppingItem,
  ProjectStatus,
  Recurrence,
  RosterCode,
  RotaConfig,
  RotaPattern,
  SavingsGoal,
  SharedBill,
  SharedEvent,
  SharedSavingsGoal,
  ShiftCategory,
  ShiftColor,
  ShiftKind,
  ShiftType,
  ShoppingItem,
  SleepLog,
  SleepType,
  TaskPriority,
  ThemePreference,
  UserAccount,
  WellbeingCheckin,
  WellbeingMood,
} from '../types';
import {
  calculateHabitStreak,
  clampNum,
  clampStr,
  computeEstimatedShiftPay,
  computeHoursBetween,
  generateInviteCode,
  makePairId,
  makeSafeId,
} from '../utils/format';
import { clearOfflineRotaCache } from '../utils/offlineRotaCache';
import { DEFAULT_TIME_ZONE } from '../utils/rotaEngine';
import { sanitizeSimpleLabel, type IcsPreviewItem } from '../utils/icsParser';
import {
  makeRosterCodeDocId,
  normalizeRosterCode,
  resolveDraftUtcRange,
  type RosterDraftItem,
} from '../utils/rosterImport';

// ============================================================================
// USER ACCOUNT & AVAILABILITY BOOTSTRAP
// ============================================================================

export async function ensureUserInitialized(firebaseUser: User): Promise<UserAccount> {
  const uid = firebaseUser.uid;
  const userRef = doc(db, 'users', uid);
  const availRef = doc(db, 'users', uid, 'partnerAvailability', 'current');
  const displayName = clampStr(firebaseUser.displayName || 'ShiftLife Member', 80) || 'ShiftLife Member';
  const email = clampStr(firebaseUser.email || '', 254);

  try {
    const existingSnap = await getDoc(userRef);
    const availSnap = await getDoc(availRef);

    if (existingSnap.exists()) {
      const account = existingSnap.data() as UserAccount;
      if (!availSnap.exists()) {
        await setDoc(availRef, {
          ownerId: uid,
          displayName: account.displayName,
          status: 'free' as AvailabilityStatus,
          statusUntil: '',
          label: '',
          homeTimeZone: DEFAULT_TIME_ZONE,
          travelBeforeMinutes: 30,
          travelAfterMinutes: 30,
          nightShiftSleepMinutes: 420,
          updatedAt: serverTimestamp(),
        });
      }
      return account;
    }

    const batch = writeBatch(db);
    const newAccount: Omit<UserAccount, 'createdAt' | 'updatedAt'> & {
      createdAt: ReturnType<typeof serverTimestamp>;
      updatedAt: ReturnType<typeof serverTimestamp>;
    } = {
      uid,
      displayName,
      email,
      themePreference: 'dark',
      currency: 'GBP',
      defaultHourlyRate: 0,
      overtimeMultiplier: 1.5,
      workPattern: 'Flexible Schedule',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    batch.set(userRef, newAccount);
    batch.set(availRef, {
      ownerId: uid,
      displayName,
      status: 'free' as AvailabilityStatus,
      statusUntil: '',
      label: '',
      homeTimeZone: DEFAULT_TIME_ZONE,
      travelBeforeMinutes: 30,
      travelAfterMinutes: 30,
      nightShiftSleepMinutes: 420,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    return {
      uid,
      displayName,
      email,
      themePreference: 'dark',
      currency: 'GBP',
      defaultHourlyRate: 0,
      overtimeMultiplier: 1.5,
      workPattern: 'Flexible Schedule',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}

export async function updateUserAccount(
  uid: string,
  updates: {
    displayName: string;
    themePreference: ThemePreference;
    currency: CurrencyCode;
    defaultHourlyRate: number;
    overtimeMultiplier: number;
    workPattern: string;
  }
): Promise<void> {
  const path = `users/${uid}`;
  const cleanName = clampStr(updates.displayName, 80) || 'ShiftLife Member';
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid), {
      displayName: cleanName,
      themePreference: updates.themePreference,
      currency: updates.currency,
      defaultHourlyRate: clampNum(updates.defaultHourlyRate, 0, 10000),
      overtimeMultiplier: clampNum(updates.overtimeMultiplier, 1, 5),
      workPattern: clampStr(updates.workPattern, 60) || 'Flexible Schedule',
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', uid, 'partnerAvailability', 'current'), {
      displayName: cleanName,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateAiAssistantPreference(
  uid: string,
  enabled: boolean
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      aiAssistantEnabled: Boolean(enabled),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updatePartnerAvailability(
  uid: string,
  displayName: string,
  status: AvailabilityStatus,
  statusUntil: string,
  label: string
): Promise<void> {
  const path = `users/${uid}/partnerAvailability/current`;
  const ref = doc(db, 'users', uid, 'partnerAvailability', 'current');
  try {
    const snap = await getDoc(ref);
    const payload = {
      displayName: clampStr(displayName, 80) || 'ShiftLife Member',
      status,
      statusUntil: clampStr(statusUntil, 40),
      label: clampStr(label, 120),
      updatedAt: serverTimestamp(),
    };
    if (snap.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        homeTimeZone: DEFAULT_TIME_ZONE,
        travelBeforeMinutes: 30,
        travelAfterMinutes: 30,
        nightShiftSleepMinutes: 420,
        ...payload,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateAvailabilitySettings(
  uid: string,
  displayName: string,
  settings: {
    status: AvailabilityStatus;
    statusUntil?: string;
    label?: string;
    homeTimeZone: string;
    travelBeforeMinutes: number;
    travelAfterMinutes: number;
    nightShiftSleepMinutes: number;
  }
): Promise<void> {
  const path = `users/${uid}/partnerAvailability/current`;
  const ref = doc(db, 'users', uid, 'partnerAvailability', 'current');
  const safeTz = /^[A-Za-z0-9_/+-]{1,60}$/.test(settings.homeTimeZone.trim())
    ? settings.homeTimeZone.trim()
    : DEFAULT_TIME_ZONE;

  const payload = {
    displayName: clampStr(displayName, 80) || 'ShiftLife Member',
    status: settings.status,
    statusUntil: clampStr(settings.statusUntil ?? '', 40),
    label: clampStr(settings.label ?? '', 120),
    homeTimeZone: safeTz,
    travelBeforeMinutes: clampNum(Math.round(settings.travelBeforeMinutes), 0, 240),
    travelAfterMinutes: clampNum(Math.round(settings.travelAfterMinutes), 0, 240),
    nightShiftSleepMinutes: clampNum(Math.round(settings.nightShiftSleepMinutes), 0, 720),
    updatedAt: serverTimestamp(),
  };

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...payload,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// SHIFTS & TRIPS (ATOMIC SPLIT: PARTNER TIMING + PRIVATE PAY/NOTES)
// ============================================================================

export interface ShiftFormInput {
  id?: string;
  title: string;
  kind: ShiftKind;
  shiftCategory: ShiftCategory;
  startAt: string;
  endAt: string;
  location: string;
  // Strictly private fields stored in privateShiftDetails/{shiftId}
  hourlyRate: number;
  overtimeHours: number;
  overtimeMultiplier: number;
  shiftAllowance: number;
  privateNotes: string;
}

export async function saveShiftWithPrivateDetails(
  uid: string,
  input: ShiftFormInput
): Promise<string> {
  const isUpdate = Boolean(input.id);
  const shiftId = input.id || makeSafeId('shf');
  const partnerRef = doc(db, 'users', uid, 'partnerShifts', shiftId);
  const privateRef = doc(db, 'users', uid, 'privateShiftDetails', shiftId);

  const totalHours = computeHoursBetween(input.startAt, input.endAt);
  const hourlyRate = clampNum(input.hourlyRate, 0, 10000);
  const overtimeHours = clampNum(input.overtimeHours, 0, 72);
  const overtimeMultiplier = clampNum(input.overtimeMultiplier, 1, 5);
  const shiftAllowance = clampNum(input.shiftAllowance, 0, 50000);
  const estimatedPay = clampNum(
    computeEstimatedShiftPay(totalHours, hourlyRate, overtimeHours, overtimeMultiplier, shiftAllowance),
    0,
    500000
  );

  try {
    const batch = writeBatch(db);
    if (isUpdate) {
      batch.update(partnerRef, {
        title: clampStr(input.title, 100) || 'Shift',
        kind: input.kind,
        shiftCategory: input.shiftCategory,
        startAt: clampStr(input.startAt, 40),
        endAt: clampStr(input.endAt, 40),
        location: clampStr(input.location, 100),
        updatedAt: serverTimestamp(),
      });

      const privateSnap = await getDoc(privateRef);
      if (privateSnap.exists()) {
        batch.update(privateRef, {
          hourlyRate,
          overtimeHours,
          overtimeMultiplier,
          shiftAllowance,
          estimatedPay,
          privateNotes: clampStr(input.privateNotes, 1000),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(privateRef, {
          ownerId: uid,
          shiftId,
          hourlyRate,
          overtimeHours,
          overtimeMultiplier,
          shiftAllowance,
          estimatedPay,
          privateNotes: clampStr(input.privateNotes, 1000),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } else {
      batch.set(partnerRef, {
        ownerId: uid,
        title: clampStr(input.title, 100) || 'Shift',
        kind: input.kind,
        shiftCategory: input.shiftCategory,
        startAt: clampStr(input.startAt, 40),
        endAt: clampStr(input.endAt, 40),
        location: clampStr(input.location, 100),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(privateRef, {
        ownerId: uid,
        shiftId,
        hourlyRate,
        overtimeHours,
        overtimeMultiplier,
        shiftAllowance,
        estimatedPay,
        privateNotes: clampStr(input.privateNotes, 1000),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return shiftId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/partnerShifts/${shiftId}`);
  }
}

export async function deleteShiftWithPrivateDetails(uid: string, shiftId: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'users', uid, 'partnerShifts', shiftId));
    batch.delete(doc(db, 'users', uid, 'privateShiftDetails', shiftId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/partnerShifts/${shiftId}`);
  }
}

export interface CrewDutyOrTripInput {
  id?: string;
  title: string;
  kind: ShiftKind;
  shiftCategory: ShiftCategory;
  startAtUtc: string; // Stored strictly in UTC ISO-8601 (e.g. 2026-12-20T06:30:00.000Z)
  endAtUtc: string;
  location: string;
  isAwayFromHome: boolean;
}

/**
 * Saves a manual duty or multi-day trip (with UTC timestamps and away-from-home flag)
 * directly to the partner-visible timing collection. Never stores pay or private details.
 */
export async function saveCrewDutyOrTrip(
  uid: string,
  input: CrewDutyOrTripInput
): Promise<string> {
  const isUpdate = Boolean(input.id);
  const shiftId = input.id || makeSafeId('trp');
  const ref = doc(db, 'users', uid, 'partnerShifts', shiftId);
  const cleanFields = {
    title: clampStr(input.title, 100) || (input.kind === 'trip' ? 'Trip' : 'Duty'),
    kind: input.kind,
    shiftCategory: input.shiftCategory,
    startAt: clampStr(input.startAtUtc, 40),
    endAt: clampStr(input.endAtUtc, 40),
    location: clampStr(input.location, 100),
    isAwayFromHome: Boolean(input.isAwayFromHome),
    source: 'manual' as const,
    externalUid: '',
  };

  try {
    if (isUpdate) {
      await updateDoc(ref, {
        ...cleanFields,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...cleanFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return shiftId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/partnerShifts/${shiftId}`);
  }
}

export async function deletePartnerShiftOnly(uid: string, shiftId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'partnerShifts', shiftId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/partnerShifts/${shiftId}`);
  }
}

/**
 * Idempotently imports selected `.ics` duties/trips in atomic batches.
 * Uses deterministic document IDs so re-importing updates existing entries in place
 * without ever duplicating them, and imports only times and a simple label.
 */
export async function importIcsShiftsBatch(
  uid: string,
  items: IcsPreviewItem[]
): Promise<{ created: number; updated: number }> {
  const toSave = items.filter((item) => item.selected && item.status !== 'unchanged');
  if (toSave.length === 0) return { created: 0, updated: 0 };

  let created = 0;
  let updated = 0;

  try {
    const chunkSize = 200;
    for (let i = 0; i < toSave.length; i += chunkSize) {
      const slice = toSave.slice(i, i + chunkSize);
      const batch = writeBatch(db);

      for (const item of slice) {
        const docId = item.existingShiftId || item.entry.docId;
        const ref = doc(db, 'users', uid, 'partnerShifts', docId);
        const fields = {
          title: clampStr(item.entry.title, 100) || 'Duty',
          kind: item.entry.kind,
          shiftCategory: item.entry.shiftCategory,
          startAt: clampStr(item.entry.startUtcIso, 40),
          endAt: clampStr(item.entry.endUtcIso, 40),
          location: clampStr(item.entry.location, 100),
          isAwayFromHome: Boolean(item.entry.isAwayFromHome),
          source: 'ics' as const,
          externalUid: clampStr(item.entry.externalUid, 128),
        };

        if (item.status === 'updated' && item.existingShiftId) {
          batch.update(ref, {
            ...fields,
            updatedAt: serverTimestamp(),
          });
          updated++;
        } else {
          batch.set(ref, {
            ownerId: uid,
            ...fields,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          created++;
        }
      }

      await batch.commit();
    }

    return { created, updated };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/partnerShifts/ics_import`);
  }
}

export interface RosterCodeFormInput {
  id?: string;
  code: string;
  label: string;
  isOff: boolean;
  isAwayFromHome: boolean;
  startTime: string;
  endTime: string;
  shiftCategory: ShiftCategory;
}

/**
 * Saves or updates an owner-only learned roster code definition (`users/{uid}/rosterCodes/{codeId}`).
 * Deterministic ID based on the normalized code prevents duplicates when re-teaching a code.
 */
export async function saveRosterCode(
  uid: string,
  input: RosterCodeFormInput
): Promise<RosterCode> {
  const cleanCode = normalizeRosterCode(input.code);
  if (!cleanCode) {
    throw new Error('Enter a roster code (letters, numbers, or short symbols).');
  }
  const cleanLabel = clampStr(sanitizeSimpleLabel(input.label || cleanCode), 60) || cleanCode;
  const isOff = Boolean(input.isOff);
  const isAwayFromHome = isOff ? false : Boolean(input.isAwayFromHome);
  const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  const startTime = isOff || !timeRe.test(input.startTime) ? '' : input.startTime;
  const endTime = isOff || !timeRe.test(input.endTime) ? '' : input.endTime;
  const shiftCategory: ShiftCategory = isOff
    ? 'off'
    : isAwayFromHome
    ? 'travel'
    : input.shiftCategory === 'off'
    ? 'day'
    : input.shiftCategory;

  const codeId = input.id || makeRosterCodeDocId(cleanCode);
  const ref = doc(db, 'users', uid, 'rosterCodes', codeId);

  const fields = {
    code: cleanCode,
    label: cleanLabel,
    isOff,
    isAwayFromHome,
    startTime,
    endTime,
    shiftCategory,
  };

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        ...fields,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    return {
      id: codeId,
      ownerId: uid,
      ...fields,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/rosterCodes/${codeId}`);
  }
}

export async function deleteRosterCode(uid: string, codeId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'rosterCodes', codeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/rosterCodes/${codeId}`);
  }
}

/**
 * Commits confirmed screenshot or `.ics` roster drafts into the signed-in user's OWN
 * `users/{uid}/partnerShifts` collection.
 * - Stores ONLY UTC times and a simple sanitized label (never stores screenshots or employer metadata).
 * - Updates matched existing entries in place so re-importing never creates duplicates.
 */
export async function commitRosterImportBatch(
  uid: string,
  drafts: RosterDraftItem[]
): Promise<{ created: number; updated: number; skippedOff: number }> {
  let skippedOff = 0;
  const actionable: Array<{ draft: RosterDraftItem; startUtcIso: string; endUtcIso: string }> = [];

  for (const draft of drafts) {
    if (!draft.selected) continue;
    if (draft.isOff) {
      skippedOff++;
      continue;
    }
    if (draft.matchStatus === 'unchanged') continue;
    const range = resolveDraftUtcRange(draft);
    if (!range.valid) {
      throw new Error(
        `Check dates and times for "${draft.label || draft.rawCode || 'duty'}" before saving.`
      );
    }
    actionable.push({
      draft,
      startUtcIso: new Date(range.startUtcMs).toISOString(),
      endUtcIso: new Date(range.endUtcMs).toISOString(),
    });
  }

  if (actionable.length === 0) {
    return { created: 0, updated: 0, skippedOff };
  }

  let created = 0;
  let updated = 0;

  try {
    const chunkSize = 200;
    for (let i = 0; i < actionable.length; i += chunkSize) {
      const slice = actionable.slice(i, i + chunkSize);
      const batch = writeBatch(db);

      for (const { draft, startUtcIso, endUtcIso } of slice) {
        const docId = draft.matchedShiftId || draft.docId;
        const ref = doc(db, 'users', uid, 'partnerShifts', docId);
        const isAway = Boolean(draft.isAwayFromHome);
        const fields = {
          title: clampStr(sanitizeSimpleLabel(draft.label || draft.rawCode || 'Duty'), 100) || 'Duty',
          kind: (isAway ? 'trip' : draft.kind) as ShiftKind,
          shiftCategory: (isAway ? 'travel' : draft.shiftCategory === 'off' ? 'day' : draft.shiftCategory) as ShiftCategory,
          startAt: clampStr(startUtcIso, 40),
          endAt: clampStr(endUtcIso, 40),
          location: isAway ? 'Away from home' : '',
          isAwayFromHome: isAway,
          source: draft.source,
          externalUid: clampStr(draft.externalUid, 128),
        };

        if (draft.matchStatus === 'updated' && draft.matchedShiftId) {
          batch.update(ref, {
            ...fields,
            updatedAt: serverTimestamp(),
          });
          updated++;
        } else {
          batch.set(ref, {
            ownerId: uid,
            ...fields,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          created++;
        }
      }

      await batch.commit();
    }

    return { created, updated, skippedOff };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/partnerShifts/roster_import`);
  }
}

// ============================================================================
// EVENTS & REMINDERS (PRIVATE BY DEFAULT; ATOMIC MOVE TO/FROM SHARED)
// ============================================================================

export interface EventFormInput {
  title: string;
  kind: EventKind;
  startAt: string;
  endAt: string;
  location: string;
  note: string;
  isShared: boolean;
}

export async function createEventOrReminder(uid: string, input: EventFormInput): Promise<string> {
  const eventId = makeSafeId('evt');
  const colName = input.isShared ? 'sharedEvents' : 'privateEvents';
  const ref = doc(db, 'users', uid, colName, eventId);

  try {
    if (input.isShared) {
      await setDoc(ref, {
        ownerId: uid,
        title: clampStr(input.title, 120) || 'Shared Event',
        kind: input.kind,
        startAt: clampStr(input.startAt, 40),
        endAt: clampStr(input.endAt, 40),
        location: clampStr(input.location, 100),
        sharedNote: clampStr(input.note, 400),
        completed: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        title: clampStr(input.title, 120) || 'Private Event',
        kind: input.kind,
        startAt: clampStr(input.startAt, 40),
        endAt: clampStr(input.endAt, 40),
        location: clampStr(input.location, 100),
        notes: clampStr(input.note, 1000),
        completed: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return eventId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/${colName}/${eventId}`);
  }
}

export async function toggleEventCompleted(
  uid: string,
  eventId: string,
  isShared: boolean,
  completed: boolean
): Promise<void> {
  const colName = isShared ? 'sharedEvents' : 'privateEvents';
  try {
    await updateDoc(doc(db, 'users', uid, colName, eventId), {
      completed,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/${colName}/${eventId}`);
  }
}

export async function moveEventPrivacy(
  uid: string,
  event: PrivateEvent | SharedEvent,
  currentlyShared: boolean
): Promise<void> {
  const batch = writeBatch(db);
  const privateRef = doc(db, 'users', uid, 'privateEvents', event.id);
  const sharedRef = doc(db, 'users', uid, 'sharedEvents', event.id);

  try {
    if (currentlyShared) {
      const sh = event as SharedEvent;
      batch.delete(sharedRef);
      batch.set(privateRef, {
        ownerId: uid,
        title: clampStr(sh.title, 120),
        kind: sh.kind,
        startAt: clampStr(sh.startAt, 40),
        endAt: clampStr(sh.endAt, 40),
        location: clampStr(sh.location, 100),
        notes: clampStr(sh.sharedNote, 1000),
        completed: sh.completed,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const pr = event as PrivateEvent;
      batch.delete(privateRef);
      batch.set(sharedRef, {
        ownerId: uid,
        title: clampStr(pr.title, 120),
        kind: pr.kind,
        startAt: clampStr(pr.startAt, 40),
        endAt: clampStr(pr.endAt, 40),
        location: clampStr(pr.location, 100),
        sharedNote: clampStr(pr.notes, 400),
        completed: pr.completed,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/events/${event.id}`);
  }
}

export async function deleteEventOrReminder(
  uid: string,
  eventId: string,
  isShared: boolean
): Promise<void> {
  const colName = isShared ? 'sharedEvents' : 'privateEvents';
  try {
    await deleteDoc(doc(db, 'users', uid, colName, eventId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/${colName}/${eventId}`);
  }
}

// ============================================================================
// WELLBEING (STRICTLY PRIVATE: SLEEP LOGS & ENERGY/FATIGUE CHECK-INS)
// ============================================================================

export async function createSleepLog(
  uid: string,
  input: {
    date: string;
    bedtime: string;
    wakeTime: string;
    durationHours: number;
    quality: number;
    sleepType: SleepType;
    notes: string;
  }
): Promise<void> {
  const id = makeSafeId('slp');
  try {
    await setDoc(doc(db, 'users', uid, 'sleepLogs', id), {
      ownerId: uid,
      date: input.date,
      bedtime: clampStr(input.bedtime, 10),
      wakeTime: clampStr(input.wakeTime, 10),
      durationHours: clampNum(input.durationHours, 0.25, 24),
      quality: clampNum(Math.round(input.quality), 1, 5),
      sleepType: input.sleepType,
      notes: clampStr(input.notes, 600),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/sleepLogs/${id}`);
  }
}

export async function deleteSleepLog(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'sleepLogs', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/sleepLogs/${id}`);
  }
}

export async function createWellbeingCheckin(
  uid: string,
  input: {
    date: string;
    energyLevel: number;
    fatigueLevel: number;
    mood: WellbeingMood;
    caffeineCutoffOk: boolean;
    notes: string;
  }
): Promise<void> {
  const id = makeSafeId('wbc');
  try {
    await setDoc(doc(db, 'users', uid, 'wellbeingCheckins', id), {
      ownerId: uid,
      date: input.date,
      energyLevel: clampNum(Math.round(input.energyLevel), 1, 5),
      fatigueLevel: clampNum(Math.round(input.fatigueLevel), 1, 5),
      mood: input.mood,
      caffeineCutoffOk: Boolean(input.caffeineCutoffOk),
      notes: clampStr(input.notes, 600),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/wellbeingCheckins/${id}`);
  }
}

export async function deleteWellbeingCheckin(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'wellbeingCheckins', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/wellbeingCheckins/${id}`);
  }
}

export async function createExercisePlan(
  uid: string,
  input: {
    date: string;
    title: string;
    activityType: ExerciseActivityType;
    startTime: string;
    durationMinutes: number;
    intensity: ExerciseIntensity;
    shiftContext: string;
    notes: string;
  }
): Promise<string> {
  const id = makeSafeId('exr');
  try {
    await setDoc(doc(db, 'users', uid, 'exercisePlans', id), {
      ownerId: uid,
      date: clampStr(input.date, 10),
      title: clampStr(input.title, 100) || 'Movement session',
      activityType: input.activityType,
      startTime: clampStr(input.startTime, 5),
      durationMinutes: clampNum(Math.round(input.durationMinutes), 5, 360),
      intensity: input.intensity,
      shiftContext: clampStr(input.shiftContext, 60),
      completed: false,
      notes: clampStr(input.notes, 400),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/exercisePlans/${id}`);
  }
}

export async function toggleExercisePlanCompleted(
  uid: string,
  id: string,
  completed: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'exercisePlans', id), {
      completed: Boolean(completed),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/exercisePlans/${id}`);
  }
}

export async function deleteExercisePlan(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'exercisePlans', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/exercisePlans/${id}`);
  }
}

// ============================================================================
// SHARED TOGETHERNESS HUB (ACTIVE PARTNERSHIP COLLABORATIVE SUBCOLLECTIONS)
// ============================================================================

export async function addShoppingItem(
  pairId: string,
  addedByUid: string,
  addedByName: string,
  input: {
    name: string;
    quantity: string;
    category: GroceryCategory;
  }
): Promise<string> {
  const id = makeSafeId('shp');
  try {
    await setDoc(doc(db, 'partnerships', pairId, 'shoppingItems', id), {
      pairId,
      addedByUid,
      addedByName: clampStr(addedByName, 80) || 'Partner',
      name: clampStr(input.name, 100) || 'Item',
      quantity: clampStr(input.quantity, 30),
      category: input.category,
      checked: false,
      checkedByName: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `partnerships/${pairId}/shoppingItems/${id}`);
  }
}

export async function toggleShoppingItemChecked(
  pairId: string,
  itemId: string,
  checked: boolean,
  checkedByName: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'partnerships', pairId, 'shoppingItems', itemId), {
      checked: Boolean(checked),
      checkedByName: checked ? clampStr(checkedByName, 80) : '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `partnerships/${pairId}/shoppingItems/${itemId}`);
  }
}

export async function deleteShoppingItem(pairId: string, itemId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'partnerships', pairId, 'shoppingItems', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `partnerships/${pairId}/shoppingItems/${itemId}`);
  }
}

export async function clearCheckedShoppingItems(
  pairId: string,
  checkedIds: string[]
): Promise<void> {
  if (checkedIds.length === 0) return;
  try {
    const batch = writeBatch(db);
    checkedIds.slice(0, 200).forEach((id) => {
      batch.delete(doc(db, 'partnerships', pairId, 'shoppingItems', id));
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `partnerships/${pairId}/shoppingItems/clear`);
  }
}

export async function addCoupleIdea(
  pairId: string,
  addedByUid: string,
  addedByName: string,
  input: {
    title: string;
    category: CoupleIdeaCategory;
    durationBucket: CoupleIdeaDuration;
    notes: string;
  }
): Promise<string> {
  const id = makeSafeId('ida');
  try {
    await setDoc(doc(db, 'partnerships', pairId, 'coupleIdeas', id), {
      pairId,
      addedByUid,
      addedByName: clampStr(addedByName, 80) || 'Partner',
      title: clampStr(input.title, 120) || 'Date idea',
      category: input.category,
      durationBucket: input.durationBucket,
      notes: clampStr(input.notes, 300),
      done: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `partnerships/${pairId}/coupleIdeas/${id}`);
  }
}

export async function toggleCoupleIdeaDone(
  pairId: string,
  ideaId: string,
  done: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'partnerships', pairId, 'coupleIdeas', ideaId), {
      done: Boolean(done),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `partnerships/${pairId}/coupleIdeas/${ideaId}`);
  }
}

export async function deleteCoupleIdea(pairId: string, ideaId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'partnerships', pairId, 'coupleIdeas', ideaId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `partnerships/${pairId}/coupleIdeas/${ideaId}`);
  }
}

export async function addHouseholdNote(
  pairId: string,
  addedByUid: string,
  addedByName: string,
  input: {
    text: string;
    kind: HouseholdNoteKind;
    targetDate: string;
    pinned: boolean;
  }
): Promise<string> {
  const id = makeSafeId('hnt');
  try {
    await setDoc(doc(db, 'partnerships', pairId, 'householdNotes', id), {
      pairId,
      addedByUid,
      addedByName: clampStr(addedByName, 80) || 'Partner',
      text: clampStr(input.text, 240) || 'Note',
      kind: input.kind,
      targetDate: clampStr(input.targetDate, 10),
      done: false,
      pinned: Boolean(input.pinned),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `partnerships/${pairId}/householdNotes/${id}`);
  }
}

export async function updateHouseholdNote(
  pairId: string,
  noteId: string,
  patch: { done?: boolean; pinned?: boolean }
): Promise<void> {
  try {
    await updateDoc(doc(db, 'partnerships', pairId, 'householdNotes', noteId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `partnerships/${pairId}/householdNotes/${noteId}`);
  }
}

export async function deleteHouseholdNote(pairId: string, noteId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'partnerships', pairId, 'householdNotes', noteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `partnerships/${pairId}/householdNotes/${noteId}`);
  }
}

// ============================================================================
// MY MONEY (STRICTLY PRIVATE: PAY, OVERTIME, BILLS, EXPENSES, BUDGETS)
// ============================================================================

export async function createMoneyEntry(
  uid: string,
  input: {
    type: MoneyEntryType;
    title: string;
    category: string;
    amount: number;
    date: string;
    dueDate: string;
    isPaid: boolean;
    recurring: Recurrence;
    notes: string;
  }
): Promise<void> {
  const id = makeSafeId('mon');
  try {
    await setDoc(doc(db, 'users', uid, 'moneyEntries', id), {
      ownerId: uid,
      type: input.type,
      title: clampStr(input.title, 120) || 'Entry',
      category: clampStr(input.category, 50) || 'General',
      amount: clampNum(input.amount, 0, 10000000),
      date: input.date,
      dueDate: clampStr(input.dueDate, 10),
      isPaid: Boolean(input.isPaid),
      recurring: input.recurring,
      notes: clampStr(input.notes, 600),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/moneyEntries/${id}`);
  }
}

export async function toggleMoneyEntryPaid(
  uid: string,
  id: string,
  isPaid: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'moneyEntries', id), {
      isPaid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/moneyEntries/${id}`);
  }
}

export async function deleteMoneyEntry(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'moneyEntries', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/moneyEntries/${id}`);
  }
}

export async function createBudget(
  uid: string,
  category: string,
  monthlyLimit: number
): Promise<void> {
  const id = makeSafeId('bud');
  try {
    await setDoc(doc(db, 'users', uid, 'budgets', id), {
      ownerId: uid,
      category: clampStr(category, 50) || 'General',
      monthlyLimit: clampNum(monthlyLimit, 1, 10000000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/budgets/${id}`);
  }
}

export async function updateBudgetLimit(
  uid: string,
  id: string,
  monthlyLimit: number
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'budgets', id), {
      monthlyLimit: clampNum(monthlyLimit, 1, 10000000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/budgets/${id}`);
  }
}

export async function deleteBudget(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'budgets', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/budgets/${id}`);
  }
}

// --- V5 Pay Settings (strictly owner-only singleton) ---

export async function savePaySettings(
  uid: string,
  input: {
    payMode: PayMode;
    hourlyRate: number;
    annualSalary: number;
    isNetPayEntered: boolean;
    monthlyNetPay: number;
    overtimeMultiplier: number;
    nightPremiumRate: number;
    weekendPremiumRate: number;
    bankHolidayMultiplier: number;
    currency: CurrencyCode;
  }
): Promise<void> {
  try {
    await setDoc(doc(db, 'users', uid, 'paySettings', 'current'), {
      ownerId: uid,
      payMode: input.payMode,
      hourlyRate: clampNum(input.hourlyRate, 0, 10000),
      annualSalary: clampNum(input.annualSalary, 0, 10000000),
      isNetPayEntered: Boolean(input.isNetPayEntered),
      monthlyNetPay: clampNum(input.monthlyNetPay, 0, 1000000),
      overtimeMultiplier: clampNum(input.overtimeMultiplier, 1, 5),
      nightPremiumRate: clampNum(input.nightPremiumRate, 0, 500),
      weekendPremiumRate: clampNum(input.weekendPremiumRate, 0, 500),
      bankHolidayMultiplier: clampNum(input.bankHolidayMultiplier, 1, 5),
      currency: input.currency,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/paySettings/current`);
  }
}

// --- V5 Savings Goals (private by default) ---

export async function createSavingsGoal(
  uid: string,
  input: {
    title: string;
    targetAmount: number;
    currentAmount: number;
    monthlyContribution: number;
    targetDate: string;
    notes: string;
  }
): Promise<void> {
  const id = makeSafeId('sav');
  try {
    await setDoc(doc(db, 'users', uid, 'savingsGoals', id), {
      ownerId: uid,
      title: clampStr(input.title, 120) || 'Savings goal',
      targetAmount: clampNum(input.targetAmount, 1, 100000000),
      currentAmount: clampNum(input.currentAmount, 0, 100000000),
      monthlyContribution: clampNum(input.monthlyContribution, 0, 1000000),
      targetDate: clampStr(input.targetDate, 10),
      notes: clampStr(input.notes, 600),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/savingsGoals/${id}`);
  }
}

export async function updateSavingsGoalAmount(
  uid: string,
  goalId: string,
  currentAmount: number
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'savingsGoals', goalId), {
      currentAmount: clampNum(currentAmount, 0, 100000000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/savingsGoals/${goalId}`);
  }
}

export async function deleteSavingsGoal(uid: string, goalId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'savingsGoals', goalId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/savingsGoals/${goalId}`);
  }
}

// --- V5 Opt-In Shared Bills & Shared Savings Goals (Active Partnership Only) ---

export async function createSharedBill(
  pairId: string,
  uid: string,
  addedByName: string,
  input: {
    title: string;
    category: string;
    amount: number;
    dueDate: string;
    recurring: Recurrence;
    splitMode: BillSplitMode;
    isPaid?: boolean;
    notes: string;
  }
): Promise<void> {
  const id = makeSafeId('sbill');
  try {
    await setDoc(doc(db, 'partnerships', pairId, 'sharedBills', id), {
      pairId,
      addedByUid: uid,
      addedByName: clampStr(addedByName, 80) || 'Partner',
      title: clampStr(input.title, 120) || 'Shared bill',
      category: clampStr(input.category, 50) || 'Household',
      amount: clampNum(input.amount, 0, 10000000),
      dueDate: clampStr(input.dueDate, 10),
      recurring: input.recurring,
      splitMode: input.splitMode,
      isPaid: Boolean(input.isPaid),
      notes: clampStr(input.notes, 400),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `partnerships/${pairId}/sharedBills/${id}`);
  }
}

export async function toggleSharedBillPaid(
  pairId: string,
  billId: string,
  isPaid: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'partnerships', pairId, 'sharedBills', billId), {
      isPaid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `partnerships/${pairId}/sharedBills/${billId}`);
  }
}

export async function deleteSharedBill(pairId: string, billId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'partnerships', pairId, 'sharedBills', billId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `partnerships/${pairId}/sharedBills/${billId}`);
  }
}

export async function shareBillWithPartner(
  uid: string,
  pairId: string,
  addedByName: string,
  bill: MoneyEntry,
  splitMode: BillSplitMode = '50_50'
): Promise<void> {
  const newId = makeSafeId('sbill');
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'users', uid, 'moneyEntries', bill.id));
    batch.set(doc(db, 'partnerships', pairId, 'sharedBills', newId), {
      pairId,
      addedByUid: uid,
      addedByName: clampStr(addedByName, 80) || 'Partner',
      title: clampStr(bill.title, 120) || 'Shared bill',
      category: clampStr(bill.category, 50) || 'Household',
      amount: clampNum(bill.amount, 0, 10000000),
      dueDate: clampStr(bill.dueDate, 10),
      recurring: bill.recurring,
      splitMode,
      isPaid: Boolean(bill.isPaid),
      notes: clampStr(bill.notes, 400),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `partnerships/${pairId}/sharedBills/${newId}`);
  }
}

export async function unshareBillToPrivate(
  uid: string,
  pairId: string,
  sharedBill: SharedBill,
  fallbackDateIso: string
): Promise<void> {
  const newId = makeSafeId('mon');
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'partnerships', pairId, 'sharedBills', sharedBill.id));
    batch.set(doc(db, 'users', uid, 'moneyEntries', newId), {
      ownerId: uid,
      type: 'bill',
      title: clampStr(sharedBill.title, 120) || 'Bill',
      category: clampStr(sharedBill.category, 50) || 'Household',
      amount: clampNum(sharedBill.amount, 0, 10000000),
      date: sharedBill.dueDate || fallbackDateIso,
      dueDate: clampStr(sharedBill.dueDate, 10),
      isPaid: Boolean(sharedBill.isPaid),
      recurring: sharedBill.recurring,
      notes: clampStr(sharedBill.notes, 600),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/moneyEntries/${newId}`);
  }
}

export async function createSharedSavingsGoal(
  pairId: string,
  uid: string,
  addedByName: string,
  input: {
    title: string;
    targetAmount: number;
    currentAmount: number;
    monthlyContribution: number;
    targetDate: string;
    notes: string;
  }
): Promise<void> {
  const id = makeSafeId('ssav');
  try {
    await setDoc(doc(db, 'partnerships', pairId, 'sharedSavingsGoals', id), {
      pairId,
      addedByUid: uid,
      addedByName: clampStr(addedByName, 80) || 'Partner',
      title: clampStr(input.title, 120) || 'Shared savings goal',
      targetAmount: clampNum(input.targetAmount, 1, 100000000),
      currentAmount: clampNum(input.currentAmount, 0, 100000000),
      monthlyContribution: clampNum(input.monthlyContribution, 0, 1000000),
      targetDate: clampStr(input.targetDate, 10),
      notes: clampStr(input.notes, 400),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `partnerships/${pairId}/sharedSavingsGoals/${id}`
    );
  }
}

export async function updateSharedSavingsGoalAmount(
  pairId: string,
  goalId: string,
  currentAmount: number
): Promise<void> {
  try {
    await updateDoc(doc(db, 'partnerships', pairId, 'sharedSavingsGoals', goalId), {
      currentAmount: clampNum(currentAmount, 0, 100000000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `partnerships/${pairId}/sharedSavingsGoals/${goalId}`
    );
  }
}

export async function deleteSharedSavingsGoal(pairId: string, goalId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'partnerships', pairId, 'sharedSavingsGoals', goalId));
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `partnerships/${pairId}/sharedSavingsGoals/${goalId}`
    );
  }
}

export async function shareSavingsGoalWithPartner(
  uid: string,
  pairId: string,
  addedByName: string,
  goal: SavingsGoal
): Promise<void> {
  const newId = makeSafeId('ssav');
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'users', uid, 'savingsGoals', goal.id));
    batch.set(doc(db, 'partnerships', pairId, 'sharedSavingsGoals', newId), {
      pairId,
      addedByUid: uid,
      addedByName: clampStr(addedByName, 80) || 'Partner',
      title: clampStr(goal.title, 120) || 'Shared savings goal',
      targetAmount: clampNum(goal.targetAmount, 1, 100000000),
      currentAmount: clampNum(goal.currentAmount, 0, 100000000),
      monthlyContribution: clampNum(goal.monthlyContribution, 0, 1000000),
      targetDate: clampStr(goal.targetDate, 10),
      notes: clampStr(goal.notes, 400),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `partnerships/${pairId}/sharedSavingsGoals/${newId}`
    );
  }
}

export async function unshareSavingsGoalToPrivate(
  uid: string,
  pairId: string,
  sharedGoal: SharedSavingsGoal
): Promise<void> {
  const newId = makeSafeId('sav');
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'partnerships', pairId, 'sharedSavingsGoals', sharedGoal.id));
    batch.set(doc(db, 'users', uid, 'savingsGoals', newId), {
      ownerId: uid,
      title: clampStr(sharedGoal.title, 120) || 'Savings goal',
      targetAmount: clampNum(sharedGoal.targetAmount, 1, 100000000),
      currentAmount: clampNum(sharedGoal.currentAmount, 0, 100000000),
      monthlyContribution: clampNum(sharedGoal.monthlyContribution, 0, 1000000),
      targetDate: clampStr(sharedGoal.targetDate, 10),
      notes: clampStr(sharedGoal.notes, 600),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/savingsGoals/${newId}`);
  }
}

// --- V5 Private Shopping Lists (private by default, opt-in per-item share) ---

export async function createPrivateShoppingItem(
  uid: string,
  input: {
    listName: string;
    name: string;
    quantity: string;
    category: GroceryCategory;
  }
): Promise<void> {
  const id = makeSafeId('pshp');
  try {
    await setDoc(doc(db, 'users', uid, 'privateShoppingItems', id), {
      ownerId: uid,
      listName: clampStr(input.listName, 50) || 'Groceries',
      name: clampStr(input.name, 100) || 'Item',
      quantity: clampStr(input.quantity, 30),
      category: input.category,
      checked: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/privateShoppingItems/${id}`);
  }
}

export async function togglePrivateShoppingItem(
  uid: string,
  itemId: string,
  checked: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'privateShoppingItems', itemId), {
      checked,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `users/${uid}/privateShoppingItems/${itemId}`
    );
  }
}

export async function deletePrivateShoppingItem(uid: string, itemId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'privateShoppingItems', itemId));
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `users/${uid}/privateShoppingItems/${itemId}`
    );
  }
}

export async function clearCheckedPrivateShoppingItems(
  uid: string,
  itemIds: string[]
): Promise<void> {
  if (itemIds.length === 0) return;
  try {
    const batch = writeBatch(db);
    itemIds.slice(0, 400).forEach((id) => {
      batch.delete(doc(db, 'users', uid, 'privateShoppingItems', id));
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `users/${uid}/privateShoppingItems/clearChecked`
    );
  }
}

export async function shareShoppingItemWithPartner(
  uid: string,
  pairId: string,
  addedByName: string,
  item: PrivateShoppingItem
): Promise<void> {
  const newId = makeSafeId('shop');
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'users', uid, 'privateShoppingItems', item.id));
    batch.set(doc(db, 'partnerships', pairId, 'shoppingItems', newId), {
      pairId,
      addedByUid: uid,
      addedByName: clampStr(addedByName, 80) || 'Partner',
      name: clampStr(item.name, 100) || 'Item',
      quantity: clampStr(item.quantity, 30),
      category: item.category,
      checked: false,
      checkedByName: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `partnerships/${pairId}/shoppingItems/${newId}`
    );
  }
}

export async function unshareShoppingItemToPrivate(
  uid: string,
  pairId: string,
  sharedItem: ShoppingItem,
  listName = 'Groceries'
): Promise<void> {
  const newId = makeSafeId('pshp');
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'partnerships', pairId, 'shoppingItems', sharedItem.id));
    batch.set(doc(db, 'users', uid, 'privateShoppingItems', newId), {
      ownerId: uid,
      listName: clampStr(listName, 50) || 'Groceries',
      name: clampStr(sharedItem.name, 100) || 'Item',
      quantity: clampStr(sharedItem.quantity, 30),
      category: sharedItem.category,
      checked: Boolean(sharedItem.checked),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/privateShoppingItems/${newId}`);
  }
}

// --- V5 Personal Projects (strictly private, owner-only) ---

export async function createLifeProject(
  uid: string,
  input: {
    title: string;
    status: ProjectStatus;
    targetDate: string;
    notes: string;
    checklist: string[];
  }
): Promise<void> {
  const id = makeSafeId('prj');
  const sanitizedChecklist = input.checklist
    .map((raw) => clampStr(raw, 140))
    .filter((raw) => raw.length >= 3)
    .slice(0, 25);
  try {
    await setDoc(doc(db, 'users', uid, 'projects', id), {
      ownerId: uid,
      title: clampStr(input.title, 120) || 'Project',
      status: input.status,
      targetDate: clampStr(input.targetDate, 10),
      notes: clampStr(input.notes, 800),
      checklist: sanitizedChecklist,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/projects/${id}`);
  }
}

export async function updateLifeProjectStatus(
  uid: string,
  projectId: string,
  status: ProjectStatus
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'projects', projectId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/projects/${projectId}`);
  }
}

export async function updateLifeProjectChecklist(
  uid: string,
  projectId: string,
  checklist: string[]
): Promise<void> {
  const sanitized = checklist
    .map((raw) => clampStr(raw, 140))
    .filter((raw) => raw.length >= 3)
    .slice(0, 25);
  try {
    await updateDoc(doc(db, 'users', uid, 'projects', projectId), {
      checklist: sanitized,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/projects/${projectId}`);
  }
}

export async function deleteLifeProject(uid: string, projectId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'projects', projectId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/projects/${projectId}`);
  }
}

// ============================================================================
// MY LIFE (STRICTLY PRIVATE: TASKS, HABITS, GOALS, NOTES)
// ============================================================================

export async function createLifeTask(
  uid: string,
  input: { title: string; priority: TaskPriority; dueDate: string; notes: string }
): Promise<void> {
  const id = makeSafeId('tsk');
  try {
    await setDoc(doc(db, 'users', uid, 'lifeTasks', id), {
      ownerId: uid,
      title: clampStr(input.title, 140) || 'Task',
      priority: input.priority,
      dueDate: clampStr(input.dueDate, 10),
      completed: false,
      notes: clampStr(input.notes, 600),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/lifeTasks/${id}`);
  }
}

export async function toggleLifeTask(uid: string, id: string, completed: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'lifeTasks', id), {
      completed,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/lifeTasks/${id}`);
  }
}

export async function deleteLifeTask(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'lifeTasks', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/lifeTasks/${id}`);
  }
}

export async function createHabit(
  uid: string,
  title: string,
  targetPerWeek: number
): Promise<void> {
  const id = makeSafeId('hab');
  try {
    await setDoc(doc(db, 'users', uid, 'habits', id), {
      ownerId: uid,
      title: clampStr(title, 100) || 'Habit',
      targetPerWeek: clampNum(Math.round(targetPerWeek), 1, 7),
      completedDates: [],
      streakCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/habits/${id}`);
  }
}

export async function toggleHabitForDate(
  uid: string,
  habit: Habit,
  dateStr: string,
  referenceTodayIso?: string
): Promise<void> {
  const exists = habit.completedDates.includes(dateStr);
  const nextDates = exists
    ? habit.completedDates.filter((d) => d !== dateStr)
    : [dateStr, ...habit.completedDates].sort().reverse().slice(0, 60);
  const streakCount = calculateHabitStreak(nextDates, referenceTodayIso);

  try {
    await updateDoc(doc(db, 'users', uid, 'habits', habit.id), {
      completedDates: nextDates,
      streakCount,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/habits/${habit.id}`);
  }
}

export async function deleteHabit(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'habits', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/habits/${id}`);
  }
}

export async function createGoal(
  uid: string,
  input: {
    title: string;
    category: string;
    targetValue: number;
    currentValue: number;
    unit: string;
    targetDate: string;
    notes: string;
  }
): Promise<void> {
  const id = makeSafeId('gol');
  try {
    await setDoc(doc(db, 'users', uid, 'goals', id), {
      ownerId: uid,
      title: clampStr(input.title, 120) || 'Goal',
      category: clampStr(input.category, 50) || 'Personal',
      targetValue: clampNum(input.targetValue, 1, 100000000),
      currentValue: clampNum(input.currentValue, 0, 100000000),
      unit: clampStr(input.unit, 30) || 'units',
      targetDate: clampStr(input.targetDate, 10),
      notes: clampStr(input.notes, 600),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/goals/${id}`);
  }
}

export async function updateGoalProgress(
  uid: string,
  id: string,
  currentValue: number
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'goals', id), {
      currentValue: clampNum(currentValue, 0, 100000000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/goals/${id}`);
  }
}

export async function deleteGoal(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'goals', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/goals/${id}`);
  }
}

export async function createPrivateNote(
  uid: string,
  title: string,
  body: string
): Promise<void> {
  const id = makeSafeId('not');
  try {
    await setDoc(doc(db, 'users', uid, 'notes', id), {
      ownerId: uid,
      title: clampStr(title, 120) || 'Untitled Note',
      body: clampStr(body, 4000),
      pinned: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/notes/${id}`);
  }
}

export async function togglePinNote(uid: string, id: string, pinned: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'notes', id), {
      pinned,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/notes/${id}`);
  }
}

export async function deletePrivateNote(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'notes', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/notes/${id}`);
  }
}

// ============================================================================
// PARTNER INVITATIONS (24H ONE-TIME CODE, TWO-STEP MUTUAL CONSENT) & UNLINK
// ============================================================================

export async function createPartnerInvite(
  uid: string,
  displayName: string
): Promise<string> {
  const inviteCode = generateInviteCode();
  // One-time code expires strictly after 24 hours
  const expiresAt = Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000);
  try {
    await setDoc(doc(db, 'partnerInvites', inviteCode), {
      inviteCode,
      inviterUid: uid,
      inviterDisplayName: clampStr(displayName, 80) || 'ShiftLife Member',
      status: 'pending',
      acceptedByUid: '',
      acceptedByDisplayName: '',
      createdAt: serverTimestamp(),
      expiresAt,
      updatedAt: serverTimestamp(),
    });
    return inviteCode;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `partnerInvites/${inviteCode}`);
  }
}

export async function lookupPartnerInvite(rawCode: string): Promise<PartnerInvite | null> {
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9-]{8,32}$/.test(code)) return null;
  try {
    const snap = await getDoc(doc(db, 'partnerInvites', code));
    if (!snap.exists()) return null;
    return snap.data() as PartnerInvite;
  } catch (error) {
    // Tightened security rules deny reads on expired, revoked, or already-accepted invites
    // to prevent metadata disclosure to unrelated users. Return null without leaking existence.
    const fbCode = (error as { code?: string })?.code;
    if (fbCode === 'permission-denied') {
      return null;
    }
    handleFirestoreError(error, OperationType.GET, `partnerInvites/${code}`);
  }
}

export async function revokePartnerInvite(inviteCode: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'partnerInvites', inviteCode), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `partnerInvites/${inviteCode}`);
  }
}

/**
 * Step 1 (Partner): Enters the 24-hour code and accepts.
 * Sets status to `awaiting_confirmation` — NO partnership or schedule access exists yet
 * until the inviter explicitly confirms.
 */
export async function acceptPartnerInviteForConfirmation(
  acceptorUid: string,
  acceptorDisplayName: string,
  invite: PartnerInvite
): Promise<void> {
  if (invite.inviterUid === acceptorUid) {
    throw new Error('You cannot link with your own invitation code.');
  }
  const cleanName = clampStr(acceptorDisplayName, 80) || 'Partner';
  try {
    await updateDoc(doc(db, 'partnerInvites', invite.inviteCode), {
      status: 'awaiting_confirmation',
      acceptedByUid: acceptorUid,
      acceptedByDisplayName: cleanName,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `partnerInvites/${invite.inviteCode}`);
  }
}

/**
 * Step 2 (Inviter): Confirms the partner who accepted the code.
 * Atomically marks the invite `confirmed` and creates `partnerships/{pairId}`.
 */
export async function confirmPartnerInviteAtomically(
  inviterUid: string,
  invite: PartnerInvite
): Promise<string> {
  if (invite.inviterUid !== inviterUid) {
    throw new Error('Only the person who created this invite can confirm it.');
  }
  if (!invite.acceptedByUid || invite.acceptedByUid === inviterUid) {
    throw new Error('Your partner needs to accept the code first.');
  }
  const pid = makePairId(invite.inviterUid, invite.acceptedByUid);
  const inviterIsA = invite.inviterUid < invite.acceptedByUid;
  const userA = inviterIsA ? invite.inviterUid : invite.acceptedByUid;
  const userB = inviterIsA ? invite.acceptedByUid : invite.inviterUid;
  const userADisplayName = inviterIsA
    ? clampStr(invite.inviterDisplayName, 80)
    : clampStr(invite.acceptedByDisplayName, 80) || 'Partner';
  const userBDisplayName = inviterIsA
    ? clampStr(invite.acceptedByDisplayName, 80) || 'Partner'
    : clampStr(invite.inviterDisplayName, 80);

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'partnerInvites', invite.inviteCode), {
      status: 'confirmed',
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'partnerships', pid), {
      pairId: pid,
      userA,
      userB,
      members: [userA, userB],
      userADisplayName,
      userBDisplayName,
      inviteCode: invite.inviteCode,
      status: 'active',
      linkedAt: serverTimestamp(),
    });
    await batch.commit();
    return pid;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `partnerships/${pid}`);
  }
}

const SHARED_DELETE_PARTNERSHIP_SUBS = [
  'shoppingItems',
  'coupleIdeas',
  'householdNotes',
] as const;

const CREATOR_ONLY_DELETE_PARTNERSHIP_SUBS = [
  'sharedBills',
  'sharedSavingsGoals',
] as const;

async function teardownPartnershipWithSharedCleanup(
  pairId: string,
  actorUid: string
): Promise<void> {
  // 1. Delete shared hub items where either active partner may delete
  for (const sub of SHARED_DELETE_PARTNERSHIP_SUBS) {
    try {
      await deleteQueryInChunks(() =>
        query(collection(db, 'partnerships', pairId, sub), where('pairId', '==', pairId), limit(400))
      );
    } catch {
      // Proceed unconditionally to revoke partnership access
    }
  }

  // 2. Delete actor's own sharedBills & sharedSavingsGoals in paginated chunks
  if (actorUid) {
    for (const sub of CREATOR_ONLY_DELETE_PARTNERSHIP_SUBS) {
      try {
        await deleteQueryInChunks(
          (cursor) =>
            cursor
              ? query(
                  collection(db, 'partnerships', pairId, sub),
                  where('pairId', '==', pairId),
                  startAfter(cursor),
                  limit(400)
                )
              : query(
                  collection(db, 'partnerships', pairId, sub),
                  where('pairId', '==', pairId),
                  limit(400)
                ),
          (data) => data.addedByUid === actorUid
        );
      } catch {
        // Continue to atomic teardown
      }
    }
  }

  // 3. Collect remaining partner-created sharedBills & sharedSavingsGoals and delete them
  // atomically in the SAME writeBatch as partnerships/{pairId} so no stale docs survive re-link.
  const remainingRefs: Array<ReturnType<typeof doc>> = [];
  const MAX_ATOMIC_PARTNER_DOCS = 490;
  for (const sub of CREATOR_ONLY_DELETE_PARTNERSHIP_SUBS) {
    if (remainingRefs.length >= MAX_ATOMIC_PARTNER_DOCS) break;
    try {
      const cap = MAX_ATOMIC_PARTNER_DOCS - remainingRefs.length;
      const snap = await getDocs(
        query(
          collection(db, 'partnerships', pairId, sub),
          where('pairId', '==', pairId),
          limit(cap)
        )
      );
      for (const d of snap.docs) {
        remainingRefs.push(d.ref);
      }
    } catch {
      // Fall back to direct partnership deletion below
    }
  }

  const partnershipRef = doc(db, 'partnerships', pairId);
  if (remainingRefs.length > 0) {
    try {
      const batch = writeBatch(db);
      for (const ref of remainingRefs) {
        batch.delete(ref);
      }
      batch.delete(partnershipRef);
      await batch.commit();
      return;
    } catch (batchErr: unknown) {
      const code = (batchErr as { code?: string })?.code;
      if (code === 'not-found') return;
      // Fall through to standalone partnership delete so access revocation NEVER fails
    }
  }

  try {
    await deleteDoc(partnershipRef);
  } catch (delErr: unknown) {
    const code = (delErr as { code?: string })?.code;
    if (code !== 'not-found') {
      throw delErr;
    }
  }
}

export async function unlinkPartnershipImmediately(
  pairId: string,
  currentUid?: string
): Promise<void> {
  try {
    const actorUid = currentUid || auth.currentUser?.uid || '';
    await teardownPartnershipWithSharedCleanup(pairId, actorUid);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `partnerships/${pairId}`);
  }
}

// ============================================================================
// V1 SHIFT TYPES, REPEATING ROTA CONFIG & SINGLE-DAY OVERRIDES
// ============================================================================

export interface ShiftTypeFormInput {
  id?: string;
  name: string;
  code: string;
  isOff: boolean;
  startTime: string;
  endTime: string;
  unpaidBreakMinutes: number;
  color: ShiftColor;
}

export async function saveShiftType(uid: string, input: ShiftTypeFormInput): Promise<string> {
  const isUpdate = Boolean(input.id);
  const typeId = input.id || makeSafeId('st');
  const ref = doc(db, 'users', uid, 'shiftTypes', typeId);
  const cleanName = clampStr(input.name, 40) || (input.isOff ? 'Off' : 'Shift');
  const cleanCode =
    clampStr(input.code.toUpperCase(), 6) ||
    cleanName.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase() ||
    'SHF';
  const startTime = input.isOff ? '' : clampStr(input.startTime, 5);
  const endTime = input.isOff ? '' : clampStr(input.endTime, 5);
  const unpaidBreakMinutes = input.isOff ? 0 : clampNum(Math.round(input.unpaidBreakMinutes), 0, 240);

  try {
    if (isUpdate) {
      await updateDoc(ref, {
        name: cleanName,
        code: cleanCode,
        isOff: Boolean(input.isOff),
        startTime,
        endTime,
        unpaidBreakMinutes,
        color: input.color,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        name: cleanName,
        code: cleanCode,
        isOff: Boolean(input.isOff),
        startTime,
        endTime,
        unpaidBreakMinutes,
        color: input.color,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return typeId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/shiftTypes/${typeId}`);
  }
}

export async function deleteShiftType(uid: string, typeId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'shiftTypes', typeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/shiftTypes/${typeId}`);
  }
}

export async function saveRotaConfig(
  uid: string,
  input: {
    patternName: string;
    cycleStartDate: string;
    cycleDays: string[];
    timeZone: string;
  }
): Promise<void> {
  const ref = doc(db, 'users', uid, 'rotaConfig', 'active');
  const cleanDays = input.cycleDays.filter((id) => /^[a-zA-Z0-9_-]{1,128}$/.test(id)).slice(0, 84);
  if (cleanDays.length === 0) {
    throw new Error('Repeating pattern must include at least 1 day.');
  }
  const payload = {
    patternName: clampStr(input.patternName, 80) || 'My Shift Pattern',
    cycleStartDate: clampStr(input.cycleStartDate, 10),
    cycleDays: cleanDays,
    timeZone: clampStr(input.timeZone, 60) || DEFAULT_TIME_ZONE,
    updatedAt: serverTimestamp(),
  };

  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...payload,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/rotaConfig/active`);
  }
}

export async function deleteRotaConfig(uid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'rotaConfig', 'active'));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/rotaConfig/active`);
  }
}

export interface EditablePatternShiftTypeInput {
  id: string;
  isExisting: boolean;
  name: string;
  code: string;
  isOff: boolean;
  startTime: string;
  endTime: string;
  unpaidBreakMinutes: number;
  color: ShiftColor;
}

/**
 * Atomically saves a user's customised shift types and repeating pattern config.
 * Never touches or deletes existing manualShifts.
 */
export async function savePatternWithShiftTypes(
  uid: string,
  input: {
    patternName: string;
    cycleStartDate: string;
    timeZone: string;
    shiftTypes: EditablePatternShiftTypeInput[];
    cycleDays: string[];
  }
): Promise<void> {
  const usedIds = new Set(input.cycleDays);
  const relevantTypes = input.shiftTypes.filter((st) => usedIds.has(st.id));

  if (relevantTypes.length === 0 || input.cycleDays.length === 0) {
    throw new Error('Add at least one day to your repeating pattern before saving.');
  }

  try {
    const batch = writeBatch(db);
    const resolvedIdMap = new Map<string, string>();

    for (const st of relevantTypes) {
      const cleanName = clampStr(st.name, 40) || (st.isOff ? 'Off' : 'Shift');
      const cleanCode =
        clampStr(st.code.toUpperCase(), 6) ||
        cleanName.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase() ||
        'SHF';
      const startTime = st.isOff ? '' : clampStr(st.startTime, 5);
      const endTime = st.isOff ? '' : clampStr(st.endTime, 5);
      const unpaidBreakMinutes = st.isOff
        ? 0
        : clampNum(Math.round(st.unpaidBreakMinutes), 0, 240);

      const finalId = st.isExisting ? st.id : makeSafeId('st');
      resolvedIdMap.set(st.id, finalId);
      const stRef = doc(db, 'users', uid, 'shiftTypes', finalId);

      if (st.isExisting) {
        batch.update(stRef, {
          name: cleanName,
          code: cleanCode,
          isOff: Boolean(st.isOff),
          startTime,
          endTime,
          unpaidBreakMinutes,
          color: st.color,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(stRef, {
          ownerId: uid,
          name: cleanName,
          code: cleanCode,
          isOff: Boolean(st.isOff),
          startTime,
          endTime,
          unpaidBreakMinutes,
          color: st.color,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const finalCycleDays = input.cycleDays
      .map((draftId) => resolvedIdMap.get(draftId) ?? draftId)
      .filter((id) => /^[a-zA-Z0-9_-]{1,128}$/.test(id))
      .slice(0, 84);

    if (finalCycleDays.length === 0) {
      throw new Error('Repeating pattern must include at least 1 valid shift day.');
    }

    const rotaRef = doc(db, 'users', uid, 'rotaConfig', 'active');
    const existingRota = await getDoc(rotaRef);
    const rotaPayload = {
      patternName: clampStr(input.patternName, 80) || 'My Shift Pattern',
      cycleStartDate: clampStr(input.cycleStartDate, 10),
      cycleDays: finalCycleDays,
      timeZone: clampStr(input.timeZone, 60) || DEFAULT_TIME_ZONE,
      updatedAt: serverTimestamp(),
    };

    if (existingRota.exists()) {
      batch.update(rotaRef, rotaPayload);
    } else {
      batch.set(rotaRef, {
        ownerId: uid,
        ...rotaPayload,
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/rotaConfig/active`);
  }
}

// ============================================================================
// V3 MULTIPLE DATED ROTA PATTERNS, ANNUAL LEAVE ALLOWANCE & OVERTIME LOGS
// ============================================================================

export async function saveDatedRotaPatternWithShiftTypes(
  uid: string,
  input: {
    patternId?: string;
    patternName: string;
    effectiveFrom: string;
    effectiveTo: string;
    cycleStartDate: string;
    timeZone: string;
    shiftTypes: EditablePatternShiftTypeInput[];
    cycleDays: string[];
    autoClosePrevious?: { patternId: string; effectiveTo: string } | null;
    syncLegacyActiveConfig?: boolean;
  }
): Promise<string> {
  const usedIds = new Set(input.cycleDays);
  const relevantTypes = input.shiftTypes.filter((st) => usedIds.has(st.id));

  if (relevantTypes.length === 0 || input.cycleDays.length === 0) {
    throw new Error('Add at least one day to your repeating pattern before saving.');
  }

  const effectiveFrom = clampStr(input.effectiveFrom, 10);
  const effectiveTo = clampStr(input.effectiveTo, 10);
  if (effectiveTo && effectiveTo < effectiveFrom) {
    throw new Error('End date must be on or after the start date.');
  }

  const patternId = input.patternId || makeSafeId('pat');
  const isUpdate = Boolean(input.patternId);

  try {
    const batch = writeBatch(db);
    const resolvedIdMap = new Map<string, string>();

    for (const st of relevantTypes) {
      const cleanName = clampStr(st.name, 40) || (st.isOff ? 'Off' : 'Shift');
      const cleanCode =
        clampStr(st.code.toUpperCase(), 6) ||
        cleanName.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase() ||
        'SHF';
      const startTime = st.isOff ? '' : clampStr(st.startTime, 5);
      const endTime = st.isOff ? '' : clampStr(st.endTime, 5);
      const unpaidBreakMinutes = st.isOff
        ? 0
        : clampNum(Math.round(st.unpaidBreakMinutes), 0, 240);

      const finalId = st.isExisting ? st.id : makeSafeId('st');
      resolvedIdMap.set(st.id, finalId);
      const stRef = doc(db, 'users', uid, 'shiftTypes', finalId);

      if (st.isExisting) {
        batch.update(stRef, {
          name: cleanName,
          code: cleanCode,
          isOff: Boolean(st.isOff),
          startTime,
          endTime,
          unpaidBreakMinutes,
          color: st.color,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(stRef, {
          ownerId: uid,
          name: cleanName,
          code: cleanCode,
          isOff: Boolean(st.isOff),
          startTime,
          endTime,
          unpaidBreakMinutes,
          color: st.color,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const finalCycleDays = input.cycleDays
      .map((draftId) => resolvedIdMap.get(draftId) ?? draftId)
      .filter((id) => /^[a-zA-Z0-9_-]{1,128}$/.test(id))
      .slice(0, 84);

    if (finalCycleDays.length === 0) {
      throw new Error('Repeating pattern must include at least 1 valid shift day.');
    }

    const cleanName = clampStr(input.patternName, 80) || 'My shift pattern';
    const cleanCycleStart = clampStr(input.cycleStartDate || effectiveFrom, 10);
    const cleanTz = clampStr(input.timeZone, 60) || DEFAULT_TIME_ZONE;

    const patternRef = doc(db, 'users', uid, 'rotaPatterns', patternId);
    const patternFields = {
      patternName: cleanName,
      effectiveFrom,
      effectiveTo,
      cycleStartDate: cleanCycleStart,
      cycleDays: finalCycleDays,
      timeZone: cleanTz,
      updatedAt: serverTimestamp(),
    };

    if (isUpdate) {
      batch.update(patternRef, patternFields);
    } else {
      batch.set(patternRef, {
        ownerId: uid,
        ...patternFields,
        createdAt: serverTimestamp(),
      });
    }

    if (
      input.autoClosePrevious &&
      input.autoClosePrevious.patternId &&
      input.autoClosePrevious.patternId !== patternId &&
      input.autoClosePrevious.effectiveTo
    ) {
      batch.update(doc(db, 'users', uid, 'rotaPatterns', input.autoClosePrevious.patternId), {
        effectiveTo: clampStr(input.autoClosePrevious.effectiveTo, 10),
        updatedAt: serverTimestamp(),
      });
    }

    if (input.syncLegacyActiveConfig !== false) {
      const rotaRef = doc(db, 'users', uid, 'rotaConfig', 'active');
      const existingRota = await getDoc(rotaRef);
      const rotaPayload = {
        patternName: cleanName,
        cycleStartDate: cleanCycleStart,
        cycleDays: finalCycleDays,
        timeZone: cleanTz,
        updatedAt: serverTimestamp(),
      };
      if (existingRota.exists()) {
        batch.update(rotaRef, rotaPayload);
      } else {
        batch.set(rotaRef, {
          ownerId: uid,
          ...rotaPayload,
        });
      }
    }

    await batch.commit();
    return patternId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/rotaPatterns/${patternId}`);
  }
}

export async function deleteRotaPattern(uid: string, patternId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'rotaPatterns', patternId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/rotaPatterns/${patternId}`);
  }
}

export async function saveLeaveAllowance(
  uid: string,
  input: {
    unit: LeaveAllowanceUnit;
    annualAllowance: number;
    carriedOver: number;
    leaveYearStartMonth: number;
    leaveYearStartDay: number;
  }
): Promise<void> {
  const ref = doc(db, 'users', uid, 'leaveAllowance', 'current');
  const payload = {
    unit: input.unit,
    annualAllowance: clampNum(Number(input.annualAllowance) || 0, 0, 3000),
    carriedOver: clampNum(Number(input.carriedOver) || 0, -500, 1000),
    leaveYearStartMonth: clampNum(Math.round(input.leaveYearStartMonth), 1, 12),
    leaveYearStartDay: clampNum(Math.round(input.leaveYearStartDay), 1, 28),
    updatedAt: serverTimestamp(),
  };

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...payload,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/leaveAllowance/current`);
  }
}

export interface OvertimeLogFormInput {
  id?: string;
  date: string;
  label: string;
  startTime: string;
  endTime: string;
  minutes: number;
  multiplier: number;
  compensation: OvertimeCompensation;
  note: string;
}

export async function saveOvertimeLog(uid: string, input: OvertimeLogFormInput): Promise<string> {
  const isUpdate = Boolean(input.id);
  const logId = input.id || makeSafeId('ot');
  const ref = doc(db, 'users', uid, 'overtimeLogs', logId);
  const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  const fields = {
    date: clampStr(input.date, 10),
    label: clampStr(input.label, 60) || 'Overtime',
    startTime: timeRe.test(input.startTime) ? input.startTime : '',
    endTime: timeRe.test(input.endTime) ? input.endTime : '',
    minutes: clampNum(Math.round(input.minutes), 1, 1440),
    multiplier: clampNum(Number(input.multiplier) || 1.5, 1, 5),
    compensation: input.compensation,
    note: clampStr(input.note, 400),
    updatedAt: serverTimestamp(),
  };

  try {
    if (isUpdate) {
      await updateDoc(ref, fields);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...fields,
        createdAt: serverTimestamp(),
      });
    }
    return logId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/overtimeLogs/${logId}`);
  }
}

export async function deleteOvertimeLog(uid: string, logId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'overtimeLogs', logId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/overtimeLogs/${logId}`);
  }
}

/**
 * Atomically books annual leave overrides across one or more dates without breaking
 * the underlying repeating pattern.
 */
export async function saveAnnualLeaveBatch(
  uid: string,
  dates: string[],
  note: string
): Promise<number> {
  const uniqueDates = Array.from(new Set(dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))));
  if (uniqueDates.length === 0) return 0;

  try {
    const chunkSize = 200;
    for (let i = 0; i < uniqueDates.length; i += chunkSize) {
      const slice = uniqueDates.slice(i, i + chunkSize);
      const existingSnaps = await Promise.all(
        slice.map((d) => getDoc(doc(db, 'users', uid, 'dayOverrides', d)))
      );
      const batch = writeBatch(db);
      slice.forEach((dateKey, idx) => {
        const ref = doc(db, 'users', uid, 'dayOverrides', dateKey);
        const payload = {
          overrideType: 'annual_leave' as DayOverrideType,
          shiftTypeId: '',
          customLabel: 'Annual Leave',
          startTime: '',
          endTime: '',
          unpaidBreakMinutes: 0,
          note: clampStr(note, 400),
          updatedAt: serverTimestamp(),
        };
        if (existingSnaps[idx].exists()) {
          batch.update(ref, payload);
        } else {
          batch.set(ref, {
            ownerId: uid,
            date: dateKey,
            ...payload,
            createdAt: serverTimestamp(),
          });
        }
      });
      await batch.commit();
    }
    return uniqueDates.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/dayOverrides/annual_leave`);
  }
}

/**
 * Atomically saves one or more shift swap overrides once the user confirms from the preview.
 */
export async function saveShiftSwapBatch(
  uid: string,
  swaps: DayOverrideFormInput[]
): Promise<void> {
  if (swaps.length === 0) return;
  try {
    const snaps = await Promise.all(
      swaps.map((s) => getDoc(doc(db, 'users', uid, 'dayOverrides', clampStr(s.date, 10))))
    );
    const batch = writeBatch(db);
    swaps.forEach((input, idx) => {
      const dateKey = clampStr(input.date, 10);
      const ref = doc(db, 'users', uid, 'dayOverrides', dateKey);
      const payload = {
        overrideType: 'swap' as DayOverrideType,
        shiftTypeId: clampStr(input.shiftTypeId, 128),
        customLabel: clampStr(input.customLabel, 60),
        startTime: clampStr(input.startTime, 5),
        endTime: clampStr(input.endTime, 5),
        unpaidBreakMinutes: clampNum(Math.round(input.unpaidBreakMinutes), 0, 240),
        note: clampStr(input.note, 400),
        updatedAt: serverTimestamp(),
      };
      if (snaps[idx].exists()) {
        batch.update(ref, payload);
      } else {
        batch.set(ref, {
          ownerId: uid,
          date: dateKey,
          ...payload,
          createdAt: serverTimestamp(),
        });
      }
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/dayOverrides/swap_batch`);
  }
}

export interface DayOverrideFormInput {
  date: string;
  overrideType: DayOverrideType;
  shiftTypeId: string;
  customLabel: string;
  startTime: string;
  endTime: string;
  unpaidBreakMinutes: number;
  note: string;
}

export async function saveDayOverride(uid: string, input: DayOverrideFormInput): Promise<void> {
  const dateKey = clampStr(input.date, 10);
  const ref = doc(db, 'users', uid, 'dayOverrides', dateKey);
  const isLeave = input.overrideType === 'sickness' || input.overrideType === 'annual_leave';
  const payload = {
    overrideType: input.overrideType,
    shiftTypeId: isLeave ? '' : clampStr(input.shiftTypeId, 128),
    customLabel: clampStr(input.customLabel, 60),
    startTime: isLeave ? '' : clampStr(input.startTime, 5),
    endTime: isLeave ? '' : clampStr(input.endTime, 5),
    unpaidBreakMinutes: isLeave ? 0 : clampNum(Math.round(input.unpaidBreakMinutes), 0, 240),
    note: clampStr(input.note, 400),
    updatedAt: serverTimestamp(),
  };

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        date: dateKey,
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/dayOverrides/${dateKey}`);
  }
}

export async function deleteDayOverride(uid: string, dateKey: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'dayOverrides', dateKey));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/dayOverrides/${dateKey}`);
  }
}

export interface ManualShiftFormInput {
  id?: string;
  date: string;
  title: string;
  code: string;
  startTime: string;
  endTime: string;
  unpaidBreakMinutes: number;
  color: ShiftColor;
}

function buildCleanManualShiftFields(input: ManualShiftFormInput) {
  const title = clampStr(input.title, 60) || 'Shift';
  const code =
    clampStr(input.code.toUpperCase(), 6) ||
    title.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase() ||
    'SHF';
  return {
    date: clampStr(input.date, 10),
    title,
    code,
    startTime: clampStr(input.startTime, 5),
    endTime: clampStr(input.endTime, 5),
    unpaidBreakMinutes: clampNum(Math.round(input.unpaidBreakMinutes), 0, 240),
    color: input.color,
  };
}

export async function saveManualShift(uid: string, input: ManualShiftFormInput): Promise<string> {
  const isUpdate = Boolean(input.id);
  const shiftId = input.id || makeSafeId('ms');
  const ref = doc(db, 'users', uid, 'manualShifts', shiftId);
  const fields = buildCleanManualShiftFields(input);

  try {
    if (isUpdate) {
      await updateDoc(ref, {
        ...fields,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return shiftId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/manualShifts/${shiftId}`);
  }
}

/**
 * Atomically saves multiple irregular/one-off shifts across any number of dates.
 */
export async function saveManualShiftsBatch(
  uid: string,
  items: ManualShiftFormInput[]
): Promise<string[]> {
  if (items.length === 0) return [];
  const createdIds: string[] = [];

  try {
    const chunkSize = 200;
    for (let i = 0; i < items.length; i += chunkSize) {
      const slice = items.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const item of slice) {
        const shiftId = makeSafeId('ms');
        createdIds.push(shiftId);
        const fields = buildCleanManualShiftFields(item);
        batch.set(doc(db, 'users', uid, 'manualShifts', shiftId), {
          ownerId: uid,
          ...fields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return createdIds;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/manualShifts/batch`);
  }
}

export async function deleteManualShift(uid: string, shiftId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'manualShifts', shiftId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/manualShifts/${shiftId}`);
  }
}

// ============================================================================
// DATA EXPORT & FULL ACCOUNT DELETION (PRIVACY RULE 6)
// ============================================================================

const USER_SUBCOLLECTIONS = [
  'shiftTypes',
  'rotaPatterns',
  'dayOverrides',
  'manualShifts',
  'overtimeLogs',
  'rosterCodes',
  'partnerShifts',
  'privateShiftDetails',
  'privateEvents',
  'sharedEvents',
  'sleepLogs',
  'wellbeingCheckins',
  'exercisePlans',
  'moneyEntries',
  'budgets',
  'savingsGoals',
  'lifeTasks',
  'habits',
  'goals',
  'privateShoppingItems',
  'projects',
  'notes',
] as const;

export async function exportAllUserData(uid: string): Promise<Record<string, unknown>> {
  try {
    const accountSnap = await getDoc(doc(db, 'users', uid));
    const availSnap = await getDoc(doc(db, 'users', uid, 'partnerAvailability', 'current'));
    const rotaSnap = await getDoc(doc(db, 'users', uid, 'rotaConfig', 'active'));
    const leaveSnap = await getDoc(doc(db, 'users', uid, 'leaveAllowance', 'current'));
    const paySnap = await getDoc(doc(db, 'users', uid, 'paySettings', 'current'));

    const exported: Record<string, unknown> = {
      exportedAt: new Date().toISOString(),
      app: 'ShiftLife',
      account: accountSnap.exists() ? accountSnap.data() : null,
      availability: availSnap.exists() ? availSnap.data() : null,
      rotaConfig: rotaSnap.exists() ? rotaSnap.data() : null,
      leaveAllowance: leaveSnap.exists() ? leaveSnap.data() : null,
      paySettings: paySnap.exists() ? paySnap.data() : null,
    };

    for (const sub of USER_SUBCOLLECTIONS) {
      const q = query(
        collection(db, 'users', uid, sub),
        where('ownerId', '==', uid),
        limit(500)
      );
      const snap = await getDocs(q);
      exported[sub] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }

    const pQuery = query(
      collection(db, 'partnerships'),
      where('members', 'array-contains', uid),
      limit(10)
    );
    const pSnap = await getDocs(pQuery);
    exported.partnerships = pSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    return exported;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `users/${uid}/export`);
  }
}

async function deleteQueryInChunks(
  buildQuery: (cursor?: QueryDocumentSnapshot<unknown, DocumentData>) => ReturnType<typeof query>,
  docFilter?: (data: Record<string, unknown>) => boolean
): Promise<void> {
  const MAX_ITERATIONS = 50; // Safety ceiling (20,000 docs per collection)
  let cursor: QueryDocumentSnapshot<unknown, DocumentData> | undefined;
  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const snap = await getDocs(buildQuery(docFilter ? cursor : undefined));
    if (snap.empty) return;
    const docsToDelete = docFilter
      ? snap.docs.filter((d) => docFilter(d.data() as Record<string, unknown>))
      : snap.docs;
    if (docsToDelete.length > 0) {
      const batch = writeBatch(db);
      docsToDelete.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    if (snap.docs.length < 400) return;
    if (docFilter) {
      cursor = snap.docs[snap.docs.length - 1];
    }
  }
}

export async function deleteAccountAndAllData(uid: string): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== uid) {
    throw new Error('You must be signed in to delete your account.');
  }

  // 0. Ensure fresh authentication BEFORE wiping any Firestore documents so a cancelled
  // re-authentication popup never leaves an account half-deleted with orphaned Auth credentials.
  try {
    const tokenResult = await currentUser.getIdTokenResult();
    const authTimeMs = Date.parse(tokenResult.authTime);
    const FOUR_MINUTES_MS = 4 * 60 * 1000;
    if (Number.isNaN(authTimeMs) || Date.now() - authTimeMs > FOUR_MINUTES_MS) {
      await reauthenticateWithPopup(currentUser, googleProvider);
    }
  } catch (reauthErr: unknown) {
    const code = (reauthErr as { code?: string })?.code;
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Re-authentication was cancelled. Your account and data were not deleted.');
    }
    throw reauthErr;
  }

  try {
    // 1. Delete ALL active partnership subcollections + partnerships atomically first so partner access stops immediately
    const activePSnap = await getDocs(
      query(collection(db, 'partnerships'), where('members', 'array-contains', uid), limit(20))
    );
    for (const pDoc of activePSnap.docs) {
      await teardownPartnershipWithSharedCleanup(pDoc.id, uid);
    }

    // 2. Delete ALL invites created by this user AND revoke any awaiting_confirmation invites they accepted
    await deleteQueryInChunks(() =>
      query(collection(db, 'partnerInvites'), where('inviterUid', '==', uid), limit(400))
    );
    const acceptedInvSnap = await getDocs(
      query(collection(db, 'partnerInvites'), where('acceptedByUid', '==', uid), limit(400))
    );
    for (const invDoc of acceptedInvSnap.docs) {
      const data = invDoc.data();
      if (data.status === 'awaiting_confirmation') {
        try {
          await updateDoc(invDoc.ref, {
            status: 'revoked',
            updatedAt: serverTimestamp(),
          });
        } catch {
          // Ignore if inviter already revoked or deleted the invite concurrently
        }
      }
    }

    // 3. Delete ALL user subcollections in safe 400-doc chunks (handles >500 docs)
    for (const sub of USER_SUBCOLLECTIONS) {
      await deleteQueryInChunks(() =>
        query(collection(db, 'users', uid, sub), where('ownerId', '==', uid), limit(400))
      );
    }

    // 4. Delete singleton subdocs (partnerAvailability/current, rotaConfig/active, leaveAllowance/current) & root user doc
    const availRef = doc(db, 'users', uid, 'partnerAvailability', 'current');
    const availSnap = await getDoc(availRef);
    if (availSnap.exists()) {
      await deleteDoc(availRef);
    }
    const rotaRef = doc(db, 'users', uid, 'rotaConfig', 'active');
    const rotaSnap = await getDoc(rotaRef);
    if (rotaSnap.exists()) {
      await deleteDoc(rotaRef);
    }
    const leaveRef = doc(db, 'users', uid, 'leaveAllowance', 'current');
    const leaveSnap = await getDoc(leaveRef);
    if (leaveSnap.exists()) {
      await deleteDoc(leaveRef);
    }
    const payRef = doc(db, 'users', uid, 'paySettings', 'current');
    const paySnap = await getDoc(payRef);
    if (paySnap.exists()) {
      await deleteDoc(payRef);
    }
    await deleteDoc(doc(db, 'users', uid));
    clearOfflineRotaCache();

    // 5. Delete Firebase Auth account (with fallback re-auth if token just aged out)
    try {
      await deleteUser(currentUser);
    } catch (authErr: unknown) {
      const code = (authErr as { code?: string })?.code;
      if (code === 'auth/requires-recent-login') {
        await reauthenticateWithPopup(currentUser, googleProvider);
        await deleteUser(currentUser);
      } else {
        throw authErr;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
  }
}

// Re-export type helpers for clean imports
export type {
  Budget,
  CoupleIdea,
  DayOverride,
  ExercisePlan,
  Goal,
  Habit,
  HouseholdNote,
  LeaveAllowanceConfig,
  LifeProject,
  LifeTask,
  ManualShift,
  MoneyEntry,
  OvertimeLog,
  PartnerAvailability,
  PartnerInvite,
  PartnerShift,
  Partnership,
  PaySettings,
  PrivateEvent,
  PrivateNote,
  PrivateShiftDetail,
  PrivateShoppingItem,
  RosterCode,
  RotaConfig,
  RotaPattern,
  SavingsGoal,
  SharedBill,
  SharedEvent,
  SharedSavingsGoal,
  ShiftType,
  ShoppingItem,
  SleepLog,
  UserAccount,
  WellbeingCheckin,
};
