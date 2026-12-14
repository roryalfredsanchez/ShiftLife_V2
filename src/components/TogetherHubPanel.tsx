import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Compass,
  Dices,
  Pin,
  Plus,
  ShoppingBasket,
  Sparkles,
  StickyNote,
  Trash2,
  Wallet,
} from 'lucide-react';
import type {
  CoupleIdea,
  CoupleIdeaCategory,
  CoupleIdeaDuration,
  CurrencyCode,
  GroceryCategory,
  HouseholdNote,
  HouseholdNoteKind,
  SharedBill,
  SharedSavingsGoal,
  ShoppingItem,
} from '../types';
import {
  addCoupleIdea,
  addHouseholdNote,
  addShoppingItem,
  clearCheckedShoppingItems,
  deleteCoupleIdea,
  deleteHouseholdNote,
  deleteShoppingItem,
  toggleCoupleIdeaDone,
  toggleSharedBillPaid,
  toggleShoppingItemChecked,
  updateHouseholdNote,
  updateSharedSavingsGoalAmount,
} from '../services/firestoreService';
import { formatCurrencyAmount, getCurrencySymbol, getMyBillShareAmount } from '../utils/moneyEngine';
import { diffDays, getIsoDateInTimeZone } from '../utils/rotaEngine';

interface Props {
  pairId: string;
  uid: string;
  myDisplayName: string;
  partnerFirstName: string;
  homeTimeZone: string;
  nextTogetherLengthHours: number | null;
  shoppingItems: ShoppingItem[];
  coupleIdeas: CoupleIdea[];
  householdNotes: HouseholdNote[];
  sharedBills?: SharedBill[];
  sharedSavingsGoals?: SharedSavingsGoal[];
  currency?: CurrencyCode;
}

const GROCERY_CATEGORIES: Array<{ value: GroceryCategory; label: string }> = [
  { value: 'produce', label: 'Fruit & veg' },
  { value: 'dairy', label: 'Dairy & fridge' },
  { value: 'pantry', label: 'Pantry' },
  { value: 'household', label: 'Household' },
  { value: 'pharmacy', label: 'Pharmacy' },
  { value: 'other', label: 'Other' },
];

const QUICK_STAPLES: Array<{ name: string; category: GroceryCategory }> = [
  { name: 'Milk', category: 'dairy' },
  { name: 'Eggs', category: 'dairy' },
  { name: 'Bread', category: 'pantry' },
  { name: 'Coffee', category: 'pantry' },
  { name: 'Fruit', category: 'produce' },
  { name: 'Bin bags', category: 'household' },
];

const IDEA_CATEGORIES: Array<{ value: CoupleIdeaCategory; label: string }> = [
  { value: 'food', label: 'Food & drink' },
  { value: 'outdoors', label: 'Outdoors' },
  { value: 'at_home', label: 'At home' },
  { value: 'day_trip', label: 'Day trip' },
  { value: 'treat', label: 'Treat' },
];

const IDEA_DURATIONS: Array<{ value: CoupleIdeaDuration; label: string }> = [
  { value: 'quick', label: '1–3 hours' },
  { value: 'half_day', label: 'Half day' },
  { value: 'full_day', label: 'Full day' },
];

const NOTE_KINDS: Array<{ value: HouseholdNoteKind; label: string }> = [
  { value: 'note', label: 'Note' },
  { value: 'chore', label: 'Chore' },
  { value: 'countdown', label: 'Countdown' },
];

export const TogetherHubPanel: React.FC<Props> = ({
  pairId,
  uid,
  myDisplayName,
  partnerFirstName,
  homeTimeZone,
  nextTogetherLengthHours,
  shoppingItems,
  coupleIdeas,
  householdNotes,
  sharedBills = [],
  sharedSavingsGoals = [],
  currency = 'GBP',
}) => {
  const [activeTab, setActiveTab] = useState<'shopping' | 'ideas' | 'board' | 'money'>('shopping');
  const currencySym = getCurrencySymbol(currency);
  const todayIso = useMemo(() => getIsoDateInTimeZone(Date.now(), homeTimeZone), [homeTimeZone]);

  // Shopping state
  const [itemName, setItemName] = useState('');
  const [itemQty, setItemQty] = useState('');
  const [itemCat, setItemCat] = useState<GroceryCategory>('produce');
  const [addingItem, setAddingItem] = useState(false);

  // Couple ideas state
  const [ideaTitle, setIdeaTitle] = useState('');
  const [ideaCat, setIdeaCat] = useState<CoupleIdeaCategory>('food');
  const [ideaDur, setIdeaDur] = useState<CoupleIdeaDuration>('quick');
  const [ideaNotes, setIdeaNotes] = useState('');
  const [addingIdea, setAddingIdea] = useState(false);
  const [pickedIdeaId, setPickedIdeaId] = useState<string | null>(null);

  // Home board state
  const [noteText, setNoteText] = useState('');
  const [noteKind, setNoteKind] = useState<HouseholdNoteKind>('note');
  const [noteDate, setNoteDate] = useState('');
  const [addingNote, setAddingNote] = useState(false);
  const [hubError, setHubError] = useState<string | null>(null);

  const myFirstName = myDisplayName.trim().split(/\s+/)[0] || 'Me';

  // Grouped shopping items
  const uncheckedShopping = useMemo(
    () => shoppingItems.filter((i) => !i.checked),
    [shoppingItems]
  );
  const checkedShopping = useMemo(
    () => shoppingItems.filter((i) => i.checked),
    [shoppingItems]
  );

  const groupedUnchecked = useMemo(() => {
    const groups: Array<{ category: GroceryCategory; label: string; items: ShoppingItem[] }> = [];
    for (const cat of GROCERY_CATEGORIES) {
      const items = uncheckedShopping
        .filter((i) => i.category === cat.value)
        .sort((a, b) => a.name.localeCompare(b.name));
      if (items.length > 0) {
        groups.push({ category: cat.value, label: cat.label, items });
      }
    }
    return groups;
  }, [uncheckedShopping]);

  const unfinishedIdeas = useMemo(() => coupleIdeas.filter((i) => !i.done), [coupleIdeas]);
  const finishedIdeas = useMemo(() => coupleIdeas.filter((i) => i.done), [coupleIdeas]);

  const sortedNotes = useMemo(() => {
    return [...householdNotes].sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return (a.targetDate || '9999').localeCompare(b.targetDate || '9999');
    });
  }, [householdNotes]);

  const handleAddShopping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemName.trim()) return;
    setAddingItem(true);
    setHubError(null);
    try {
      await addShoppingItem(pairId, uid, myFirstName, {
        name: itemName.trim(),
        quantity: itemQty.trim(),
        category: itemCat,
      });
      setItemName('');
      setItemQty('');
    } catch {
      setHubError('Could not add item. Your partnership may have been unlinked.');
    } finally {
      setAddingItem(false);
    }
  };

  const handleQuickAddStaple = async (staple: { name: string; category: GroceryCategory }) => {
    setHubError(null);
    try {
      await addShoppingItem(pairId, uid, myFirstName, {
        name: staple.name,
        quantity: '',
        category: staple.category,
      });
    } catch {
      setHubError('Could not add item right now.');
    }
  };

  const handleAddIdea = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ideaTitle.trim()) return;
    setAddingIdea(true);
    setHubError(null);
    try {
      await addCoupleIdea(pairId, uid, myFirstName, {
        title: ideaTitle.trim(),
        category: ideaCat,
        durationBucket: ideaDur,
        notes: ideaNotes.trim(),
      });
      setIdeaTitle('');
      setIdeaNotes('');
    } catch {
      setHubError('Could not save idea right now.');
    } finally {
      setAddingIdea(false);
    }
  };

  const handlePickIdeaForNextWindow = () => {
    if (unfinishedIdeas.length === 0) return;
    let pool = unfinishedIdeas;
    if (nextTogetherLengthHours !== null) {
      const matching = unfinishedIdeas.filter((idea) => {
        if (nextTogetherLengthHours < 3.5) return idea.durationBucket === 'quick';
        if (nextTogetherLengthHours < 7) return idea.durationBucket !== 'full_day';
        return true;
      });
      if (matching.length > 0) pool = matching;
    }
    const candidates =
      pool.length > 1 && pickedIdeaId ? pool.filter((i) => i.id !== pickedIdeaId) : pool;
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    if (chosen) setPickedIdeaId(chosen.id);
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteText.trim()) return;
    setAddingNote(true);
    setHubError(null);
    try {
      await addHouseholdNote(pairId, uid, myFirstName, {
        text: noteText.trim(),
        kind: noteKind,
        targetDate: noteDate,
        pinned: noteKind === 'countdown',
      });
      setNoteText('');
      setNoteDate('');
    } catch {
      setHubError('Could not save note right now.');
    } finally {
      setAddingNote(false);
    }
  };

  const pickedIdea = coupleIdeas.find((i) => i.id === pickedIdeaId) ?? null;

  return (
    <section
      aria-label="Shared couple hub"
      className="rounded-3xl border border-teal-200/70 dark:border-teal-400/20 bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 shadow-sm space-y-5"
    >
      {hubError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300"
        >
          {hubError}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Shared home &amp; fun
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Live sync between you and {partnerFirstName} — both of you can add and tick off
          </p>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 rounded-2xl bg-slate-100 p-1 dark:bg-[#081020]">
        <button
          type="button"
          onClick={() => setActiveTab('shopping')}
          className={`tap-press flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-semibold transition sm:text-sm cursor-pointer ${
            activeTab === 'shopping'
              ? 'bg-white text-slate-900 shadow-xs dark:bg-[#172642] dark:text-white'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <ShoppingBasket className="h-4 w-4 text-teal-500 shrink-0" />
          <span>Shopping ({uncheckedShopping.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('money')}
          className={`tap-press flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-semibold transition sm:text-sm cursor-pointer ${
            activeTab === 'money'
              ? 'bg-white text-slate-900 shadow-xs dark:bg-[#172642] dark:text-white'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <Wallet className="h-4 w-4 text-emerald-500 shrink-0" />
          <span>Shared money ({sharedBills.length + sharedSavingsGoals.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('ideas')}
          className={`tap-press flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-semibold transition sm:text-sm cursor-pointer ${
            activeTab === 'ideas'
              ? 'bg-white text-slate-900 shadow-xs dark:bg-[#172642] dark:text-white'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <Compass className="h-4 w-4 text-amber-500 shrink-0" />
          <span>Ideas ({unfinishedIdeas.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('board')}
          className={`tap-press flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-semibold transition sm:text-sm cursor-pointer ${
            activeTab === 'board'
              ? 'bg-white text-slate-900 shadow-xs dark:bg-[#172642] dark:text-white'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <StickyNote className="h-4 w-4 text-indigo-400 shrink-0" />
          <span>Home board ({sortedNotes.filter((n) => !n.done).length})</span>
        </button>
      </div>

      {/* TAB 1: SHARED SHOPPING & GROCERY LIST */}
      {activeTab === 'shopping' && (
        <div className="space-y-4">
          <form onSubmit={handleAddShopping} className="space-y-2.5">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                maxLength={100}
                placeholder="Add grocery or household item…"
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-[#081020] dark:text-white"
              />
              <input
                type="text"
                value={itemQty}
                onChange={(e) => setItemQty(e.target.value)}
                maxLength={30}
                placeholder="Qty (e.g. 2)"
                className="min-h-[44px] sm:w-28 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-[#081020] dark:text-white"
              />
              <select
                value={itemCat}
                onChange={(e) => setItemCat(e.target.value as GroceryCategory)}
                aria-label="Grocery category"
                className="min-h-[44px] sm:w-36 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-[#081020] dark:text-white"
              >
                {GROCERY_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={addingItem || !itemName.trim()}
                className="tap-press flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-40 cursor-pointer shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>Add</span>
              </button>
            </div>
          </form>

          {/* 1-Tap Common Essentials */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-500 dark:text-slate-400 mr-1">Quick add:</span>
            {QUICK_STAPLES.map((staple) => (
              <button
                key={staple.name}
                type="button"
                onClick={() => handleQuickAddStaple(staple)}
                className="tap-press min-h-[34px] rounded-xl bg-slate-100 hover:bg-teal-500/15 px-2.5 text-xs font-medium text-slate-700 hover:text-teal-700 dark:bg-[#15233D] dark:text-slate-200 dark:hover:text-teal-300 cursor-pointer"
              >
                + {staple.name}
              </button>
            ))}
          </div>

          {shoppingItems.length === 0 ? (
            <p className="rounded-2xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500 dark:bg-[#081020]/70 dark:text-slate-400">
              Your shared shopping list is empty. Add groceries above and either of you can tick them off in the shop.
            </p>
          ) : (
            <div className="space-y-4">
              {groupedUnchecked.map((group) => (
                <div key={group.category} className="space-y-1.5">
                  <p className="text-xs font-semibold text-teal-700 dark:text-teal-300">
                    {group.label}
                  </p>
                  <div className="space-y-1.5">
                    {group.items.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded-2xl bg-slate-50 px-3 py-2 dark:bg-[#081020]/75"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            toggleShoppingItemChecked(pairId, item.id, true, myFirstName)
                          }
                          className="flex min-h-[40px] min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                        >
                          <Circle className="h-5 w-5 shrink-0 text-slate-400" />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-slate-900 dark:text-white">
                              {item.name}
                              {item.quantity ? (
                                <span className="ml-1.5 text-xs font-normal text-slate-500 dark:text-slate-400">
                                  ({item.quantity})
                                </span>
                              ) : null}
                            </p>
                            <p className="text-[11px] text-slate-400">Added by {item.addedByName}</p>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteShoppingItem(pairId, item.id)}
                          aria-label={`Remove ${item.name}`}
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/10 hover:text-rose-500 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}

              {checkedShopping.length > 0 && (
                <div className="border-t border-slate-200/70 pt-3 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      In basket ({checkedShopping.length})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        clearCheckedShoppingItems(
                          pairId,
                          checkedShopping.map((i) => i.id)
                        )
                      }
                      className="text-xs font-semibold text-rose-600 hover:underline dark:text-rose-400 cursor-pointer"
                    >
                      Clear bought
                    </button>
                  </div>
                  <div className="space-y-1">
                    {checkedShopping.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 opacity-70"
                      >
                        <button
                          type="button"
                          onClick={() => toggleShoppingItemChecked(pairId, item.id, false, '')}
                          className="flex min-h-[38px] min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                        >
                          <CheckCircle2 className="h-5 w-5 shrink-0 text-teal-500" />
                          <span className="truncate text-sm text-slate-500 line-through dark:text-slate-400">
                            {item.name}
                            {item.checkedByName ? ` · ${item.checkedByName}` : ''}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteShoppingItem(pairId, item.id)}
                          aria-label={`Delete ${item.name}`}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:text-rose-500 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: DATE & DAY-OFF IDEAS (COUPLE BUCKET LIST) */}
      {activeTab === 'ideas' && (
        <div className="space-y-4">
          {/* Interactive Randomizer / Matcher */}
          {unfinishedIdeas.length > 0 && (
            <div className="hero-aurora-amber rounded-2xl border border-amber-400/30 bg-amber-500/[0.06] p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                  Not sure what to do next time you’re both off?
                </p>
                {pickedIdea ? (
                  <p className="font-display mt-1 text-base font-bold text-slate-900 dark:text-white">
                    Try: {pickedIdea.title}
                    {pickedIdea.notes ? ` — ${pickedIdea.notes}` : ''}
                  </p>
                ) : (
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                    Let ShiftLife pick an idea that fits your next free window together.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={handlePickIdeaForNextWindow}
                className="tap-press flex min-h-[42px] items-center gap-1.5 rounded-xl bg-amber-500 px-4 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer shrink-0"
              >
                <Dices className="h-4 w-4" />
                <span>{pickedIdea ? 'Pick another' : 'Pick an idea'}</span>
              </button>
            </div>
          )}

          <form onSubmit={handleAddIdea} className="space-y-2.5">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={ideaTitle}
                onChange={(e) => setIdeaTitle(e.target.value)}
                maxLength={120}
                placeholder="Add a date or day-off idea (e.g. Coastal drive, ramen spot)…"
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#081020] dark:text-white"
              />
              <select
                value={ideaCat}
                onChange={(e) => setIdeaCat(e.target.value as CoupleIdeaCategory)}
                aria-label="Idea category"
                className="min-h-[44px] sm:w-36 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-[#081020] dark:text-white"
              >
                {IDEA_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              <select
                value={ideaDur}
                onChange={(e) => setIdeaDur(e.target.value as CoupleIdeaDuration)}
                aria-label="Idea duration"
                className="min-h-[44px] sm:w-32 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-[#081020] dark:text-white"
              >
                {IDEA_DURATIONS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={addingIdea || !ideaTitle.trim()}
                className="tap-press flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-40 cursor-pointer shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>Add</span>
              </button>
            </div>
            <input
              type="text"
              value={ideaNotes}
              onChange={(e) => setIdeaNotes(e.target.value)}
              maxLength={200}
              placeholder="Optional note (e.g. needs booking, sunny weather)…"
              className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-xs text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-[#081020] dark:text-white"
            />
          </form>

          {coupleIdeas.length === 0 ? (
            <p className="rounded-2xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500 dark:bg-[#081020]/70 dark:text-slate-400">
              Save restaurants, walks, films, or day trips you want to do when your shifts align.
            </p>
          ) : (
            <div className="space-y-2">
              {[...unfinishedIdeas, ...finishedIdeas].map((idea) => (
                <div
                  key={idea.id}
                  className={`flex items-center justify-between gap-3 rounded-2xl px-3.5 py-3 ${
                    pickedIdeaId === idea.id
                      ? 'bg-amber-500/15 border border-amber-500/40'
                      : 'bg-slate-50 dark:bg-[#081020]/75'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleCoupleIdeaDone(pairId, idea.id, !idea.done)}
                    className="flex min-h-[40px] min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                  >
                    {idea.done ? (
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-teal-500" />
                    ) : (
                      <Circle className="h-5 w-5 shrink-0 text-slate-400" />
                    )}
                    <div className="min-w-0">
                      <p
                        className={`truncate text-sm font-semibold ${
                          idea.done
                            ? 'text-slate-400 line-through'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {idea.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {IDEA_CATEGORIES.find((c) => c.value === idea.category)?.label} ·{' '}
                        {IDEA_DURATIONS.find((d) => d.value === idea.durationBucket)?.label} · by{' '}
                        {idea.addedByName}
                        {idea.notes ? ` · ${idea.notes}` : ''}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteCoupleIdea(pairId, idea.id)}
                    aria-label={`Delete ${idea.title}`}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/10 hover:text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SHARED HOME BOARD (NOTES, CHORES & COUNTDOWNS) */}
      {activeTab === 'board' && (
        <div className="space-y-4">
          <form onSubmit={handleAddNote} className="space-y-2.5">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                maxLength={240}
                placeholder="e.g. Green bin out tonight, Parcel arriving, Holiday countdown…"
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-[#081020] dark:text-white"
              />
              <select
                value={noteKind}
                onChange={(e) => setNoteKind(e.target.value as HouseholdNoteKind)}
                aria-label="Board item type"
                className="min-h-[44px] sm:w-32 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-[#081020] dark:text-white"
              >
                {NOTE_KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={noteDate}
                onChange={(e) => setNoteDate(e.target.value)}
                aria-label="Optional target date"
                className="min-h-[44px] sm:w-40 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm tabular-nums text-slate-900 dark:border-slate-700 dark:bg-[#081020] dark:text-white"
              />
              <button
                type="submit"
                disabled={addingNote || !noteText.trim()}
                className="tap-press flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-40 cursor-pointer shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>Post</span>
              </button>
            </div>
          </form>

          {sortedNotes.length === 0 ? (
            <p className="rounded-2xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500 dark:bg-[#081020]/70 dark:text-slate-400">
              Leave quick shift-handover notes, household chores, or shared holiday countdowns for each other.
            </p>
          ) : (
            <div className="space-y-2">
              {sortedNotes.map((note) => {
                const daysUntil = note.targetDate ? diffDays(todayIso, note.targetDate) : null;
                return (
                  <div
                    key={note.id}
                    className={`flex items-center justify-between gap-3 rounded-2xl px-3.5 py-3 ${
                      note.pinned && !note.done
                        ? 'bg-indigo-500/10 border border-indigo-400/25'
                        : 'bg-slate-50 dark:bg-[#081020]/75'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => updateHouseholdNote(pairId, note.id, { done: !note.done })}
                      className="flex min-h-[40px] min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                    >
                      {note.done ? (
                        <CheckCircle2 className="h-5 w-5 shrink-0 text-teal-500" />
                      ) : note.kind === 'countdown' ? (
                        <Sparkles className="h-5 w-5 shrink-0 text-amber-500" />
                      ) : (
                        <Circle className="h-5 w-5 shrink-0 text-slate-400" />
                      )}
                      <div className="min-w-0">
                        <p
                          className={`text-sm font-medium ${
                            note.done
                              ? 'text-slate-400 line-through'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {note.text}
                        </p>
                        <p className="mt-0.5 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                          {note.kind === 'chore'
                            ? 'Chore'
                            : note.kind === 'countdown'
                              ? 'Countdown'
                              : 'Note'}{' '}
                          · {note.addedByName}
                          {daysUntil !== null && !note.done
                            ? daysUntil === 0
                              ? ' · Today'
                              : daysUntil > 0
                                ? ` · In ${daysUntil} ${daysUntil === 1 ? 'day' : 'days'}`
                                : ` · ${Math.abs(daysUntil)}d ago`
                            : ''}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          updateHouseholdNote(pairId, note.id, { pinned: !note.pinned })
                        }
                        aria-label={note.pinned ? 'Unpin note' : 'Pin note'}
                        className={`flex h-9 w-9 items-center justify-center rounded-lg cursor-pointer ${
                          note.pinned
                            ? 'text-indigo-500 bg-indigo-500/15'
                            : 'text-slate-400 hover:text-indigo-400'
                        }`}
                      >
                        <Pin className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteHouseholdNote(pairId, note.id)}
                        aria-label="Delete note"
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/10 hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: OPT-IN SHARED BILLS & SHARED SAVINGS GOALS */}
      {activeTab === 'money' && (
        <div className="space-y-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Only bills and savings goals you or {partnerFirstName} explicitly chose to share from My Money appear here. Everything else in My Money stays private.
          </p>

          {/* Shared Bills */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Shared bills ({sharedBills.length})
            </h3>
            {sharedBills.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-2">
                No bills shared yet. Share an individual bill from My Money → Bills.
              </p>
            ) : (
              <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.06]">
                {sharedBills.map((sb) => (
                  <div key={sb.id} className="py-2.5 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => toggleSharedBillPaid(pairId, sb.id, !sb.isPaid)}
                      className="tap-press flex items-center gap-2.5 text-left min-w-0 flex-1 cursor-pointer"
                    >
                      {sb.isPaid ? (
                        <CheckCircle2 className="h-5 w-5 text-teal-500 shrink-0" />
                      ) : (
                        <Circle className="h-5 w-5 text-slate-400 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <p
                          className={`text-sm font-medium truncate ${
                            sb.isPaid
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {sb.title}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {sb.category} · Added by {sb.addedByName}
                          {sb.splitMode === '50_50'
                            ? ` · Each: ${formatCurrencyAmount(getMyBillShareAmount(sb), currency)}`
                            : ''}
                        </p>
                      </div>
                    </button>
                    <span className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums shrink-0">
                      {formatCurrencyAmount(sb.amount, currency)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Shared Savings Goals */}
          <div className="space-y-2.5 pt-3 border-t border-slate-900/[0.06] dark:border-white/[0.06]">
            <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Shared savings goals ({sharedSavingsGoals.length})
            </h3>
            {sharedSavingsGoals.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-2">
                No savings goals shared yet. Share an individual goal from My Money → Savings.
              </p>
            ) : (
              <div className="space-y-3">
                {sharedSavingsGoals.map((goal) => {
                  const pct =
                    goal.targetAmount > 0
                      ? Math.min(100, Math.round((goal.currentAmount / goal.targetAmount) * 100))
                      : 0;
                  return (
                    <div
                      key={goal.id}
                      className="rounded-2xl bg-slate-50 dark:bg-[#081020] border border-slate-200/70 dark:border-white/[0.06] p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white">
                          {goal.title}
                        </span>
                        <span className="text-xs font-semibold text-teal-600 dark:text-teal-300 tabular-nums">
                          {formatCurrencyAmount(goal.currentAmount, currency)} /{' '}
                          {formatCurrencyAmount(goal.targetAmount, currency)} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-teal-500 transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        {[25, 50].map((amt) => (
                          <button
                            key={amt}
                            type="button"
                            onClick={() =>
                              updateSharedSavingsGoalAmount(
                                pairId,
                                goal.id,
                                goal.currentAmount + amt
                              )
                            }
                            className="tap-press min-h-[36px] px-3 rounded-xl bg-teal-500/15 hover:bg-teal-500/25 text-xs font-semibold text-teal-700 dark:text-teal-300 tabular-nums cursor-pointer"
                          >
                            +{currencySym}
                            {amt}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
