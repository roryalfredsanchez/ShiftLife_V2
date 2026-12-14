import React, { useState } from 'react';
import { CalendarHeart, ChevronLeft, ChevronRight, Plane } from 'lucide-react';
import type { CombinedCalendarDay, CombinedLaneBlock } from '../utils/togetherEngine';
import { formatMinutesAsHours } from '../utils/rotaEngine';

interface Props {
  days: CombinedCalendarDay[];
  partnerFirstName: string;
  homeTimeZone: string;
  rangeLabel: string;
  onPrevRange: () => void;
  onTodayRange: () => void;
  onNextRange: () => void;
}

function formatDayHeader(iso: string): { weekday: string; dayMonth: string } {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' }).format(dt);
  const dayMonth = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(dt);
  return { weekday, dayMonth };
}

function renderBlockRadius(b: CombinedLaneBlock): string {
  if (b.continuesFromPrev && b.continuesToNext) return 'rounded-none';
  if (b.continuesFromPrev) return 'rounded-r-md rounded-l-none';
  if (b.continuesToNext) return 'rounded-l-md rounded-r-none';
  return 'rounded-md';
}

export const CombinedTogetherCalendar: React.FC<Props> = ({
  days,
  partnerFirstName,
  homeTimeZone,
  rangeLabel,
  onPrevRange,
  onTodayRange,
  onNextRange,
}) => {
  const [expandedDate, setExpandedDate] = useState<string | null>(null);

  return (
    <section aria-label="Combined calendar" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-semibold tracking-tight text-[#0F172A] dark:text-[#F1F4F8]">
            Combined calendar
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
            {rangeLabel} · {homeTimeZone}
          </p>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onPrevRange}
            aria-label="Previous 14 days"
            className="tap-press min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.06] cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onTodayRange}
            className="tap-press min-h-[40px] px-3 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.06] cursor-pointer"
          >
            Today
          </button>
          <button
            type="button"
            onClick={onNextRange}
            aria-label="Next 14 days"
            className="tap-press min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.06] cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Colour-coded lane legend */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-500 dark:text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-sky-500/85" aria-hidden="true" />
          <span>You</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-violet-500/85" aria-hidden="true" />
          <span>{partnerFirstName}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="w-2.5 h-2.5 rounded-xs bg-slate-400/40 dark:bg-slate-500/40 border border-dashed border-slate-500/60"
            aria-hidden="true"
          />
          <span>Travel &amp; sleep</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-teal-400/55" aria-hidden="true" />
          <span className="text-teal-700 dark:text-teal-300 font-medium">Together</span>
        </span>
      </div>

      {/* 24-hour axis header */}
      <div className="flex items-center gap-3 pl-[72px] sm:pl-[86px] text-[11px] tabular-nums text-slate-400 dark:text-slate-500 select-none">
        <div className="flex-1 grid grid-cols-4">
          <span>00</span>
          <span>06</span>
          <span>12</span>
          <div className="flex items-center justify-between">
            <span>18</span>
            <span>24</span>
          </div>
        </div>
      </div>

      {/* Two-lane rows */}
      <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.06] border-y border-slate-900/[0.07] dark:border-white/[0.07]">
        {days.map((day) => {
          const { weekday, dayMonth } = formatDayHeader(day.date);
          const isExpanded = expandedDate === day.date;
          const totalTogetherMins = day.togetherBands.reduce(
            (sum, b) => sum + b.durationMinutes,
            0
          );

          return (
            <div key={day.date} className="py-2">
              <button
                type="button"
                onClick={() => setExpandedDate(isExpanded ? null : day.date)}
                aria-expanded={isExpanded}
                className="tap-press w-full flex items-center gap-3 py-1.5 rounded-xl text-left hover:bg-slate-900/[0.025] dark:hover:bg-white/[0.025] cursor-pointer"
              >
                {/* Date column */}
                <div className="w-[72px] sm:w-[86px] shrink-0 pr-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-xs font-semibold ${
                        day.isToday
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-[#0F172A] dark:text-[#F1F4F8]'
                      }`}
                    >
                      {weekday}
                    </span>
                    {day.sharedEvents.length > 0 && (
                      <CalendarHeart
                        className="w-3 h-3 text-teal-600 dark:text-teal-400 shrink-0"
                        aria-label="Has shared plan"
                      />
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {dayMonth}
                  </p>
                  {day.bothOff ? (
                    <p className="text-[10px] font-medium text-teal-700 dark:text-teal-300 mt-0.5">
                      Both off
                    </p>
                  ) : totalTogetherMins > 0 ? (
                    <p className="text-[10px] text-teal-700/80 dark:text-teal-300/80 tabular-nums mt-0.5">
                      {formatMinutesAsHours(totalTogetherMins)} free
                    </p>
                  ) : null}
                </div>

                {/* Two-lane timeline track */}
                <div className="flex-1 relative h-[48px] rounded-lg bg-slate-900/[0.03] dark:bg-white/[0.03] overflow-hidden">
                  {/* Subtle 6h vertical guides */}
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 pointer-events-none grid grid-cols-4 divide-x divide-slate-900/[0.05] dark:divide-white/[0.05]"
                  >
                    <div />
                    <div />
                    <div />
                    <div />
                  </div>

                  {/* Soft-teal Together overlap bands spanning both lanes */}
                  {day.togetherBands.map((band, idx) => (
                    <div
                      key={idx}
                      style={{
                        left: `${band.leftPct}%`,
                        width: `${Math.max(band.widthPct, 1)}%`,
                      }}
                      title={`Together ${band.startTimeLabel}–${band.endTimeLabel}`}
                      className="absolute inset-y-0 bg-teal-400/20 dark:bg-teal-400/18 border-x border-teal-500/25 pointer-events-none"
                    />
                  ))}

                  {/* Lane 1: You (top half) */}
                  <div className="absolute top-[5px] left-0 right-0 h-[17px]">
                    {day.myBufferBlocks.map((b) => (
                      <div
                        key={b.id}
                        style={{
                          left: `${b.leftPct}%`,
                          width: `${Math.max(b.widthPct, 1)}%`,
                        }}
                        title={`${b.label} (${b.startTimeLabel}–${b.endTimeLabel})`}
                        className={`absolute inset-y-0 bg-sky-500/20 border border-dashed border-sky-500/45 ${renderBlockRadius(b)}`}
                      />
                    ))}
                    {day.myPrimaryBlocks.map((b) => (
                      <div
                        key={b.id}
                        style={{
                          left: `${b.leftPct}%`,
                          width: `${Math.max(b.widthPct, 1.5)}%`,
                        }}
                        title={`${b.label} (${b.startTimeLabel}–${b.endTimeLabel})`}
                        className={`absolute inset-y-0 bg-sky-500/85 dark:bg-sky-500/80 text-white text-[10px] font-medium px-1.5 flex items-center truncate ${renderBlockRadius(b)}`}
                      >
                        {b.widthPct >= 14 ? b.label : ''}
                      </div>
                    ))}
                  </div>

                  {/* Lane 2: Partner (bottom half) */}
                  <div className="absolute bottom-[5px] left-0 right-0 h-[17px]">
                    {day.partnerBufferBlocks.map((b) => (
                      <div
                        key={b.id}
                        style={{
                          left: `${b.leftPct}%`,
                          width: `${Math.max(b.widthPct, 1)}%`,
                        }}
                        title={`${partnerFirstName}: ${b.label} (${b.startTimeLabel}–${b.endTimeLabel})`}
                        className={`absolute inset-y-0 bg-violet-500/20 border border-dashed border-violet-500/45 ${renderBlockRadius(b)}`}
                      />
                    ))}
                    {day.partnerPrimaryBlocks.map((b) => (
                      <div
                        key={b.id}
                        style={{
                          left: `${b.leftPct}%`,
                          width: `${Math.max(b.widthPct, 1.5)}%`,
                        }}
                        title={`${partnerFirstName}: ${b.label} (${b.startTimeLabel}–${b.endTimeLabel})`}
                        className={`absolute inset-y-0 ${
                          b.isAwayFromHome
                            ? 'bg-violet-600/90 dark:bg-violet-500/90'
                            : 'bg-violet-500/80 dark:bg-violet-400/75'
                        } text-white text-[10px] font-medium px-1.5 flex items-center gap-1 truncate ${renderBlockRadius(b)}`}
                      >
                        {b.isAwayFromHome && b.widthPct >= 10 && (
                          <Plane className="w-2.5 h-2.5 shrink-0" />
                        )}
                        {b.widthPct >= 14 ? b.label : ''}
                      </div>
                    ))}
                  </div>
                </div>
              </button>

              {/* Inline expanded day details */}
              {isExpanded && (
                <div className="mt-2 ml-[72px] sm:ml-[86px] p-3.5 rounded-xl bg-white dark:bg-[#111B2E] border border-slate-900/[0.07] dark:border-white/[0.07] space-y-2.5 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <p className="font-semibold text-sky-700 dark:text-sky-300 mb-1">You</p>
                      {day.myPrimaryBlocks.length === 0 ? (
                        <p className="text-slate-500 dark:text-slate-400">Off duty</p>
                      ) : (
                        <ul className="space-y-1 text-slate-700 dark:text-slate-300 tabular-nums">
                          {day.myPrimaryBlocks.map((b) => (
                            <li key={b.id}>
                              {b.label} · {b.startTimeLabel}–{b.endTimeLabel}
                              {b.isAwayFromHome ? ' (away)' : ''}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div>
                      <p className="font-semibold text-violet-700 dark:text-violet-300 mb-1">
                        {partnerFirstName}
                      </p>
                      {day.partnerPrimaryBlocks.length === 0 ? (
                        <p className="text-slate-500 dark:text-slate-400">Off duty</p>
                      ) : (
                        <ul className="space-y-1 text-slate-700 dark:text-slate-300 tabular-nums">
                          {day.partnerPrimaryBlocks.map((b) => (
                            <li key={b.id}>
                              {b.label} · {b.startTimeLabel}–{b.endTimeLabel}
                              {b.isAwayFromHome ? ' (away from home)' : ''}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  {day.togetherBands.length > 0 && (
                    <div className="pt-2 border-t border-slate-900/[0.06] dark:border-white/[0.06] text-teal-700 dark:text-teal-300 tabular-nums">
                      <span className="font-medium">Together (after travel &amp; sleep): </span>
                      {day.togetherBands
                        .map(
                          (b) =>
                            `${b.startTimeLabel}–${b.endTimeLabel} (${formatMinutesAsHours(
                              b.durationMinutes
                            )})`
                        )
                        .join(', ')}
                    </div>
                  )}

                  {day.sharedEvents.length > 0 && (
                    <div className="pt-2 border-t border-slate-900/[0.06] dark:border-white/[0.06] space-y-1">
                      <p className="font-medium text-[#0F172A] dark:text-[#F1F4F8]">
                        Shared plans on this day
                      </p>
                      {day.sharedEvents.map((ev) => (
                        <p key={ev.id} className="text-slate-600 dark:text-slate-300">
                          {ev.title} · {ev.ownerLabel}
                          {ev.location ? ` · ${ev.location}` : ''}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};
