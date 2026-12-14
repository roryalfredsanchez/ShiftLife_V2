import React, { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  BarChart3,
  CalendarDays,
  Clock,
  HeartPulse,
  Home,
  ListTodo,
  LogOut,
  Moon,
  SlidersHorizontal,
  Sun,
  UserCog,
  Users,
  Wallet,
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { ensureUserInitialized } from './services/firestoreService';
import type {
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
  NavSection,
  OvertimeLog,
  PartnerAvailability,
  PartnerInvite,
  PartnerShift,
  Partnership,
  PaySettings,
  PrivateEvent,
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
  ThemePreference,
  UserAccount,
  WellbeingCheckin,
} from './types';
import { SignInScreen } from './components/SignInScreen';
import { DashboardView } from './components/DashboardView';
import { ShiftCalendarView } from './components/ShiftCalendarView';
import { HoursAndLeaveView } from './components/HoursAndLeaveView';
import { ShiftSetupView } from './components/ShiftSetupView';
import { TogetherView } from './components/TogetherView';
import { WellbeingView } from './components/WellbeingView';
import { MoneyView } from './components/MoneyView';
import { LifeView } from './components/LifeView';
import { InsightsView } from './components/InsightsView';
import { AccountModal } from './components/AccountModal';
import { QuickAddIrregularModal } from './components/QuickAddIrregularModal';
import { RepeatingPatternModal } from './components/RepeatingPatternModal';
import { RosterImportModal } from './components/RosterImportModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  clearOfflineRotaCache,
  loadOfflineRotaSnapshot,
  saveOfflineRotaSnapshot,
} from './utils/offlineRotaCache';
import { DEFAULT_TIME_ZONE, indexOverrides } from './utils/rotaEngine';

const DESKTOP_NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  shortLabel: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Home', shortLabel: 'Home', icon: Home },
  { id: 'calendar', label: 'Calendar', shortLabel: 'Calendar', icon: CalendarDays },
  { id: 'money', label: 'My Money', shortLabel: 'Money', icon: Wallet },
  { id: 'life', label: 'My Life', shortLabel: 'Life', icon: ListTodo },
  { id: 'wellbeing', label: 'Wellbeing', shortLabel: 'Wellbeing', icon: HeartPulse },
  { id: 'hours', label: 'Hours', shortLabel: 'Hours', icon: Clock },
  { id: 'insights', label: 'Insights', shortLabel: 'Insights', icon: BarChart3 },
  { id: 'together', label: 'Together', shortLabel: 'Together', icon: Users },
  { id: 'setup', label: 'Setup', shortLabel: 'Setup', icon: SlidersHorizontal },
];

const MOBILE_NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  shortLabel: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Home', shortLabel: 'Home', icon: Home },
  { id: 'calendar', label: 'Calendar', shortLabel: 'Calendar', icon: CalendarDays },
  { id: 'money', label: 'My Money', shortLabel: 'Money', icon: Wallet },
  { id: 'life', label: 'My Life', shortLabel: 'Life', icon: ListTodo },
  { id: 'together', label: 'Together', shortLabel: 'Together', icon: Users },
];

function resolveDark(pref: ThemePreference): boolean {
  if (pref === 'dark') return true;
  if (pref === 'light') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export default function App() {
  const isOnline = useOnlineStatus();

  // Hydrate offline saved rota snapshot into reactive state so explicit sign-out clears it immediately
  const [offlineSnapshot, setOfflineSnapshot] = useState(() => loadOfflineRotaSnapshot());

  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [account, setAccount] = useState<UserAccount | null>(null);
  const [initializingAccount, setInitializingAccount] = useState(false);

  const [section, setSection] = useState<NavSection>('dashboard');
  const [calendarJumpDate, setCalendarJumpDate] = useState<string | null>(null);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [showPatternBuilder, setShowPatternBuilder] = useState(false);
  const [editingPattern, setEditingPattern] = useState<RotaPattern | null>(null);
  const [quickAddState, setQuickAddState] = useState<{ open: boolean; initialDate?: string }>({
    open: false,
  });
  const [rosterImportModal, setRosterImportModal] = useState<{
    open: boolean;
    initialTab?: 'screenshot' | 'ics' | 'codes';
  }>({ open: false });
  const [importToast, setImportToast] = useState<string | null>(null);

  const [themePref, setThemePref] = useState<ThemePreference>(() => {
    const saved = localStorage.getItem('shiftlife_theme');
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    return 'dark';
  });
  const [darkMode, setDarkMode] = useState<boolean>(() => resolveDark(themePref));

  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('invite');
    return code ? code.trim().toUpperCase() : null;
  });

  // Flexible Rota live state (seeded with offline snapshot if available)
  const [shiftTypes, setShiftTypes] = useState<ShiftType[]>(
    () => offlineSnapshot?.shiftTypes ?? []
  );
  const [rotaConfig, setRotaConfig] = useState<RotaConfig | null>(
    () => offlineSnapshot?.rotaConfig ?? null
  );
  const [rotaPatterns, setRotaPatterns] = useState<RotaPattern[]>(
    () => offlineSnapshot?.rotaPatterns ?? []
  );
  const [dayOverrides, setDayOverrides] = useState<DayOverride[]>(
    () => offlineSnapshot?.dayOverrides ?? []
  );
  const [manualShifts, setManualShifts] = useState<ManualShift[]>(
    () => offlineSnapshot?.manualShifts ?? []
  );
  const [leaveAllowance, setLeaveAllowance] = useState<LeaveAllowanceConfig | null>(null);
  const [overtimeLogs, setOvertimeLogs] = useState<OvertimeLog[]>([]);
  const [offlineSavedAt, setOfflineSavedAt] = useState<string | null>(
    () => offlineSnapshot?.savedAt ?? null
  );

  // Together / Partner sharing live state (strictly read-only for linked partner)
  const [myAvailability, setMyAvailability] = useState<PartnerAvailability | null>(null);
  const [shifts, setShifts] = useState<PartnerShift[]>([]);
  const [rosterCodes, setRosterCodes] = useState<RosterCode[]>([]);
  const [sharedEvents, setSharedEvents] = useState<SharedEvent[]>([]);
  const [privateEvents, setPrivateEvents] = useState<PrivateEvent[]>([]);
  const [myInvites, setMyInvites] = useState<PartnerInvite[]>([]);
  const [acceptedInvites, setAcceptedInvites] = useState<PartnerInvite[]>([]);
  const [partnerships, setPartnerships] = useState<Partnership[]>([]);
  const partnership = partnerships[0] ?? null;
  const [partnerAvailability, setPartnerAvailability] = useState<PartnerAvailability | null>(null);
  const [partnerShiftTypes, setPartnerShiftTypes] = useState<ShiftType[]>([]);
  const [partnerRotaConfig, setPartnerRotaConfig] = useState<RotaConfig | null>(null);
  const [partnerRotaPatterns, setPartnerRotaPatterns] = useState<RotaPattern[]>([]);
  const [partnerManualShifts, setPartnerManualShifts] = useState<ManualShift[]>([]);
  const [partnerShifts, setPartnerShifts] = useState<PartnerShift[]>([]);
  const [partnerSharedEvents, setPartnerSharedEvents] = useState<SharedEvent[]>([]);

  // V4 Private My Wellbeing state (Tier A — owner-only, NEVER shared with partner)
  const [sleepLogs, setSleepLogs] = useState<SleepLog[]>([]);
  const [wellbeingCheckins, setWellbeingCheckins] = useState<WellbeingCheckin[]>([]);
  const [exercisePlans, setExercisePlans] = useState<ExercisePlan[]>([]);

  // V5 Private My Money & My Life state (Tier A — owner-only by default)
  const [paySettings, setPaySettings] = useState<PaySettings | null>(null);
  const [moneyEntries, setMoneyEntries] = useState<MoneyEntry[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [savingsGoals, setSavingsGoals] = useState<SavingsGoal[]>([]);
  const [lifeTasks, setLifeTasks] = useState<LifeTask[]>([]);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [privateShoppingItems, setPrivateShoppingItems] = useState<PrivateShoppingItem[]>([]);
  const [projects, setProjects] = useState<LifeProject[]>([]);

  // V4 & V5 Collaborative Opt-In Shared Hub state (scoped strictly to active partnership)
  const [shoppingItems, setShoppingItems] = useState<ShoppingItem[]>([]);
  const [coupleIdeas, setCoupleIdeas] = useState<CoupleIdea[]>([]);
  const [householdNotes, setHouseholdNotes] = useState<HouseholdNote[]>([]);
  const [sharedBills, setSharedBills] = useState<SharedBill[]>([]);
  const [sharedSavingsGoals, setSharedSavingsGoals] = useState<SharedSavingsGoal[]>([]);

  useEffect(() => {
    const apply = () => {
      const isDark = resolveDark(themePref);
      setDarkMode(isDark);
      document.documentElement.classList.toggle('dark', isDark);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', isDark ? '#070D19' : '#F3F6FB');
    };
    apply();
    localStorage.setItem('shiftlife_theme', themePref);

    if (themePref === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
  }, [themePref]);

  const resetSensitiveState = (preserveOfflineCache: boolean) => {
    setAccount(null);
    setMyAvailability(null);
    setPartnerships([]);
    setPartnerAvailability(null);
    setPartnerShiftTypes([]);
    setPartnerRotaConfig(null);
    setPartnerRotaPatterns([]);
    setPartnerManualShifts([]);
    setPartnerShifts([]);
    setPartnerSharedEvents([]);
    setSleepLogs([]);
    setWellbeingCheckins([]);
    setExercisePlans([]);
    setPaySettings(null);
    setMoneyEntries([]);
    setBudgets([]);
    setSavingsGoals([]);
    setLifeTasks([]);
    setHabits([]);
    setGoals([]);
    setPrivateShoppingItems([]);
    setProjects([]);
    setShoppingItems([]);
    setCoupleIdeas([]);
    setHouseholdNotes([]);
    setSharedBills([]);
    setSharedSavingsGoals([]);
    setShifts([]);
    setRosterCodes([]);
    setLeaveAllowance(null);
    setOvertimeLogs([]);
    setSharedEvents([]);
    setPrivateEvents([]);
    setMyInvites([]);
    setAcceptedInvites([]);
    setShowAccountModal(false);
    setShowPatternBuilder(false);
    setEditingPattern(null);
    setQuickAddState({ open: false });
    setRosterImportModal({ open: false });
    setImportToast(null);
    if (!preserveOfflineCache) {
      setOfflineSnapshot(null);
      setShiftTypes([]);
      setRotaConfig(null);
      setRotaPatterns([]);
      setDayOverrides([]);
      setManualShifts([]);
      setOfflineSavedAt(null);
    }
  };

  const prevUidRef = useRef<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        prevUidRef.current = null;
        const persistedOffline = !navigator.onLine ? loadOfflineRotaSnapshot() : null;
        if (persistedOffline) {
          setOfflineSnapshot(persistedOffline);
          resetSensitiveState(true);
        } else {
          resetSensitiveState(false);
        }
      } else {
        // Prevent any cross-account state bleed if Firebase switches directly from User A to User B
        if (prevUidRef.current && prevUidRef.current !== user.uid) {
          resetSensitiveState(false);
        }
        prevUidRef.current = user.uid;
        const cachedForUser = loadOfflineRotaSnapshot(user.uid);
        if (cachedForUser) {
          setOfflineSnapshot(cachedForUser);
          setShiftTypes(cachedForUser.shiftTypes);
          setRotaConfig(cachedForUser.rotaConfig);
          setRotaPatterns(cachedForUser.rotaPatterns ?? []);
          setDayOverrides(cachedForUser.dayOverrides);
          setManualShifts(cachedForUser.manualShifts);
          setOfflineSavedAt(cachedForUser.savedAt);
        }
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    let active = true;

    const fallbackAccount: UserAccount = {
      uid: firebaseUser.uid,
      displayName: firebaseUser.displayName || offlineSnapshot?.displayName || 'ShiftLife Member',
      email: firebaseUser.email || '',
      themePreference: themePref,
      currency: 'GBP',
      defaultHourlyRate: 0,
      overtimeMultiplier: 1.5,
      workPattern: rotaConfig?.patternName || 'Flexible Schedule',
    };

    if (!navigator.onLine) {
      setAccount((prev) => prev ?? fallbackAccount);
      setInitializingAccount(false);
      return;
    }

    setInitializingAccount(true);
    ensureUserInitialized(firebaseUser)
      .then((acc) => {
        if (!active) return;
        setAccount(acc);
        setThemePref(acc.themePreference);
        if (pendingInviteCode) {
          setSection('together');
        }
      })
      .catch(() => {
        if (active) setAccount((prev) => prev ?? fallbackAccount);
      })
      .finally(() => {
        if (active) setInitializingAccount(false);
      });

    return () => {
      active = false;
    };
  }, [authReady, firebaseUser, pendingInviteCode]);

  const uid = firebaseUser?.uid ?? null;

  // Owner Firestore subscriptions (strictly gated on authReady && uid)
  useEffect(() => {
    if (!authReady || !uid) return;

    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        doc(db, 'users', uid),
        (snap) => {
          if (snap.exists()) {
            setAccount(snap.data() as UserAccount);
          }
        },
        (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `users/${uid}/shiftTypes`), where('ownerId', '==', uid), limit(50)),
        (snap) => {
          setShiftTypes(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ShiftType));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/shiftTypes`)
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'users', uid, 'rotaConfig', 'active'),
        (snap) => {
          setRotaConfig(snap.exists() ? (snap.data() as RotaConfig) : null);
        },
        (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}/rotaConfig/active`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `users/${uid}/rotaPatterns`), where('ownerId', '==', uid), limit(50)),
        (snap) => {
          setRotaPatterns(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as RotaPattern));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/rotaPatterns`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/dayOverrides`),
          where('ownerId', '==', uid),
          limit(400)
        ),
        (snap) => {
          setDayOverrides(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as DayOverride));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/dayOverrides`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/manualShifts`),
          where('ownerId', '==', uid),
          limit(500)
        ),
        (snap) => {
          setManualShifts(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ManualShift));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/manualShifts`)
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'users', uid, 'leaveAllowance', 'current'),
        (snap) => {
          setLeaveAllowance(snap.exists() ? (snap.data() as LeaveAllowanceConfig) : null);
        },
        (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}/leaveAllowance/current`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/overtimeLogs`),
          where('ownerId', '==', uid),
          limit(500)
        ),
        (snap) => {
          setOvertimeLogs(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as OvertimeLog));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/overtimeLogs`)
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'users', uid, 'partnerAvailability', 'current'),
        (snap) => {
          setMyAvailability(snap.exists() ? (snap.data() as PartnerAvailability) : null);
        },
        (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}/partnerAvailability/current`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/partnerShifts`),
          where('ownerId', '==', uid),
          limit(400)
        ),
        (snap) => {
          setShifts(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PartnerShift));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/partnerShifts`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/rosterCodes`),
          where('ownerId', '==', uid),
          limit(100)
        ),
        (snap) => {
          setRosterCodes(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as RosterCode));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/rosterCodes`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/sharedEvents`),
          where('ownerId', '==', uid),
          limit(100)
        ),
        (snap) => {
          setSharedEvents(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SharedEvent));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/sharedEvents`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/privateEvents`),
          where('ownerId', '==', uid),
          limit(150)
        ),
        (snap) => {
          setPrivateEvents(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PrivateEvent));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/privateEvents`)
      )
    );

    // V5 Strictly Private My Money subscriptions
    unsubs.push(
      onSnapshot(
        doc(db, 'users', uid, 'paySettings', 'current'),
        (snap) => {
          setPaySettings(snap.exists() ? (snap.data() as PaySettings) : null);
        },
        (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}/paySettings/current`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `users/${uid}/moneyEntries`), where('ownerId', '==', uid), limit(400)),
        (snap) => {
          setMoneyEntries(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as MoneyEntry));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/moneyEntries`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `users/${uid}/budgets`), where('ownerId', '==', uid), limit(100)),
        (snap) => {
          setBudgets(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Budget));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/budgets`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `users/${uid}/savingsGoals`), where('ownerId', '==', uid), limit(100)),
        (snap) => {
          setSavingsGoals(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SavingsGoal));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/savingsGoals`)
      )
    );

    // V5 Strictly Private My Life subscriptions
    unsubs.push(
      onSnapshot(
        query(collection(db, `users/${uid}/lifeTasks`), where('ownerId', '==', uid), limit(300)),
        (snap) => {
          setLifeTasks(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as LifeTask));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/lifeTasks`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `users/${uid}/habits`), where('ownerId', '==', uid), limit(100)),
        (snap) => {
          setHabits(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Habit));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/habits`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `users/${uid}/goals`), where('ownerId', '==', uid), limit(100)),
        (snap) => {
          setGoals(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Goal));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/goals`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/privateShoppingItems`),
          where('ownerId', '==', uid),
          limit(300)
        ),
        (snap) => {
          setPrivateShoppingItems(
            snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PrivateShoppingItem)
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/privateShoppingItems`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `users/${uid}/projects`), where('ownerId', '==', uid), limit(100)),
        (snap) => {
          setProjects(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as LifeProject));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/projects`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'partnerInvites'), where('inviterUid', '==', uid), limit(20)),
        (snap) => {
          setMyInvites(snap.docs.map((d) => d.data() as PartnerInvite));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'partnerInvites')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'partnerInvites'), where('acceptedByUid', '==', uid), limit(20)),
        (snap) => {
          setAcceptedInvites(snap.docs.map((d) => d.data() as PartnerInvite));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'partnerInvites')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `users/${uid}/sleepLogs`), where('ownerId', '==', uid), limit(180)),
        (snap) => {
          setSleepLogs(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SleepLog));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/sleepLogs`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/wellbeingCheckins`),
          where('ownerId', '==', uid),
          limit(180)
        ),
        (snap) => {
          setWellbeingCheckins(
            snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WellbeingCheckin)
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/wellbeingCheckins`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/exercisePlans`),
          where('ownerId', '==', uid),
          limit(180)
        ),
        (snap) => {
          setExercisePlans(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ExercisePlan));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/exercisePlans`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'partnerships'), where('members', 'array-contains', uid), limit(10)),
        (snap) => {
          setPartnerships(snap.docs.map((d) => d.data() as Partnership));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'partnerships')
      )
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, uid]);

  // Continuously mirror live rota & manual shifts to localStorage offline cache
  useEffect(() => {
    if (!uid) return;
    if (
      shiftTypes.length === 0 &&
      !rotaConfig &&
      rotaPatterns.length === 0 &&
      dayOverrides.length === 0 &&
      manualShifts.length === 0
    ) {
      return;
    }
    const displayName = account?.displayName || firebaseUser?.displayName || 'ShiftLife Member';
    saveOfflineRotaSnapshot({
      uid,
      displayName,
      shiftTypes,
      rotaConfig,
      rotaPatterns,
      dayOverrides,
      manualShifts,
    });
    setOfflineSavedAt(new Date().toISOString());
  }, [
    uid,
    account?.displayName,
    firebaseUser?.displayName,
    shiftTypes,
    rotaConfig,
    rotaPatterns,
    dayOverrides,
    manualShifts,
  ]);

  const partnerUid = useMemo(() => {
    if (!partnership || !uid) return null;
    return partnership.userA === uid ? partnership.userB : partnership.userA;
  }, [partnership, uid]);

  const partnerDisplayName = useMemo(() => {
    if (!partnership || !uid) return null;
    return partnership.userA === uid
      ? partnership.userBDisplayName
      : partnership.userADisplayName;
  }, [partnership, uid]);

  // Linked Partner Read-Only Subscriptions (strictly Tier B partner-readable docs)
  useEffect(() => {
    if (!authReady || !uid || !partnerUid) {
      setPartnerAvailability(null);
      setPartnerShiftTypes([]);
      setPartnerRotaConfig(null);
      setPartnerRotaPatterns([]);
      setPartnerManualShifts([]);
      setPartnerShifts([]);
      setPartnerSharedEvents([]);
      return;
    }

    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        doc(db, 'users', partnerUid, 'partnerAvailability', 'current'),
        (snap) => {
          setPartnerAvailability(snap.exists() ? (snap.data() as PartnerAvailability) : null);
        },
        () => setPartnerAvailability(null)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${partnerUid}/shiftTypes`),
          where('ownerId', '==', partnerUid),
          limit(50)
        ),
        (snap) => {
          setPartnerShiftTypes(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ShiftType));
        },
        () => setPartnerShiftTypes([])
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'users', partnerUid, 'rotaConfig', 'active'),
        (snap) => {
          setPartnerRotaConfig(snap.exists() ? (snap.data() as RotaConfig) : null);
        },
        () => setPartnerRotaConfig(null)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${partnerUid}/rotaPatterns`),
          where('ownerId', '==', partnerUid),
          limit(50)
        ),
        (snap) => {
          setPartnerRotaPatterns(
            snap.docs.map((d) => ({ id: d.id, ...d.data() }) as RotaPattern)
          );
        },
        () => setPartnerRotaPatterns([])
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${partnerUid}/manualShifts`),
          where('ownerId', '==', partnerUid),
          limit(200)
        ),
        (snap) => {
          setPartnerManualShifts(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ManualShift));
        },
        () => setPartnerManualShifts([])
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${partnerUid}/partnerShifts`),
          where('ownerId', '==', partnerUid),
          limit(400)
        ),
        (snap) => {
          setPartnerShifts(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PartnerShift));
        },
        () => setPartnerShifts([])
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${partnerUid}/sharedEvents`),
          where('ownerId', '==', partnerUid),
          limit(100)
        ),
        (snap) => {
          setPartnerSharedEvents(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SharedEvent));
        },
        () => setPartnerSharedEvents([])
      )
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, uid, partnerUid]);

  // Collaborative Shared Home Hub subscriptions (strictly gated on active partnership)
  const activePairId = partnership?.pairId ?? null;
  useEffect(() => {
    if (!authReady || !uid || !activePairId) {
      setShoppingItems([]);
      setCoupleIdeas([]);
      setHouseholdNotes([]);
      setSharedBills([]);
      setSharedSavingsGoals([]);
      return;
    }

    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `partnerships/${activePairId}/shoppingItems`),
          where('pairId', '==', activePairId),
          limit(250)
        ),
        (snap) => {
          setShoppingItems(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ShoppingItem));
        },
        () => setShoppingItems([])
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `partnerships/${activePairId}/coupleIdeas`),
          where('pairId', '==', activePairId),
          limit(150)
        ),
        (snap) => {
          setCoupleIdeas(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as CoupleIdea));
        },
        () => setCoupleIdeas([])
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `partnerships/${activePairId}/householdNotes`),
          where('pairId', '==', activePairId),
          limit(150)
        ),
        (snap) => {
          setHouseholdNotes(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as HouseholdNote));
        },
        () => setHouseholdNotes([])
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `partnerships/${activePairId}/sharedBills`),
          where('pairId', '==', activePairId),
          limit(150)
        ),
        (snap) => {
          setSharedBills(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SharedBill));
        },
        () => setSharedBills([])
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `partnerships/${activePairId}/sharedSavingsGoals`),
          where('pairId', '==', activePairId),
          limit(100)
        ),
        (snap) => {
          setSharedSavingsGoals(
            snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SharedSavingsGoal)
          );
        },
        () => setSharedSavingsGoals([])
      )
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, uid, activePairId]);

  const overridesByDate = useMemo(() => indexOverrides(dayOverrides), [dayOverrides]);
  const homeTimeZone =
    myAvailability?.homeTimeZone ||
    rotaConfig?.timeZone ||
    rotaPatterns[0]?.timeZone ||
    DEFAULT_TIME_ZONE;

  const handleToggleTheme = () => {
    setThemePref(darkMode ? 'light' : 'dark');
  };

  const handleSignOut = () => {
    clearOfflineRotaCache();
    resetSensitiveState(false);
    setSection('dashboard');
    void signOut(auth);
  };

  const handleInspectDate = (dateIso: string) => {
    setCalendarJumpDate(dateIso);
    setSection('calendar');
  };

  const handleOpenQuickAdd = (initialDate?: string) => {
    setQuickAddState({ open: true, initialDate });
  };

  const handleOpenRosterImport = (initialTab: 'screenshot' | 'ics' | 'codes' = 'screenshot') => {
    setRosterImportModal({ open: true, initialTab });
  };

  const handleClearInitialInvite = () => {
    setPendingInviteCode(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('invite');
    window.history.replaceState({}, '', url.pathname);
  };

  const offlineFallbackActive =
    !isOnline &&
    !firebaseUser &&
    Boolean(
      offlineSnapshot &&
        (offlineSnapshot.rotaConfig ||
          (offlineSnapshot.rotaPatterns?.length ?? 0) > 0 ||
          offlineSnapshot.manualShifts.length > 0)
    );

  const effectiveUid = uid ?? (offlineFallbackActive ? offlineSnapshot!.uid : null);
  const effectiveDisplayName =
    account?.displayName ||
    firebaseUser?.displayName ||
    offlineSnapshot?.displayName ||
    'ShiftLife Member';

  if (
    !offlineFallbackActive &&
    (!authReady || (firebaseUser && !account && initializingAccount && isOnline))
  ) {
    return (
      <div className="min-h-screen shiftlife-canvas flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3">
          <img src="/icon.svg" alt="ShiftLife" className="w-10 h-10 rounded-2xl shadow-md" />
          <p className="text-sm text-slate-500 dark:text-slate-400">Loading ShiftLife...</p>
        </div>
      </div>
    );
  }

  if (!effectiveUid) {
    return (
      <>
        <SignInScreen
          darkMode={darkMode}
          onToggleTheme={handleToggleTheme}
          pendingInviteCode={pendingInviteCode}
        />
        <OfflineIndicator />
      </>
    );
  }

  return (
    <div className="min-h-screen shiftlife-canvas text-[#0F172A] dark:text-[#F1F4F8] flex">
      {/* Desktop Sidebar Navigation */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 border-r border-slate-900/[0.08] dark:border-white/[0.08] bg-white/80 dark:bg-[#0A1120]/90 backdrop-blur-md px-4 py-6 justify-between">
        <div className="space-y-8">
          <div className="px-3 flex items-center gap-2.5">
            <img src="/icon.svg" alt="ShiftLife" className="w-8 h-8 rounded-xl shadow-sm" />
            <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap text-[#0F172A] dark:text-[#F1F4F8]">
              ShiftLife
            </span>
          </div>

          <nav aria-label="Primary sections" className="space-y-1">
            {DESKTOP_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`tap-press w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl text-sm font-medium flex items-center gap-3 cursor-pointer whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-gradient-to-r from-amber-500/18 via-amber-500/10 to-transparent text-[#0F172A] dark:text-[#F1F4F8] font-semibold border border-amber-500/25'
                      : 'text-slate-600 dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-[#F1F4F8] hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.05] border border-transparent'
                  }`}
                >
                  <Icon
                    className={`w-[18px] h-[18px] shrink-0 ${
                      active ? 'text-amber-600 dark:text-amber-400' : ''
                    }`}
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2.5 pt-4 border-t border-slate-900/[0.07] dark:border-white/[0.07]">
          <PWAInstallButton />

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
              className="tap-press min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-400 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] hover:text-[#0F172A] dark:hover:text-[#F1F4F8] cursor-pointer shrink-0"
            >
              {darkMode ? (
                <Sun className="w-[18px] h-[18px]" strokeWidth={1.75} />
              ) : (
                <Moon className="w-[18px] h-[18px]" strokeWidth={1.75} />
              )}
            </button>

            {account && (
              <button
                type="button"
                onClick={() => setShowAccountModal(true)}
                className="tap-press flex-1 min-h-[44px] px-2.5 rounded-xl text-left flex items-center gap-2 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] cursor-pointer min-w-0"
              >
                <UserCog
                  className="w-[18px] h-[18px] text-slate-500 dark:text-slate-400 shrink-0"
                  strokeWidth={1.75}
                />
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300 truncate">
                  {effectiveDisplayName}
                </span>
              </button>
            )}

            {firebaseUser && (
              <button
                type="button"
                onClick={handleSignOut}
                aria-label="Sign out"
                title="Sign out"
                className="tap-press min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer shrink-0"
              >
                <LogOut className="w-[18px] h-[18px]" strokeWidth={1.75} />
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Main Responsive Viewport (iPhone-first, expands cleanly on desktop) */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Crisp iPhone Top App Bar — solid safe-area cushion below Dynamic Island, ZERO blur clipping */}
        <header className="lg:hidden sticky top-0 z-30 pt-safe bg-[#F3F6FB] dark:bg-[#070D19] border-b border-slate-900/[0.08] dark:border-white/[0.08]">
          <div className="h-[52px] px-3 flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => setSection('dashboard')}
              className="tap-press flex items-center gap-2 min-h-[44px] cursor-pointer shrink-0"
            >
              <img src="/icon.svg" alt="ShiftLife" className="w-6 h-6 rounded-lg shadow-xs" />
              <span className="hidden min-[380px]:inline font-display text-[15px] font-bold tracking-tight whitespace-nowrap text-[#0F172A] dark:text-[#F1F4F8]">
                ShiftLife
              </span>
            </button>

            <div className="flex items-center gap-0">
              <PWAInstallButton compact />
              <button
                type="button"
                onClick={() => setSection('insights')}
                aria-label="Insights and day-off assistant"
                className={`tap-press min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl cursor-pointer ${
                  section === 'insights'
                    ? 'bg-teal-500/18 text-teal-600 dark:text-teal-400'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06]'
                }`}
              >
                <BarChart3 className="w-[19px] h-[19px]" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={() => setSection('wellbeing')}
                aria-label="My Wellbeing"
                className={`tap-press min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl cursor-pointer ${
                  section === 'wellbeing'
                    ? 'bg-indigo-500/18 text-indigo-600 dark:text-indigo-400'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06]'
                }`}
              >
                <HeartPulse className="w-[19px] h-[19px]" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={() => setSection('hours')}
                aria-label="Hours and leave"
                className={`tap-press min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl cursor-pointer ${
                  section === 'hours'
                    ? 'bg-amber-500/18 text-amber-600 dark:text-amber-400'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06]'
                }`}
              >
                <Clock className="w-[19px] h-[19px]" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={() => setSection('setup')}
                aria-label="Rota setup and patterns"
                className={`tap-press min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl cursor-pointer ${
                  section === 'setup'
                    ? 'bg-amber-500/18 text-amber-600 dark:text-amber-400'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06]'
                }`}
              >
                <SlidersHorizontal className="w-[19px] h-[19px]" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={handleToggleTheme}
                aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
                className="tap-press min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
              >
                {darkMode ? (
                  <Sun className="w-[19px] h-[19px]" strokeWidth={1.75} />
                ) : (
                  <Moon className="w-[19px] h-[19px]" strokeWidth={1.75} />
                )}
              </button>
              {account && (
                <button
                  type="button"
                  onClick={() => setShowAccountModal(true)}
                  aria-label="Account and privacy settings"
                  className="tap-press min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
                >
                  <UserCog className="w-[19px] h-[19px]" strokeWidth={1.75} />
                </button>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 lg:px-10 pt-5 pb-24 lg:py-10">
          {importToast && (
            <div
              role="status"
              className="mb-5 flex items-center justify-between gap-3 rounded-2xl border border-teal-500/30 bg-teal-500/12 px-4 py-3 text-sm text-teal-900 dark:text-teal-200"
            >
              <span>{importToast}</span>
              <button
                type="button"
                onClick={() => setImportToast(null)}
                className="text-xs font-medium opacity-75 hover:opacity-100 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {section === 'dashboard' && (
            <DashboardView
              displayName={effectiveDisplayName}
              myAvailability={myAvailability}
              shiftTypes={shiftTypes}
              rotaConfig={rotaConfig}
              rotaPatterns={rotaPatterns}
              dayOverrides={dayOverrides}
              manualShifts={manualShifts}
              myPartnerShifts={shifts}
              leaveAllowance={leaveAllowance}
              overtimeLogs={overtimeLogs}
              sleepLogs={sleepLogs}
              wellbeingCheckins={wellbeingCheckins}
              exercisePlans={exercisePlans}
              shoppingItems={shoppingItems}
              householdNotes={householdNotes}
              paySettings={paySettings}
              moneyEntries={moneyEntries}
              sharedBills={sharedBills}
              lifeTasks={lifeTasks}
              habits={habits}
              privateShoppingItems={privateShoppingItems}
              projects={projects}
              partnership={partnership}
              partnerDisplayName={partnerDisplayName}
              partnerAvailability={partnerAvailability}
              partnerShiftTypes={partnerShiftTypes}
              partnerRotaConfig={partnerRotaConfig}
              partnerRotaPatterns={partnerRotaPatterns}
              partnerManualShifts={partnerManualShifts}
              partnerShifts={partnerShifts}
              isOnline={isOnline && !offlineFallbackActive}
              offlineSavedAt={offlineSavedAt}
              onNavigate={setSection}
              onInspectDate={handleInspectDate}
              onOpenQuickAdd={handleOpenQuickAdd}
              onOpenPatternBuilder={() => {
                setEditingPattern(null);
                setShowPatternBuilder(true);
              }}
              onOpenRosterImport={handleOpenRosterImport}
            />
          )}

          {section === 'calendar' && (
            <ShiftCalendarView
              uid={effectiveUid}
              shiftTypes={shiftTypes}
              rotaConfig={rotaConfig}
              rotaPatterns={rotaPatterns}
              dayOverrides={dayOverrides}
              manualShifts={manualShifts}
              myPartnerShifts={shifts}
              homeTimeZone={homeTimeZone}
              hasPartner={Boolean(partnership)}
              partnerDisplayName={partnerDisplayName}
              myAvailability={myAvailability}
              partnerAvailability={partnerAvailability}
              partnerRotaConfig={partnerRotaConfig}
              partnerRotaPatterns={partnerRotaPatterns}
              partnerShiftTypes={partnerShiftTypes}
              partnerManualShifts={partnerManualShifts}
              partnerShifts={partnerShifts}
              isOnline={isOnline && !offlineFallbackActive}
              initialSelectedDate={calendarJumpDate}
              onClearInitialSelectedDate={() => setCalendarJumpDate(null)}
              onOpenQuickAdd={handleOpenQuickAdd}
              onOpenRosterImport={handleOpenRosterImport}
            />
          )}

          {section === 'money' && account && (
            <MoneyView
              uid={effectiveUid}
              account={account}
              homeTimeZone={homeTimeZone}
              paySettings={paySettings}
              moneyEntries={moneyEntries}
              budgets={budgets}
              savingsGoals={savingsGoals}
              sharedBills={sharedBills}
              sharedSavingsGoals={sharedSavingsGoals}
              partnership={partnership}
              partnerDisplayName={partnerDisplayName || 'Partner'}
              rotaConfig={rotaConfig}
              rotaPatterns={rotaPatterns}
              shiftTypes={shiftTypes}
              dayOverrides={overridesByDate}
              manualShifts={manualShifts}
              partnerShifts={shifts}
              overtimeLogs={overtimeLogs}
              onToast={(msg) => setImportToast(msg)}
            />
          )}

          {section === 'money' && !account && (
            <div className="rounded-3xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-6 text-sm text-slate-600 dark:text-slate-300">
              My Money requires an active internet connection so your private financial records stay securely synced.
            </div>
          )}

          {section === 'life' && account && (
            <LifeView
              uid={effectiveUid}
              account={account}
              homeTimeZone={homeTimeZone}
              tasks={lifeTasks}
              habits={habits}
              goals={goals}
              privateShoppingItems={privateShoppingItems}
              sharedShoppingItems={shoppingItems}
              privateEvents={privateEvents}
              projects={projects}
              partnership={partnership}
              partnerDisplayName={partnerDisplayName || 'Partner'}
              onToast={(msg) => setImportToast(msg)}
            />
          )}

          {section === 'life' && !account && (
            <div className="rounded-3xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-6 text-sm text-slate-600 dark:text-slate-300">
              My Life requires an active internet connection so your tasks, habits, lists, and projects stay securely synced.
            </div>
          )}

          {section === 'wellbeing' && (
            <WellbeingView
              uid={effectiveUid}
              homeTimeZone={homeTimeZone}
              sleepLogs={sleepLogs}
              wellbeingCheckins={wellbeingCheckins}
              exercisePlans={exercisePlans}
              rotaConfig={rotaConfig}
              rotaPatterns={rotaPatterns}
              shiftTypes={shiftTypes}
              dayOverrides={overridesByDate}
              manualShifts={manualShifts}
              partnerShifts={shifts}
              onToast={(msg) => setImportToast(msg)}
            />
          )}

          {section === 'hours' && (
            <HoursAndLeaveView
              uid={effectiveUid}
              homeTimeZone={homeTimeZone}
              shiftTypes={shiftTypes}
              rotaConfig={rotaConfig}
              rotaPatterns={rotaPatterns}
              dayOverrides={dayOverrides}
              manualShifts={manualShifts}
              partnerShifts={shifts}
              leaveAllowance={leaveAllowance}
              overtimeLogs={overtimeLogs}
              isOnline={isOnline && !offlineFallbackActive}
              onInspectDate={handleInspectDate}
            />
          )}

          {section === 'insights' && (
            <InsightsView
              uid={effectiveUid}
              isOnline={isOnline && !offlineFallbackActive}
              aiAssistantEnabled={Boolean(account?.aiAssistantEnabled)}
              homeTimeZone={homeTimeZone}
              myAvailability={myAvailability}
              shiftTypes={shiftTypes}
              rotaConfig={rotaConfig}
              rotaPatterns={rotaPatterns}
              dayOverrides={dayOverrides}
              manualShifts={manualShifts}
              myPartnerShifts={shifts}
              overtimeLogs={overtimeLogs}
              sleepLogs={sleepLogs}
              wellbeingCheckins={wellbeingCheckins}
              exercisePlans={exercisePlans}
              privateEvents={privateEvents}
              sharedEvents={sharedEvents}
              lifeTasks={lifeTasks}
              habits={habits}
              goals={goals}
              projects={projects}
              savingsGoals={savingsGoals}
              partnership={partnership}
              partnerDisplayName={partnerDisplayName}
              partnerAvailability={partnerAvailability}
              partnerShiftTypes={partnerShiftTypes}
              partnerRotaConfig={partnerRotaConfig}
              partnerRotaPatterns={partnerRotaPatterns}
              partnerManualShifts={partnerManualShifts}
              partnerShifts={partnerShifts}
              partnerSharedEvents={partnerSharedEvents}
              coupleIdeas={coupleIdeas}
              sharedSavingsGoals={sharedSavingsGoals}
              onNavigate={setSection}
              onInspectDate={handleInspectDate}
            />
          )}

          {section === 'setup' && (
            <ShiftSetupView
              uid={effectiveUid}
              shiftTypes={shiftTypes}
              rotaConfig={rotaConfig}
              rotaPatterns={rotaPatterns}
              dayOverrides={dayOverrides}
              manualShifts={manualShifts}
              isOnline={isOnline && !offlineFallbackActive}
              onInspectDate={handleInspectDate}
              onOpenPatternBuilder={() => {
                setEditingPattern(null);
                setShowPatternBuilder(true);
              }}
              onEditPattern={(pattern) => {
                setEditingPattern(pattern);
                setShowPatternBuilder(true);
              }}
              onOpenRosterImport={handleOpenRosterImport}
            />
          )}

          {section === 'together' && account && (
            <TogetherView
              uid={effectiveUid}
              account={account}
              myAvailability={myAvailability}
              partnership={partnership}
              extraPartnerships={partnerships.slice(1)}
              partnerDisplayName={partnerDisplayName}
              partnerAvailability={partnerAvailability}
              myRotaConfig={rotaConfig}
              myRotaPatterns={rotaPatterns}
              myShiftTypes={shiftTypes}
              myDayOverrides={dayOverrides}
              myManualShifts={manualShifts}
              myShifts={shifts}
              partnerRotaConfig={partnerRotaConfig}
              partnerRotaPatterns={partnerRotaPatterns}
              partnerShiftTypes={partnerShiftTypes}
              partnerManualShifts={partnerManualShifts}
              partnerShifts={partnerShifts}
              mySharedEvents={sharedEvents}
              partnerSharedEvents={partnerSharedEvents}
              myInvites={myInvites}
              acceptedInvites={acceptedInvites}
              privateEventsCount={privateEvents.length}
              overtimeLogsCount={overtimeLogs.length}
              wellbeingLogsCount={
                sleepLogs.length + wellbeingCheckins.length + exercisePlans.length
              }
              privateMoneyCount={
                (paySettings ? 1 : 0) +
                moneyEntries.length +
                budgets.length +
                savingsGoals.length
              }
              privateLifeCount={
                lifeTasks.length +
                habits.length +
                goals.length +
                privateShoppingItems.length +
                projects.length
              }
              shoppingItems={shoppingItems}
              coupleIdeas={coupleIdeas}
              householdNotes={householdNotes}
              sharedBills={sharedBills}
              sharedSavingsGoals={sharedSavingsGoals}
              currency={paySettings?.currency || account.currency || 'GBP'}
              initialInviteCode={pendingInviteCode}
              onClearInitialInvite={handleClearInitialInvite}
              onOpenRosterImport={handleOpenRosterImport}
            />
          )}

          {section === 'together' && !account && (
            <div className="rounded-3xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-6 text-sm text-slate-600 dark:text-slate-300">
              Partner linking and shared schedules require an active internet connection. Your
              personal Home screen and Calendar remain available offline.
            </div>
          )}
        </main>
      </div>

      {/* iPhone-First Fixed Bottom Navigation Bar */}
      <nav
        aria-label="Bottom navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-slate-900/[0.08] dark:border-white/[0.08] bg-[#F3F6FB] dark:bg-[#0A1120] pb-safe"
      >
        <div className="grid grid-cols-5 h-[58px] max-w-lg mx-auto">
          {MOBILE_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`tap-press relative min-h-[44px] flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors ${
                  active
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 left-1/2 -translate-x-1/2 w-7 h-[2.5px] rounded-full bg-amber-500 dark:bg-amber-400"
                  />
                )}
                <Icon className="w-[20px] h-[20px] shrink-0" />
                <span
                  className={`text-[11px] leading-none whitespace-nowrap ${
                    active ? 'font-semibold' : 'font-medium'
                  }`}
                >
                  {item.shortLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Editable Repeating Pattern Builder Modal */}
      {showPatternBuilder && (
        <RepeatingPatternModal
          uid={effectiveUid}
          shiftTypes={shiftTypes}
          rotaConfig={rotaConfig}
          rotaPatterns={rotaPatterns}
          editingPattern={editingPattern}
          dayOverrides={dayOverrides}
          manualShifts={manualShifts}
          isOnline={isOnline && !offlineFallbackActive}
          onClose={() => {
            setShowPatternBuilder(false);
            setEditingPattern(null);
          }}
          onInspectDate={handleInspectDate}
        />
      )}

      {/* Quick Add Irregular / Multi-Day Shifts Modal */}
      {quickAddState.open && (
        <QuickAddIrregularModal
          uid={effectiveUid}
          shiftTypes={shiftTypes}
          rotaConfig={rotaConfig}
          rotaPatterns={rotaPatterns}
          dayOverrides={dayOverrides}
          manualShifts={manualShifts}
          isOnline={isOnline && !offlineFallbackActive}
          initialDate={quickAddState.initialDate}
          onClose={() => setQuickAddState({ open: false })}
        />
      )}

      {/* Unified Roster Import Modal (Screenshot via Gemini + .ics + Learned Roster Codes) */}
      {rosterImportModal.open && firebaseUser && (
        <RosterImportModal
          uid={firebaseUser.uid}
          homeTimeZone={homeTimeZone}
          existingPartnerShifts={shifts}
          rosterCodes={rosterCodes}
          initialTab={rosterImportModal.initialTab}
          onClose={() => setRosterImportModal({ open: false })}
          onSaved={(msg) => setImportToast(msg)}
        />
      )}

      {/* Account, Export & Delete Modal */}
      {showAccountModal && account && (
        <AccountModal
          account={account}
          onClose={() => setShowAccountModal(false)}
          onSignOut={handleSignOut}
          onThemePreferenceChanged={(pref) => setThemePref(pref)}
        />
      )}

      <OfflineIndicator />
    </div>
  );
}
