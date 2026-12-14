import type { Timestamp } from 'firebase/firestore';

export type ThemePreference = 'dark' | 'light' | 'system';
export type CurrencyCode = 'USD' | 'GBP' | 'EUR' | 'AUD' | 'CAD';
export type AvailabilityStatus = 'working' | 'sleeping' | 'away' | 'free';
export type ShiftKind = 'shift' | 'trip';
export type ShiftCategory = 'day' | 'night' | 'swing' | 'on_call' | 'travel' | 'off';
export type EventKind = 'event' | 'date_plan' | 'reminder';
export type SleepType = 'night' | 'day_recovery' | 'nap';
export type WellbeingMood = 'great' | 'steady' | 'stretched' | 'drained';
export type MoneyEntryType = 'pay' | 'overtime' | 'expense' | 'bill';
export type Recurrence = 'none' | 'weekly' | 'fortnightly' | 'monthly';
export type TaskPriority = 'low' | 'medium' | 'high';
export type InviteStatus = 'pending' | 'awaiting_confirmation' | 'confirmed' | 'revoked';
export type PartnerShiftSource = 'manual' | 'ics' | 'screenshot';
export type RosterUncertaintyFlag = 'date' | 'time' | 'timezone' | 'unknown_code';

export type ShiftColor =
  | 'amber'
  | 'sky'
  | 'indigo'
  | 'emerald'
  | 'rose'
  | 'violet'
  | 'teal'
  | 'slate';

export type DayOverrideType = 'swap' | 'sickness' | 'annual_leave' | 'overtime';
export type DstTransitionType = 'none' | 'spring_forward' | 'autumn_fall_back';
export type LiveShiftStatus = 'on_shift' | 'on_leave' | 'off';

export type NavSection =
  | 'dashboard'
  | 'calendar'
  | 'wellbeing'
  | 'hours'
  | 'money'
  | 'life'
  | 'insights'
  | 'setup'
  | 'together';
export type LeaveAllowanceUnit = 'days' | 'hours';
export type OvertimeCompensation = 'paid' | 'toil';
export type ExerciseActivityType = 'walk' | 'run' | 'gym' | 'yoga' | 'cycle' | 'swim' | 'home' | 'other';
export type ExerciseIntensity = 'gentle' | 'moderate' | 'strong';
export type GroceryCategory = 'produce' | 'dairy' | 'pantry' | 'household' | 'pharmacy' | 'other';
export type CoupleIdeaCategory = 'food' | 'outdoors' | 'at_home' | 'day_trip' | 'treat';
export type CoupleIdeaDuration = 'quick' | 'half_day' | 'full_day';
export type HouseholdNoteKind = 'note' | 'chore' | 'countdown';
export type PayMode = 'hourly' | 'salaried';
export type BillSplitMode = '50_50' | 'custom' | 'info';
export type ProjectStatus = 'active' | 'on_hold' | 'done';

export interface ShiftType {
  id: string;
  ownerId: string;
  name: string;
  code: string;
  isOff: boolean;
  startTime: string; // HH:MM or '' when isOff
  endTime: string;   // HH:MM or '' when isOff
  unpaidBreakMinutes: number;
  color: ShiftColor;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface RotaConfig {
  ownerId: string;
  patternName: string;
  cycleStartDate: string; // YYYY-MM-DD
  cycleDays: string[];    // Ordered ShiftType IDs (1..84)
  timeZone: string;       // Default 'Europe/London'
  updatedAt?: Timestamp;
}

export interface RotaPattern {
  id: string;
  ownerId: string;
  patternName: string;
  effectiveFrom: string;  // YYYY-MM-DD inclusive start date
  effectiveTo: string;    // YYYY-MM-DD inclusive end date, or '' for ongoing
  cycleStartDate: string; // YYYY-MM-DD anchor date for cycle day 1
  cycleDays: string[];    // Ordered ShiftType IDs (1..84)
  timeZone: string;       // IANA timezone e.g. 'Europe/London'
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface LeaveAllowanceConfig {
  ownerId: string;
  unit: LeaveAllowanceUnit;
  annualAllowance: number;
  carriedOver: number;
  leaveYearStartMonth: number; // 1..12
  leaveYearStartDay: number;   // 1..28
  updatedAt?: Timestamp;
}

export interface OvertimeLog {
  id: string;
  ownerId: string;
  date: string;           // YYYY-MM-DD
  label: string;          // e.g. 'Late stay', 'Extra night'
  startTime: string;      // HH:MM or ''
  endTime: string;        // HH:MM or ''
  minutes: number;        // 1..1440
  multiplier: number;     // 1..5
  compensation: OvertimeCompensation;
  note: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DayOverride {
  id: string;             // Same as date (YYYY-MM-DD)
  ownerId: string;
  date: string;           // YYYY-MM-DD
  overrideType: DayOverrideType;
  shiftTypeId: string;    // Optional reference to a ShiftType
  customLabel: string;
  startTime: string;      // HH:MM or ''
  endTime: string;        // HH:MM or ''
  unpaidBreakMinutes: number;
  note: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ManualShift {
  id: string;
  ownerId: string;
  date: string;           // YYYY-MM-DD
  title: string;
  code: string;
  startTime: string;      // HH:MM
  endTime: string;        // HH:MM (crosses midnight when endTime <= startTime)
  unpaidBreakMinutes: number;
  color: ShiftColor;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ResolvedShiftSource = 'pattern' | 'override' | 'manual';

export interface ResolvedShiftInstance {
  id: string;
  source: ResolvedShiftSource;
  manualShiftId?: string;
  shiftTypeId: string | null;
  date: string;           // YYYY-MM-DD start date in target timezone
  label: string;
  code: string;
  color: ShiftColor;
  startTime: string;      // HH:MM
  endTime: string;        // HH:MM
  endDate: string;        // YYYY-MM-DD (next calendar date if crossesMidnight)
  crossesMidnight: boolean;
  startUtcMs: number;
  endUtcMs: number;
  grossMinutes: number;
  unpaidBreakMinutes: number;
  paidMinutes: number;
  dstTransition: DstTransitionType;
  dstDeltaMinutes: number;
  isOvertime: boolean;
  overrideType: DayOverrideType | null;
  timeZone: string;
}

export interface ShiftClash {
  date: string;           // YYYY-MM-DD of the later-starting shift (or shared date)
  shiftA: ResolvedShiftInstance;
  shiftB: ResolvedShiftInstance;
  overlapMinutes: number;
}

export interface ResolvedRotaDay {
  date: string;           // YYYY-MM-DD in target timezone
  cycleIndex: number | null; // 0-based index in repeating pattern
  shiftTypeId: string | null;
  label: string;
  code: string;
  color: ShiftColor;
  isOff: boolean;
  isLeave: boolean;       // annual_leave or sickness
  isSickness: boolean;
  isOvertime: boolean;
  isOverridden: boolean;
  overrideType: DayOverrideType | null;
  overrideNote: string;
  baseShiftLabel: string | null;
  startTime: string;      // Primary shift HH:MM or ''
  endTime: string;        // Primary shift HH:MM or ''
  endDate: string;        // YYYY-MM-DD (next calendar date if crossesMidnight)
  crossesMidnight: boolean;
  startUtcMs: number | null;
  endUtcMs: number | null;
  grossMinutes: number;   // Total across all working shifts on this date
  unpaidBreakMinutes: number;
  paidMinutes: number;    // Total paid minutes across all working shifts on this date
  dstTransition: DstTransitionType;
  dstDeltaMinutes: number; // -60 on UK Spring Forward, +60 on UK Autumn Fall Back, 0 otherwise
  timeZone: string;
  shifts: ResolvedShiftInstance[]; // All working shifts starting on this date (0, 1, or many)
  manualShiftCount: number;
  clashes: ShiftClash[];  // Any time overlaps involving shifts on this date (including cross-midnight)
  hasClashes: boolean;
}

export interface DaysOffRun {
  startDate: string;      // YYYY-MM-DD
  endDate: string;        // YYYY-MM-DD
  lengthDays: number;
  startsInDays: number;   // 0 if currently in this run of days off
  isCurrent: boolean;
}

export interface DashboardSummary {
  nowMs: number;
  todayDate: string;
  timeZone: string;
  hasAnySchedule: boolean;
  currentStatus: LiveShiftStatus;
  statusHeadline: string;
  statusDetail: string;
  activeShift: ResolvedShiftInstance | null;
  activeShiftRemainingMs: number | null;
  todayDay: ResolvedRotaDay | null;
  nextShift: ResolvedShiftInstance | null;
  nextShiftStartsInMs: number | null;
  next7Days: ResolvedRotaDay[];
  nextDaysOffRun: DaysOffRun | null;
  upcomingClashes: ShiftClash[];
}

export interface TogetherWindow {
  isNow: boolean;
  date: string;           // YYYY-MM-DD in viewer's timezone
  startUtcMs: number;
  endUtcMs: number;
  startTimeLabel: string; // HH:MM
  endTimeLabel: string;   // HH:MM
  durationMinutes: number;
  startsInMs: number;     // 0 when isNow === true
  remainingMs: number;    // > 0 when isNow === true
  isFullDayOff: boolean;  // true when both have 0 shifts overlapping daytime on this date
}

export interface UserAccount {
  uid: string;
  displayName: string;
  email: string;
  themePreference: ThemePreference;
  currency: CurrencyCode;
  defaultHourlyRate: number;
  overtimeMultiplier: number;
  workPattern: string;
  aiAssistantEnabled?: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AvailabilityBuffers {
  travelBeforeMinutes: number;
  travelAfterMinutes: number;
  nightShiftSleepMinutes: number;
}

export interface PartnerAvailability {
  ownerId: string;
  displayName: string;
  status: AvailabilityStatus;
  statusUntil: string;
  label: string;
  homeTimeZone?: string;
  travelBeforeMinutes?: number;
  travelAfterMinutes?: number;
  nightShiftSleepMinutes?: number;
  updatedAt?: Timestamp;
}

export interface PartnerShift {
  id: string;
  ownerId: string;
  title: string;
  kind: ShiftKind;
  shiftCategory: ShiftCategory;
  startAt: string; // Stored as UTC ISO-8601 (e.g. 2026-12-20T06:30:00.000Z)
  endAt: string;   // Stored as UTC ISO-8601
  location: string;
  isAwayFromHome?: boolean;
  source?: PartnerShiftSource;
  externalUid?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PrivateShiftDetail {
  id: string;
  ownerId: string;
  shiftId: string;
  hourlyRate: number;
  overtimeHours: number;
  overtimeMultiplier: number;
  shiftAllowance: number;
  estimatedPay: number;
  privateNotes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PrivateEvent {
  id: string;
  ownerId: string;
  title: string;
  kind: EventKind;
  startAt: string;
  endAt: string;
  location: string;
  notes: string;
  completed: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SharedEvent {
  id: string;
  ownerId: string;
  title: string;
  kind: EventKind;
  startAt: string;
  endAt: string;
  location: string;
  sharedNote: string;
  completed: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SleepLog {
  id: string;
  ownerId: string;
  date: string;
  bedtime: string;
  wakeTime: string;
  durationHours: number;
  quality: number;
  sleepType: SleepType;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface WellbeingCheckin {
  id: string;
  ownerId: string;
  date: string;
  energyLevel: number;
  fatigueLevel: number;
  mood: WellbeingMood;
  caffeineCutoffOk: boolean;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ExercisePlan {
  id: string;
  ownerId: string;
  date: string;
  title: string;
  activityType: ExerciseActivityType;
  startTime: string; // HH:MM or ''
  durationMinutes: number;
  intensity: ExerciseIntensity;
  shiftContext: string;
  completed: boolean;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ShoppingItem {
  id: string;
  pairId: string;
  addedByUid: string;
  addedByName: string;
  name: string;
  quantity: string;
  category: GroceryCategory;
  checked: boolean;
  checkedByName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CoupleIdea {
  id: string;
  pairId: string;
  addedByUid: string;
  addedByName: string;
  title: string;
  category: CoupleIdeaCategory;
  durationBucket: CoupleIdeaDuration;
  notes: string;
  done: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface HouseholdNote {
  id: string;
  pairId: string;
  addedByUid: string;
  addedByName: string;
  text: string;
  kind: HouseholdNoteKind;
  targetDate: string; // YYYY-MM-DD or ''
  done: boolean;
  pinned: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MoneyEntry {
  id: string;
  ownerId: string;
  type: MoneyEntryType;
  title: string;
  category: string;
  amount: number;
  date: string;
  dueDate: string;
  isPaid: boolean;
  recurring: Recurrence;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Budget {
  id: string;
  ownerId: string;
  category: string;
  monthlyLimit: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface LifeTask {
  id: string;
  ownerId: string;
  title: string;
  priority: TaskPriority;
  dueDate: string;
  completed: boolean;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Habit {
  id: string;
  ownerId: string;
  title: string;
  targetPerWeek: number;
  completedDates: string[];
  streakCount: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Goal {
  id: string;
  ownerId: string;
  title: string;
  category: string;
  targetValue: number;
  currentValue: number;
  unit: string;
  targetDate: string;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PrivateNote {
  id: string;
  ownerId: string;
  title: string;
  body: string;
  pinned: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PartnerInvite {
  inviteCode: string;
  inviterUid: string;
  inviterDisplayName: string;
  status: InviteStatus;
  acceptedByUid: string;
  acceptedByDisplayName: string;
  createdAt?: Timestamp;
  expiresAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Partnership {
  pairId: string;
  userA: string;
  userB: string;
  members: [string, string];
  userADisplayName: string;
  userBDisplayName: string;
  inviteCode: string;
  status: 'active';
  linkedAt?: Timestamp;
}

export interface RosterCode {
  id: string;
  ownerId: string;
  code: string; // Uppercase normalized roster code (e.g. E1, L2, SBY, OFF)
  label: string; // Simple label (e.g. Early, Late, Standby, Off)
  isOff: boolean;
  isAwayFromHome: boolean;
  startTime: string; // HH:MM or ''
  endTime: string; // HH:MM or ''
  shiftCategory: ShiftCategory;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PaySettings {
  ownerId: string;
  payMode: PayMode;
  hourlyRate: number;
  annualSalary: number;
  isNetPayEntered: boolean;
  monthlyNetPay: number;
  overtimeMultiplier: number;
  nightPremiumRate: number;       // Extra amount per hour for night shift hours
  weekendPremiumRate: number;     // Extra amount per hour for Saturday/Sunday hours
  bankHolidayMultiplier: number;  // Multiplier for bank holiday shifts
  currency: CurrencyCode;
  updatedAt?: Timestamp;
}

export interface SavingsGoal {
  id: string;
  ownerId: string;
  title: string;
  targetAmount: number;
  currentAmount: number;
  monthlyContribution: number;
  targetDate: string; // YYYY-MM-DD or ''
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PrivateShoppingItem {
  id: string;
  ownerId: string;
  listName: string; // e.g. 'Groceries', 'Pharmacy', or custom list
  name: string;
  quantity: string;
  category: GroceryCategory;
  checked: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface LifeProject {
  id: string;
  ownerId: string;
  title: string;
  status: ProjectStatus;
  targetDate: string; // YYYY-MM-DD or ''
  notes: string;
  checklist: string[]; // Encoded items: '0:Step text' (unchecked) or '1:Step text' (checked)
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SharedBill {
  id: string;
  pairId: string;
  addedByUid: string;
  addedByName: string;
  title: string;
  category: string;
  amount: number;
  dueDate: string; // YYYY-MM-DD or ''
  recurring: Recurrence;
  splitMode: BillSplitMode;
  isPaid: boolean;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SharedSavingsGoal {
  id: string;
  pairId: string;
  addedByUid: string;
  addedByName: string;
  title: string;
  targetAmount: number;
  currentAmount: number;
  monthlyContribution: number;
  targetDate: string; // YYYY-MM-DD or ''
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type DayOffAssistantFocus = 'balanced' | 'rest_recovery' | 'errands_life' | 'together';
export type DayOffSuggestionCategory = 'rest' | 'errand' | 'exercise' | 'together' | 'personal';
export type DayOffSuggestionTarget = 'task' | 'reminder' | 'exercise' | 'shared_date_plan';

export interface DayOffSuggestion {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  title: string;
  category: DayOffSuggestionCategory;
  reason: string;
  suggestedTarget: DayOffSuggestionTarget;
  includesPartner: boolean;
}

export interface DayOffAssistantUsage {
  usedToday: number;
  dailyLimit: number;
  remainingToday: number;
  resetsAtUtc: string;
}

export interface DayOffAssistantResponse {
  summary: string;
  cautionNote: string;
  suggestions: DayOffSuggestion[];
  usage: DayOffAssistantUsage;
}
