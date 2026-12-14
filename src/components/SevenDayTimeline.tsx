import React, { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { TimelineBlock, TimelineDayRow } from '../utils/timelineMath';
import { formatMinutesAsHours } from '../utils/rotaEngine';

interface Props {
  rows: TimelineDayRow[];
  hasPartner: boolean;
  partnerFirstName: string | null;
  onInspectDate: (dateIso: string) => void;
  onOpenCalendar: () => void;
}

const AXIS_HOURS = [
  { label: '00', pct: 0 },
  { label: '06', pct: 25 },
  { label: '12', pct: 50 },
  { label: '18', pct: 75 },
  { label: '24', pct: 100 },
];

function formatRowDate(iso: string): { weekday: string; dayNum: string } {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekday = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    timeZone: 'UTC',
  }).format(dt);
  return { weekday, dayNum: String(d) };
}

function formatFullDayLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(dt);
}

function getBlockRadiusClass(block: TimelineBlock): string {
  if (block.continuesFromPrev && block.continuesToNext) return 'rounded-none';
  if (block.continuesFromPrev) return 'rounded-l-none rounded-r-md';
  if (block.continuesToNext) return 'rounded-l-md rounded-r-none';
  return 'rounded-md';
}

export const SevenDayTimeline: React.FC<Props> = ({
  rows,
  hasPartner,
  partnerFirstName,
  onInspectDate,
  onOpenCalendar,
}) => {
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const toggleRow = (dateIso: string) => {
    setSelectedDate((prev) => (prev === dateIso ? null : dateIso));
  };

  return (
    <section aria-label="Next 7 days timeline" className="space-y-4">
      {/* Section Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="text-base sm:text-lg font-semibold tracking-tight text-[#0F172A] dark:text-[#F1F4F8]">
            Next 7 days
          </h2>
          {hasPartner && (
            <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2 flex-wrap">
              <span>Top: You</span>
              <span aria-hidden="true">·</span>
              <span>Bottom: {partnerFirstName || 'Partner'}</span>
              <span aria-hidden="true">·</span>
              <span className="text-teal-700 dark:text-teal-300 font-medium">
                Teal: Both free
              </span>
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenCalendar}
          className="tap-press min-h-[44px] px-2 -mr-2 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-[#0F172A] dark:hover:text-[#F1F4F8] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
        >
          <span>Calendar</span>
          <ChevronRight className="w-4 h-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* Timeline Instrument Container (single calm surface, minimal borders) */}
      <div className="rounded-2xl bg-white dark:bg-[#111B2E] border border-slate-900/[0.06] dark:border-white/[0.06] px-3.5 sm:px-5 pt-3.5 pb-2">
        {/* 24-Hour Time Axis */}
        <div className="flex items-center gap-3 sm:gap-4 pb-2.5">
          <div className="w-[54px] sm:w-[76px] shrink-0 text-[11px] text-slate-400 dark:text-slate-500">
            Time
          </div>
          <div className="flex-1 relative h-4 select-none">
            {AXIS_HOURS.map((tick) => (
              <span
                key={tick.label}
                style={{ left: `${tick.pct}%` }}
                className={`absolute top-0 text-[11px] tabular-nums text-slate-400 dark:text-slate-500 leading-none ${
                  tick.pct === 0
                    ? 'translate-x-0'
                    : tick.pct === 100
                      ? '-translate-x-full'
                      : '-translate-x-1/2'
                }`}
              >
                {tick.label}
              </span>
            ))}
          </div>
        </div>

        {/* 7 Horizontal Day Rows */}
        <div className="divide-y divide-slate-900/[0.05] dark:divide-white/[0.05]">
          {rows.map((row) => {
            const { weekday, dayNum } = formatRowDate(row.date);
            const isSelected = selectedDate === row.date;

            return (
              <div key={row.date}>
                <button
                  type="button"
                  onClick={() => toggleRow(row.date)}
                  aria-expanded={isSelected}
                  className={`tap-press w-full text-left flex items-center gap-3 sm:gap-4 py-3 sm:py-3.5 cursor-pointer rounded-xl -mx-1.5 px-1.5 transition-colors ${
                    isSelected
                      ? 'bg-slate-900/[0.03] dark:bg-white/[0.03]'
                      : 'hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02]'
                  }`}
                >
                  {/* Day Label Column */}
                  <div className="w-[54px] sm:w-[76px] shrink-0">
                    <p
                      className={`text-[13px] sm:text-sm tabular-nums leading-tight ${
                        row.isToday
                          ? 'font-semibold text-[#0F172A] dark:text-[#F1F4F8]'
                          : 'font-medium text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {row.isToday ? 'Today' : `${weekday} ${dayNum}`}
                    </p>
                    <p className="text-[11px] leading-tight mt-0.5 truncate">
                      {row.hasClashes ? (
                        <span className="text-rose-600 dark:text-rose-400 font-medium">Clash</span>
                      ) : row.isLeave ? (
                        <span className="text-slate-500 dark:text-slate-400">
                          {row.leaveLabel || 'Leave'}
                        </span>
                      ) : row.isOff && !hasPartner ? (
                        <span className="text-teal-700 dark:text-teal-300">Off</span>
                      ) : row.hasDstChange ? (
                        <span className="text-slate-400 dark:text-slate-500">Clock change</span>
                      ) : row.isToday ? (
                        <span className="text-slate-400 dark:text-slate-500 tabular-nums">
                          {weekday} {dayNum}
                        </span>
                      ) : null}
                    </p>
                  </div>

                  {/* 24-Hour Real-Time Track */}
                  <div className="flex-1 relative py-0.5">
                    {/* Subtle 06:00 / 12:00 / 18:00 vertical gridlines */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0"
                    >
                      <span className="absolute top-0 bottom-0 left-1/4 w-px bg-slate-900/[0.05] dark:bg-white/[0.05]" />
                      <span className="absolute top-0 bottom-0 left-1/2 w-px bg-slate-900/[0.07] dark:bg-white/[0.07]" />
                      <span className="absolute top-0 bottom-0 left-3/4 w-px bg-slate-900/[0.05] dark:bg-white/[0.05]" />
                    </div>

                    {/* Soft Teal Mutual Free-Time Highlight Bands (spanning both lanes) */}
                    {hasPartner &&
                      row.mutualFreeBands.map((band, idx) => (
                        <div
                          key={`${row.date}-free-${idx}`}
                          aria-hidden="true"
                          style={{
                            left: `${band.leftPct}%`,
                            width: `${band.widthPct}%`,
                          }}
                          className="pointer-events-none absolute -top-0.5 -bottom-0.5 rounded-md bg-teal-500/14 dark:bg-teal-400/15 border-t border-b border-teal-600/30 dark:border-teal-300/30"
                        />
                      ))}

                    {/* Lane 1: Your Shifts */}
                    <div
                      className={`relative w-full rounded-lg bg-slate-900/[0.035] dark:bg-white/[0.035] overflow-hidden ${
                        hasPartner ? 'h-6 sm:h-7' : 'h-8 sm:h-9'
                      }`}
                    >
                      {row.myBlocks.length === 0 && !hasPartner && (
                        <div className="absolute inset-0 flex items-center px-2.5">
                          <span
                            className={`text-[11px] ${
                              row.isLeave
                                ? 'text-slate-500 dark:text-slate-400'
                                : 'text-teal-700/80 dark:text-teal-300/75'
                            }`}
                          >
                            {row.isLeave ? row.leaveLabel || 'Leave' : 'Free all day'}
                          </span>
                        </div>
                      )}

                      {row.myBlocks.map((block) => {
                        const radiusClass = getBlockRadiusClass(block);
                        const blockStyle = block.isHighlightShift
                          ? 'bg-amber-500 text-[#0B1220] dark:bg-amber-400 dark:text-[#0B1220] font-semibold'
                          : 'bg-[#2C3E5A] text-[#F1F4F8] dark:bg-[#273B5C] dark:text-[#F1F4F8] font-medium';

                        return (
                          <div
                            key={block.id}
                            style={{
                              left: `${block.leftPct}%`,
                              width: `${Math.max(block.widthPct, 2.2)}%`,
                            }}
                            title={`${block.label} (${block.startTime}–${block.endTime})`}
                            className={`absolute top-0 bottom-0 flex items-center overflow-hidden px-1.5 ${radiusClass} ${blockStyle}`}
                          >
                            {block.widthPct >= 14 && (
                              <span className="text-[11px] leading-none truncate">
                                {block.label}
                                {block.widthPct >= 30 && !block.continuesFromPrev && (
                                  <span className="ml-1.5 opacity-80 tabular-nums font-normal">
                                    {block.startTime}
                                  </span>
                                )}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Lane 2: Partner Shifts (when linked) */}
                    {hasPartner && (
                      <div className="relative w-full h-5 sm:h-6 mt-1.5 rounded-md bg-slate-900/[0.025] dark:bg-white/[0.025] overflow-hidden">
                        {row.partnerBlocks.map((block) => {
                          const radiusClass = getBlockRadiusClass(block);
                          return (
                            <div
                              key={block.id}
                              style={{
                                left: `${block.leftPct}%`,
                                width: `${Math.max(block.widthPct, 2.2)}%`,
                              }}
                              title={`${partnerFirstName || 'Partner'}: ${block.label} (${block.startTime}–${block.endTime})`}
                              className={`absolute top-0 bottom-0 flex items-center overflow-hidden px-1.5 bg-slate-400/35 text-slate-900 dark:bg-slate-400/25 dark:text-slate-200 ${radiusClass}`}
                            >
                              {block.widthPct >= 16 && (
                                <span className="text-[10px] leading-none font-medium truncate">
                                  {block.label}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Current-Time Hairline on Today */}
                    {row.nowPct !== null && (
                      <span
                        aria-hidden="true"
                        style={{ left: `${row.nowPct}%` }}
                        className="pointer-events-none absolute -top-1 -bottom-1 w-[1.5px] bg-[#0F172A]/75 dark:bg-[#F1F4F8]/80 rounded-full"
                      />
                    )}
                  </div>
                </button>

                {/* Inline Calm Detail Strip when a Day Row is Tapped */}
                {isSelected && (
                  <div className="pb-3.5 pt-1 pl-1.5 sm:pl-[92px] pr-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1.5 text-xs">
                      <p className="font-semibold text-[#0F172A] dark:text-[#F1F4F8]">
                        {formatFullDayLabel(row.date)}
                      </p>

                      {row.myBlocks.length > 0 ? (
                        <div className="space-y-1">
                          {row.myBlocks.map((b) => (
                            <p
                              key={`${b.id}-detail`}
                              className="text-slate-600 dark:text-slate-300 tabular-nums"
                            >
                              <span
                                className={
                                  b.isHighlightShift
                                    ? 'font-semibold text-amber-700 dark:text-amber-400'
                                    : 'font-medium text-[#0F172A] dark:text-[#F1F4F8]'
                                }
                              >
                                {b.label}
                              </span>
                              {' · '}
                              {b.startTime}–{b.endTime}
                              {b.crossesMidnight ? ' (overnight)' : ''}
                              {b.continuesFromPrev ? ' · started previous evening' : ''}
                              {' · '}
                              {formatMinutesAsHours(b.paidMinutes)} paid
                            </p>
                          ))}
                        </div>
                      ) : (
                        <p className="text-teal-700 dark:text-teal-300">
                          {row.isLeave ? row.leaveLabel || 'On leave' : 'Day off'}
                        </p>
                      )}

                      {hasPartner && (
                        <div className="space-y-1 pt-0.5">
                          {row.partnerBlocks.length > 0 ? (
                            row.partnerBlocks.map((b) => (
                              <p
                                key={`${b.id}-pdetail`}
                                className="text-slate-500 dark:text-slate-400 tabular-nums"
                              >
                                {partnerFirstName || 'Partner'}: {b.label} · {b.startTime}–
                                {b.endTime}
                                {b.crossesMidnight ? ' (overnight)' : ''}
                              </p>
                            ))
                          ) : (
                            <p className="text-slate-500 dark:text-slate-400">
                              {partnerFirstName || 'Partner'}: Off
                            </p>
                          )}

                          {row.mutualFreeBands.length > 0 ? (
                            <p className="text-teal-700 dark:text-teal-300 font-medium tabular-nums">
                              Both free:{' '}
                              {row.mutualFreeBands
                                .map((band) =>
                                  band.isFullDayOff
                                    ? 'All day (07:00–22:00)'
                                    : `${band.startLabel}–${band.endLabel}`
                                )
                                .join(', ')}
                            </p>
                          ) : (
                            <p className="text-slate-500 dark:text-slate-400">
                              No shared daytime window
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onInspectDate(row.date)}
                      className="tap-press min-h-[44px] px-4 rounded-xl bg-slate-900/[0.06] dark:bg-white/[0.08] hover:bg-slate-900/[0.1] dark:hover:bg-white/[0.12] text-xs font-semibold text-[#0F172A] dark:text-[#F1F4F8] self-start sm:self-center whitespace-nowrap cursor-pointer"
                    >
                      Edit day
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
