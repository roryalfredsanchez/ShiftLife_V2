import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Lock,
  PiggyBank,
  Plus,
  Receipt,
  Settings2,
  Share2,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react';
import type {
  BillSplitMode,
  Budget,
  CurrencyCode,
  DayOverride,
  ManualShift,
  MoneyEntry,
  OvertimeLog,
  PartnerShift,
  Partnership,
  PayMode,
  PaySettings,
  Recurrence,
  RotaConfig,
  RotaPattern,
  SavingsGoal,
  SharedBill,
  SharedSavingsGoal,
  ShiftType,
  UserAccount,
} from '../types';
import {
  createBudget,
  createMoneyEntry,
  createSavingsGoal,
  deleteBudget,
  deleteMoneyEntry,
  deleteSavingsGoal,
  deleteSharedBill,
  deleteSharedSavingsGoal,
  savePaySettings,
  shareBillWithPartner,
  shareSavingsGoalWithPartner,
  toggleMoneyEntryPaid,
  toggleSharedBillPaid,
  unshareBillToPrivate,
  unshareSavingsGoalToPrivate,
  updateBudgetLimit,
  updateSavingsGoalAmount,
  updateSharedSavingsGoalAmount,
} from '../services/firestoreService';
import { formatShortDate } from '../utils/format';
import { getIsoDateInTimeZone } from '../utils/rotaEngine';
import {
  computeMonthlyIncomeEstimate,
  computeMonthlyMoneyOverview,
  DEFAULT_PAY_SETTINGS,
  estimateMonthsToSavingsGoal,
  formatCurrencyAmount,
  getCurrencySymbol,
  getMonthlyBillOccurrenceMultiplier,
  getMyBillShareAmount,
  shiftMonth,
} from '../utils/moneyEngine';

interface MoneyViewProps {
  uid: string;
  account: UserAccount;
  homeTimeZone: string;
  paySettings: PaySettings | null;
  moneyEntries: MoneyEntry[];
  budgets: Budget[];
  savingsGoals: SavingsGoal[];
  sharedBills: SharedBill[];
  sharedSavingsGoals: SharedSavingsGoal[];
  partnership: Partnership | null;
  partnerDisplayName: string;
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  shiftTypes: ShiftType[];
  dayOverrides: Record<string, DayOverride>;
  manualShifts: ManualShift[];
  partnerShifts: PartnerShift[];
  overtimeLogs: OvertimeLog[];
  onToast: (message: string) => void;
}

type MoneySubTab = 'pay' | 'bills' | 'budget' | 'savings';

const EXPENSE_CATEGORIES = [
  'Groceries',
  'Transport',
  'Eating out',
  'Housing',
  'Utilities',
  'Health',
  'Subscriptions',
  'Shopping',
  'Personal',
  'Other',
];

const RECURRENCE_LABELS: Record<Recurrence, string> = {
  none: 'One-off',
  weekly: 'Weekly',
  fortnightly: 'Fortnightly',
  monthly: 'Monthly',
};

const SPLIT_MODE_LABELS: Record<BillSplitMode, string> = {
  '50_50': 'Split 50/50',
  custom: 'Custom split',
  info: 'Shared visibility',
};

export const MoneyView: React.FC<MoneyViewProps> = ({
  uid,
  account,
  homeTimeZone,
  paySettings,
  moneyEntries,
  budgets,
  savingsGoals,
  sharedBills,
  sharedSavingsGoals,
  partnership,
  partnerDisplayName,
  rotaConfig,
  rotaPatterns,
  shiftTypes,
  dayOverrides,
  manualShifts,
  partnerShifts,
  overtimeLogs,
  onToast,
}) => {
  const todayIso = useMemo(() => getIsoDateInTimeZone(Date.now(), homeTimeZone), [homeTimeZone]);
  const [selectedPeriod, setSelectedPeriod] = useState<{ year: number; month: number }>(() => {
    const [y, m] = todayIso.split('-').map(Number);
    return { year: y, month: m };
  });
  const [activeTab, setActiveTab] = useState<MoneySubTab>('pay');

  // Effective pay settings (with fallback to account defaults until user saves PaySettings)
  const effectivePaySettings = useMemo<Omit<PaySettings, 'ownerId'>>(() => {
    if (paySettings) {
      return {
        payMode: paySettings.payMode,
        hourlyRate: paySettings.hourlyRate,
        annualSalary: paySettings.annualSalary,
        isNetPayEntered: paySettings.isNetPayEntered,
        monthlyNetPay: paySettings.monthlyNetPay,
        overtimeMultiplier: paySettings.overtimeMultiplier,
        nightPremiumRate: paySettings.nightPremiumRate,
        weekendPremiumRate: paySettings.weekendPremiumRate,
        bankHolidayMultiplier: paySettings.bankHolidayMultiplier,
        currency: paySettings.currency,
      };
    }
    return {
      ...DEFAULT_PAY_SETTINGS,
      hourlyRate: account.defaultHourlyRate > 0 ? account.defaultHourlyRate : DEFAULT_PAY_SETTINGS.hourlyRate,
      currency: account.currency || 'GBP',
    };
  }, [paySettings, account.defaultHourlyRate, account.currency]);

  const currency = effectivePaySettings.currency;
  const currencySym = getCurrencySymbol(currency);

  // Pay settings editor form state
  const [showPayEditor, setShowPayEditor] = useState(!paySettings);
  const [payMode, setPayMode] = useState<PayMode>(effectivePaySettings.payMode);
  const [hourlyRateInput, setHourlyRateInput] = useState(String(effectivePaySettings.hourlyRate));
  const [annualSalaryInput, setAnnualSalaryInput] = useState(String(effectivePaySettings.annualSalary));
  const [isNetPayEntered, setIsNetPayEntered] = useState(effectivePaySettings.isNetPayEntered);
  const [monthlyNetPayInput, setMonthlyNetPayInput] = useState(
    effectivePaySettings.monthlyNetPay > 0 ? String(effectivePaySettings.monthlyNetPay) : ''
  );
  const [otMultiplierInput, setOtMultiplierInput] = useState(String(effectivePaySettings.overtimeMultiplier));
  const [nightPremiumInput, setNightPremiumInput] = useState(String(effectivePaySettings.nightPremiumRate));
  const [weekendPremiumInput, setWeekendPremiumInput] = useState(String(effectivePaySettings.weekendPremiumRate));
  const [bankHolMultInput, setBankHolMultInput] = useState(String(effectivePaySettings.bankHolidayMultiplier));
  const [currencyInput, setCurrencyInput] = useState<CurrencyCode>(effectivePaySettings.currency);
  const [savingPay, setSavingPay] = useState(false);

  useEffect(() => {
    if (!paySettings) return;
    setPayMode(paySettings.payMode);
    setHourlyRateInput(String(paySettings.hourlyRate));
    setAnnualSalaryInput(String(paySettings.annualSalary));
    setIsNetPayEntered(paySettings.isNetPayEntered);
    setMonthlyNetPayInput(paySettings.monthlyNetPay > 0 ? String(paySettings.monthlyNetPay) : '');
    setOtMultiplierInput(String(paySettings.overtimeMultiplier));
    setNightPremiumInput(String(paySettings.nightPremiumRate));
    setWeekendPremiumInput(String(paySettings.weekendPremiumRate));
    setBankHolMultInput(String(paySettings.bankHolidayMultiplier));
    setCurrencyInput(paySettings.currency);
  }, [paySettings]);

  // Extra pay entry form
  const [extraPayTitle, setExtraPayTitle] = useState('');
  const [extraPayAmount, setExtraPayAmount] = useState('');
  const [extraPayDate, setExtraPayDate] = useState(todayIso);
  const [savingExtraPay, setSavingExtraPay] = useState(false);

  // Bill form
  const [billTitle, setBillTitle] = useState('');
  const [billCategory, setBillCategory] = useState('Housing');
  const [billAmount, setBillAmount] = useState('');
  const [billDueDate, setBillDueDate] = useState(todayIso);
  const [billRecurring, setBillRecurring] = useState<Recurrence>('monthly');
  const [billNotes, setBillNotes] = useState('');
  const [savingBill, setSavingBill] = useState(false);

  // Expense form
  const [expTitle, setExpTitle] = useState('');
  const [expCategory, setExpCategory] = useState('Groceries');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(todayIso);
  const [expNotes, setExpNotes] = useState('');
  const [savingExp, setSavingExp] = useState(false);

  // Budget form
  const [budgetCat, setBudgetCat] = useState('Groceries');
  const [budgetLimit, setBudgetLimit] = useState('');
  const [savingBudget, setSavingBudget] = useState(false);

  // Savings goal form
  const [savTitle, setSavTitle] = useState('');
  const [savTarget, setSavTarget] = useState('');
  const [savCurrent, setSavCurrent] = useState('0');
  const [savMonthly, setSavMonthly] = useState('');
  const [savTargetDate, setSavTargetDate] = useState('');
  const [savNotes, setSavNotes] = useState('');
  const [savingGoal, setSavingGoal] = useState(false);
  const [topUpAmounts, setTopUpAmounts] = useState<Record<string, string>>({});

  const [busyId, setBusyId] = useState<string | null>(null);

  // Monthly income & overview calculations
  const income = useMemo(
    () =>
      computeMonthlyIncomeEstimate({
        year: selectedPeriod.year,
        month: selectedPeriod.month,
        paySettings: effectivePaySettings,
        rotaConfig,
        rotaPatterns,
        shiftTypes,
        dayOverrides,
        manualShifts,
        partnerShifts,
        overtimeLogs,
        moneyEntries,
        timeZone: homeTimeZone,
      }),
    [
      selectedPeriod.year,
      selectedPeriod.month,
      effectivePaySettings,
      rotaConfig,
      rotaPatterns,
      shiftTypes,
      dayOverrides,
      manualShifts,
      partnerShifts,
      overtimeLogs,
      moneyEntries,
      homeTimeZone,
    ]
  );

  const overview = useMemo(
    () =>
      computeMonthlyMoneyOverview({
        monthKey: income.monthKey,
        incomeDisplayAmount: income.displayMonthlyIncome,
        moneyEntries,
        budgets,
        savingsGoals,
        sharedBills,
        sharedSavingsGoals,
      }),
    [
      income.monthKey,
      income.displayMonthlyIncome,
      moneyEntries,
      budgets,
      savingsGoals,
      sharedBills,
      sharedSavingsGoals,
    ]
  );

  const extraPayEntries = useMemo(
    () =>
      moneyEntries
        .filter(
          (e) =>
            (e.type === 'pay' || e.type === 'overtime') && e.date.startsWith(income.monthKey)
        )
        .sort((a, b) => b.date.localeCompare(a.date)),
    [moneyEntries, income.monthKey]
  );

  const runSafely = async (action: () => Promise<void>, fallbackMessage: string) => {
    try {
      await action();
    } catch {
      onToast(fallbackMessage);
    }
  };

  const handleSavePaySettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedNetPay = Math.max(0, parseFloat(monthlyNetPayInput) || 0);
    if (isNetPayEntered && parsedNetPay <= 0) {
      onToast('Enter a positive monthly net pay amount, or turn off net pay.');
      return;
    }
    setSavingPay(true);
    try {
      await savePaySettings(uid, {
        payMode,
        hourlyRate: Math.max(0, parseFloat(hourlyRateInput) || 0),
        annualSalary: Math.max(0, parseFloat(annualSalaryInput) || 0),
        isNetPayEntered,
        monthlyNetPay: isNetPayEntered ? parsedNetPay : 0,
        overtimeMultiplier: Math.min(5, Math.max(1, parseFloat(otMultiplierInput) || 1.5)),
        nightPremiumRate: Math.max(0, parseFloat(nightPremiumInput) || 0),
        weekendPremiumRate: Math.max(0, parseFloat(weekendPremiumInput) || 0),
        bankHolidayMultiplier: Math.min(5, Math.max(1, parseFloat(bankHolMultInput) || 2)),
        currency: currencyInput,
      });
      setShowPayEditor(false);
      onToast('Pay & premium settings saved privately.');
    } catch {
      onToast('Could not save pay settings. Please try again.');
    } finally {
      setSavingPay(false);
    }
  };

  const handleAddExtraPay = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(extraPayAmount);
    if (!extraPayTitle.trim() || !Number.isFinite(amt) || amt <= 0) return;
    setSavingExtraPay(true);
    try {
      await createMoneyEntry(uid, {
        type: 'pay',
        title: extraPayTitle.trim(),
        category: 'Extra pay',
        amount: amt,
        date: extraPayDate || todayIso,
        dueDate: '',
        isPaid: true,
        recurring: 'none',
        notes: '',
      });
      setExtraPayTitle('');
      setExtraPayAmount('');
      onToast('Extra pay logged privately.');
    } catch {
      onToast('Could not log extra pay. Please try again.');
    } finally {
      setSavingExtraPay(false);
    }
  };

  const handleAddBill = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(billAmount);
    if (!billTitle.trim() || !Number.isFinite(amt) || amt < 0) return;
    setSavingBill(true);
    try {
      await createMoneyEntry(uid, {
        type: 'bill',
        title: billTitle.trim(),
        category: billCategory.trim() || 'Housing',
        amount: amt,
        date: billDueDate || todayIso,
        dueDate: billDueDate || todayIso,
        isPaid: false,
        recurring: billRecurring,
        notes: billNotes.trim(),
      });
      setBillTitle('');
      setBillAmount('');
      setBillNotes('');
      onToast('Bill added privately.');
    } catch {
      onToast('Could not save bill. Please try again.');
    } finally {
      setSavingBill(false);
    }
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(expAmount);
    if (!expTitle.trim() || !Number.isFinite(amt) || amt <= 0) return;
    setSavingExp(true);
    try {
      await createMoneyEntry(uid, {
        type: 'expense',
        title: expTitle.trim(),
        category: expCategory.trim() || 'General',
        amount: amt,
        date: expDate || todayIso,
        dueDate: '',
        isPaid: true,
        recurring: 'none',
        notes: expNotes.trim(),
      });
      setExpTitle('');
      setExpAmount('');
      setExpNotes('');
      onToast('Expense logged privately.');
    } catch {
      onToast('Could not log expense. Please try again.');
    } finally {
      setSavingExp(false);
    }
  };

  const handleAddBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    const lim = parseFloat(budgetLimit);
    const trimmedCat = budgetCat.trim();
    if (!trimmedCat || !Number.isFinite(lim) || lim <= 0) return;
    setSavingBudget(true);
    try {
      const existing = budgets.find(
        (b) => b.category.trim().toLowerCase() === trimmedCat.toLowerCase()
      );
      if (existing) {
        await updateBudgetLimit(uid, existing.id, lim);
        onToast(`Updated ${existing.category} budget limit.`);
      } else {
        await createBudget(uid, trimmedCat, lim);
        onToast('Monthly budget saved.');
      }
      setBudgetLimit('');
    } catch {
      onToast('Could not save budget. Please try again.');
    } finally {
      setSavingBudget(false);
    }
  };

  const handleAddSavingsGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    const tgt = parseFloat(savTarget);
    const cur = parseFloat(savCurrent) || 0;
    const mon = parseFloat(savMonthly) || 0;
    if (!savTitle.trim() || !Number.isFinite(tgt) || tgt <= 0) return;
    setSavingGoal(true);
    try {
      await createSavingsGoal(uid, {
        title: savTitle.trim(),
        targetAmount: tgt,
        currentAmount: Math.max(0, cur),
        monthlyContribution: Math.max(0, mon),
        targetDate: savTargetDate,
        notes: savNotes.trim(),
      });
      setSavTitle('');
      setSavTarget('');
      setSavCurrent('0');
      setSavMonthly('');
      setSavTargetDate('');
      setSavNotes('');
      onToast('Savings goal added privately.');
    } catch {
      onToast('Could not save savings goal. Please try again.');
    } finally {
      setSavingGoal(false);
    }
  };

  const handleShareBill = async (bill: MoneyEntry) => {
    if (!partnership) return;
    setBusyId(bill.id);
    try {
      await shareBillWithPartner(uid, partnership.pairId, account.displayName, bill, '50_50');
      onToast(`Shared "${bill.title}" with ${partnerDisplayName}.`);
    } catch {
      onToast('Could not share bill right now.');
    } finally {
      setBusyId(null);
    }
  };

  const handleUnshareBill = async (sharedBill: SharedBill) => {
    if (!partnership || sharedBill.addedByUid !== uid) return;
    setBusyId(sharedBill.id);
    try {
      await unshareBillToPrivate(uid, partnership.pairId, sharedBill, todayIso);
      onToast(`Moved "${sharedBill.title}" back to private.`);
    } catch {
      onToast('Only the person who shared this bill can make it private.');
    } finally {
      setBusyId(null);
    }
  };

  const handleShareSavings = async (goal: SavingsGoal) => {
    if (!partnership) return;
    setBusyId(goal.id);
    try {
      await shareSavingsGoalWithPartner(uid, partnership.pairId, account.displayName, goal);
      onToast(`Shared "${goal.title}" with ${partnerDisplayName}.`);
    } catch {
      onToast('Could not share savings goal right now.');
    } finally {
      setBusyId(null);
    }
  };

  const handleUnshareSavings = async (sharedGoal: SharedSavingsGoal) => {
    if (!partnership || sharedGoal.addedByUid !== uid) return;
    setBusyId(sharedGoal.id);
    try {
      await unshareSavingsGoalToPrivate(uid, partnership.pairId, sharedGoal);
      onToast(`Moved "${sharedGoal.title}" back to private.`);
    } catch {
      onToast('Only the person who shared this goal can make it private.');
    } finally {
      setBusyId(null);
    }
  };

  const handleTopUpPrivateGoal = async (goal: SavingsGoal, delta: number) => {
    if (!Number.isFinite(delta) || delta === 0) return;
    setBusyId(goal.id);
    try {
      await updateSavingsGoalAmount(uid, goal.id, Math.max(0, goal.currentAmount + delta));
      onToast(`Updated "${goal.title}".`);
    } catch {
      onToast('Could not update savings goal.');
    } finally {
      setBusyId(null);
    }
  };

  const handleTopUpSharedGoal = async (goal: SharedSavingsGoal, delta: number) => {
    if (!partnership || !Number.isFinite(delta) || delta === 0) return;
    setBusyId(goal.id);
    try {
      await updateSharedSavingsGoalAmount(
        partnership.pairId,
        goal.id,
        Math.max(0, goal.currentAmount + delta)
      );
      onToast(`Updated shared goal "${goal.title}".`);
    } catch {
      onToast('Could not update shared goal. Partnership may have been unlinked.');
    } finally {
      setBusyId(null);
    }
  };

  const inputClass =
    'w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-100/90 dark:bg-slate-900/70 border border-slate-200/90 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-500/60';
  const cardClass =
    'rounded-2xl bg-white/90 dark:bg-[#0f1729]/85 border border-slate-200/80 dark:border-slate-800/80 shadow-sm backdrop-blur-sm';

  return (
    <div className="space-y-6 pb-8">
      {/* Hero Summary Card */}
      <section
        className={`rounded-3xl border border-slate-200/80 dark:border-slate-800/80 p-5 sm:p-6 shadow-sm ${
          income.isBeforeTaxEstimate
            ? 'bg-white/90 dark:bg-[#0f1729]/90 hero-aurora-amber'
            : 'bg-white/90 dark:bg-[#0f1729]/90 hero-aurora-teal'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-400">
              <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              <span>Private by default · share individual bills or savings goals only when you choose</span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 dark:text-white mt-1">
              My Money
            </h1>
          </div>

          {/* Month Selector */}
          <div className="inline-flex items-center gap-1 rounded-xl bg-white/80 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-1">
            <button
              type="button"
              onClick={() =>
                setSelectedPeriod((prev) => shiftMonth(prev.year, prev.month, -1))
              }
              className="tap-press min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Previous month"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-2.5 text-sm font-medium text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
              {income.monthLabel}
            </span>
            <button
              type="button"
              onClick={() =>
                setSelectedPeriod((prev) => shiftMonth(prev.year, prev.month, 1))
              }
              className="tap-press min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Next month"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Hero Income Figure + Unmistakable Tax/Net Basis Label */}
        <div className="mt-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Estimated monthly income
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-3">
              <span className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900 dark:text-white tabular-nums">
                {formatCurrencyAmount(income.displayMonthlyIncome, currency)}
              </span>
              <span
                className={`text-xs font-semibold ${
                  income.isBeforeTaxEstimate
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-teal-700 dark:text-teal-300'
                }`}
              >
                {income.incomeBasisLabel}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              {income.isBeforeTaxEstimate
                ? `Calculated from your ${income.payMode === 'salaried' ? 'annual salary' : `${income.regularHours}h scheduled shifts`}, overtime & shift premiums before tax.`
                : `Schedule gross estimate before tax is ${formatCurrencyAmount(income.grossEstimatedMonthlyIncome, currency)}.`}
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setActiveTab('pay');
              setShowPayEditor((prev) => !prev);
            }}
            className="tap-press inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-semibold text-sm shadow-sm self-start sm:self-end"
          >
            <Settings2 className="w-4 h-4" />
            <span>{showPayEditor && activeTab === 'pay' ? 'Hide pay rates' : 'Edit pay & rates'}</span>
          </button>
        </div>

        {/* 4-Column Cashflow Strip */}
        <div className="mt-5 grid grid-cols-2 lg:grid-cols-4 gap-3 pt-4 border-t border-slate-200/70 dark:border-slate-800/70">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Bills (your share)</div>
            <div className="mt-0.5 text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
              {formatCurrencyAmount(overview.totalBillsMyShare, currency)}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {overview.unpaidBillsCount === 0
                ? 'All paid'
                : `${overview.unpaidBillsCount} unpaid · ${formatCurrencyAmount(overview.unpaidBillsAmount, currency)}`}
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Expenses this month</div>
            <div className="mt-0.5 text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
              {formatCurrencyAmount(overview.totalExpenses, currency)}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {overview.expenses.length} logged · {overview.overBudgetCount > 0 ? `${overview.overBudgetCount} over budget` : 'Budgets on track'}
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Planned savings</div>
            <div className="mt-0.5 text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
              {formatCurrencyAmount(overview.totalPlannedSavingsMonthly, currency)}/mo
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {formatCurrencyAmount(overview.totalSavedAcrossGoals, currency)} saved total
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Estimated left</div>
            <div
              className={`mt-0.5 text-lg font-semibold tabular-nums ${
                overview.estimatedLeftOver >= 0
                  ? 'text-teal-700 dark:text-teal-300'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {formatCurrencyAmount(overview.estimatedLeftOver, currency)}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {income.isBeforeTaxEstimate ? 'Before tax deductions' : 'After net pay plan'}
            </div>
          </div>
        </div>
      </section>

      {/* Segmented Sub-Tabs */}
      <nav
        aria-label="My Money sections"
        className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-1.5 rounded-2xl bg-white/80 dark:bg-[#0f1729]/80 border border-slate-200/80 dark:border-slate-800/80"
      >
        {(
          [
            { id: 'pay', label: 'Pay & rates', icon: Wallet },
            {
              id: 'bills',
              label: `Bills (${overview.privateBills.length + overview.sharedBills.length})`,
              icon: Receipt,
            },
            { id: 'budget', label: 'Expenses & budget', icon: Settings2 },
            {
              id: 'savings',
              label: `Savings (${savingsGoals.length + sharedSavingsGoals.length})`,
              icon: PiggyBank,
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`tap-press min-h-[44px] px-3 rounded-xl text-sm font-medium inline-flex items-center justify-center gap-2 ${
                active
                  ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* TAB 1: PAY & RATES */}
      {activeTab === 'pay' && (
        <div className="space-y-5">
          {/* Monthly Pay Breakdown */}
          <div className={`${cardClass} p-5`}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Monthly pay breakdown · {income.monthLabel}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {income.shiftCount} shifts · {income.regularHours + income.importedHours}h regular · {income.overtimeHours}h paid overtime · {income.nightHours}h night · {income.weekendHours}h weekend
                </p>
              </div>
              <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
                {income.incomeBasisLabel}
              </span>
            </div>

            <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70 text-sm">
              <div className="py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    {income.payMode === 'salaried' ? 'Monthly base salary' : 'Regular shift hours'}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {income.payMode === 'salaried'
                      ? `${formatCurrencyAmount(effectivePaySettings.annualSalary, currency)}/year ÷ 12`
                      : `${income.regularHours + income.importedHours}h × ${formatCurrencyAmount(effectivePaySettings.hourlyRate, currency)}/hr`}
                  </div>
                </div>
                <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                  {formatCurrencyAmount(income.basePay, currency)}
                </span>
              </div>

              <div className="py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="font-medium text-slate-900 dark:text-slate-100">Paid overtime</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {income.overtimeHours}h at default {effectivePaySettings.overtimeMultiplier}x (paid logs & overtime overrides)
                  </div>
                </div>
                <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                  {formatCurrencyAmount(income.overtimePay, currency)}
                </span>
              </div>

              <div className="py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="font-medium text-slate-900 dark:text-slate-100">Night shift premium</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {income.nightHours}h × +{formatCurrencyAmount(effectivePaySettings.nightPremiumRate, currency)}/hr
                  </div>
                </div>
                <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                  {formatCurrencyAmount(income.nightPremiumPay, currency)}
                </span>
              </div>

              <div className="py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="font-medium text-slate-900 dark:text-slate-100">Weekend premium</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {income.weekendHours}h × +{formatCurrencyAmount(effectivePaySettings.weekendPremiumRate, currency)}/hr
                  </div>
                </div>
                <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                  {formatCurrencyAmount(income.weekendPremiumPay, currency)}
                </span>
              </div>

              {income.loggedExtraPay > 0 && (
                <div className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      Logged extra pay & allowances
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {extraPayEntries.length} manual entries in {income.monthLabel}
                    </div>
                  </div>
                  <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                    {formatCurrencyAmount(income.loggedExtraPay, currency)}
                  </span>
                </div>
              )}

              <div className="pt-3.5 flex items-center justify-between gap-3">
                <div className="font-semibold text-slate-900 dark:text-white">
                  Gross schedule estimate (before tax)
                </div>
                <span className="text-base font-semibold text-amber-700 dark:text-amber-300 tabular-nums">
                  {formatCurrencyAmount(income.grossEstimatedMonthlyIncome, currency)}
                </span>
              </div>
            </div>
          </div>

          {/* Pay & Shift Premium Settings Editor */}
          {showPayEditor && (
            <form onSubmit={handleSavePaySettings} className={`${cardClass} p-5 space-y-5`}>
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Pay structure & shift premium rates
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Strictly private — never visible to your partner.
                </p>
              </div>

              {/* Pay Mode Toggle + Currency */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Pay type
                  </label>
                  <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
                    {(['hourly', 'salaried'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setPayMode(mode)}
                        className={`tap-press min-h-[40px] rounded-lg text-sm font-medium ${
                          payMode === mode
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {mode === 'hourly' ? 'Hourly pay' : 'Salaried'}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Currency
                  </label>
                  <select
                    value={currencyInput}
                    onChange={(e) => setCurrencyInput(e.target.value as CurrencyCode)}
                    className={inputClass}
                  >
                    <option value="GBP">GBP (£)</option>
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                    <option value="AUD">AUD (A$)</option>
                    <option value="CAD">CAD (C$)</option>
                  </select>
                </div>
              </div>

              {/* Base Pay Inputs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {payMode === 'hourly' ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                      Base hourly rate ({currencySym}/hr)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="10000"
                      value={hourlyRateInput}
                      onChange={(e) => setHourlyRateInput(e.target.value)}
                      className={`${inputClass} tabular-nums`}
                      required
                    />
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                        Annual gross salary ({currencySym}/year)
                      </label>
                      <input
                        type="number"
                        step="100"
                        min="0"
                        max="10000000"
                        value={annualSalaryInput}
                        onChange={(e) => setAnnualSalaryInput(e.target.value)}
                        className={`${inputClass} tabular-nums`}
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                        Overtime base hourly rate ({currencySym}/hr, optional)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max="10000"
                        value={hourlyRateInput}
                        onChange={(e) => setHourlyRateInput(e.target.value)}
                        placeholder="Auto from salary ÷ 2080"
                        className={`${inputClass} tabular-nums`}
                      />
                    </div>
                  </>
                )}
              </div>

              {/* Overtime & Shift Premium Rates */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Overtime multiplier (x)
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    min="1"
                    max="5"
                    value={otMultiplierInput}
                    onChange={(e) => setOtMultiplierInput(e.target.value)}
                    className={`${inputClass} tabular-nums`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Night premium (+{currencySym}/hr)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="500"
                    value={nightPremiumInput}
                    onChange={(e) => setNightPremiumInput(e.target.value)}
                    className={`${inputClass} tabular-nums`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Weekend premium (+{currencySym}/hr)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="500"
                    value={weekendPremiumInput}
                    onChange={(e) => setWeekendPremiumInput(e.target.value)}
                    className={`${inputClass} tabular-nums`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Bank holiday (x)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="1"
                    max="5"
                    value={bankHolMultInput}
                    onChange={(e) => setBankHolMultInput(e.target.value)}
                    className={`${inputClass} tabular-nums`}
                  />
                </div>
              </div>

              {/* Optional Net Pay Override */}
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200/80 dark:border-slate-800 p-4 space-y-3">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isNetPayEntered}
                    onChange={(e) => setIsNetPayEntered(e.target.checked)}
                    className="mt-1 w-4 h-4 rounded accent-teal-600"
                  />
                  <div>
                    <div className="text-sm font-medium text-slate-900 dark:text-white">
                      Use my entered monthly net (take-home) pay
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Leave unchecked to keep your monthly income clearly labelled as an estimate before tax.
                    </div>
                  </div>
                </label>

                {isNetPayEntered && (
                  <div className="max-w-xs">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                      Monthly net take-home pay ({currencySym})
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="1000000"
                      value={monthlyNetPayInput}
                      onChange={(e) => setMonthlyNetPayInput(e.target.value)}
                      placeholder="e.g. 2450"
                      className={`${inputClass} tabular-nums`}
                      required
                    />
                  </div>
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingPay}
                  className="tap-press min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 font-semibold text-sm"
                >
                  {savingPay ? 'Saving...' : 'Save pay settings'}
                </button>
              </div>
            </form>
          )}

          {/* Log Extra Pay / Shift Allowance */}
          <form onSubmit={handleAddExtraPay} className={`${cardClass} p-5 space-y-4`}>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Log extra pay, bonus or bank holiday allowance
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Added to your {income.monthLabel} pre-tax estimate. Strictly private.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={extraPayTitle}
                onChange={(e) => setExtraPayTitle(e.target.value)}
                placeholder="e.g. Bank holiday uplift, on-call fee"
                maxLength={120}
                className={inputClass}
                required
              />
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={extraPayAmount}
                onChange={(e) => setExtraPayAmount(e.target.value)}
                placeholder={`Amount (${currencySym})`}
                className={`${inputClass} tabular-nums`}
                required
              />
              <input
                type="date"
                value={extraPayDate}
                onChange={(e) => setExtraPayDate(e.target.value)}
                className={`${inputClass} tabular-nums`}
                required
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingExtraPay}
                className="tap-press min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-sm font-medium inline-flex items-center gap-2"
              >
                <Plus className="w-4 h-4" />
                <span>{savingExtraPay ? 'Adding...' : 'Add extra pay'}</span>
              </button>
            </div>

            {extraPayEntries.length > 0 && (
              <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800/70 divide-y divide-slate-200/60 dark:divide-slate-800/60">
                {extraPayEntries.map((entry) => (
                  <div key={entry.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {entry.title}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatShortDate(entry.date)} · Private
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-sm font-semibold text-teal-700 dark:text-teal-300 tabular-nums">
                        +{formatCurrencyAmount(entry.amount, currency)}
                      </span>
                      <button
                        type="button"
                        onClick={() => deleteMoneyEntry(uid, entry.id)}
                        className="tap-press min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        aria-label={`Delete ${entry.title}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </form>
        </div>
      )}

      {/* TAB 2: BILLS (PRIVATE BY DEFAULT + OPT-IN PER-BILL SHARING) */}
      {activeTab === 'bills' && (
        <div className="space-y-5">
          {/* Add Bill Form */}
          <form onSubmit={handleAddBill} className={`${cardClass} p-5 space-y-4`}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Add a bill
              </h2>
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <Lock className="w-3.5 h-3.5" /> Saved privately
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                value={billTitle}
                onChange={(e) => setBillTitle(e.target.value)}
                placeholder="Bill name (e.g. Rent, Broadband)"
                maxLength={120}
                className={inputClass}
                required
              />
              <input
                type="number"
                step="0.01"
                min="0"
                value={billAmount}
                onChange={(e) => setBillAmount(e.target.value)}
                placeholder={`Amount (${currencySym})`}
                className={`${inputClass} tabular-nums`}
                required
              />
              <select
                value={billCategory}
                onChange={(e) => setBillCategory(e.target.value)}
                className={inputClass}
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={billRecurring}
                onChange={(e) => setBillRecurring(e.target.value as Recurrence)}
                className={inputClass}
              >
                <option value="monthly">Monthly</option>
                <option value="weekly">Weekly</option>
                <option value="fortnightly">Fortnightly</option>
                <option value="none">One-off</option>
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                  Due date
                </label>
                <input
                  type="date"
                  value={billDueDate}
                  onChange={(e) => setBillDueDate(e.target.value)}
                  className={`${inputClass} tabular-nums`}
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                  Notes (optional)
                </label>
                <input
                  type="text"
                  value={billNotes}
                  onChange={(e) => setBillNotes(e.target.value)}
                  placeholder="Account reference or reminder"
                  maxLength={400}
                  className={inputClass}
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingBill}
                className="tap-press min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 font-semibold text-sm inline-flex items-center gap-2"
              >
                <Plus className="w-4 h-4" />
                <span>{savingBill ? 'Saving...' : 'Add private bill'}</span>
              </button>
            </div>
          </form>

          {/* Private Bills List */}
          <div className={`${cardClass} p-5`}>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  My private bills
                </h3>
              </div>
              <span className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                {formatCurrencyAmount(overview.totalPrivateBills, currency)}
              </span>
            </div>

            {overview.privateBills.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
                No private bills for {income.monthLabel} yet. Add recurring or one-off bills above.
              </p>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {overview.privateBills.map((bill) => {
                  const mult = getMonthlyBillOccurrenceMultiplier(bill.recurring);
                  return (
                  <div
                    key={bill.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() =>
                          runSafely(
                            () => toggleMoneyEntryPaid(uid, bill.id, !bill.isPaid),
                            'Could not update bill status.'
                          )
                        }
                        className="tap-press min-w-[40px] min-h-[40px] -ml-1.5 flex items-center justify-center rounded-xl text-slate-400 hover:text-teal-500"
                        aria-label={bill.isPaid ? `Mark ${bill.title} unpaid` : `Mark ${bill.title} paid`}
                      >
                        {bill.isPaid ? (
                          <CheckCircle2 className="w-5 h-5 text-teal-500" />
                        ) : (
                          <Circle className="w-5 h-5" />
                        )}
                      </button>
                      <div className="min-w-0">
                        <div
                          className={`text-sm font-medium ${
                            bill.isPaid
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {bill.title}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          {bill.category} · {RECURRENCE_LABELS[bill.recurring]}
                          {bill.dueDate ? ` · Due ${formatShortDate(bill.dueDate)}` : ''}
                          {bill.isPaid ? ' · Paid' : ' · Unpaid'}
                        </div>
                        {bill.notes && (
                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {bill.notes}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-2 pl-10 sm:pl-0 shrink-0">
                      <div className="text-right mr-1">
                        <div className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                          {formatCurrencyAmount(bill.amount, currency)}
                        </div>
                        {mult > 1 && (
                          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            {formatCurrencyAmount(bill.amount * mult, currency)}/mo
                          </div>
                        )}
                      </div>
                      {partnership && (
                        <button
                          type="button"
                          disabled={busyId === bill.id}
                          onClick={() => handleShareBill(bill)}
                          className="tap-press min-h-[40px] px-3 rounded-xl border border-teal-500/40 bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 text-xs font-medium inline-flex items-center gap-1.5"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          <span>Share with {partnerDisplayName}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          runSafely(
                            () => deleteMoneyEntry(uid, bill.id),
                            'Could not delete bill.'
                          )
                        }
                        className="tap-press min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        aria-label={`Delete ${bill.title}`}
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

          {/* Opt-In Shared Bills Section */}
          {partnership && (
            <div className={`${cardClass} p-5`}>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    Shared bills with {partnerDisplayName}
                  </h3>
                </div>
                <span className="text-sm font-semibold text-teal-700 dark:text-teal-300 tabular-nums">
                  Your share: {formatCurrencyAmount(overview.totalSharedBillsMyShare, currency)}
                </span>
              </div>

              {overview.sharedBills.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400 py-3">
                  No shared bills yet. Tap &ldquo;Share with {partnerDisplayName}&rdquo; on any bill above to share just that item.
                </p>
              ) : (
                <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                  {overview.sharedBills.map((sb) => {
                    const isMine = sb.addedByUid === uid;
                    const mult = getMonthlyBillOccurrenceMultiplier(sb.recurring);
                    return (
                    <div
                      key={sb.id}
                      className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={() =>
                            runSafely(
                              () => toggleSharedBillPaid(partnership.pairId, sb.id, !sb.isPaid),
                              'Could not update shared bill.'
                            )
                          }
                          className="tap-press min-w-[40px] min-h-[40px] -ml-1.5 flex items-center justify-center rounded-xl text-slate-400 hover:text-teal-500"
                          aria-label={sb.isPaid ? `Mark ${sb.title} unpaid` : `Mark ${sb.title} paid`}
                        >
                          {sb.isPaid ? (
                            <CheckCircle2 className="w-5 h-5 text-teal-500" />
                          ) : (
                            <Circle className="w-5 h-5" />
                          )}
                        </button>
                        <div className="min-w-0">
                          <div
                            className={`text-sm font-medium ${
                              sb.isPaid
                                ? 'line-through text-slate-400 dark:text-slate-500'
                                : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {sb.title}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                            {sb.category} · {RECURRENCE_LABELS[sb.recurring]} · {SPLIT_MODE_LABELS[sb.splitMode]} · Added by {sb.addedByName}
                            {sb.dueDate ? ` · Due ${formatShortDate(sb.dueDate)}` : ''}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-2 pl-10 sm:pl-0 shrink-0">
                        <div className="text-right mr-1">
                          <div className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                            {formatCurrencyAmount(sb.amount, currency)}
                          </div>
                          {sb.splitMode === '50_50' ? (
                            <div className="text-xs text-teal-700 dark:text-teal-300 tabular-nums">
                              Half: {formatCurrencyAmount(getMyBillShareAmount(sb) * mult, currency)}
                              {mult > 1 ? '/mo' : ''}
                            </div>
                          ) : mult > 1 ? (
                            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                              {formatCurrencyAmount(sb.amount * mult, currency)}/mo
                            </div>
                          ) : null}
                        </div>
                        {isMine ? (
                          <>
                            <button
                              type="button"
                              disabled={busyId === sb.id}
                              onClick={() => handleUnshareBill(sb)}
                              className="tap-press min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-medium inline-flex items-center gap-1.5"
                            >
                              <Lock className="w-3.5 h-3.5" />
                              <span>Make private</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                runSafely(
                                  () => deleteSharedBill(partnership.pairId, sb.id),
                                  'Could not delete shared bill.'
                                )
                              }
                              className="tap-press min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                              aria-label={`Delete shared bill ${sb.title}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        ) : (
                          <span className="text-xs text-slate-400 dark:text-slate-500 px-2">
                            Managed by {sb.addedByName}
                          </span>
                        )}
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: EXPENSES & BUDGET */}
      {activeTab === 'budget' && (
        <div className="space-y-5">
          {/* Quick Log Expense */}
          <form onSubmit={handleAddExpense} className={`${cardClass} p-5 space-y-4`}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Log an expense
              </h2>
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <Lock className="w-3.5 h-3.5" /> Strictly private
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                value={expTitle}
                onChange={(e) => setExpTitle(e.target.value)}
                placeholder="What did you buy?"
                maxLength={120}
                className={inputClass}
                required
              />
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
                placeholder={`Amount (${currencySym})`}
                className={`${inputClass} tabular-nums`}
                required
              />
              <select
                value={expCategory}
                onChange={(e) => setExpCategory(e.target.value)}
                className={inputClass}
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={expDate}
                onChange={(e) => setExpDate(e.target.value)}
                className={`${inputClass} tabular-nums`}
                required
              />
            </div>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                value={expNotes}
                onChange={(e) => setExpNotes(e.target.value)}
                placeholder="Optional note"
                maxLength={400}
                className={inputClass}
              />
              <button
                type="submit"
                disabled={savingExp}
                className="tap-press min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 font-semibold text-sm inline-flex items-center justify-center gap-2 shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{savingExp ? 'Logging...' : 'Log expense'}</span>
              </button>
            </div>
          </form>

          {/* Monthly Budgets */}
          <div className={`${cardClass} p-5 space-y-4`}>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Monthly budgets · {income.monthLabel}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Compares each category limit against your expenses and bills this month.
              </p>
            </div>

            <form onSubmit={handleAddBudget} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <select
                value={budgetCat}
                onChange={(e) => setBudgetCat(e.target.value)}
                className={inputClass}
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input
                type="number"
                step="1"
                min="1"
                value={budgetLimit}
                onChange={(e) => setBudgetLimit(e.target.value)}
                placeholder={`Monthly limit (${currencySym})`}
                className={`${inputClass} tabular-nums`}
                required
              />
              <button
                type="submit"
                disabled={savingBudget}
                className="tap-press min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-sm font-medium inline-flex items-center justify-center gap-2"
              >
                <Plus className="w-4 h-4" />
                <span>{savingBudget ? 'Saving...' : 'Add budget'}</span>
              </button>
            </form>

            {overview.budgetProgress.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-2">
                No monthly budgets set yet. Add limits for categories like Groceries or Eating out.
              </p>
            ) : (
              <div className="space-y-4 pt-2">
                {overview.budgetProgress.map((bp) => {
                  const barWidth = Math.min(100, Math.max(0, bp.percentUsed));
                  const barColor =
                    bp.status === 'over_budget'
                      ? 'bg-rose-500'
                      : bp.status === 'near_limit'
                      ? 'bg-amber-500'
                      : 'bg-teal-500';
                  const statusColor =
                    bp.status === 'over_budget'
                      ? 'text-rose-600 dark:text-rose-400'
                      : bp.status === 'near_limit'
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-teal-700 dark:text-teal-300';

                  return (
                    <div
                      key={bp.budgetId}
                      className="rounded-xl bg-slate-50/80 dark:bg-slate-900/50 border border-slate-200/70 dark:border-slate-800/70 p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-sm font-semibold text-slate-900 dark:text-white">
                            {bp.category}
                          </span>
                          <span className={`ml-2 text-xs font-medium ${statusColor}`}>
                            {bp.statusLabel}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                            {formatCurrencyAmount(bp.spent, currency)} / {formatCurrencyAmount(bp.monthlyLimit, currency)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              runSafely(
                                () => deleteBudget(uid, bp.budgetId),
                                'Could not delete budget.'
                              )
                            }
                            className="tap-press min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-500"
                            aria-label={`Delete ${bp.category} budget`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                      <div className="mt-2 h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                          style={{ width: `${barWidth}%` }}
                        />
                      </div>
                      <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {bp.remaining >= 0
                          ? `${formatCurrencyAmount(bp.remaining, currency)} remaining (${bp.percentUsed}% used)`
                          : `${formatCurrencyAmount(Math.abs(bp.remaining), currency)} over limit (${bp.percentUsed}%)`}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Expenses List for Selected Month */}
          <div className={`${cardClass} p-5`}>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Expenses in {income.monthLabel}
              </h3>
              <span className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                {formatCurrencyAmount(overview.totalExpenses, currency)}
              </span>
            </div>

            {overview.expenses.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-3">
                No expenses logged for {income.monthLabel} yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {[...overview.expenses]
                  .sort((a, b) => b.date.localeCompare(a.date))
                  .map((exp) => (
                    <div key={exp.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {exp.title}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          {exp.category} · {formatShortDate(exp.date)}
                          {exp.notes ? ` · ${exp.notes}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                          {formatCurrencyAmount(exp.amount, currency)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            runSafely(
                              () => deleteMoneyEntry(uid, exp.id),
                              'Could not delete expense.'
                            )
                          }
                          className="tap-press min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500"
                          aria-label={`Delete ${exp.title}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: SAVINGS GOALS (PRIVATE BY DEFAULT + OPT-IN PER-GOAL SHARING) */}
      {activeTab === 'savings' && (
        <div className="space-y-5">
          {/* Create Savings Goal Form */}
          <form onSubmit={handleAddSavingsGoal} className={`${cardClass} p-5 space-y-4`}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                New savings goal
              </h2>
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <Lock className="w-3.5 h-3.5" /> Saved privately
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                value={savTitle}
                onChange={(e) => setSavTitle(e.target.value)}
                placeholder="Goal name (e.g. Emergency fund)"
                maxLength={120}
                className={inputClass}
                required
              />
              <input
                type="number"
                step="1"
                min="1"
                value={savTarget}
                onChange={(e) => setSavTarget(e.target.value)}
                placeholder={`Target (${currencySym})`}
                className={`${inputClass} tabular-nums`}
                required
              />
              <input
                type="number"
                step="1"
                min="0"
                value={savCurrent}
                onChange={(e) => setSavCurrent(e.target.value)}
                placeholder={`Saved so far (${currencySym})`}
                className={`${inputClass} tabular-nums`}
              />
              <input
                type="number"
                step="1"
                min="0"
                value={savMonthly}
                onChange={(e) => setSavMonthly(e.target.value)}
                placeholder={`Monthly plan (${currencySym}/mo)`}
                className={`${inputClass} tabular-nums`}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                  Target date (optional)
                </label>
                <input
                  type="date"
                  value={savTargetDate}
                  onChange={(e) => setSavTargetDate(e.target.value)}
                  className={`${inputClass} tabular-nums`}
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                  Notes (optional)
                </label>
                <input
                  type="text"
                  value={savNotes}
                  onChange={(e) => setSavNotes(e.target.value)}
                  placeholder="Where it is held or motivation"
                  maxLength={400}
                  className={inputClass}
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingGoal}
                className="tap-press min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 font-semibold text-sm inline-flex items-center gap-2"
              >
                <Plus className="w-4 h-4" />
                <span>{savingGoal ? 'Saving...' : 'Create private goal'}</span>
              </button>
            </div>
          </form>

          {/* Private Savings Goals */}
          <div className="space-y-3">
            <div className="flex items-center gap-2 px-1">
              <Lock className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                My private savings goals ({savingsGoals.length})
              </h3>
            </div>

            {savingsGoals.length === 0 ? (
              <div className={`${cardClass} p-5 text-sm text-slate-500 dark:text-slate-400`}>
                No private savings goals yet. Create one above to track progress toward an emergency pot, car, or holiday.
              </div>
            ) : (
              savingsGoals.map((goal) => {
                const pct =
                  goal.targetAmount > 0
                    ? Math.min(100, Math.round((goal.currentAmount / goal.targetAmount) * 100))
                    : 0;
                const monthsLeft = estimateMonthsToSavingsGoal(
                  goal.currentAmount,
                  goal.targetAmount,
                  goal.monthlyContribution
                );
                const customVal = topUpAmounts[goal.id] ?? '';

                return (
                  <div key={goal.id} className={`${cardClass} p-5 space-y-3.5`}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-base font-semibold text-slate-900 dark:text-white">
                          {goal.title}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          Private · {pct}% funded
                          {goal.monthlyContribution > 0
                            ? ` · ${formatCurrencyAmount(goal.monthlyContribution, currency)}/mo`
                            : ''}
                          {monthsLeft === 0
                            ? ' · Goal reached'
                            : monthsLeft !== null
                            ? ` · ~${monthsLeft} mo left`
                            : ''}
                          {goal.targetDate ? ` · Target ${formatShortDate(goal.targetDate)}` : ''}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {partnership && (
                          <button
                            type="button"
                            disabled={busyId === goal.id}
                            onClick={() => handleShareSavings(goal)}
                            className="tap-press min-h-[40px] px-3 rounded-xl border border-teal-500/40 bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 text-xs font-medium inline-flex items-center gap-1.5"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                            <span>Share with {partnerDisplayName}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            runSafely(
                              () => deleteSavingsGoal(uid, goal.id),
                              'Could not delete savings goal.'
                            )
                          }
                          className="tap-press min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500"
                          aria-label={`Delete ${goal.title}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-baseline justify-between text-sm tabular-nums mb-1.5">
                        <span className="font-semibold text-teal-700 dark:text-teal-300">
                          {formatCurrencyAmount(goal.currentAmount, currency)}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          of {formatCurrencyAmount(goal.targetAmount, currency)}
                        </span>
                      </div>
                      <div className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-teal-500 transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>

                    {/* Quick Top-Up Row */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {[25, 50, 100].map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          disabled={busyId === goal.id}
                          onClick={() => handleTopUpPrivateGoal(goal, amt)}
                          className="tap-press min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 tabular-nums"
                        >
                          +{currencySym}
                          {amt}
                        </button>
                      ))}
                      <div className="flex items-center gap-1.5 ml-auto">
                        <input
                          type="number"
                          step="1"
                          value={customVal}
                          onChange={(e) =>
                            setTopUpAmounts((prev) => ({ ...prev, [goal.id]: e.target.value }))
                          }
                          placeholder={`+${currencySym} custom`}
                          className="w-28 min-h-[40px] px-2.5 rounded-xl bg-slate-100 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 tabular-nums"
                        />
                        <button
                          type="button"
                          disabled={busyId === goal.id || !customVal}
                          onClick={async () => {
                            const delta = parseFloat(customVal);
                            if (!Number.isFinite(delta) || delta === 0) return;
                            await handleTopUpPrivateGoal(goal, delta);
                            setTopUpAmounts((prev) => ({ ...prev, [goal.id]: '' }));
                          }}
                          className="tap-press min-h-[40px] px-3 rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 text-xs font-semibold disabled:opacity-40"
                        >
                          Add
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Opt-In Shared Savings Goals */}
          {partnership && (
            <div className="space-y-3 pt-2">
              <div className="flex items-center gap-2 px-1">
                <Users className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Shared savings goals with {partnerDisplayName} ({sharedSavingsGoals.length})
                </h3>
              </div>

              {sharedSavingsGoals.length === 0 ? (
                <div className={`${cardClass} p-5 text-sm text-slate-500 dark:text-slate-400`}>
                  No shared savings goals yet. Tap &ldquo;Share with {partnerDisplayName}&rdquo; on any private goal above to save together.
                </div>
              ) : (
                sharedSavingsGoals.map((goal) => {
                  const pct =
                    goal.targetAmount > 0
                      ? Math.min(100, Math.round((goal.currentAmount / goal.targetAmount) * 100))
                      : 0;
                  const monthsLeft = estimateMonthsToSavingsGoal(
                    goal.currentAmount,
                    goal.targetAmount,
                    goal.monthlyContribution
                  );
                  const customVal = topUpAmounts[goal.id] ?? '';

                  return (
                    <div key={goal.id} className={`${cardClass} p-5 space-y-3.5`}>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-base font-semibold text-slate-900 dark:text-white">
                            {goal.title}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                            Shared with {partnerDisplayName} · Started by {goal.addedByName} · {pct}% funded
                            {monthsLeft === 0
                              ? ' · Goal reached'
                              : monthsLeft !== null
                              ? ` · ~${monthsLeft} mo left`
                              : ''}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          {goal.addedByUid === uid ? (
                            <>
                              <button
                                type="button"
                                disabled={busyId === goal.id}
                                onClick={() => handleUnshareSavings(goal)}
                                className="tap-press min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-medium inline-flex items-center gap-1.5"
                              >
                                <Lock className="w-3.5 h-3.5" />
                                <span>Make private</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  runSafely(
                                    () => deleteSharedSavingsGoal(partnership.pairId, goal.id),
                                    'Could not delete shared savings goal.'
                                  )
                                }
                                className="tap-press min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500"
                                aria-label={`Delete shared goal ${goal.title}`}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          ) : (
                            <span className="text-xs text-slate-400 dark:text-slate-500 px-2">
                              Managed by {goal.addedByName}
                            </span>
                          )}
                        </div>
                      </div>

                      <div>
                        <div className="flex items-baseline justify-between text-sm tabular-nums mb-1.5">
                          <span className="font-semibold text-teal-700 dark:text-teal-300">
                            {formatCurrencyAmount(goal.currentAmount, currency)}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            of {formatCurrencyAmount(goal.targetAmount, currency)}
                          </span>
                        </div>
                        <div className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-teal-500 transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {[25, 50, 100].map((amt) => (
                          <button
                            key={amt}
                            type="button"
                            disabled={busyId === goal.id}
                            onClick={() => handleTopUpSharedGoal(goal, amt)}
                            className="tap-press min-h-[40px] px-3 rounded-xl bg-teal-500/10 hover:bg-teal-500/20 text-xs font-semibold text-teal-700 dark:text-teal-300 tabular-nums"
                          >
                            +{currencySym}
                            {amt}
                          </button>
                        ))}
                        <div className="flex items-center gap-1.5 ml-auto">
                          <input
                            type="number"
                            step="1"
                            value={customVal}
                            onChange={(e) =>
                              setTopUpAmounts((prev) => ({ ...prev, [goal.id]: e.target.value }))
                            }
                            placeholder={`+${currencySym} custom`}
                            className="w-28 min-h-[40px] px-2.5 rounded-xl bg-slate-100 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 tabular-nums"
                          />
                          <button
                            type="button"
                            disabled={busyId === goal.id || !customVal}
                            onClick={async () => {
                              const delta = parseFloat(customVal);
                              if (!Number.isFinite(delta) || delta === 0) return;
                              await handleTopUpSharedGoal(goal, delta);
                              setTopUpAmounts((prev) => ({ ...prev, [goal.id]: '' }));
                            }}
                            className="tap-press min-h-[40px] px-3 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold disabled:opacity-40"
                          >
                            Add
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
