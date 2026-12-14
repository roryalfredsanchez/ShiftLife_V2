import React from 'react';
import { ArrowLeft, CalendarHeart, Clock, Eye, Lock, Plane, ShieldCheck } from 'lucide-react';
import type {
  DayOverride,
  ManualShift,
  PartnerAvailability,
  PartnerShift,
  RotaConfig,
  RotaPattern,
  SharedEvent,
  ShiftType,
} from '../types';
import {
  extractAvailabilityBuffers,
  formatUtcInHomeDateTime,
  parseUtcOrLocalTimestamp,
} from '../utils/togetherEngine';
import { DEFAULT_TIME_ZONE, formatMinutesAsHours } from '../utils/rotaEngine';

interface Props {
  isLinked: boolean;
  partnerDisplayName: string | null;
  myAvailability: PartnerAvailability | null;
  myRotaConfig: RotaConfig | null;
  myRotaPatterns?: RotaPattern[];
  myShiftTypes: ShiftType[];
  myManualShifts: ManualShift[];
  myPartnerShifts: PartnerShift[];
  mySharedEvents: SharedEvent[];
  myDayOverrides: DayOverride[];
  privateEventsCount: number;
  overtimeLogsCount?: number;
  wellbeingLogsCount?: number;
  sharedShoppingCount?: number;
  sharedBillsCount?: number;
  sharedSavingsCount?: number;
  privateMoneyCount?: number;
  privateLifeCount?: number;
  onBack: () => void;
}

const STATUS_LABELS: Record<string, string> = {
  working: 'Working',
  sleeping: 'Sleeping',
  away: 'Away',
  free: 'Free',
};

export const PartnerPrivacyPreview: React.FC<Props> = ({
  isLinked,
  partnerDisplayName,
  myAvailability,
  myRotaConfig,
  myRotaPatterns = [],
  myShiftTypes,
  myManualShifts,
  myPartnerShifts,
  mySharedEvents,
  myDayOverrides,
  privateEventsCount,
  overtimeLogsCount = 0,
  wellbeingLogsCount = 0,
  sharedShoppingCount = 0,
  sharedBillsCount = 0,
  sharedSavingsCount = 0,
  privateMoneyCount = 0,
  privateLifeCount = 0,
  onBack,
}) => {
  const homeTz = myAvailability?.homeTimeZone || myRotaConfig?.timeZone || DEFAULT_TIME_ZONE;
  const buffers = extractAvailabilityBuffers(myAvailability);
  const nowMs = Date.now();

  const upcomingPartnerShifts = [...myPartnerShifts]
    .filter((s) => {
      const endMs = parseUtcOrLocalTimestamp(s.endAt, homeTz);
      return !Number.isNaN(endMs) && endMs >= nowMs - 24 * 3600_000;
    })
    .sort((a, b) => a.startAt.localeCompare(b.startAt))
    .slice(0, 12);

  const upcomingManualShifts = [...myManualShifts]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 10);

  const upcomingShared = [...mySharedEvents]
    .sort((a, b) => a.startAt.localeCompare(b.startAt))
    .slice(0, 12);

  return (
    <div className="space-y-8">
      {/* Top Bar */}
      <div className="space-y-3">
        <button
          type="button"
          onClick={onBack}
          className="tap-press min-h-[44px] -ml-2 px-2 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-[#0F172A] dark:hover:text-[#F1F4F8] inline-flex items-center gap-1.5 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Together</span>
        </button>

        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#0F172A] dark:text-[#F1F4F8]">
            What my partner can see
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {isLinked && partnerDisplayName
              ? `Exact read-only preview of what ${partnerDisplayName} can currently read from your account.`
              : 'You are not linked with anyone right now, so nobody can see any of this. If you link a partner, this is the exact read-only view they will get.'}
          </p>
        </div>
      </div>

      {/* Read-only enforcement banner */}
      <div className="p-4 rounded-2xl bg-teal-500/[0.08] border border-teal-500/20 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
        <div className="text-sm text-slate-700 dark:text-slate-200 space-y-1">
          <p className="font-medium">Read-only, database-enforced access</p>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Your partner can never edit your schedule. Private data lives in separate locked
            collections. Unlinking stops all access immediately.
          </p>
        </div>
      </div>

      {/* VISIBLE TO PARTNER */}
      <section aria-label="Visible to your partner" className="space-y-6">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A] dark:text-[#F1F4F8]">
          <Eye className="w-4 h-4 text-teal-600 dark:text-teal-400" />
          <span>Visible to your partner (read-only)</span>
        </div>

        {/* 1. Availability & Buffers */}
        <div className="p-4 rounded-2xl bg-white dark:bg-[#111B2E] border border-slate-900/[0.07] dark:border-white/[0.07] space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <Clock className="w-3.5 h-3.5" />
            <span>Availability &amp; buffers</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm tabular-nums">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Current status</p>
              <p className="font-medium text-[#0F172A] dark:text-[#F1F4F8]">
                {STATUS_LABELS[myAvailability?.status || 'free'] || 'Free'}
                {myAvailability?.label ? ` · ${myAvailability.label}` : ''}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Home time zone</p>
              <p className="font-medium text-[#0F172A] dark:text-[#F1F4F8]">{homeTz}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Travel before / after work</p>
              <p className="font-medium text-[#0F172A] dark:text-[#F1F4F8]">
                {buffers.travelBeforeMinutes}m before · {buffers.travelAfterMinutes}m after
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Sleep after night shifts</p>
              <p className="font-medium text-[#0F172A] dark:text-[#F1F4F8]">
                {formatMinutesAsHours(buffers.nightShiftSleepMinutes)}
              </p>
            </div>
          </div>
        </div>

        {/* 2. Shift pattern & manual shift times */}
        <div className="p-4 rounded-2xl bg-white dark:bg-[#111B2E] border border-slate-900/[0.07] dark:border-white/[0.07] space-y-3">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Shift times (no pay or private notes)
          </p>

          {myRotaPatterns.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Saved dated rota patterns ({myRotaPatterns.length})
              </p>
              <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                {[...myRotaPatterns]
                  .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))
                  .map((p) => (
                    <li key={p.id}>
                      <span className="font-medium text-[#0F172A] dark:text-[#F1F4F8]">
                        {p.patternName}
                      </span>{' '}
                      · {p.cycleDays.length}-day cycle · {p.effectiveFrom} →{' '}
                      {p.effectiveTo || 'Ongoing'}
                    </li>
                  ))}
              </ul>
            </div>
          ) : myRotaConfig ? (
            <div className="text-sm space-y-1">
              <p className="font-medium text-[#0F172A] dark:text-[#F1F4F8]">
                Repeating pattern: {myRotaConfig.patternName}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {myRotaConfig.cycleDays.length}-day cycle starting {myRotaConfig.cycleStartDate} ·{' '}
                {myShiftTypes.length} shift {myShiftTypes.length === 1 ? 'type' : 'types'}
              </p>
            </div>
          ) : (
            <p className="text-sm text-slate-500 dark:text-slate-400">No repeating pattern set.</p>
          )}

          {upcomingManualShifts.length > 0 && (
            <div className="pt-2 border-t border-slate-900/[0.06] dark:border-white/[0.06] space-y-1.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                One-off manual shifts ({myManualShifts.length} total)
              </p>
              <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                {upcomingManualShifts.map((ms) => (
                  <li key={ms.id}>
                    {ms.date} · {ms.title} ({ms.startTime}–{ms.endTime})
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* 3. Duties, multi-day trips & imported .ics entries */}
        <div className="p-4 rounded-2xl bg-white dark:bg-[#111B2E] border border-slate-900/[0.07] dark:border-white/[0.07] space-y-3">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <Plane className="w-3.5 h-3.5" />
            <span>Duties, multi-day trips &amp; imported roster ({myPartnerShifts.length} total)</span>
          </div>
          {upcomingPartnerShifts.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No upcoming duties or trips added.
            </p>
          ) : (
            <ul className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.06] text-xs">
              {upcomingPartnerShifts.map((sh) => {
                const startMs = parseUtcOrLocalTimestamp(sh.startAt, homeTz);
                const endMs = parseUtcOrLocalTimestamp(sh.endAt, homeTz);
                return (
                  <li key={sh.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-[#0F172A] dark:text-[#F1F4F8]">
                      {sh.title}
                      {sh.isAwayFromHome || sh.kind === 'trip' ? ' · Away from home' : ''}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                      {!Number.isNaN(startMs) && !Number.isNaN(endMs)
                        ? `${formatUtcInHomeDateTime(startMs, homeTz)} → ${formatUtcInHomeDateTime(
                            endMs,
                            homeTz
                          )}`
                        : `${sh.startAt} → ${sh.endAt}`}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* 4. Explicitly shared events, date plans & reminders */}
        <div className="p-4 rounded-2xl bg-white dark:bg-[#111B2E] border border-slate-900/[0.07] dark:border-white/[0.07] space-y-3">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <CalendarHeart className="w-3.5 h-3.5" />
            <span>Items you explicitly marked Shared ({mySharedEvents.length})</span>
          </div>
          {upcomingShared.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              You haven’t shared any events, date plans, or reminders yet.
            </p>
          ) : (
            <ul className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.06] text-xs">
              {upcomingShared.map((ev) => {
                const startMs = parseUtcOrLocalTimestamp(ev.startAt, homeTz);
                return (
                  <li key={ev.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-medium text-[#0F172A] dark:text-[#F1F4F8]">
                        {ev.title}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {' '}
                        · {ev.kind === 'date_plan' ? 'Date plan' : ev.kind === 'reminder' ? 'Reminder' : 'Event'}
                      </span>
                      {ev.sharedNote && (
                        <p className="text-slate-500 dark:text-slate-400 mt-0.5">{ev.sharedNote}</p>
                      )}
                    </div>
                    <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                      {!Number.isNaN(startMs)
                        ? formatUtcInHomeDateTime(startMs, homeTz)
                        : ev.startAt}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {/* 5. Collaborative shared shopping list, ideas, home board & opt-in shared money */}
        <div className="p-4 rounded-2xl bg-white dark:bg-[#111B2E] border border-slate-900/[0.07] dark:border-white/[0.07] space-y-1.5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Opt-in shared items (collaborative while linked)
          </p>
          <p className="text-sm text-slate-700 dark:text-slate-200 tabular-nums">
            Only items you explicitly choose to share appear here: {sharedShoppingCount} shared
            shopping {sharedShoppingCount === 1 ? 'item' : 'items'}, {sharedBillsCount} shared{' '}
            {sharedBillsCount === 1 ? 'bill' : 'bills'}, {sharedSavingsCount} shared savings{' '}
            {sharedSavingsCount === 1 ? 'goal' : 'goals'}, plus date ideas and home board notes.
            Unlinking removes access immediately.
          </p>
        </div>
      </section>

      {/* ALWAYS HIDDEN FROM PARTNER */}
      <section
        aria-label="Always hidden from your partner"
        className="pt-6 border-t border-slate-900/[0.07] dark:border-white/[0.07] space-y-4"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A] dark:text-[#F1F4F8]">
          <Lock className="w-4 h-4 text-slate-500 dark:text-slate-400" />
          <span>Always hidden from your partner</span>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900/[0.03] dark:bg-white/[0.03] border border-slate-900/[0.06] dark:border-white/[0.06]">
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm text-slate-600 dark:text-slate-300">
            <li className="flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>
                My Money: pay settings, salary, private bills, expenses, budgets &amp; private savings
                {privateMoneyCount > 0 ? ` (${privateMoneyCount} hidden)` : ''}
              </span>
            </li>
            <li className="flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>
                My Wellbeing: sleep logs, energy, fatigue &amp; exercise plans
                {wellbeingLogsCount > 0 ? ` (${wellbeingLogsCount} hidden)` : ''}
              </span>
            </li>
            <li className="flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>
                My Life: tasks, habits, goals, private shopping lists &amp; projects
                {privateLifeCount > 0 ? ` (${privateLifeCount} hidden)` : ''}
              </span>
            </li>
            <li className="flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>
                Single-day overrides (sickness/leave)
                {myDayOverrides.length > 0 ? ` (${myDayOverrides.length} hidden)` : ''}
              </span>
            </li>
            <li className="flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>
                Private events &amp; reminders
                {privateEventsCount > 0 ? ` (${privateEventsCount} hidden)` : ''}
              </span>
            </li>
            <li className="flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>Your account email &amp; pay settings</span>
            </li>
            <li className="flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>Annual leave allowance, balance &amp; leave year settings</span>
            </li>
            <li className="flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>
                Overtime logs &amp; TOIL notes
                {overtimeLogsCount > 0 ? ` (${overtimeLogsCount} hidden)` : ''}
              </span>
            </li>
            <li className="flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>Learned roster codes (and screenshots are never stored)</span>
            </li>
            <li className="flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>Insights &amp; optional day-off AI assistant preference</span>
            </li>
          </ul>
        </div>
      </section>
    </div>
  );
};
