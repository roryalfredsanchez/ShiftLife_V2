import React, { useMemo, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Circle,
  Flame,
  FolderKanban,
  ListTodo,
  Lock,
  Plus,
  Share2,
  ShoppingBasket,
  Target,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  Goal,
  GroceryCategory,
  Habit,
  LifeProject,
  LifeTask,
  Partnership,
  PrivateEvent,
  PrivateShoppingItem,
  ProjectStatus,
  ShoppingItem,
  TaskPriority,
  UserAccount,
} from '../types';
import {
  clearCheckedPrivateShoppingItems,
  createEventOrReminder,
  createGoal,
  createHabit,
  createLifeProject,
  createLifeTask,
  createPrivateShoppingItem,
  deleteEventOrReminder,
  deleteGoal,
  deleteHabit,
  deleteLifeProject,
  deleteLifeTask,
  deletePrivateShoppingItem,
  deleteShoppingItem,
  shareShoppingItemWithPartner,
  toggleEventCompleted,
  toggleHabitForDate,
  toggleLifeTask,
  togglePrivateShoppingItem,
  toggleShoppingItemChecked,
  unshareShoppingItemToPrivate,
  updateGoalProgress,
  updateLifeProjectChecklist,
  updateLifeProjectStatus,
} from '../services/firestoreService';
import { formatShortDate } from '../utils/format';
import {
  addDays,
  getIsoDateInTimeZone,
  parseIsoDate,
  resolveWallClockToUtcMs,
} from '../utils/rotaEngine';
import { formatUtcInHomeDateTime, parseUtcOrLocalTimestamp } from '../utils/togetherEngine';
import { decodeChecklistItem, encodeChecklistItem } from '../utils/moneyEngine';

interface LifeViewProps {
  uid: string;
  account: UserAccount;
  homeTimeZone: string;
  tasks: LifeTask[];
  habits: Habit[];
  goals: Goal[];
  privateShoppingItems: PrivateShoppingItem[];
  sharedShoppingItems: ShoppingItem[];
  privateEvents: PrivateEvent[];
  projects: LifeProject[];
  partnership: Partnership | null;
  partnerDisplayName: string;
  onToast: (message: string) => void;
}

type LifeSubTab = 'tasks' | 'habits' | 'goals' | 'shopping' | 'reminders' | 'projects';

const PRIORITY_LABELS: Record<TaskPriority, string> = {
  high: 'High priority',
  medium: 'Medium',
  low: 'Low',
};

const GROCERY_CATEGORY_LABELS: Record<GroceryCategory, string> = {
  produce: 'Produce',
  dairy: 'Dairy',
  pantry: 'Pantry',
  household: 'Household',
  pharmacy: 'Pharmacy',
  other: 'Other',
};

const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  active: 'Active',
  on_hold: 'On hold',
  done: 'Done',
};

const WEEKDAY_LETTERS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

export const LifeView: React.FC<LifeViewProps> = ({
  uid,
  account,
  homeTimeZone,
  tasks,
  habits,
  goals,
  privateShoppingItems,
  sharedShoppingItems,
  privateEvents,
  projects,
  partnership,
  partnerDisplayName,
  onToast,
}) => {
  const todayIso = useMemo(() => getIsoDateInTimeZone(Date.now(), homeTimeZone), [homeTimeZone]);
  const [activeTab, setActiveTab] = useState<LifeSubTab>('tasks');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Tasks state
  const [taskFilter, setTaskFilter] = useState<'active' | 'completed' | 'all'>('active');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskPriority, setTaskPriority] = useState<TaskPriority>('medium');
  const [taskDueDate, setTaskDueDate] = useState('');
  const [taskNotes, setTaskNotes] = useState('');
  const [savingTask, setSavingTask] = useState(false);

  // Habits state
  const [habitTitle, setHabitTitle] = useState('');
  const [habitTarget, setHabitTarget] = useState('5');
  const [savingHabit, setSavingHabit] = useState(false);

  // Goals state
  const [goalTitle, setGoalTitle] = useState('');
  const [goalCategory, setGoalCategory] = useState('Personal');
  const [goalTarget, setGoalTarget] = useState('10');
  const [goalCurrent, setGoalCurrent] = useState('0');
  const [goalUnit, setGoalUnit] = useState('sessions');
  const [goalTargetDate, setGoalTargetDate] = useState('');
  const [goalNotes, setGoalNotes] = useState('');
  const [savingGoal, setSavingGoal] = useState(false);

  // Private Shopping Lists state
  const [selectedListFilter, setSelectedListFilter] = useState<string>('All');
  const [shopListName, setShopListName] = useState('Groceries');
  const [shopItemName, setShopItemName] = useState('');
  const [shopQty, setShopQty] = useState('');
  const [shopCategory, setShopCategory] = useState<GroceryCategory>('produce');
  const [savingShop, setSavingShop] = useState(false);

  // Reminders state (backed by strictly private users/{uid}/privateEvents)
  const [remTitle, setRemTitle] = useState('');
  const [remDate, setRemDate] = useState(todayIso);
  const [remTime, setRemTime] = useState('09:00');
  const [remLocation, setRemLocation] = useState('');
  const [remNotes, setRemNotes] = useState('');
  const [savingRem, setSavingRem] = useState(false);

  // Projects state
  const [projTitle, setProjTitle] = useState('');
  const [projStatus, setProjStatus] = useState<ProjectStatus>('active');
  const [projTargetDate, setProjTargetDate] = useState('');
  const [projNotes, setProjNotes] = useState('');
  const [projFirstStep, setProjFirstStep] = useState('');
  const [savingProj, setSavingProj] = useState(false);
  const [newStepTextByProject, setNewStepTextByProject] = useState<Record<string, string>>({});

  // Last 7 days array for Habits tap tracker
  const last7Days = useMemo(() => {
    const arr: Array<{ iso: string; dayNum: number; weekday: string }> = [];
    for (let offset = -6; offset <= 0; offset++) {
      const iso = addDays(todayIso, offset);
      const { year, month, day } = parseIsoDate(iso);
      const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
      arr.push({ iso, dayNum: day, weekday: WEEKDAY_LETTERS[dow] });
    }
    return arr;
  }, [todayIso]);

  // Summary counters
  const openTasksCount = useMemo(() => tasks.filter((t) => !t.completed).length, [tasks]);
  const habitsDoneToday = useMemo(
    () => habits.filter((h) => h.completedDates.includes(todayIso)).length,
    [habits, todayIso]
  );
  const activeProjectsCount = useMemo(
    () => projects.filter((p) => p.status === 'active').length,
    [projects]
  );
  const openRemindersCount = useMemo(
    () => privateEvents.filter((e) => !e.completed).length,
    [privateEvents]
  );

  // Shopping list names discovered from private items + defaults
  const availableListNames = useMemo(() => {
    const set = new Set<string>(['Groceries', 'Pharmacy', 'Household']);
    for (const item of privateShoppingItems) {
      if (item.listName.trim()) set.add(item.listName.trim());
    }
    return Array.from(set);
  }, [privateShoppingItems]);

  const filteredPrivateShopping = useMemo(() => {
    const list =
      selectedListFilter === 'All'
        ? privateShoppingItems
        : privateShoppingItems.filter((i) => i.listName === selectedListFilter);
    return [...list].sort((a, b) => Number(a.checked) - Number(b.checked));
  }, [privateShoppingItems, selectedListFilter]);

  const filteredTasks = useMemo(() => {
    const priorityRank: Record<TaskPriority, number> = { high: 0, medium: 1, low: 2 };
    return tasks
      .filter((t) => {
        if (taskFilter === 'active') return !t.completed;
        if (taskFilter === 'completed') return t.completed;
        return true;
      })
      .sort((a, b) => {
        if (a.completed !== b.completed) return Number(a.completed) - Number(b.completed);
        if (priorityRank[a.priority] !== priorityRank[b.priority]) {
          return priorityRank[a.priority] - priorityRank[b.priority];
        }
        return (a.dueDate || '9999-99-99').localeCompare(b.dueDate || '9999-99-99');
      });
  }, [tasks, taskFilter]);

  const sortedReminders = useMemo(
    () =>
      [...privateEvents].sort((a, b) => {
        if (a.completed !== b.completed) return Number(a.completed) - Number(b.completed);
        const ta = parseUtcOrLocalTimestamp(a.startAt, homeTimeZone);
        const tb = parseUtcOrLocalTimestamp(b.startAt, homeTimeZone);
        if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
        return a.startAt.localeCompare(b.startAt);
      }),
    [privateEvents, homeTimeZone]
  );

  const runSafely = async (action: () => Promise<void>, fallbackMessage: string) => {
    try {
      await action();
    } catch {
      onToast(fallbackMessage);
    }
  };

  // Handlers
  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim()) return;
    setSavingTask(true);
    try {
      await createLifeTask(uid, {
        title: taskTitle.trim(),
        priority: taskPriority,
        dueDate: taskDueDate,
        notes: taskNotes.trim(),
      });
      setTaskTitle('');
      setTaskDueDate('');
      setTaskNotes('');
      onToast('Task added privately.');
    } catch {
      onToast('Could not save task. Please try again.');
    } finally {
      setSavingTask(false);
    }
  };

  const handleAddHabit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!habitTitle.trim()) return;
    setSavingHabit(true);
    try {
      await createHabit(uid, habitTitle.trim(), Math.min(7, Math.max(1, parseInt(habitTarget, 10) || 5)));
      setHabitTitle('');
      onToast('Habit added privately.');
    } catch {
      onToast('Could not save habit. Please try again.');
    } finally {
      setSavingHabit(false);
    }
  };

  const handleAddGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    const tgt = parseFloat(goalTarget);
    const cur = parseFloat(goalCurrent) || 0;
    if (!goalTitle.trim() || !Number.isFinite(tgt) || tgt <= 0) return;
    setSavingGoal(true);
    try {
      await createGoal(uid, {
        title: goalTitle.trim(),
        category: goalCategory.trim() || 'Personal',
        targetValue: tgt,
        currentValue: Math.max(0, cur),
        unit: goalUnit.trim() || 'steps',
        targetDate: goalTargetDate,
        notes: goalNotes.trim(),
      });
      setGoalTitle('');
      setGoalCurrent('0');
      setGoalTargetDate('');
      setGoalNotes('');
      onToast('Goal added privately.');
    } catch {
      onToast('Could not save goal. Please try again.');
    } finally {
      setSavingGoal(false);
    }
  };

  const handleAddPrivateShoppingItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shopItemName.trim()) return;
    setSavingShop(true);
    try {
      await createPrivateShoppingItem(uid, {
        listName: shopListName.trim() || 'Groceries',
        name: shopItemName.trim(),
        quantity: shopQty.trim(),
        category: shopCategory,
      });
      setShopItemName('');
      setShopQty('');
      onToast('Added to private shopping list.');
    } catch {
      onToast('Could not add shopping item.');
    } finally {
      setSavingShop(false);
    }
  };

  const handleShareShoppingItem = async (item: PrivateShoppingItem) => {
    if (!partnership) return;
    setBusyId(item.id);
    try {
      await shareShoppingItemWithPartner(uid, partnership.pairId, account.displayName, item);
      onToast(`Shared "${item.name}" with ${partnerDisplayName}.`);
    } catch {
      onToast('Could not share shopping item right now.');
    } finally {
      setBusyId(null);
    }
  };

  const handleUnshareShoppingItem = async (item: ShoppingItem) => {
    if (!partnership || item.addedByUid !== uid) return;
    setBusyId(item.id);
    try {
      await unshareShoppingItemToPrivate(
        uid,
        partnership.pairId,
        item,
        selectedListFilter !== 'All' ? selectedListFilter : 'Groceries'
      );
      onToast(`Moved "${item.name}" back to your private list.`);
    } catch {
      onToast('Could not move item back to private.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAddReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!remTitle.trim()) return;
    setSavingRem(true);
    try {
      const utcMs = resolveWallClockToUtcMs(
        remDate || todayIso,
        remTime || '09:00',
        homeTimeZone,
        true
      );
      const startIso = new Date(utcMs).toISOString();
      await createEventOrReminder(uid, {
        title: remTitle.trim(),
        kind: 'reminder',
        startAt: startIso,
        endAt: '',
        location: remLocation.trim(),
        note: remNotes.trim(),
        isShared: false, // Private by default
      });
      setRemTitle('');
      setRemLocation('');
      setRemNotes('');
      onToast('Private reminder saved.');
    } catch {
      onToast('Could not save reminder. Please try again.');
    } finally {
      setSavingRem(false);
    }
  };

  const handleAddProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projTitle.trim()) return;
    setSavingProj(true);
    try {
      const initialSteps = projFirstStep.trim()
        ? [encodeChecklistItem(false, projFirstStep.trim())]
        : [];
      await createLifeProject(uid, {
        title: projTitle.trim(),
        status: projStatus,
        targetDate: projTargetDate,
        notes: projNotes.trim(),
        checklist: initialSteps,
      });
      setProjTitle('');
      setProjTargetDate('');
      setProjNotes('');
      setProjFirstStep('');
      onToast('Project added privately.');
    } catch {
      onToast('Could not save project. Please try again.');
    } finally {
      setSavingProj(false);
    }
  };

  const handleToggleProjectStep = async (project: LifeProject, index: number) => {
    const next = project.checklist.map((raw, i) => {
      if (i !== index) return raw;
      const decoded = decodeChecklistItem(raw);
      return encodeChecklistItem(!decoded.checked, decoded.text);
    });
    await runSafely(
      () => updateLifeProjectChecklist(uid, project.id, next),
      'Could not update checklist.'
    );
  };

  const handleAddProjectStep = async (project: LifeProject) => {
    const text = (newStepTextByProject[project.id] ?? '').trim();
    if (!text) return;
    const next = [...project.checklist, encodeChecklistItem(false, text)].slice(0, 25);
    await runSafely(async () => {
      await updateLifeProjectChecklist(uid, project.id, next);
      setNewStepTextByProject((prev) => ({ ...prev, [project.id]: '' }));
    }, 'Could not add project step.');
  };

  const handleRemoveProjectStep = async (project: LifeProject, index: number) => {
    const next = project.checklist.filter((_, i) => i !== index);
    await runSafely(
      () => updateLifeProjectChecklist(uid, project.id, next),
      'Could not remove project step.'
    );
  };

  const inputClass =
    'w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-100/90 dark:bg-slate-900/70 border border-slate-200/90 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-500/60';
  const cardClass =
    'rounded-2xl bg-white/90 dark:bg-[#0f1729]/85 border border-slate-200/80 dark:border-slate-800/80 shadow-sm backdrop-blur-sm';

  return (
    <div className="space-y-6 pb-8">
      {/* Hero Header Card */}
      <section className="rounded-3xl border border-slate-200/80 dark:border-slate-800/80 bg-white/90 dark:bg-[#0f1729]/90 hero-aurora-indigo p-5 sm:p-6 shadow-sm">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-400">
          <Lock className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
          <span>Private by default · share individual shopping items only when you choose</span>
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-slate-900 dark:text-white mt-1">
          My Life
        </h1>

        <div className="mt-5 grid grid-cols-2 lg:grid-cols-4 gap-3 pt-4 border-t border-slate-200/70 dark:border-slate-800/70">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Open tasks</div>
            <div className="mt-0.5 text-xl font-semibold text-slate-900 dark:text-white tabular-nums">
              {openTasksCount}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Habits today</div>
            <div className="mt-0.5 text-xl font-semibold text-teal-700 dark:text-teal-300 tabular-nums">
              {habitsDoneToday}/{habits.length}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Shopping items</div>
            <div className="mt-0.5 text-xl font-semibold text-slate-900 dark:text-white tabular-nums">
              {privateShoppingItems.filter((i) => !i.checked).length} private
              {partnership && sharedShoppingItems.filter((i) => !i.checked).length > 0
                ? ` · ${sharedShoppingItems.filter((i) => !i.checked).length} shared`
                : ''}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Active projects</div>
            <div className="mt-0.5 text-xl font-semibold text-slate-900 dark:text-white tabular-nums">
              {activeProjectsCount}
            </div>
          </div>
        </div>
      </section>

      {/* 6 Sub-Tabs (scrollable on narrow iPhones, grid on desktop) */}
      <nav
        aria-label="My Life sections"
        className="flex sm:grid sm:grid-cols-6 gap-1.5 overflow-x-auto p-1.5 rounded-2xl bg-white/80 dark:bg-[#0f1729]/80 border border-slate-200/80 dark:border-slate-800/80"
      >
        {(
          [
            { id: 'tasks', label: `Tasks (${openTasksCount})`, icon: ListTodo },
            { id: 'habits', label: 'Habits', icon: Flame },
            { id: 'goals', label: 'Goals', icon: Target },
            { id: 'shopping', label: 'Shopping', icon: ShoppingBasket },
            { id: 'reminders', label: `Reminders (${openRemindersCount})`, icon: Bell },
            { id: 'projects', label: 'Projects', icon: FolderKanban },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`tap-press min-h-[44px] px-3 rounded-xl text-sm font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* TAB 1: TASKS */}
      {activeTab === 'tasks' && (
        <div className="space-y-5">
          <form onSubmit={handleAddTask} className={`${cardClass} p-5 space-y-3.5`}>
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">Add task</h2>
              <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                <Lock className="w-3.5 h-3.5" /> Private
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="What needs doing?"
                maxLength={140}
                className={`${inputClass} sm:col-span-2`}
                required
              />
              <select
                value={taskPriority}
                onChange={(e) => setTaskPriority(e.target.value as TaskPriority)}
                className={inputClass}
              >
                <option value="high">High priority</option>
                <option value="medium">Medium priority</option>
                <option value="low">Low priority</option>
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="date"
                value={taskDueDate}
                onChange={(e) => setTaskDueDate(e.target.value)}
                className={`${inputClass} tabular-nums`}
              />
              <input
                type="text"
                value={taskNotes}
                onChange={(e) => setTaskNotes(e.target.value)}
                placeholder="Notes (optional)"
                maxLength={600}
                className={inputClass}
              />
              <button
                type="submit"
                disabled={savingTask}
                className="tap-press min-h-[44px] px-4 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 font-semibold text-sm inline-flex items-center justify-center gap-2"
              >
                <Plus className="w-4 h-4" />
                <span>{savingTask ? 'Adding...' : 'Add task'}</span>
              </button>
            </div>
          </form>

          <div className={`${cardClass} p-5`}>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">Your tasks</h3>
              <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-900/70 p-1">
                {(['active', 'completed', 'all'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setTaskFilter(f)}
                    className={`tap-press min-h-[34px] px-3 rounded-lg text-xs font-medium capitalize ${
                      taskFilter === f
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            {filteredTasks.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
                No tasks in this view.
              </p>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {filteredTasks.map((task) => (
                  <div key={task.id} className="py-3 flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => toggleLifeTask(uid, task.id, !task.completed)}
                        className="tap-press min-w-[40px] min-h-[40px] -ml-1.5 flex items-center justify-center rounded-xl text-slate-400 hover:text-teal-500"
                        aria-label={task.completed ? `Reopen ${task.title}` : `Complete ${task.title}`}
                      >
                        {task.completed ? (
                          <CheckCircle2 className="w-5 h-5 text-teal-500" />
                        ) : (
                          <Circle className="w-5 h-5" />
                        )}
                      </button>
                      <div className="min-w-0 pt-1.5">
                        <div
                          className={`text-sm font-medium ${
                            task.completed
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {task.title}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          <span
                            className={
                              task.priority === 'high'
                                ? 'text-amber-700 dark:text-amber-300 font-medium'
                                : ''
                            }
                          >
                            {PRIORITY_LABELS[task.priority]}
                          </span>
                          {task.dueDate ? ` · Due ${formatShortDate(task.dueDate)}` : ''}
                        </div>
                        {task.notes && (
                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {task.notes}
                          </div>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => deleteLifeTask(uid, task.id)}
                      className="tap-press min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 shrink-0"
                      aria-label={`Delete ${task.title}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: HABITS */}
      {activeTab === 'habits' && (
        <div className="space-y-5">
          <form onSubmit={handleAddHabit} className={`${cardClass} p-5 space-y-3.5`}>
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">New habit</h2>
              <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                <Lock className="w-3.5 h-3.5" /> Private
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={habitTitle}
                onChange={(e) => setHabitTitle(e.target.value)}
                placeholder="e.g. Drink 2L water, Stretch after shift"
                maxLength={100}
                className={inputClass}
                required
              />
              <select
                value={habitTarget}
                onChange={(e) => setHabitTarget(e.target.value)}
                className={inputClass}
              >
                {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                  <option key={n} value={String(n)}>
                    Target: {n} {n === 1 ? 'day' : 'days'} / week
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={savingHabit}
                className="tap-press min-h-[44px] px-4 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 font-semibold text-sm inline-flex items-center justify-center gap-2"
              >
                <Plus className="w-4 h-4" />
                <span>{savingHabit ? 'Adding...' : 'Add habit'}</span>
              </button>
            </div>
          </form>

          {habits.length === 0 ? (
            <div className={`${cardClass} p-5 text-sm text-slate-500 dark:text-slate-400`}>
              No habits tracked yet. Add a shift-friendly daily or weekly habit above.
            </div>
          ) : (
            <div className="space-y-3">
              {habits.map((habit) => {
                const doneThisWeek = last7Days.filter((d) =>
                  habit.completedDates.includes(d.iso)
                ).length;

                return (
                  <div key={habit.id} className={`${cardClass} p-5 space-y-3.5`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-base font-semibold text-slate-900 dark:text-white">
                          {habit.title}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          {doneThisWeek}/{habit.targetPerWeek} this week · {habit.streakCount} day streak
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          runSafely(() => deleteHabit(uid, habit.id), 'Could not delete habit.')
                        }
                        className="tap-press min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500"
                        aria-label={`Delete habit ${habit.title}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-7 gap-1.5">
                      {last7Days.map((day) => {
                        const done = habit.completedDates.includes(day.iso);
                        const isToday = day.iso === todayIso;
                        return (
                          <button
                            key={day.iso}
                            type="button"
                            onClick={() =>
                              runSafely(
                                () => toggleHabitForDate(uid, habit, day.iso, todayIso),
                                'Could not update habit.'
                              )
                            }
                            className={`tap-press min-h-[52px] rounded-xl border flex flex-col items-center justify-center gap-0.5 tabular-nums ${
                              done
                                ? 'bg-teal-500/15 border-teal-500/50 text-teal-700 dark:text-teal-300 font-semibold'
                                : isToday
                                ? 'bg-amber-500/10 border-amber-500/40 text-slate-900 dark:text-white'
                                : 'bg-slate-50 dark:bg-slate-900/50 border-slate-200/70 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            <span className="text-[11px]">{day.weekday}</span>
                            <span className="text-sm">{day.dayNum}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: GOALS */}
      {activeTab === 'goals' && (
        <div className="space-y-5">
          <form onSubmit={handleAddGoal} className={`${cardClass} p-5 space-y-3.5`}>
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Add personal goal
              </h2>
              <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                <Lock className="w-3.5 h-3.5" /> Private
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                value={goalTitle}
                onChange={(e) => setGoalTitle(e.target.value)}
                placeholder="Goal title (e.g. Read 12 books)"
                maxLength={120}
                className={inputClass}
                required
              />
              <input
                type="text"
                value={goalCategory}
                onChange={(e) => setGoalCategory(e.target.value)}
                placeholder="Category (e.g. Fitness, Learning)"
                maxLength={50}
                className={inputClass}
              />
              <input
                type="number"
                step="any"
                min="1"
                value={goalTarget}
                onChange={(e) => setGoalTarget(e.target.value)}
                placeholder="Target value"
                className={`${inputClass} tabular-nums`}
                required
              />
              <input
                type="text"
                value={goalUnit}
                onChange={(e) => setGoalUnit(e.target.value)}
                placeholder="Unit (e.g. books, km, hrs)"
                maxLength={30}
                className={inputClass}
                required
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="number"
                step="any"
                min="0"
                value={goalCurrent}
                onChange={(e) => setGoalCurrent(e.target.value)}
                placeholder="Current progress"
                className={`${inputClass} tabular-nums`}
              />
              <input
                type="date"
                value={goalTargetDate}
                onChange={(e) => setGoalTargetDate(e.target.value)}
                className={`${inputClass} tabular-nums`}
              />
              <button
                type="submit"
                disabled={savingGoal}
                className="tap-press min-h-[44px] px-4 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 font-semibold text-sm inline-flex items-center justify-center gap-2"
              >
                <Plus className="w-4 h-4" />
                <span>{savingGoal ? 'Saving...' : 'Add goal'}</span>
              </button>
            </div>
          </form>

          {goals.length === 0 ? (
            <div className={`${cardClass} p-5 text-sm text-slate-500 dark:text-slate-400`}>
              No personal goals yet. Add one above to track steady progress alongside your shifts.
            </div>
          ) : (
            <div className="space-y-3">
              {goals.map((goal) => {
                const pct =
                  goal.targetValue > 0
                    ? Math.min(100, Math.round((goal.currentValue / goal.targetValue) * 100))
                    : 0;
                return (
                  <div key={goal.id} className={`${cardClass} p-5 space-y-3`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-base font-semibold text-slate-900 dark:text-white">
                          {goal.title}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          {goal.category} · {goal.currentValue} / {goal.targetValue} {goal.unit} ({pct}%)
                          {goal.targetDate ? ` · Target ${formatShortDate(goal.targetDate)}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => deleteGoal(uid, goal.id)}
                        className="tap-press min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500"
                        aria-label={`Delete goal ${goal.title}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-teal-500 transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          updateGoalProgress(uid, goal.id, Math.max(0, goal.currentValue - 1))
                        }
                        className="tap-press min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 tabular-nums"
                      >
                        -1 {goal.unit}
                      </button>
                      <button
                        type="button"
                        onClick={() => updateGoalProgress(uid, goal.id, goal.currentValue + 1)}
                        className="tap-press min-h-[40px] px-3 rounded-xl bg-teal-500/15 hover:bg-teal-500/25 text-xs font-semibold text-teal-700 dark:text-teal-300 tabular-nums"
                      >
                        +1 {goal.unit}
                      </button>
                      <button
                        type="button"
                        onClick={() => updateGoalProgress(uid, goal.id, goal.currentValue + 5)}
                        className="tap-press min-h-[40px] px-3 rounded-xl bg-teal-500/15 hover:bg-teal-500/25 text-xs font-semibold text-teal-700 dark:text-teal-300 tabular-nums"
                      >
                        +5 {goal.unit}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: SHOPPING LISTS (PRIVATE BY DEFAULT + PER-ITEM OPT-IN SHARING) */}
      {activeTab === 'shopping' && (
        <div className="space-y-5">
          <form onSubmit={handleAddPrivateShoppingItem} className={`${cardClass} p-5 space-y-3.5`}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Add to private shopping list
              </h2>
              <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                <Lock className="w-3.5 h-3.5" /> Private by default
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                value={shopListName}
                onChange={(e) => setShopListName(e.target.value)}
                list="shiftlife-shopping-lists"
                placeholder="List name (e.g. Groceries)"
                maxLength={50}
                className={inputClass}
                required
              />
              <datalist id="shiftlife-shopping-lists">
                {availableListNames.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
              <input
                type="text"
                value={shopItemName}
                onChange={(e) => setShopItemName(e.target.value)}
                placeholder="Item name"
                maxLength={100}
                className={inputClass}
                required
              />
              <input
                type="text"
                value={shopQty}
                onChange={(e) => setShopQty(e.target.value)}
                placeholder="Quantity (e.g. 2 packs)"
                maxLength={30}
                className={inputClass}
              />
              <select
                value={shopCategory}
                onChange={(e) => setShopCategory(e.target.value as GroceryCategory)}
                className={inputClass}
              >
                {(Object.keys(GROCERY_CATEGORY_LABELS) as GroceryCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {GROCERY_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingShop}
                className="tap-press min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 font-semibold text-sm inline-flex items-center gap-2"
              >
                <Plus className="w-4 h-4" />
                <span>{savingShop ? 'Adding...' : 'Add private item'}</span>
              </button>
            </div>
          </form>

          {/* Private Shopping Items */}
          <div className={`${cardClass} p-5 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  My private lists
                </h3>
              </div>
              {filteredPrivateShopping.some((i) => i.checked) && (
                <button
                  type="button"
                  onClick={() =>
                    clearCheckedPrivateShoppingItems(
                      uid,
                      filteredPrivateShopping.filter((i) => i.checked).map((i) => i.id)
                    )
                  }
                  className="tap-press min-h-[36px] px-3 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Clear checked
                </button>
              )}
            </div>

            {/* List Filter Buttons */}
            <div className="flex flex-wrap gap-1.5">
              {['All', ...availableListNames].map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => setSelectedListFilter(name)}
                  className={`tap-press min-h-[36px] px-3 rounded-xl text-xs font-medium border ${
                    selectedListFilter === name
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-amber-500 dark:text-slate-950 dark:border-amber-500'
                      : 'bg-slate-50 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {name}
                </button>
              ))}
            </div>

            {filteredPrivateShopping.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-3">
                No private items in this list yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {filteredPrivateShopping.map((item) => (
                  <div
                    key={item.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => togglePrivateShoppingItem(uid, item.id, !item.checked)}
                        className="tap-press min-w-[40px] min-h-[40px] -ml-1.5 flex items-center justify-center rounded-xl text-slate-400 hover:text-teal-500"
                        aria-label={item.checked ? `Uncheck ${item.name}` : `Check ${item.name}`}
                      >
                        {item.checked ? (
                          <CheckCircle2 className="w-5 h-5 text-teal-500" />
                        ) : (
                          <Circle className="w-5 h-5" />
                        )}
                      </button>
                      <div className="min-w-0">
                        <div
                          className={`text-sm font-medium ${
                            item.checked
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {item.name}
                          {item.quantity ? (
                            <span className="ml-1.5 font-normal text-slate-500 dark:text-slate-400">
                              ({item.quantity})
                            </span>
                          ) : null}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {item.listName} · {GROCERY_CATEGORY_LABELS[item.category]} · Private
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pl-10 sm:pl-0 shrink-0">
                      {partnership && (
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => handleShareShoppingItem(item)}
                          className="tap-press min-h-[40px] px-3 rounded-xl border border-teal-500/40 bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 text-xs font-medium inline-flex items-center gap-1.5"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          <span>Share with {partnerDisplayName}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => deletePrivateShoppingItem(uid, item.id)}
                        className="tap-press min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500"
                        aria-label={`Delete ${item.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Opt-In Shared Shopping List Items */}
          {partnership && (
            <div className={`${cardClass} p-5 space-y-3`}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    Shared with {partnerDisplayName} ({sharedShoppingItems.length})
                  </h3>
                </div>
              </div>

              {sharedShoppingItems.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400 py-2">
                  No shared shopping items right now. Tap &ldquo;Share with {partnerDisplayName}&rdquo; on any private item above to share just that item.
                </p>
              ) : (
                <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                  {sharedShoppingItems.map((item) => (
                    <div
                      key={item.id}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <button
                          type="button"
                          onClick={() =>
                            toggleShoppingItemChecked(
                              partnership.pairId,
                              item.id,
                              !item.checked,
                              !item.checked ? account.displayName : ''
                            )
                          }
                          className="tap-press min-w-[40px] min-h-[40px] -ml-1.5 flex items-center justify-center rounded-xl text-slate-400 hover:text-teal-500"
                          aria-label={item.checked ? `Uncheck ${item.name}` : `Check ${item.name}`}
                        >
                          {item.checked ? (
                            <CheckCircle2 className="w-5 h-5 text-teal-500" />
                          ) : (
                            <Circle className="w-5 h-5" />
                          )}
                        </button>
                        <div className="min-w-0">
                          <div
                            className={`text-sm font-medium ${
                              item.checked
                                ? 'line-through text-slate-400 dark:text-slate-500'
                                : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {item.name}
                            {item.quantity ? (
                              <span className="ml-1.5 font-normal text-slate-500 dark:text-slate-400">
                                ({item.quantity})
                              </span>
                            ) : null}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {GROCERY_CATEGORY_LABELS[item.category]} · Shared by {item.addedByName}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2 pl-10 sm:pl-0 shrink-0">
                        {item.addedByUid === uid && (
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => handleUnshareShoppingItem(item)}
                            className="tap-press min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-medium inline-flex items-center gap-1.5"
                          >
                            <Lock className="w-3.5 h-3.5" />
                            <span>Make private</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            runSafely(
                              () => deleteShoppingItem(partnership.pairId, item.id),
                              'Could not remove shared item.'
                            )
                          }
                          className="tap-press min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500"
                          aria-label={`Delete shared item ${item.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: REMINDERS (PRIVATE BY DEFAULT) */}
      {activeTab === 'reminders' && (
        <div className="space-y-5">
          <form onSubmit={handleAddReminder} className={`${cardClass} p-5 space-y-3.5`}>
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Add private reminder
              </h2>
              <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                <Lock className="w-3.5 h-3.5" /> Private
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={remTitle}
                onChange={(e) => setRemTitle(e.target.value)}
                placeholder="Reminder (e.g. Renew car MOT, GP call)"
                maxLength={120}
                className={inputClass}
                required
              />
              <input
                type="date"
                value={remDate}
                onChange={(e) => setRemDate(e.target.value)}
                className={`${inputClass} tabular-nums`}
                required
              />
              <input
                type="time"
                value={remTime}
                onChange={(e) => setRemTime(e.target.value)}
                className={`${inputClass} tabular-nums`}
                required
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={remLocation}
                onChange={(e) => setRemLocation(e.target.value)}
                placeholder="Location (optional)"
                maxLength={100}
                className={inputClass}
              />
              <input
                type="text"
                value={remNotes}
                onChange={(e) => setRemNotes(e.target.value)}
                placeholder="Notes (optional)"
                maxLength={600}
                className={inputClass}
              />
              <button
                type="submit"
                disabled={savingRem}
                className="tap-press min-h-[44px] px-4 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 font-semibold text-sm inline-flex items-center justify-center gap-2"
              >
                <Plus className="w-4 h-4" />
                <span>{savingRem ? 'Saving...' : 'Save reminder'}</span>
              </button>
            </div>
          </form>

          <div className={`${cardClass} p-5`}>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white mb-3">
              Your private reminders
            </h3>
            {sortedReminders.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-3">
                No private reminders yet. Shared partner reminders stay in Together.
              </p>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {sortedReminders.map((rem) => {
                  const parsedMs = parseUtcOrLocalTimestamp(rem.startAt, homeTimeZone);
                  const formattedWhen = Number.isFinite(parsedMs)
                    ? formatUtcInHomeDateTime(parsedMs, homeTimeZone)
                    : rem.startAt;
                  return (
                    <div key={rem.id} className="py-3 flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <button
                          type="button"
                          onClick={() =>
                            runSafely(
                              () => toggleEventCompleted(uid, rem.id, false, !rem.completed),
                              'Could not update reminder.'
                            )
                          }
                          className="tap-press min-w-[40px] min-h-[40px] -ml-1.5 flex items-center justify-center rounded-xl text-slate-400 hover:text-teal-500"
                          aria-label={rem.completed ? `Reopen ${rem.title}` : `Complete ${rem.title}`}
                        >
                          {rem.completed ? (
                            <CheckCircle2 className="w-5 h-5 text-teal-500" />
                          ) : (
                            <Circle className="w-5 h-5" />
                          )}
                        </button>
                        <div className="min-w-0 pt-1.5">
                          <div
                            className={`text-sm font-medium ${
                              rem.completed
                                ? 'line-through text-slate-400 dark:text-slate-500'
                                : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {rem.title}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                            {formattedWhen}
                            {rem.location ? ` · ${rem.location}` : ''}
                            {' · Private'}
                          </div>
                          {rem.notes && (
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                              {rem.notes}
                            </div>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          runSafely(
                            () => deleteEventOrReminder(uid, rem.id, false),
                            'Could not delete reminder.'
                          )
                        }
                        className="tap-press min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 shrink-0"
                        aria-label={`Delete reminder ${rem.title}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 6: PROJECTS */}
      {activeTab === 'projects' && (
        <div className="space-y-5">
          <form onSubmit={handleAddProject} className={`${cardClass} p-5 space-y-3.5`}>
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Start a personal project
              </h2>
              <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                <Lock className="w-3.5 h-3.5" /> Private
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={projTitle}
                onChange={(e) => setProjTitle(e.target.value)}
                placeholder="Project name (e.g. Spare room refresh)"
                maxLength={120}
                className={inputClass}
                required
              />
              <select
                value={projStatus}
                onChange={(e) => setProjStatus(e.target.value as ProjectStatus)}
                className={inputClass}
              >
                <option value="active">Active</option>
                <option value="on_hold">On hold</option>
                <option value="done">Done</option>
              </select>
              <input
                type="date"
                value={projTargetDate}
                onChange={(e) => setProjTargetDate(e.target.value)}
                className={`${inputClass} tabular-nums`}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={projFirstStep}
                onChange={(e) => setProjFirstStep(e.target.value)}
                placeholder="First checklist step (optional)"
                maxLength={130}
                className={inputClass}
              />
              <input
                type="text"
                value={projNotes}
                onChange={(e) => setProjNotes(e.target.value)}
                placeholder="Notes or links (optional)"
                maxLength={800}
                className={inputClass}
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingProj}
                className="tap-press min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 font-semibold text-sm inline-flex items-center gap-2"
              >
                <Plus className="w-4 h-4" />
                <span>{savingProj ? 'Creating...' : 'Create project'}</span>
              </button>
            </div>
          </form>

          {projects.length === 0 ? (
            <div className={`${cardClass} p-5 text-sm text-slate-500 dark:text-slate-400`}>
              No projects yet. Group multi-step plans (home jobs, study prep, travel admin) with checklists above.
            </div>
          ) : (
            <div className="space-y-4">
              {projects.map((project) => {
                const decodedSteps = project.checklist.map(decodeChecklistItem);
                const doneSteps = decodedSteps.filter((s) => s.checked).length;
                const pct =
                  decodedSteps.length > 0
                    ? Math.round((doneSteps / decodedSteps.length) * 100)
                    : project.status === 'done'
                    ? 100
                    : 0;

                return (
                  <div key={project.id} className={`${cardClass} p-5 space-y-4`}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-base font-semibold text-slate-900 dark:text-white">
                          {project.title}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          {PROJECT_STATUS_LABELS[project.status]}
                          {decodedSteps.length > 0
                            ? ` · ${doneSteps} of ${decodedSteps.length} steps done`
                            : ''}
                          {project.targetDate
                            ? ` · Target ${formatShortDate(project.targetDate)}`
                            : ''}
                        </div>
                        {project.notes && (
                          <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5">
                            {project.notes}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <select
                          value={project.status}
                          onChange={(e) =>
                            updateLifeProjectStatus(uid, project.id, e.target.value as ProjectStatus)
                          }
                          className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200"
                        >
                          <option value="active">Active</option>
                          <option value="on_hold">On hold</option>
                          <option value="done">Done</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => deleteLifeProject(uid, project.id)}
                          className="tap-press min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500"
                          aria-label={`Delete project ${project.title}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {decodedSteps.length > 0 && (
                      <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-teal-500 transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}

                    {/* Project Steps Checklist */}
                    <div className="space-y-1.5">
                      {decodedSteps.map((step, idx) => (
                        <div
                          key={`${project.id}-step-${idx}`}
                          className="flex items-center justify-between gap-2 py-1"
                        >
                          <button
                            type="button"
                            onClick={() => handleToggleProjectStep(project, idx)}
                            className="tap-press flex items-center gap-2.5 text-left min-w-0 flex-1 py-1"
                          >
                            {step.checked ? (
                              <CheckCircle2 className="w-4 h-4 text-teal-500 shrink-0" />
                            ) : (
                              <Circle className="w-4 h-4 text-slate-400 shrink-0" />
                            )}
                            <span
                              className={`text-sm ${
                                step.checked
                                  ? 'line-through text-slate-400 dark:text-slate-500'
                                  : 'text-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {step.text}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveProjectStep(project, idx)}
                            className="tap-press min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-500"
                            aria-label={`Remove step ${step.text}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}

                      {decodedSteps.length < 25 && (
                        <div className="flex items-center gap-2 pt-2">
                          <input
                            type="text"
                            value={newStepTextByProject[project.id] ?? ''}
                            onChange={(e) =>
                              setNewStepTextByProject((prev) => ({
                                ...prev,
                                [project.id]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleAddProjectStep(project);
                              }
                            }}
                            placeholder="Add a step..."
                            maxLength={130}
                            className="flex-1 min-h-[40px] px-3 rounded-xl bg-slate-100/90 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            onClick={() => handleAddProjectStep(project)}
                            className="tap-press min-h-[40px] px-3.5 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-medium"
                          >
                            Add step
                          </button>
                        </div>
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
  );
};
