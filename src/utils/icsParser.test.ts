import { describe, expect, it } from 'vitest';
import {
  buildIcsImportPreview,
  parseIcsCalendar,
  sanitizeSimpleLabel,
} from './icsParser';
import type { PartnerShift } from '../types';

const SAMPLE_CREW_ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//CrewRoster//EN',
  'BEGIN:VEVENT',
  'UID:ba-2026-trip-jfk-001@airline.example',
  'DTSTART:20260710T093000Z',
  'DTEND:20260713T141500Z',
  'SUMMARY:LHR-JFK 3-Day Trip https://internal.airline.example/roster?emp=12345 crew@airline.example',
  'DESCRIPTION:Confidential crew manifest and hotel confirmation 987654',
  'ATTENDEE:mailto:captain@airline.example',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:ba-2026-bst-duty-002@airline.example',
  'DTSTART;TZID=Europe/London:20260715T060000',
  'DTEND;TZID=Europe/London:20260715T143000',
  'SUMMARY:Early Duty',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:ba-2026-win-tz-003@airline.example',
  'DTSTART;TZID="GMT Standard Time":20260115T220000',
  'DTEND;TZID="GMT Standard Time":20260116T060000',
  'SUMMARY:Night Standby',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:ba-2026-cancelled@airline.example',
  'STATUS:CANCELLED',
  'DTSTART:20260720T080000Z',
  'DTEND:20260720T160000Z',
  'SUMMARY:Cancelled Duty',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

describe('ICS Calendar Importer — UTC Storage, Privacy Stripping & Deduplication', () => {
  it('parses UTC, IANA TZID (BST), and Windows TZID into exact UTC timestamps and strips private metadata', () => {
    const res = parseIcsCalendar(SAMPLE_CREW_ICS, 'Europe/London');
    expect(res.skippedCancelled).toBe(1);
    expect(res.skippedInvalid).toBe(0);
    expect(res.entries).toHaveLength(3);

    // 1. January GMT night duty (Windows TZID) -> 22:00Z to 06:00Z
    const janDuty = res.entries[0];
    expect(janDuty.title).toBe('Night Standby');
    expect(janDuty.startUtcIso).toBe('2026-01-15T22:00:00.000Z');
    expect(janDuty.endUtcIso).toBe('2026-01-16T06:00:00.000Z');
    expect(janDuty.shiftCategory).toBe('on_call');

    // 2. Multi-day LHR-JFK trip -> UTC preserved, URL & email stripped, marked away from home
    const trip = res.entries[1];
    expect(trip.title).toBe('LHR-JFK 3-Day Trip');
    expect(trip.title).not.toContain('http');
    expect(trip.title).not.toContain('@');
    expect(trip.kind).toBe('trip');
    expect(trip.isAwayFromHome).toBe(true);
    expect(trip.startUtcIso).toBe('2026-07-10T09:30:00.000Z');
    expect(trip.endUtcIso).toBe('2026-07-13T14:15:00.000Z');

    // 3. July BST Early Duty (06:00 Europe/London in summer = 05:00 UTC!)
    const bstDuty = res.entries[2];
    expect(bstDuty.title).toBe('Early Duty');
    expect(bstDuty.startUtcIso).toBe('2026-07-15T05:00:00.000Z');
    expect(bstDuty.endUtcIso).toBe('2026-07-15T13:30:00.000Z');
  });

  it('re-importing updates changed entries in place and skips unchanged ones without duplicating', () => {
    const initial = parseIcsCalendar(SAMPLE_CREW_ICS, 'Europe/London');
    const existingShifts: PartnerShift[] = initial.entries.map((e) => ({
      id: e.docId,
      ownerId: 'u1',
      title: e.title,
      kind: e.kind,
      shiftCategory: e.shiftCategory,
      startAt: e.startUtcIso,
      endAt: e.endUtcIso,
      location: e.location,
      isAwayFromHome: e.isAwayFromHome,
      source: 'ics',
      externalUid: e.externalUid,
    }));

    // Modify the trip return time on re-import, keep Early Duty unchanged, add 1 new duty
    const updatedIcs = SAMPLE_CREW_ICS
      .replace('DTEND:20260713T141500Z', 'DTEND:20260713T174500Z')
      .replace(
        'END:VCALENDAR',
        [
          'BEGIN:VEVENT',
          'UID:ba-2026-new-004@airline.example',
          'DTSTART:20260718T100000Z',
          'DTEND:20260718T180000Z',
          'SUMMARY:Short Haul Duty',
          'END:VEVENT',
          'END:VCALENDAR',
        ].join('\r\n')
      );

    const reparsed = parseIcsCalendar(updatedIcs, 'Europe/London');
    const preview = buildIcsImportPreview(reparsed.entries, existingShifts);

    const statuses = Object.fromEntries(preview.map((p) => [p.entry.title, p.status]));
    expect(statuses['LHR-JFK 3-Day Trip']).toBe('updated');
    expect(statuses['Early Duty']).toBe('unchanged');
    expect(statuses['Night Standby']).toBe('unchanged');
    expect(statuses['Short Haul Duty']).toBe('new');

    // Updated trip keeps exact same docId so Firestore updates in place (no duplicate!)
    const updatedTrip = preview.find((p) => p.entry.title === 'LHR-JFK 3-Day Trip')!;
    const originalTrip = existingShifts.find((s) => s.title === 'LHR-JFK 3-Day Trip')!;
    expect(updatedTrip.entry.docId).toBe(originalTrip.id);
    expect(updatedTrip.selected).toBe(true);
    expect(preview.find((p) => p.entry.title === 'Early Duty')!.selected).toBe(false);
  });

  it('sanitizes messy summaries down to a clean simple label', () => {
    expect(sanitizeSimpleLabel('  Flight BA117  https://crew.test/x  pilot@test.com  ')).toBe(
      'Flight BA117'
    );
    expect(sanitizeSimpleLabel('')).toBe('Duty');
  });
});
