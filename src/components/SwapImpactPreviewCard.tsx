import React from 'react';
import { ArrowRight, CalendarHeart, Clock, Moon, Sparkles, TrendingDown, TrendingUp } from 'lucide-react';
import { formatMinutesAsHours } from '../utils/rotaEngine';
import { formatSignedMinutes } from '../utils/workAnalytics';
import type { SwapTogetherImpact, SwapWindowSlice } from '../utils/togetherEngine';

interface Props {
  impact: SwapTogetherImpact | null;
  partnerDisplayName: string | null;
  hasPartner: boolean;
  /** Dates directly selected for the swap, so spillover days (e.g. post-night sleep recovery) can be labelled clearly. */
  swappedDates?: string[];
  compact?: boolean;
}

function formatShortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

function formatWindowList(windows: SwapWindowSlice[]): string {
  if (windows.length === 0) return 'None';
  return windows.map((w) => `${w.startTimeLabel}–${w.endTimeLabel}`).join(', ');
}

export const SwapImpactPreviewCard: React.FC<Props> = ({
  impact,
  partnerDisplayName,
  hasPartner,
  swappedDates = [],
  compact = false,
}) => {
  const partnerFirst = partnerDisplayName?.trim().split(/\s+/)[0] || 'your partner';

  if (!hasPartner) {
    return (
      <div className="rounded-2xl border border-slate-900/[0.08] dark:border-white/[0.08] bg-slate-50/80 dark:bg-[#0B1220]/80 p-3.5 text-xs text-slate-600 dark:text-slate-400 space-y-1">
        <p className="font-semibold text-[#0F172A] dark:text-[#F1F4F8] flex items-center gap-1.5">
          <CalendarHeart className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
          <span>Time together preview</span>
        </p>
        <p>
          Link a partner in Together to preview how a shift swap affects your shared free time
          before saving.
        </p>
      </div>
    );
  }

  if (!impact) {
    return null;
  }

  const isPositive = impact.deltaMinutes > 0;
  const isNegative = impact.deltaMinutes < 0;
  const swappedSet = new Set(swappedDates);

  const toneBorder = isPositive
    ? 'border-teal-500/35 bg-teal-500/[0.08]'
    : isNegative
      ? 'border-rose-500/35 bg-rose-500/[0.07]'
      : 'border-slate-900/[0.08] dark:border-white/[0.08] bg-slate-50/80 dark:bg-[#0B1220]/80';

  const headlineColor = isPositive
    ? 'text-teal-700 dark:text-teal-300'
    : isNegative
      ? 'text-rose-700 dark:text-rose-300'
      : 'text-[#0F172A] dark:text-[#F1F4F8]';

  const headlineText = isPositive
    ? `${formatSignedMinutes(impact.deltaMinutes)} more time with ${partnerFirst}`
    : isNegative
      ? `${formatSignedMinutes(impact.deltaMinutes)} less time with ${partnerFirst}`
      : `No change to time with ${partnerFirst}`;

  const nextChanged =
    (impact.beforeNextTogether?.date !== impact.afterNextTogether?.date ||
      impact.beforeNextTogether?.startTimeLabel !== impact.afterNextTogether?.startTimeLabel ||
      impact.beforeNextTogether?.endTimeLabel !== impact.afterNextTogether?.endTimeLabel) &&
    Boolean(impact.afterNextTogether);

  return (
    <div
      aria-label="Shift swap impact on time together"
      className={`rounded-2xl border ${toneBorder} ${compact ? 'p-3.5 space-y-3' : 'p-4 sm:p-5 space-y-4'}`}
    >
      {/* Headline Delta */}
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <p className="text-xs font-medium text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
            {isPositive ? (
              <TrendingUp className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
            ) : isNegative ? (
              <TrendingDown className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
            ) : (
              <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            )}
            <span>Impact on time together</span>
          </p>
          <p className={`text-base sm:text-lg font-semibold tracking-tight font-mono-tabular ${headlineColor}`}>
            {headlineText}
          </p>
        </div>

        <div className="text-right text-xs font-mono-tabular text-slate-600 dark:text-slate-300 shrink-0">
          <span className="block text-[11px] text-slate-500 dark:text-slate-400">
            Across affected days
          </span>
          <span className="font-semibold">
            {formatMinutesAsHours(impact.beforeTotalMinutes)} →{' '}
            {formatMinutesAsHours(impact.afterTotalMinutes)}
          </span>
        </div>
      </div>

      {/* Both-off days gained / lost */}
      {(impact.gainedBothOffDates.length > 0 || impact.lostBothOffDates.length > 0) && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {impact.gainedBothOffDates.length > 0 && (
            <span className="font-semibold text-teal-700 dark:text-teal-300 inline-flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>
                Both off gained:{' '}
                {impact.gainedBothOffDates.map(formatShortDate).join(', ')}
              </span>
            </span>
          )}
          {impact.lostBothOffDates.length > 0 && (
            <span className="font-semibold text-rose-700 dark:text-rose-300">
              Both off lost: {impact.lostBothOffDates.map(formatShortDate).join(', ')}
            </span>
          )}
        </div>
      )}

      {/* Next together window change (if shifted) */}
      {nextChanged && impact.afterNextTogether && (
        <div className="text-xs text-slate-700 dark:text-slate-200 font-mono-tabular flex flex-wrap items-center gap-1.5">
          <span className="text-slate-500 dark:text-slate-400 font-sans">Next together becomes:</span>
          <span className="font-semibold text-teal-700 dark:text-teal-300">
            {formatShortDate(impact.afterNextTogether.date)} ·{' '}
            {impact.afterNextTogether.startTimeLabel}–{impact.afterNextTogether.endTimeLabel} (
            {formatMinutesAsHours(impact.afterNextTogether.durationMinutes)})
          </span>
        </div>
      )}

      {/* Day-by-day affected windows */}
      {impact.affectedDays.length > 0 && (
        <div className="divide-y divide-slate-900/[0.07] dark:divide-white/[0.07] rounded-xl bg-white/80 dark:bg-[#111B2E]/80 border border-slate-900/[0.06] dark:border-white/[0.06] px-3">
          {impact.affectedDays.map((day) => {
            const isSpillover = swappedSet.size > 0 && !swappedSet.has(day.date);
            const dayDeltaColor =
              day.deltaMinutes > 0
                ? 'text-teal-700 dark:text-teal-300'
                : day.deltaMinutes < 0
                  ? 'text-rose-700 dark:text-rose-300'
                  : 'text-slate-500 dark:text-slate-400';

            return (
              <div key={day.date} className="py-2.5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-semibold text-[#0F172A] dark:text-[#F1F4F8] font-mono-tabular">
                      {formatShortDate(day.date)}
                    </span>
                    {isSpillover && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                        <Moon className="w-3 h-3 shrink-0" />
                        <span>next-day sleep/overnight effect</span>
                      </span>
                    )}
                    {day.becameBothOff && (
                      <span className="text-[11px] font-semibold text-teal-700 dark:text-teal-300">
                        · Both off
                      </span>
                    )}
                    {day.lostBothOff && (
                      <span className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                        · No longer both off
                      </span>
                    )}
                  </div>
                  <span className={`text-xs font-semibold font-mono-tabular shrink-0 ${dayDeltaColor}`}>
                    {formatSignedMinutes(day.deltaMinutes)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono-tabular text-slate-600 dark:text-slate-300">
                  <span className="opacity-75">{formatWindowList(day.beforeWindows)}</span>
                  <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                  <span className="font-semibold text-[#0F172A] dark:text-[#F1F4F8]">
                    {formatWindowList(day.afterWindows)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        Preview only — includes travel buffers and post-night sleep. Nothing is saved until you confirm.
      </p>
    </div>
  );
};
