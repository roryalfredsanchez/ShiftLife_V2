import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthContext, FirestoreRulesEngine, RulesTimestamp } from './tests/rulesEvaluator';

const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');

const ALICE: AuthContext = {
  uid: 'alice_uid_001',
  token: { email: 'alice@example.com', email_verified: true },
};

const BOB: AuthContext = {
  uid: 'bob_uid_002',
  token: { email: 'bob@example.com', email_verified: true },
};

const CHARLIE: AuthContext = {
  uid: 'charlie_uid_003',
  token: { email: 'charlie@example.com', email_verified: true },
};

const UNVERIFIED_ALICE: AuthContext = {
  uid: 'alice_uid_001',
  token: { email: 'alice@example.com', email_verified: false },
};

function makePairId(u1: string, u2: string): string {
  return u1 < u2 ? `${u1}_${u2}` : `${u2}_${u1}`;
}

describe('ShiftLife Firestore Security Rules — Privacy & Isolation Suite', () => {
  let engine: FirestoreRulesEngine;
  let now: RulesTimestamp;
  let future: RulesTimestamp;
  let past: RulesTimestamp;

  beforeEach(() => {
    engine = new FirestoreRulesEngine(RULES_PATH);
    now = engine.now;
    future = new RulesTimestamp(now.ms + 24 * 60 * 60 * 1000);
    past = new RulesTimestamp(now.ms - 60 * 1000);

    // Seed Alice's full private + partner-visible dataset
    engine.seed(`users/${ALICE.uid}`, {
      uid: ALICE.uid,
      displayName: 'Alice Mercer',
      email: 'alice@example.com',
      themePreference: 'dark',
      currency: 'USD',
      defaultHourlyRate: 48.5,
      overtimeMultiplier: 1.5,
      workPattern: 'Rotating 12h Nights',
      createdAt: now,
      updatedAt: now,
    });

    engine.seed(`users/${ALICE.uid}/partnerAvailability/current`, {
      ownerId: ALICE.uid,
      displayName: 'Alice Mercer',
      status: 'working',
      statusUntil: '2026-12-15T07:00',
      label: 'ICU Night Shift',
      updatedAt: now,
    });

    engine.seed(`users/${ALICE.uid}/partnerShifts/shift_01`, {
      ownerId: ALICE.uid,
      title: 'ICU Night Shift',
      kind: 'shift',
      shiftCategory: 'night',
      startAt: '2026-12-14T19:00',
      endAt: '2026-12-15T07:00',
      location: 'St Jude Wing B',
      createdAt: now,
      updatedAt: now,
    });

    engine.seed(`users/${ALICE.uid}/privateShiftDetails/shift_01`, {
      ownerId: ALICE.uid,
      shiftId: 'shift_01',
      hourlyRate: 48.5,
      overtimeHours: 2,
      overtimeMultiplier: 1.5,
      shiftAllowance: 65,
      estimatedPay: 792.5,
      privateNotes: 'Negotiate night differential next review',
      createdAt: now,
      updatedAt: now,
    });

    engine.seed(`users/${ALICE.uid}/privateEvents/pe_01`, {
      ownerId: ALICE.uid,
      title: 'Private Therapist Appointment',
      kind: 'event',
      startAt: '2026-12-16T14:00',
      endAt: '2026-12-16T15:00',
      location: 'Downtown',
      notes: 'Do not share',
      completed: false,
      createdAt: now,
      updatedAt: now,
    });

    engine.seed(`users/${ALICE.uid}/sharedEvents/se_01`, {
      ownerId: ALICE.uid,
      title: 'Dinner Together After Recovery Sleep',
      kind: 'event',
      startAt: '2026-12-16T18:30',
      endAt: '2026-12-16T20:30',
      location: 'Harbor Bistro',
      sharedNote: 'Booked corner booth',
      completed: false,
      createdAt: now,
      updatedAt: now,
    });

    engine.seed(`users/${ALICE.uid}/sleepLogs/sleep_01`, {
      ownerId: ALICE.uid,
      date: '2026-12-14',
      bedtime: '08:15',
      wakeTime: '14:45',
      durationHours: 6.5,
      quality: 3,
      sleepType: 'day_recovery',
      notes: 'Woke up once from street noise',
      createdAt: now,
      updatedAt: now,
    });

    engine.seed(`users/${ALICE.uid}/wellbeingCheckins/wb_01`, {
      ownerId: ALICE.uid,
      date: '2026-12-14',
      energyLevel: 3,
      fatigueLevel: 4,
      mood: 'stretched',
      caffeineCutoffOk: true,
      notes: 'Third night in a row',
      createdAt: now,
      updatedAt: now,
    });

    engine.seed(`users/${ALICE.uid}/moneyEntries/mon_01`, {
      ownerId: ALICE.uid,
      type: 'overtime',
      title: 'Weekend Night Overtime',
      category: 'Overtime',
      amount: 430,
      date: '2026-12-14',
      dueDate: '',
      isPaid: true,
      recurring: 'none',
      notes: 'Direct deposit',
      createdAt: now,
      updatedAt: now,
    });

    engine.seed(`users/${ALICE.uid}/budgets/bud_01`, {
      ownerId: ALICE.uid,
      category: 'Groceries',
      monthlyLimit: 550,
      createdAt: now,
      updatedAt: now,
    });

    engine.seed(`users/${ALICE.uid}/lifeTasks/task_01`, {
      ownerId: ALICE.uid,
      title: 'Renew nursing license',
      priority: 'high',
      dueDate: '2026-12-22',
      completed: false,
      notes: 'Upload CEU certificates',
      createdAt: now,
      updatedAt: now,
    });

    engine.seed(`users/${ALICE.uid}/habits/hab_01`, {
      ownerId: ALICE.uid,
      title: '20 min daylight walk after waking',
      targetPerWeek: 5,
      completedDates: ['2026-12-14', '2026-12-13'],
      streakCount: 2,
      createdAt: now,
      updatedAt: now,
    });

    engine.seed(`users/${ALICE.uid}/goals/goal_01`, {
      ownerId: ALICE.uid,
      title: 'Emergency Fund',
      category: 'Savings',
      targetValue: 10000,
      currentValue: 6400,
      unit: 'USD',
      targetDate: '2027-06-01',
      notes: 'Private savings target',
      createdAt: now,
      updatedAt: now,
    });

    engine.seed(`users/${ALICE.uid}/notes/note_01`, {
      ownerId: ALICE.uid,
      title: 'Personal Reflection',
      body: 'Switching to 3x12 block helped recovery.',
      pinned: true,
      createdAt: now,
      updatedAt: now,
    });
  });

  function linkAliceAndBob(inviteCode = 'SHFT-9K4M-2P8Q'): string {
    const pid = makePairId(ALICE.uid, BOB.uid);

    // Step 1: Alice creates a one-time invite code expiring in 24h
    const createdInvite = engine.canCreate(`partnerInvites/${inviteCode}`, ALICE, {
      inviteCode,
      inviterUid: ALICE.uid,
      inviterDisplayName: 'Alice Mercer',
      status: 'pending',
      acceptedByUid: '',
      acceptedByDisplayName: '',
      createdAt: now,
      expiresAt: future,
      updatedAt: now,
    });
    expect(createdInvite).toBe(true);

    // Step 2: Bob enters the code and accepts -> awaits Alice's confirmation (NOT linked yet!)
    const partnerAccepted = engine.canUpdate(`partnerInvites/${inviteCode}`, BOB, {
      status: 'awaiting_confirmation',
      acceptedByUid: BOB.uid,
      acceptedByDisplayName: 'Bob Lin',
      updatedAt: now,
    });
    expect(partnerAccepted).toBe(true);

    // Step 3: Alice confirms -> atomically marks invite confirmed AND creates active partnership
    const confirmed = engine.canCommitBatch(ALICE, [
      {
        type: 'update',
        path: `partnerInvites/${inviteCode}`,
        data: {
          status: 'confirmed',
          updatedAt: now,
        },
      },
      {
        type: 'create',
        path: `partnerships/${pid}`,
        data: {
          pairId: pid,
          userA: ALICE.uid < BOB.uid ? ALICE.uid : BOB.uid,
          userB: ALICE.uid < BOB.uid ? BOB.uid : ALICE.uid,
          members: ALICE.uid < BOB.uid ? [ALICE.uid, BOB.uid] : [BOB.uid, ALICE.uid],
          userADisplayName: 'Alice Mercer',
          userBDisplayName: 'Bob Lin',
          inviteCode,
          status: 'active',
          linkedAt: now,
        },
      },
    ]);
    expect(confirmed).toBe(true);
    return pid;
  }

  // =========================================================================
  // PRIVACY RULE 1: EVERYTHING IS PRIVATE BY DEFAULT
  // =========================================================================
  it('denies unauthenticated users from reading or writing any document', () => {
    expect(engine.canGet(`users/${ALICE.uid}`, null)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/partnerShifts/shift_01`, null)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/partnerAvailability/current`, null)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/sharedEvents/se_01`, null)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/moneyEntries/mon_01`, null)).toBe(false);
    expect(engine.canList(`users/${ALICE.uid}/partnerShifts`, null)).toBe(false);
    expect(engine.canGet('arbitrary/unmatched/doc', null)).toBe(false);
  });

  it('denies an unrelated user (Charlie) from reading ANY of Alice’s private OR partner-visible data', () => {
    // Partner-visible collections must still be blocked for strangers
    expect(engine.canGet(`users/${ALICE.uid}/partnerAvailability/current`, CHARLIE)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/partnerShifts/shift_01`, CHARLIE)).toBe(false);
    expect(engine.canList(`users/${ALICE.uid}/partnerShifts`, CHARLIE)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/sharedEvents/se_01`, CHARLIE)).toBe(false);
    expect(engine.canList(`users/${ALICE.uid}/sharedEvents`, CHARLIE)).toBe(false);

    // Every private collection must be blocked
    expect(engine.canGet(`users/${ALICE.uid}`, CHARLIE)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/privateShiftDetails/shift_01`, CHARLIE)).toBe(false);
    expect(engine.canList(`users/${ALICE.uid}/privateShiftDetails`, CHARLIE)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/privateEvents/pe_01`, CHARLIE)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/sleepLogs/sleep_01`, CHARLIE)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/wellbeingCheckins/wb_01`, CHARLIE)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/moneyEntries/mon_01`, CHARLIE)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/budgets/bud_01`, CHARLIE)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/lifeTasks/task_01`, CHARLIE)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/habits/hab_01`, CHARLIE)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/goals/goal_01`, CHARLIE)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/notes/note_01`, CHARLIE)).toBe(false);
  });

  // =========================================================================
  // PRIVACY RULE 2 & 3: LINKED PARTNER ALLOWED SCOPE VS STRICTLY PRIVATE DATA
  // =========================================================================
  it('allows a linked partner (Bob) to read ONLY shift/trip times, availability, and explicitly shared events', () => {
    linkAliceAndBob();

    expect(engine.canGet(`users/${ALICE.uid}/partnerAvailability/current`, BOB)).toBe(true);
    expect(engine.canGet(`users/${ALICE.uid}/partnerShifts/shift_01`, BOB)).toBe(true);
    expect(engine.canList(`users/${ALICE.uid}/partnerShifts`, BOB)).toBe(true);
    expect(engine.canGet(`users/${ALICE.uid}/sharedEvents/se_01`, BOB)).toBe(true);
    expect(engine.canList(`users/${ALICE.uid}/sharedEvents`, BOB)).toBe(true);

    // Unlinked third party (Charlie) is STILL completely blocked
    expect(engine.canGet(`users/${ALICE.uid}/partnerShifts/shift_01`, CHARLIE)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/partnerAvailability/current`, CHARLIE)).toBe(false);
  });

  it('blocks a linked partner (Bob) from reading ALL private data (pay, overtime, budget, bills, sleep, fatigue, tasks, habits, goals, notes, PII)', () => {
    linkAliceAndBob();

    const privatePaths: Array<{ doc: string; col?: string }> = [
      { doc: `users/${ALICE.uid}` },
      { doc: `users/${ALICE.uid}/privateShiftDetails/shift_01`, col: `users/${ALICE.uid}/privateShiftDetails` },
      { doc: `users/${ALICE.uid}/privateEvents/pe_01`, col: `users/${ALICE.uid}/privateEvents` },
      { doc: `users/${ALICE.uid}/sleepLogs/sleep_01`, col: `users/${ALICE.uid}/sleepLogs` },
      { doc: `users/${ALICE.uid}/wellbeingCheckins/wb_01`, col: `users/${ALICE.uid}/wellbeingCheckins` },
      { doc: `users/${ALICE.uid}/moneyEntries/mon_01`, col: `users/${ALICE.uid}/moneyEntries` },
      { doc: `users/${ALICE.uid}/budgets/bud_01`, col: `users/${ALICE.uid}/budgets` },
      { doc: `users/${ALICE.uid}/lifeTasks/task_01`, col: `users/${ALICE.uid}/lifeTasks` },
      { doc: `users/${ALICE.uid}/habits/hab_01`, col: `users/${ALICE.uid}/habits` },
      { doc: `users/${ALICE.uid}/goals/goal_01`, col: `users/${ALICE.uid}/goals` },
      { doc: `users/${ALICE.uid}/notes/note_01`, col: `users/${ALICE.uid}/notes` },
    ];

    for (const target of privatePaths) {
      expect(engine.canGet(target.doc, BOB), `Bob must NOT get ${target.doc}`).toBe(false);
      if (target.col) {
        expect(engine.canList(target.col, BOB), `Bob must NOT list ${target.col}`).toBe(false);
      }
      // Owner Alice CAN read every one of her own private records
      expect(engine.canGet(target.doc, ALICE), `Alice must get ${target.doc}`).toBe(true);
    }
  });

  // =========================================================================
  // PRIVACY RULE 4: PARTNER CANNOT EDIT OWNER'S SCHEDULE
  // =========================================================================
  it('forbids a linked partner (Bob) from creating, updating, or deleting Alice’s shifts, availability, or shared events', () => {
    linkAliceAndBob();

    // Update shift
    expect(
      engine.canUpdate(`users/${ALICE.uid}/partnerShifts/shift_01`, BOB, {
        title: 'Edited By Partner',
        updatedAt: now,
      })
    ).toBe(false);

    // Create shift
    expect(
      engine.canCreate(`users/${ALICE.uid}/partnerShifts/shift_99`, BOB, {
        ownerId: ALICE.uid,
        title: 'Injected Shift',
        kind: 'shift',
        shiftCategory: 'day',
        startAt: '2026-12-18T08:00',
        endAt: '2026-12-18T16:00',
        location: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    // Delete shift
    expect(engine.canDelete(`users/${ALICE.uid}/partnerShifts/shift_01`, BOB)).toBe(false);

    // Edit availability
    expect(
      engine.canUpdate(`users/${ALICE.uid}/partnerAvailability/current`, BOB, {
        status: 'free',
        updatedAt: now,
      })
    ).toBe(false);

    // Edit or delete shared event
    expect(
      engine.canUpdate(`users/${ALICE.uid}/sharedEvents/se_01`, BOB, {
        title: 'Changed By Bob',
        updatedAt: now,
      })
    ).toBe(false);
    expect(engine.canDelete(`users/${ALICE.uid}/sharedEvents/se_01`, BOB)).toBe(false);
  });

  // =========================================================================
  // PRIVACY RULE 5: INVITATION + ACCEPTANCE & INSTANT UNLINK REVOCATION
  // =========================================================================
  it('blocks forging a partnership without a valid unexpired invite from the other person', () => {
    const pid = makePairId(ALICE.uid, CHARLIE.uid);

    // Attempt 1: No invite at all
    expect(
      engine.canCreate(`partnerships/${pid}`, CHARLIE, {
        pairId: pid,
        userA: ALICE.uid,
        userB: CHARLIE.uid,
        members: [ALICE.uid, CHARLIE.uid],
        userADisplayName: 'Alice Mercer',
        userBDisplayName: 'Charlie',
        inviteCode: 'SHFT-FAKE-CODE',
        status: 'active',
        linkedAt: now,
      })
    ).toBe(false);

    // Attempt 2: Expired invite cannot be accepted
    engine.seed('partnerInvites/SHFT-EXPD-1111', {
      inviteCode: 'SHFT-EXPD-1111',
      inviterUid: ALICE.uid,
      inviterDisplayName: 'Alice Mercer',
      status: 'pending',
      acceptedByUid: '',
      acceptedByDisplayName: '',
      createdAt: past,
      expiresAt: past,
      updatedAt: past,
    });
    expect(
      engine.canUpdate('partnerInvites/SHFT-EXPD-1111', CHARLIE, {
        status: 'awaiting_confirmation',
        acceptedByUid: CHARLIE.uid,
        acceptedByDisplayName: 'Charlie',
        updatedAt: now,
      })
    ).toBe(false);

    // Attempt 3: Inviter cannot list or hijack someone else's invites
    expect(engine.canList('partnerInvites', CHARLIE)).toBe(false);
  });

  it('immediately revokes all partner access the instant either person unlinks', () => {
    const pid = linkAliceAndBob();

    // Confirmed access while linked
    expect(engine.canGet(`users/${ALICE.uid}/partnerShifts/shift_01`, BOB)).toBe(true);
    expect(engine.canGet(`users/${ALICE.uid}/partnerAvailability/current`, BOB)).toBe(true);
    expect(engine.canGet(`users/${ALICE.uid}/sharedEvents/se_01`, BOB)).toBe(true);

    // Alice (or Bob) deletes the partnership document
    expect(engine.canDelete(`partnerships/${pid}`, ALICE)).toBe(true);

    // Access stops IMMEDIATELY on the very next read
    expect(engine.canGet(`users/${ALICE.uid}/partnerShifts/shift_01`, BOB)).toBe(false);
    expect(engine.canList(`users/${ALICE.uid}/partnerShifts`, BOB)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/partnerAvailability/current`, BOB)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/sharedEvents/se_01`, BOB)).toBe(false);
    expect(engine.canList(`users/${ALICE.uid}/sharedEvents`, BOB)).toBe(false);

    // And Bob can also initiate unlink if re-linked via a fresh invite
    const pid2 = linkAliceAndBob('SHFT-NEW2-7744');
    expect(engine.canDelete(`partnerships/${pid2}`, BOB)).toBe(true);
    expect(engine.canGet(`users/${ALICE.uid}/partnerShifts/shift_01`, BOB)).toBe(false);
  });

  it('removes partner visibility immediately when owner moves a Shared event back to Private', () => {
    linkAliceAndBob('SHFT-EVNT-3322');
    expect(engine.canGet(`users/${ALICE.uid}/sharedEvents/se_01`, BOB)).toBe(true);

    const movedToPrivate = engine.canCommitBatch(ALICE, [
      { type: 'delete', path: `users/${ALICE.uid}/sharedEvents/se_01` },
      {
        type: 'create',
        path: `users/${ALICE.uid}/privateEvents/se_01`,
        data: {
          ownerId: ALICE.uid,
          title: 'Dinner Together After Recovery Sleep',
          kind: 'event',
          startAt: '2026-12-16T18:30',
          endAt: '2026-12-16T20:30',
          location: 'Harbor Bistro',
          notes: 'Moved back to private',
          completed: false,
          createdAt: now,
          updatedAt: now,
        },
      },
    ]);
    expect(movedToPrivate).toBe(true);
    expect(engine.canGet(`users/${ALICE.uid}/privateEvents/se_01`, BOB)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/privateEvents/se_01`, ALICE)).toBe(true);
  });

  // =========================================================================
  // DIRTY DOZEN HARDENING: FIELD ALLOWLISTS, SPOOFING, TERMINAL STATE, ID GUARD
  // =========================================================================
  it('rejects injecting private pay fields into partnerShifts (Strict Schema Allowlist)', () => {
    expect(
      engine.canCreate(`users/${ALICE.uid}/partnerShifts/shift_leak`, ALICE, {
        ownerId: ALICE.uid,
        title: 'Day Shift',
        kind: 'shift',
        shiftCategory: 'day',
        startAt: '2026-12-19T07:00',
        endAt: '2026-12-19T19:00',
        location: 'Ward 4',
        hourlyRate: 52, // Forbidden ghost/private field!
        estimatedPay: 624,
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);
  });

  it('rejects identity spoofing, unverified email writes, orphaned shift pay details, and ID poisoning', () => {
    // Unverified email cannot write
    expect(
      engine.canCreate(`users/${ALICE.uid}/notes/note_unv`, UNVERIFIED_ALICE, {
        ownerId: ALICE.uid,
        title: 'Blocked',
        body: 'Must fail',
        pinned: false,
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    // OwnerId spoofing
    expect(
      engine.canCreate(`users/${ALICE.uid}/notes/note_spoof`, ALICE, {
        ownerId: BOB.uid,
        title: 'Spoof',
        body: 'Must fail',
        pinned: false,
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    // Orphaned privateShiftDetails without matching partnerShift
    expect(
      engine.canCreate(`users/${ALICE.uid}/privateShiftDetails/nonexistent_shift`, ALICE, {
        ownerId: ALICE.uid,
        shiftId: 'nonexistent_shift',
        hourlyRate: 40,
        overtimeHours: 0,
        overtimeMultiplier: 1.5,
        shiftAllowance: 0,
        estimatedPay: 320,
        privateNotes: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    // ID poisoning (>128 chars)
    const hugeId = 'a'.repeat(160);
    expect(
      engine.canCreate(`users/${ALICE.uid}/notes/${hugeId}`, ALICE, {
        ownerId: ALICE.uid,
        title: 'Huge ID',
        body: '',
        pinned: false,
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);
  });

  it('locks confirmed and revoked invites in terminal state (no replay)', () => {
    linkAliceAndBob();
    // Confirmed invite cannot be flipped back to pending or revoked
    expect(
      engine.canUpdate('partnerInvites/SHFT-9K4M-2P8Q', ALICE, {
        status: 'revoked',
        updatedAt: now,
      })
    ).toBe(false);
    expect(
      engine.canUpdate('partnerInvites/SHFT-9K4M-2P8Q', CHARLIE, {
        status: 'awaiting_confirmation',
        acceptedByUid: CHARLIE.uid,
        acceptedByDisplayName: 'Charlie',
        updatedAt: now,
      })
    ).toBe(false);
  });

  it('allows owner atomic creation of paired shift timing + private pay details in one batch', () => {
    const ok = engine.canCommitBatch(ALICE, [
      {
        type: 'create',
        path: `users/${ALICE.uid}/partnerShifts/shift_batch_01`,
        data: {
          ownerId: ALICE.uid,
          title: 'Offshore Rotation',
          kind: 'trip',
          shiftCategory: 'travel',
          startAt: '2026-12-20T06:00',
          endAt: '2026-12-23T18:00',
          location: 'North Rig',
          createdAt: now,
          updatedAt: now,
        },
      },
      {
        type: 'create',
        path: `users/${ALICE.uid}/privateShiftDetails/shift_batch_01`,
        data: {
          ownerId: ALICE.uid,
          shiftId: 'shift_batch_01',
          hourlyRate: 62,
          overtimeHours: 8,
          overtimeMultiplier: 2,
          shiftAllowance: 250,
          estimatedPay: 3200,
          privateNotes: 'Travel stipend included',
          createdAt: now,
          updatedAt: now,
        },
      },
    ]);
    expect(ok).toBe(true);
  });

  // =========================================================================
  // V1 ROTA ENGINE COLLECTIONS: shiftTypes, rotaConfig (Partner RO) & dayOverrides (Private)
  // =========================================================================
  it('enforces partner read-only access on shiftTypes and rotaConfig while blocking partner edits and strangers', () => {
    // Owner Alice creates shift types and repeating rota pattern
    expect(
      engine.canCreate(`users/${ALICE.uid}/shiftTypes/st_night`, ALICE, {
        ownerId: ALICE.uid,
        name: 'Night',
        code: 'N',
        isOff: false,
        startTime: '22:00',
        endTime: '06:00',
        unpaidBreakMinutes: 30,
        color: 'indigo',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    expect(
      engine.canCreate(`users/${ALICE.uid}/rotaConfig/active`, ALICE, {
        ownerId: ALICE.uid,
        patternName: '6 On / 3 Off Nights',
        cycleStartDate: '2026-03-01',
        cycleDays: ['st_night', 'st_night', 'st_night', 'st_night', 'st_night', 'st_night'],
        timeZone: 'Europe/London',
        updatedAt: now,
      })
    ).toBe(true);

    // Unlinked Bob & Charlie cannot read shiftTypes or rotaConfig
    expect(engine.canGet(`users/${ALICE.uid}/shiftTypes/st_night`, BOB)).toBe(false);
    expect(engine.canList(`users/${ALICE.uid}/shiftTypes`, BOB)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/rotaConfig/active`, BOB)).toBe(false);

    // Link Alice & Bob
    const pid = linkAliceAndBob('SHFT-ROTA-5544');

    // Linked partner Bob CAN read shiftTypes and rotaConfig/active
    expect(engine.canGet(`users/${ALICE.uid}/shiftTypes/st_night`, BOB)).toBe(true);
    expect(engine.canList(`users/${ALICE.uid}/shiftTypes`, BOB)).toBe(true);
    expect(engine.canGet(`users/${ALICE.uid}/rotaConfig/active`, BOB)).toBe(true);

    // Stranger Charlie is STILL blocked
    expect(engine.canGet(`users/${ALICE.uid}/shiftTypes/st_night`, CHARLIE)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/rotaConfig/active`, CHARLIE)).toBe(false);

    // Linked partner Bob CANNOT edit or delete Alice's shift types or rota pattern
    expect(
      engine.canUpdate(`users/${ALICE.uid}/shiftTypes/st_night`, BOB, {
        name: 'Hacked Shift',
        updatedAt: now,
      })
    ).toBe(false);
    expect(engine.canDelete(`users/${ALICE.uid}/shiftTypes/st_night`, BOB)).toBe(false);
    expect(
      engine.canUpdate(`users/${ALICE.uid}/rotaConfig/active`, BOB, {
        patternName: 'Edited By Partner',
        updatedAt: now,
      })
    ).toBe(false);

    // Unlinking immediately revokes Bob's read access to rotaConfig & shiftTypes
    expect(engine.canDelete(`partnerships/${pid}`, ALICE)).toBe(true);
    expect(engine.canGet(`users/${ALICE.uid}/rotaConfig/active`, BOB)).toBe(false);
    expect(engine.canList(`users/${ALICE.uid}/shiftTypes`, BOB)).toBe(false);
  });

  it('keeps single-day overrides (sickness, annual leave, swap, overtime) strictly private to the owner', () => {
    const overridePath = `users/${ALICE.uid}/dayOverrides/2026-03-29`;

    // Owner Alice creates a private sickness override
    expect(
      engine.canCreate(overridePath, ALICE, {
        ownerId: ALICE.uid,
        date: '2026-03-29',
        overrideType: 'sickness',
        shiftTypeId: '',
        customLabel: 'Sick Day',
        startTime: '',
        endTime: '',
        unpaidBreakMinutes: 0,
        note: 'Migraine recovery — private',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Owner Alice can read & update her own override
    expect(engine.canGet(overridePath, ALICE)).toBe(true);
    expect(engine.canList(`users/${ALICE.uid}/dayOverrides`, ALICE)).toBe(true);
    expect(
      engine.canUpdate(overridePath, ALICE, {
        overrideType: 'annual_leave',
        customLabel: 'Annual Leave',
        updatedAt: now,
      })
    ).toBe(true);

    // Even when linked, partner Bob CANNOT read, list, create, update, or delete Alice's dayOverrides
    linkAliceAndBob('SHFT-OVRD-8821');
    expect(engine.canGet(overridePath, BOB)).toBe(false);
    expect(engine.canList(`users/${ALICE.uid}/dayOverrides`, BOB)).toBe(false);
    expect(
      engine.canUpdate(overridePath, BOB, {
        customLabel: 'Partner Edit',
        updatedAt: now,
      })
    ).toBe(false);
    expect(engine.canDelete(overridePath, BOB)).toBe(false);

    // Stranger Charlie is also denied
    expect(engine.canGet(overridePath, CHARLIE)).toBe(false);

    // Invalid date key or invalid overrideType is rejected even for owner
    expect(
      engine.canCreate(`users/${ALICE.uid}/dayOverrides/not-a-date`, ALICE, {
        ownerId: ALICE.uid,
        date: 'not-a-date',
        overrideType: 'swap',
        shiftTypeId: '',
        customLabel: 'Swap',
        startTime: '06:00',
        endTime: '14:00',
        unpaidBreakMinutes: 30,
        note: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);
  });

  it('enforces partner read-only access and strict field allowlist on independent manualShifts', () => {
    const msPath1 = `users/${ALICE.uid}/manualShifts/ms_split_am`;
    const msPath2 = `users/${ALICE.uid}/manualShifts/ms_split_pm`;

    // Owner Alice adds two separate manual shifts on the same day
    expect(
      engine.canCreate(msPath1, ALICE, {
        ownerId: ALICE.uid,
        date: '2026-04-12',
        title: 'Morning Cover',
        code: 'AM',
        startTime: '07:00',
        endTime: '12:00',
        unpaidBreakMinutes: 0,
        color: 'amber',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    expect(
      engine.canCreate(msPath2, ALICE, {
        ownerId: ALICE.uid,
        date: '2026-04-12',
        title: 'Night Cover',
        code: 'N',
        startTime: '22:00',
        endTime: '06:00',
        unpaidBreakMinutes: 30,
        color: 'indigo',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Reject injecting private pay or note fields into manualShifts
    expect(
      engine.canCreate(`users/${ALICE.uid}/manualShifts/ms_leak`, ALICE, {
        ownerId: ALICE.uid,
        date: '2026-04-13',
        title: 'Leak Attempt',
        code: 'LK',
        startTime: '09:00',
        endTime: '17:00',
        unpaidBreakMinutes: 30,
        color: 'sky',
        hourlyRate: 45,
        privateNotes: 'Secret',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    // Unlinked Bob and stranger Charlie cannot read manualShifts
    expect(engine.canGet(msPath1, BOB)).toBe(false);
    expect(engine.canList(`users/${ALICE.uid}/manualShifts`, BOB)).toBe(false);
    expect(engine.canGet(msPath1, CHARLIE)).toBe(false);

    // Linked partner Bob can read manualShifts (shift times only), cannot edit or delete
    const pid = linkAliceAndBob('SHFT-MANU-9123');
    expect(engine.canGet(msPath1, BOB)).toBe(true);
    expect(engine.canList(`users/${ALICE.uid}/manualShifts`, BOB)).toBe(true);
    expect(
      engine.canUpdate(msPath1, BOB, {
        title: 'Partner Edit',
        updatedAt: now,
      })
    ).toBe(false);
    expect(engine.canDelete(msPath1, BOB)).toBe(false);

    // Stranger Charlie still blocked; unlinking immediately revokes Bob
    expect(engine.canGet(msPath1, CHARLIE)).toBe(false);
    expect(engine.canDelete(`partnerships/${pid}`, ALICE)).toBe(true);
    expect(engine.canGet(msPath1, BOB)).toBe(false);
  });

  // =========================================================================
  // ADVERSARIAL QA AUDIT: INVITE LEAKS, REPLAY, SPOOFING, INJECTION & DELETION
  // =========================================================================
  it('blocks unrelated user (Charlie) from reading awaiting_confirmation, confirmed, revoked, or expired invites', () => {
    // 1. Active pending invite CAN be fetched by exact secret code
    const activeCode = 'SHFT-ACTV-1234';
    expect(
      engine.canCreate(`partnerInvites/${activeCode}`, ALICE, {
        inviteCode: activeCode,
        inviterUid: ALICE.uid,
        inviterDisplayName: 'Alice Mercer',
        status: 'pending',
        acceptedByUid: '',
        acceptedByDisplayName: '',
        createdAt: now,
        expiresAt: future,
        updatedAt: now,
      })
    ).toBe(true);
    expect(engine.canGet(`partnerInvites/${activeCode}`, CHARLIE)).toBe(true);

    // 2. Once Bob accepts (awaiting_confirmation), Charlie can NO LONGER read it and Bob still CANNOT read Alice's schedule!
    expect(
      engine.canUpdate(`partnerInvites/${activeCode}`, BOB, {
        status: 'awaiting_confirmation',
        acceptedByUid: BOB.uid,
        acceptedByDisplayName: 'Bob Lin',
        updatedAt: now,
      })
    ).toBe(true);
    expect(engine.canGet(`partnerInvites/${activeCode}`, CHARLIE)).toBe(false);
    expect(engine.canGet(`partnerInvites/${activeCode}`, ALICE)).toBe(true);
    expect(engine.canGet(`partnerInvites/${activeCode}`, BOB)).toBe(true);
    expect(engine.canGet(`users/${ALICE.uid}/partnerShifts/shift_01`, BOB)).toBe(false);

    // 3. Bob CANNOT self-confirm and skip Alice's confirmation step!
    const pid = makePairId(ALICE.uid, BOB.uid);
    expect(
      engine.canCommitBatch(BOB, [
        {
          type: 'update',
          path: `partnerInvites/${activeCode}`,
          data: { status: 'confirmed', updatedAt: now },
        },
        {
          type: 'create',
          path: `partnerships/${pid}`,
          data: {
            pairId: pid,
            userA: ALICE.uid,
            userB: BOB.uid,
            members: [ALICE.uid, BOB.uid],
            userADisplayName: 'Alice Mercer',
            userBDisplayName: 'Bob Lin',
            inviteCode: activeCode,
            status: 'active',
            linkedAt: now,
          },
        },
      ])
    ).toBe(false);

    // 4. Alice confirms -> now linked, and Charlie STILL cannot read the invite
    expect(
      engine.canCommitBatch(ALICE, [
        {
          type: 'update',
          path: `partnerInvites/${activeCode}`,
          data: { status: 'confirmed', updatedAt: now },
        },
        {
          type: 'create',
          path: `partnerships/${pid}`,
          data: {
            pairId: pid,
            userA: ALICE.uid,
            userB: BOB.uid,
            members: [ALICE.uid, BOB.uid],
            userADisplayName: 'Alice Mercer',
            userBDisplayName: 'Bob Lin',
            inviteCode: activeCode,
            status: 'active',
            linkedAt: now,
          },
        },
      ])
    ).toBe(true);
    expect(engine.canGet(`partnerInvites/${activeCode}`, CHARLIE)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/partnerShifts/shift_01`, BOB)).toBe(true);

    // 5. Revoked invite cannot be read by Charlie
    const revokedCode = 'SHFT-REVK-5678';
    expect(
      engine.canCreate(`partnerInvites/${revokedCode}`, ALICE, {
        inviteCode: revokedCode,
        inviterUid: ALICE.uid,
        inviterDisplayName: 'Alice Mercer',
        status: 'pending',
        acceptedByUid: '',
        acceptedByDisplayName: '',
        createdAt: now,
        expiresAt: future,
        updatedAt: now,
      })
    ).toBe(true);
    expect(
      engine.canUpdate(`partnerInvites/${revokedCode}`, ALICE, {
        status: 'revoked',
        updatedAt: now,
      })
    ).toBe(true);
    expect(engine.canGet(`partnerInvites/${revokedCode}`, CHARLIE)).toBe(false);
    expect(engine.canGet(`partnerInvites/${revokedCode}`, ALICE)).toBe(true);

    // 6. Expired pending invite cannot be read by Charlie
    engine.seed('partnerInvites/SHFT-EXPD-9999', {
      inviteCode: 'SHFT-EXPD-9999',
      inviterUid: ALICE.uid,
      inviterDisplayName: 'Alice Mercer',
      status: 'pending',
      acceptedByUid: '',
      acceptedByDisplayName: '',
      createdAt: past,
      expiresAt: past,
      updatedAt: past,
    });
    expect(engine.canGet('partnerInvites/SHFT-EXPD-9999', CHARLIE)).toBe(false);
    expect(engine.canGet('partnerInvites/SHFT-EXPD-9999', ALICE)).toBe(true);
  });

  it('enforces 24h invite expiry, blocks display-name spoofing, blocks unilateral linking, and validates V2 partner buffers & trips', () => {
    // Expiry > 25h (e.g. 48h) must be rejected
    const tooLong = new RulesTimestamp(now.ms + 48 * 60 * 60 * 1000);
    expect(
      engine.canCreate('partnerInvites/SHFT-LONG-9999', ALICE, {
        inviteCode: 'SHFT-LONG-9999',
        inviterUid: ALICE.uid,
        inviterDisplayName: 'Alice Mercer',
        status: 'pending',
        acceptedByUid: '',
        acceptedByDisplayName: '',
        createdAt: now,
        expiresAt: tooLong,
        updatedAt: now,
      })
    ).toBe(false);

    // Alice cannot force-confirm a pending invite before Bob accepts
    const forceCode = 'SHFT-FORC-4422';
    expect(
      engine.canCreate(`partnerInvites/${forceCode}`, ALICE, {
        inviteCode: forceCode,
        inviterUid: ALICE.uid,
        inviterDisplayName: 'Alice Mercer',
        status: 'pending',
        acceptedByUid: '',
        acceptedByDisplayName: '',
        createdAt: now,
        expiresAt: future,
        updatedAt: now,
      })
    ).toBe(true);
    const pid = makePairId(ALICE.uid, BOB.uid);
    expect(
      engine.canCommitBatch(ALICE, [
        {
          type: 'update',
          path: `partnerInvites/${forceCode}`,
          data: { status: 'confirmed', updatedAt: now },
        },
        {
          type: 'create',
          path: `partnerships/${pid}`,
          data: {
            pairId: pid,
            userA: ALICE.uid,
            userB: BOB.uid,
            members: [ALICE.uid, BOB.uid],
            userADisplayName: 'Alice Mercer',
            userBDisplayName: 'Bob Lin',
            inviteCode: forceCode,
            status: 'active',
            linkedAt: now,
          },
        },
      ])
    ).toBe(false);

    // Bob accepts, then Alice tries to spoof Bob's display name during confirmation -> rejected!
    expect(
      engine.canUpdate(`partnerInvites/${forceCode}`, BOB, {
        status: 'awaiting_confirmation',
        acceptedByUid: BOB.uid,
        acceptedByDisplayName: 'Bob Lin',
        updatedAt: now,
      })
    ).toBe(true);
    expect(
      engine.canCommitBatch(ALICE, [
        {
          type: 'update',
          path: `partnerInvites/${forceCode}`,
          data: { status: 'confirmed', updatedAt: now },
        },
        {
          type: 'create',
          path: `partnerships/${pid}`,
          data: {
            pairId: pid,
            userA: ALICE.uid,
            userB: BOB.uid,
            members: [ALICE.uid, BOB.uid],
            userADisplayName: 'Alice Mercer',
            userBDisplayName: 'Spoofed Name',
            inviteCode: forceCode,
            status: 'active',
            linkedAt: now,
          },
        },
      ])
    ).toBe(false);

    // Valid V2 availability buffers (travel & post-night sleep) and crew trip with ICS source
    expect(
      engine.canUpdate(`users/${ALICE.uid}/partnerAvailability/current`, ALICE, {
        homeTimeZone: 'Europe/London',
        travelBeforeMinutes: 45,
        travelAfterMinutes: 40,
        nightShiftSleepMinutes: 420,
        updatedAt: now,
      })
    ).toBe(true);

    // Out-of-bounds buffer (> 720m sleep) rejected
    expect(
      engine.canUpdate(`users/${ALICE.uid}/partnerAvailability/current`, ALICE, {
        nightShiftSleepMinutes: 9999,
        updatedAt: now,
      })
    ).toBe(false);

    // Valid multi-day cabin crew trip with UTC timestamps & ICS dedup key
    expect(
      engine.canCreate(`users/${ALICE.uid}/partnerShifts/ics_jfk_trip_01`, ALICE, {
        ownerId: ALICE.uid,
        title: 'LHR–JFK 3-day trip',
        kind: 'trip',
        shiftCategory: 'travel',
        startAt: '2026-12-20T09:15:00.000Z',
        endAt: '2026-12-23T14:30:00.000Z',
        location: 'Away from home',
        isAwayFromHome: true,
        source: 'ics',
        externalUid: 'crew-uid-2026-12-20',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Shared date_plan allowed for owner, readable by linked partner, never editable by partner
    expect(
      engine.canCreate(`users/${ALICE.uid}/sharedEvents/date_01`, ALICE, {
        ownerId: ALICE.uid,
        title: 'Saturday brunch',
        kind: 'date_plan',
        startAt: '2026-12-26T10:30:00.000Z',
        endAt: '2026-12-26T12:30:00.000Z',
        location: 'Corner Cafe',
        sharedNote: 'Window table booked',
        completed: false,
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Legitimately link Alice & Bob via a fresh code, then verify duplicate invite accept is blocked
    linkAliceAndBob('SHFT-LINK-1111');
    expect(engine.canGet(`users/${ALICE.uid}/sharedEvents/date_01`, BOB)).toBe(true);
    expect(
      engine.canUpdate(`users/${ALICE.uid}/sharedEvents/date_01`, BOB, {
        title: 'Partner edit',
        updatedAt: now,
      })
    ).toBe(false);

    const secondCode = 'SHFT-DUPL-2222';
    expect(
      engine.canCreate(`partnerInvites/${secondCode}`, ALICE, {
        inviteCode: secondCode,
        inviterUid: ALICE.uid,
        inviterDisplayName: 'Alice Mercer',
        status: 'pending',
        acceptedByUid: '',
        acceptedByDisplayName: '',
        createdAt: now,
        expiresAt: future,
        updatedAt: now,
      })
    ).toBe(true);
    expect(
      engine.canUpdate(`partnerInvites/${secondCode}`, BOB, {
        status: 'awaiting_confirmation',
        acceptedByUid: BOB.uid,
        acceptedByDisplayName: 'Bob Lin',
        updatedAt: now,
      })
    ).toBe(false);
  });

  it('rejects poisoned timeZone strings, invalid array tails, and shadow-field injection on update', () => {
    // Poisoned timeZone (spaces / injection characters)
    expect(
      engine.canCreate(`users/${ALICE.uid}/rotaConfig/active`, ALICE, {
        ownerId: ALICE.uid,
        patternName: 'Bad TZ',
        cycleStartDate: '2026-03-01',
        cycleDays: ['st_early'],
        timeZone: 'Europe/London; DROP TABLE',
        updatedAt: now,
      })
    ).toBe(false);

    // Poisoned tail element in cycleDays
    expect(
      engine.canCreate(`users/${ALICE.uid}/rotaConfig/active`, ALICE, {
        ownerId: ALICE.uid,
        patternName: 'Bad Tail',
        cycleStartDate: '2026-03-01',
        cycleDays: ['st_early', 'invalid/id with spaces'],
        timeZone: 'Europe/London',
        updatedAt: now,
      })
    ).toBe(false);

    // Poisoned tail element in habits.completedDates
    expect(
      engine.canUpdate(`users/${ALICE.uid}/habits/hab_01`, ALICE, {
        completedDates: ['2026-12-14', 'not-a-date'],
        updatedAt: now,
      })
    ).toBe(false);

    // Shadow-field injection on users/{uid} update (adding isAdmin or mutating email/uid)
    expect(
      engine.canUpdate(`users/${ALICE.uid}`, ALICE, {
        displayName: 'Alice M.',
        isAdmin: true,
        updatedAt: now,
      })
    ).toBe(false);
    expect(
      engine.canUpdate(`users/${ALICE.uid}`, ALICE, {
        email: 'hijacked@evil.com',
        updatedAt: now,
      })
    ).toBe(false);

    // Valid timezone with slash, underscore, hyphen, plus (e.g. America/Argentina/Buenos_Aires, Etc/GMT+0)
    expect(
      engine.canCreate(`users/${ALICE.uid}/rotaConfig/active`, ALICE, {
        ownerId: ALICE.uid,
        patternName: 'Valid Global TZ',
        cycleStartDate: '2026-03-01',
        cycleDays: ['st_early', 'st_night'],
        timeZone: 'America/Argentina/Buenos_Aires',
        updatedAt: now,
      })
    ).toBe(true);
  });

  it('blocks linked partner (Bob) and unrelated user (Charlie) from mutating or deleting ANY of Alice’s documents', () => {
    const pid = linkAliceAndBob('SHFT-WRIT-3333');

    // Seed remaining Tier A/B docs so every single collection is tested
    engine.seed(`users/${ALICE.uid}/shiftTypes/st_day`, {
      ownerId: ALICE.uid,
      name: 'Day',
      code: 'D',
      isOff: false,
      startTime: '07:00',
      endTime: '19:00',
      unpaidBreakMinutes: 30,
      color: 'amber',
      createdAt: now,
      updatedAt: now,
    });
    engine.seed(`users/${ALICE.uid}/rotaConfig/active`, {
      ownerId: ALICE.uid,
      patternName: '4 On 4 Off',
      cycleStartDate: '2026-03-01',
      cycleDays: ['st_day'],
      timeZone: 'Europe/London',
      updatedAt: now,
    });
    engine.seed(`users/${ALICE.uid}/dayOverrides/2026-04-01`, {
      ownerId: ALICE.uid,
      date: '2026-04-01',
      overrideType: 'annual_leave',
      shiftTypeId: '',
      customLabel: 'Leave',
      startTime: '',
      endTime: '',
      unpaidBreakMinutes: 0,
      note: 'Private',
      createdAt: now,
      updatedAt: now,
    });
    engine.seed(`users/${ALICE.uid}/manualShifts/ms_01`, {
      ownerId: ALICE.uid,
      date: '2026-04-02',
      title: 'Cover',
      code: 'CV',
      startTime: '08:00',
      endTime: '16:00',
      unpaidBreakMinutes: 30,
      color: 'sky',
      createdAt: now,
      updatedAt: now,
    });

    const aliceDocs = [
      `users/${ALICE.uid}`,
      `users/${ALICE.uid}/partnerAvailability/current`,
      `users/${ALICE.uid}/partnerShifts/shift_01`,
      `users/${ALICE.uid}/privateShiftDetails/shift_01`,
      `users/${ALICE.uid}/privateEvents/pe_01`,
      `users/${ALICE.uid}/sharedEvents/se_01`,
      `users/${ALICE.uid}/sleepLogs/sleep_01`,
      `users/${ALICE.uid}/wellbeingCheckins/wb_01`,
      `users/${ALICE.uid}/moneyEntries/mon_01`,
      `users/${ALICE.uid}/budgets/bud_01`,
      `users/${ALICE.uid}/lifeTasks/task_01`,
      `users/${ALICE.uid}/habits/hab_01`,
      `users/${ALICE.uid}/goals/goal_01`,
      `users/${ALICE.uid}/notes/note_01`,
      `users/${ALICE.uid}/shiftTypes/st_day`,
      `users/${ALICE.uid}/rotaConfig/active`,
      `users/${ALICE.uid}/dayOverrides/2026-04-01`,
      `users/${ALICE.uid}/manualShifts/ms_01`,
    ];

    for (const docPath of aliceDocs) {
      expect(engine.canUpdate(docPath, BOB, { updatedAt: now }), `Bob must NOT update ${docPath}`).toBe(false);
      expect(engine.canDelete(docPath, BOB), `Bob must NOT delete ${docPath}`).toBe(false);
      expect(engine.canUpdate(docPath, CHARLIE, { updatedAt: now }), `Charlie must NOT update ${docPath}`).toBe(false);
      expect(engine.canDelete(docPath, CHARLIE), `Charlie must NOT delete ${docPath}`).toBe(false);
    }

    // Neither Bob nor Charlie can update the immutable partnership doc; Charlie cannot read or delete it
    expect(engine.canUpdate(`partnerships/${pid}`, BOB, { status: 'revoked' })).toBe(false);
    expect(engine.canGet(`partnerships/${pid}`, CHARLIE)).toBe(false);
    expect(engine.canDelete(`partnerships/${pid}`, CHARLIE)).toBe(false);
  });

  it('allows full owner account deletion while revoking partner access immediately and blocking non-owner deletion', () => {
    const inviteCode = 'SHFT-DELT-7777';
    const pid = linkAliceAndBob(inviteCode);

    engine.seed(`users/${ALICE.uid}/shiftTypes/st_n`, {
      ownerId: ALICE.uid,
      name: 'Night',
      code: 'N',
      isOff: false,
      startTime: '22:00',
      endTime: '06:00',
      unpaidBreakMinutes: 30,
      color: 'indigo',
      createdAt: now,
      updatedAt: now,
    });
    engine.seed(`users/${ALICE.uid}/rotaConfig/active`, {
      ownerId: ALICE.uid,
      patternName: 'Nights',
      cycleStartDate: '2026-03-01',
      cycleDays: ['st_n'],
      timeZone: 'Europe/London',
      updatedAt: now,
    });
    engine.seed(`users/${ALICE.uid}/manualShifts/ms_del`, {
      ownerId: ALICE.uid,
      date: '2026-04-10',
      title: 'Extra',
      code: 'EX',
      startTime: '09:00',
      endTime: '17:00',
      unpaidBreakMinutes: 30,
      color: 'amber',
      createdAt: now,
      updatedAt: now,
    });

    // Confirm Bob currently has read access to Alice's Tier B docs
    expect(engine.canGet(`users/${ALICE.uid}/partnerShifts/shift_01`, BOB)).toBe(true);
    expect(engine.canGet(`users/${ALICE.uid}/rotaConfig/active`, BOB)).toBe(true);
    expect(engine.canGet(`users/${ALICE.uid}/manualShifts/ms_del`, BOB)).toBe(true);

    // Non-owners cannot delete Alice's account or invites
    expect(engine.canDelete(`users/${ALICE.uid}`, BOB)).toBe(false);
    expect(engine.canDelete(`users/${ALICE.uid}`, CHARLIE)).toBe(false);
    expect(engine.canDelete(`partnerInvites/${inviteCode}`, BOB)).toBe(false);
    expect(engine.canDelete(`partnerInvites/${inviteCode}`, CHARLIE)).toBe(false);

    // Step 1 of deleteAccountAndAllData: Alice deletes partnership -> Bob loses ALL access immediately
    expect(engine.canDelete(`partnerships/${pid}`, ALICE)).toBe(true);
    expect(engine.canGet(`users/${ALICE.uid}/partnerShifts/shift_01`, BOB)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/partnerAvailability/current`, BOB)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/sharedEvents/se_01`, BOB)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/shiftTypes/st_n`, BOB)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/rotaConfig/active`, BOB)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/manualShifts/ms_del`, BOB)).toBe(false);

    // Step 2: Alice deletes her invites
    expect(engine.canDelete(`partnerInvites/${inviteCode}`, ALICE)).toBe(true);

    // Step 3 & 4: Alice deletes every subcollection doc, singletons, and root user document
    const ownedPaths = [
      `users/${ALICE.uid}/privateShiftDetails/shift_01`,
      `users/${ALICE.uid}/partnerShifts/shift_01`,
      `users/${ALICE.uid}/privateEvents/pe_01`,
      `users/${ALICE.uid}/sharedEvents/se_01`,
      `users/${ALICE.uid}/sleepLogs/sleep_01`,
      `users/${ALICE.uid}/wellbeingCheckins/wb_01`,
      `users/${ALICE.uid}/moneyEntries/mon_01`,
      `users/${ALICE.uid}/budgets/bud_01`,
      `users/${ALICE.uid}/lifeTasks/task_01`,
      `users/${ALICE.uid}/habits/hab_01`,
      `users/${ALICE.uid}/goals/goal_01`,
      `users/${ALICE.uid}/notes/note_01`,
      `users/${ALICE.uid}/shiftTypes/st_n`,
      `users/${ALICE.uid}/manualShifts/ms_del`,
      `users/${ALICE.uid}/partnerAvailability/current`,
      `users/${ALICE.uid}/rotaConfig/active`,
      `users/${ALICE.uid}`,
    ];
    for (const p of ownedPaths) {
      expect(engine.canDelete(p, ALICE), `Alice must be able to delete ${p}`).toBe(true);
    }

    // Confirm zero orphaned documents remain for Alice in Firestore
    const remainingAliceDocs = Array.from(engine.db.keys()).filter(
      (k) => k === `users/${ALICE.uid}` || k.startsWith(`users/${ALICE.uid}/`)
    );
    expect(remainingAliceDocs).toEqual([]);
  });

  it('enforces owner-only rosterCodes and prevents importing screenshots or shifts into a partner schedule', () => {
    linkAliceAndBob('SHFT-CODE-8821');

    // Alice can save her own learned roster code
    expect(
      engine.canCreate(`users/${ALICE.uid}/rosterCodes/rc_e1`, ALICE, {
        ownerId: ALICE.uid,
        code: 'E1',
        label: 'Early',
        isOff: false,
        isAwayFromHome: false,
        startTime: '06:00',
        endTime: '14:00',
        shiftCategory: 'day',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Linked partner Bob and unrelated Charlie CANNOT read, list, create, update, or delete Alice's rosterCodes
    expect(engine.canGet(`users/${ALICE.uid}/rosterCodes/rc_e1`, BOB)).toBe(false);
    expect(engine.canList(`users/${ALICE.uid}/rosterCodes`, BOB)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/rosterCodes/rc_e1`, CHARLIE)).toBe(false);
    expect(
      engine.canUpdate(`users/${ALICE.uid}/rosterCodes/rc_e1`, BOB, {
        label: 'Hacked',
        updatedAt: now,
      })
    ).toBe(false);
    expect(engine.canDelete(`users/${ALICE.uid}/rosterCodes/rc_e1`, BOB)).toBe(false);

    // Alice can import screenshot shifts into HER OWN schedule with source='screenshot'
    expect(
      engine.canCreate(`users/${ALICE.uid}/partnerShifts/ss_20261220_0`, ALICE, {
        ownerId: ALICE.uid,
        title: 'Early',
        kind: 'shift',
        shiftCategory: 'day',
        startAt: '2026-12-20T06:00:00.000Z',
        endAt: '2026-12-20T14:00:00.000Z',
        location: '',
        isAwayFromHome: false,
        source: 'screenshot',
        externalUid: 'ss:2026-12-20:0',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Reject storing any screenshot image field inside partnerShifts
    expect(
      engine.canCreate(`users/${ALICE.uid}/partnerShifts/ss_bad`, ALICE, {
        ownerId: ALICE.uid,
        title: 'Early',
        kind: 'shift',
        shiftCategory: 'day',
        startAt: '2026-12-20T06:00:00.000Z',
        endAt: '2026-12-20T14:00:00.000Z',
        location: '',
        source: 'screenshot',
        screenshotBase64: 'data:image/png;base64,AAA',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    // Linked partner Bob CANNOT import shifts into Alice's schedule (each user into their own schedule only)
    expect(
      engine.canCreate(`users/${ALICE.uid}/partnerShifts/ss_bob_inject`, BOB, {
        ownerId: ALICE.uid,
        title: 'Injected',
        kind: 'shift',
        shiftCategory: 'day',
        startAt: '2026-12-21T06:00:00.000Z',
        endAt: '2026-12-21T14:00:00.000Z',
        location: '',
        source: 'screenshot',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);
  });

  it('enforces Tier B read-only dated rotaPatterns and Tier A owner-only leaveAllowance and overtimeLogs', () => {
    const pid = linkAliceAndBob('SHFT-V300-7741');

    // --- 1. Dated rotaPatterns (Tier B: Owner R/W, active partner Read-Only) ---
    expect(
      engine.canCreate(`users/${ALICE.uid}/rotaPatterns/pat_summer`, ALICE, {
        ownerId: ALICE.uid,
        patternName: '4 On / 4 Off Summer',
        effectiveFrom: '2026-04-01',
        effectiveTo: '2026-09-30',
        cycleStartDate: '2026-04-01',
        cycleDays: ['st_day', 'st_day', 'st_night', 'st_night', 'st_off', 'st_off', 'st_off', 'st_off'],
        timeZone: 'Europe/London',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Reject effectiveTo earlier than effectiveFrom
    expect(
      engine.canCreate(`users/${ALICE.uid}/rotaPatterns/pat_bad_dates`, ALICE, {
        ownerId: ALICE.uid,
        patternName: 'Invalid range',
        effectiveFrom: '2026-10-01',
        effectiveTo: '2026-09-30',
        cycleStartDate: '2026-10-01',
        cycleDays: ['st_day'],
        timeZone: 'Europe/London',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    // Reject shadow private/pay fields on rotaPatterns
    expect(
      engine.canCreate(`users/${ALICE.uid}/rotaPatterns/pat_shadow`, ALICE, {
        ownerId: ALICE.uid,
        patternName: 'Shadow pay',
        effectiveFrom: '2026-10-01',
        effectiveTo: '',
        cycleStartDate: '2026-10-01',
        cycleDays: ['st_day'],
        timeZone: 'Europe/London',
        hourlyRate: 45,
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    // Active partner Bob can read/list Alice's dated rotaPatterns, but CANNOT mutate or delete them
    expect(engine.canGet(`users/${ALICE.uid}/rotaPatterns/pat_summer`, BOB)).toBe(true);
    expect(engine.canList(`users/${ALICE.uid}/rotaPatterns`, BOB)).toBe(true);
    expect(
      engine.canUpdate(`users/${ALICE.uid}/rotaPatterns/pat_summer`, BOB, {
        patternName: 'Tampered',
        updatedAt: now,
      })
    ).toBe(false);
    expect(engine.canDelete(`users/${ALICE.uid}/rotaPatterns/pat_summer`, BOB)).toBe(false);

    // Unrelated Charlie is completely denied from reading or listing rotaPatterns
    expect(engine.canGet(`users/${ALICE.uid}/rotaPatterns/pat_summer`, CHARLIE)).toBe(false);
    expect(engine.canList(`users/${ALICE.uid}/rotaPatterns`, CHARLIE)).toBe(false);

    // Alice can update effectiveTo to an ongoing pattern (empty string)
    expect(
      engine.canUpdate(`users/${ALICE.uid}/rotaPatterns/pat_summer`, ALICE, {
        effectiveTo: '',
        updatedAt: now,
      })
    ).toBe(true);

    // --- 2. Annual leave allowance (Tier A: Owner-Only, docId == 'current') ---
    expect(
      engine.canCreate(`users/${ALICE.uid}/leaveAllowance/current`, ALICE, {
        ownerId: ALICE.uid,
        unit: 'days',
        annualAllowance: 28,
        carriedOver: 2.5,
        leaveYearStartMonth: 4,
        leaveYearStartDay: 1,
        updatedAt: now,
      })
    ).toBe(true);

    // Reject wrong docId
    expect(
      engine.canCreate(`users/${ALICE.uid}/leaveAllowance/other`, ALICE, {
        ownerId: ALICE.uid,
        unit: 'days',
        annualAllowance: 28,
        carriedOver: 0,
        leaveYearStartMonth: 4,
        leaveYearStartDay: 1,
        updatedAt: now,
      })
    ).toBe(false);

    // Linked partner Bob and unrelated Charlie are DENIED read/write/delete on leaveAllowance
    expect(engine.canGet(`users/${ALICE.uid}/leaveAllowance/current`, BOB)).toBe(false);
    expect(engine.canList(`users/${ALICE.uid}/leaveAllowance`, BOB)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/leaveAllowance/current`, CHARLIE)).toBe(false);
    expect(
      engine.canUpdate(`users/${ALICE.uid}/leaveAllowance/current`, BOB, {
        annualAllowance: 0,
        updatedAt: now,
      })
    ).toBe(false);
    expect(engine.canDelete(`users/${ALICE.uid}/leaveAllowance/current`, BOB)).toBe(false);

    // Alice can read and update her leave allowance
    expect(engine.canGet(`users/${ALICE.uid}/leaveAllowance/current`, ALICE)).toBe(true);
    expect(
      engine.canUpdate(`users/${ALICE.uid}/leaveAllowance/current`, ALICE, {
        unit: 'hours',
        annualAllowance: 224,
        updatedAt: now,
      })
    ).toBe(true);

    // --- 3. Overtime logs (Tier A: Owner-Only) ---
    expect(
      engine.canCreate(`users/${ALICE.uid}/overtimeLogs/ot_01`, ALICE, {
        ownerId: ALICE.uid,
        date: '2026-05-12',
        label: 'Bank holiday cover',
        startTime: '07:00',
        endTime: '11:00',
        minutes: 240,
        multiplier: 1.5,
        compensation: 'paid',
        note: 'Approved by ward manager',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Reject invalid minutes
    expect(
      engine.canCreate(`users/${ALICE.uid}/overtimeLogs/ot_bad`, ALICE, {
        ownerId: ALICE.uid,
        date: '2026-05-12',
        label: 'Bad OT',
        startTime: '',
        endTime: '',
        minutes: 0,
        multiplier: 1.5,
        compensation: 'paid',
        note: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    // Linked partner Bob and unrelated Charlie are DENIED all access to overtimeLogs
    expect(engine.canGet(`users/${ALICE.uid}/overtimeLogs/ot_01`, BOB)).toBe(false);
    expect(engine.canList(`users/${ALICE.uid}/overtimeLogs`, BOB)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/overtimeLogs/ot_01`, CHARLIE)).toBe(false);
    expect(
      engine.canUpdate(`users/${ALICE.uid}/overtimeLogs/ot_01`, BOB, {
        minutes: 60,
        updatedAt: now,
      })
    ).toBe(false);
    expect(engine.canDelete(`users/${ALICE.uid}/overtimeLogs/ot_01`, BOB)).toBe(false);

    // Alice can read, update, and delete her own overtime logs
    expect(engine.canGet(`users/${ALICE.uid}/overtimeLogs/ot_01`, ALICE)).toBe(true);
    expect(engine.canList(`users/${ALICE.uid}/overtimeLogs`, ALICE)).toBe(true);
    expect(
      engine.canUpdate(`users/${ALICE.uid}/overtimeLogs/ot_01`, ALICE, {
        compensation: 'toil',
        minutes: 300,
        updatedAt: now,
      })
    ).toBe(true);

    // Unlinking instantaneously revokes Bob's read access to Alice's rotaPatterns
    expect(engine.canDelete(`partnerships/${pid}`, BOB)).toBe(true);
    expect(engine.canGet(`users/${ALICE.uid}/rotaPatterns/pat_summer`, BOB)).toBe(false);
    expect(engine.canList(`users/${ALICE.uid}/rotaPatterns`, BOB)).toBe(false);
  });

  it('enforces strictly private V4 Wellbeing (sleepLogs, wellbeingCheckins, exercisePlans) and collaborative active-partnership hub collections', () => {
    const pid = linkAliceAndBob('SHFT-V400-8821');

    // --- 1. Strictly private V4 ExercisePlans (Tier A: Owner-Only) ---
    expect(
      engine.canCreate(`users/${ALICE.uid}/exercisePlans/exr_01`, ALICE, {
        ownerId: ALICE.uid,
        date: '2026-12-16',
        title: '30m brisk walk before Late',
        activityType: 'walk',
        startTime: '10:30',
        durationMinutes: 30,
        intensity: 'moderate',
        shiftContext: 'Before Late shift',
        completed: false,
        notes: 'Keep it light after yesterday',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Reject shadow field or invalid duration on exercisePlans
    expect(
      engine.canCreate(`users/${ALICE.uid}/exercisePlans/exr_bad`, ALICE, {
        ownerId: ALICE.uid,
        date: '2026-12-16',
        title: 'Too short',
        activityType: 'walk',
        startTime: '10:30',
        durationMinutes: 1,
        intensity: 'gentle',
        shiftContext: '',
        completed: false,
        notes: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    // Linked partner Bob and stranger Charlie are DENIED all access to Alice's exercisePlans, sleepLogs, and wellbeingCheckins
    expect(engine.canGet(`users/${ALICE.uid}/exercisePlans/exr_01`, BOB)).toBe(false);
    expect(engine.canList(`users/${ALICE.uid}/exercisePlans`, BOB)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/exercisePlans/exr_01`, CHARLIE)).toBe(false);
    expect(
      engine.canUpdate(`users/${ALICE.uid}/exercisePlans/exr_01`, BOB, {
        completed: true,
        updatedAt: now,
      })
    ).toBe(false);
    expect(engine.canDelete(`users/${ALICE.uid}/exercisePlans/exr_01`, BOB)).toBe(false);

    // Owner Alice can read, update, and delete her own exercisePlans
    expect(engine.canGet(`users/${ALICE.uid}/exercisePlans/exr_01`, ALICE)).toBe(true);
    expect(engine.canList(`users/${ALICE.uid}/exercisePlans`, ALICE)).toBe(true);
    expect(
      engine.canUpdate(`users/${ALICE.uid}/exercisePlans/exr_01`, ALICE, {
        completed: true,
        updatedAt: now,
      })
    ).toBe(true);

    // --- 2. Collaborative Shared Shopping List (Active Linked Partners Only) ---
    expect(
      engine.canCreate(`partnerships/${pid}/shoppingItems/shp_01`, ALICE, {
        pairId: pid,
        addedByUid: ALICE.uid,
        addedByName: 'Alice Mercer',
        name: 'Oat milk',
        quantity: '2 cartons',
        category: 'dairy',
        checked: false,
        checkedByName: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Both Alice and linked partner Bob can read, list, and check off shared shopping items
    expect(engine.canGet(`partnerships/${pid}/shoppingItems/shp_01`, BOB)).toBe(true);
    expect(engine.canList(`partnerships/${pid}/shoppingItems`, BOB)).toBe(true);
    expect(
      engine.canUpdate(`partnerships/${pid}/shoppingItems/shp_01`, BOB, {
        checked: true,
        checkedByName: 'Bob Lin',
        updatedAt: now,
      })
    ).toBe(true);

    // Bob CANNOT spoof addedByUid when creating a shopping item
    expect(
      engine.canCreate(`partnerships/${pid}/shoppingItems/shp_spoof`, BOB, {
        pairId: pid,
        addedByUid: ALICE.uid,
        addedByName: 'Alice Mercer',
        name: 'Spoofed',
        quantity: '',
        category: 'other',
        checked: false,
        checkedByName: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    // Unrelated stranger Charlie is completely DENIED on shoppingItems
    expect(engine.canGet(`partnerships/${pid}/shoppingItems/shp_01`, CHARLIE)).toBe(false);
    expect(engine.canList(`partnerships/${pid}/shoppingItems`, CHARLIE)).toBe(false);
    expect(
      engine.canCreate(`partnerships/${pid}/shoppingItems/shp_stranger`, CHARLIE, {
        pairId: pid,
        addedByUid: CHARLIE.uid,
        addedByName: 'Charlie',
        name: 'Intruder item',
        quantity: '',
        category: 'other',
        checked: false,
        checkedByName: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);
    expect(engine.canDelete(`partnerships/${pid}/shoppingItems/shp_01`, CHARLIE)).toBe(false);

    // --- 3. Collaborative Couple Ideas & Household Notes ---
    expect(
      engine.canCreate(`partnerships/${pid}/coupleIdeas/ida_01`, BOB, {
        pairId: pid,
        addedByUid: BOB.uid,
        addedByName: 'Bob Lin',
        title: 'Coastal walk and fish & chips',
        category: 'outdoors',
        durationBucket: 'half_day',
        notes: 'Next sunny off-day together',
        done: false,
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);
    expect(engine.canGet(`partnerships/${pid}/coupleIdeas/ida_01`, ALICE)).toBe(true);
    expect(
      engine.canUpdate(`partnerships/${pid}/coupleIdeas/ida_01`, ALICE, {
        done: true,
        updatedAt: now,
      })
    ).toBe(true);
    expect(engine.canGet(`partnerships/${pid}/coupleIdeas/ida_01`, CHARLIE)).toBe(false);

    expect(
      engine.canCreate(`partnerships/${pid}/householdNotes/hnt_01`, ALICE, {
        pairId: pid,
        addedByUid: ALICE.uid,
        addedByName: 'Alice Mercer',
        text: 'Green recycling bin out tonight',
        kind: 'chore',
        targetDate: '2026-12-17',
        done: false,
        pinned: true,
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);
    expect(engine.canGet(`partnerships/${pid}/householdNotes/hnt_01`, BOB)).toBe(true);
    expect(
      engine.canUpdate(`partnerships/${pid}/householdNotes/hnt_01`, BOB, {
        done: true,
        updatedAt: now,
      })
    ).toBe(true);
    expect(engine.canGet(`partnerships/${pid}/householdNotes/hnt_01`, CHARLIE)).toBe(false);

    // --- 4. Instant revocation upon unlinking ---
    expect(engine.canDelete(`partnerships/${pid}`, ALICE)).toBe(true);
    expect(engine.canGet(`partnerships/${pid}/shoppingItems/shp_01`, ALICE)).toBe(false);
    expect(engine.canGet(`partnerships/${pid}/shoppingItems/shp_01`, BOB)).toBe(false);
    expect(engine.canList(`partnerships/${pid}/shoppingItems`, BOB)).toBe(false);
    expect(engine.canGet(`partnerships/${pid}/coupleIdeas/ida_01`, BOB)).toBe(false);
    expect(engine.canGet(`partnerships/${pid}/householdNotes/hnt_01`, ALICE)).toBe(false);
  });

  it('24. Hardened validation: rejects malformed sleep times, non-ISO shift/event timestamps, and forged pre-checked shopping items', () => {
    const pid = linkAliceAndBob('SHFT-VALD-9901');

    // Reject garbage bedtime/wakeTime on sleepLogs
    expect(
      engine.canCreate(`users/${ALICE.uid}/sleepLogs/slp_bad1`, ALICE, {
        ownerId: ALICE.uid,
        date: '2026-12-15',
        bedtime: 'late-ish',
        wakeTime: '07:00',
        durationHours: 7,
        quality: 3,
        sleepType: 'night',
        notes: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    // Reject impossible hour (25:00) on sleepLogs
    expect(
      engine.canCreate(`users/${ALICE.uid}/sleepLogs/slp_bad2`, ALICE, {
        ownerId: ALICE.uid,
        date: '2026-12-15',
        bedtime: '25:00',
        wakeTime: '07:00',
        durationHours: 7,
        quality: 3,
        sleepType: 'night',
        notes: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    // Accept strict HH:MM on sleepLogs
    expect(
      engine.canCreate(`users/${ALICE.uid}/sleepLogs/slp_ok`, ALICE, {
        ownerId: ALICE.uid,
        date: '2026-12-15',
        bedtime: '23:15',
        wakeTime: '06:45',
        durationHours: 7.5,
        quality: 4,
        sleepType: 'night',
        notes: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Reject non-ISO timestamps on partnerShifts & sharedEvents & privateEvents
    expect(
      engine.canCreate(`users/${ALICE.uid}/partnerShifts/sh_bad`, ALICE, {
        ownerId: ALICE.uid,
        title: 'Bad Shift',
        kind: 'shift',
        shiftCategory: 'day',
        startAt: 'tomorrow morning',
        endAt: '2026-12-16T18:00:00Z',
        location: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    expect(
      engine.canCreate(`users/${ALICE.uid}/partnerShifts/sh_ok`, ALICE, {
        ownerId: ALICE.uid,
        title: 'Valid Shift',
        kind: 'shift',
        shiftCategory: 'day',
        startAt: '2026-12-16T08:00:00.000Z',
        endAt: '2026-12-16T18:00:00.000Z',
        location: 'Base',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    expect(
      engine.canCreate(`users/${ALICE.uid}/sharedEvents/se_bad`, ALICE, {
        ownerId: ALICE.uid,
        title: 'Bad Event',
        kind: 'event',
        startAt: '2026-12-16T29:99:00Z',
        endAt: '',
        location: '',
        sharedNote: '',
        completed: false,
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    expect(
      engine.canCreate(`users/${ALICE.uid}/privateEvents/pe_bad`, ALICE, {
        ownerId: ALICE.uid,
        title: 'Bad Private Event',
        kind: 'reminder',
        startAt: 'not-a-timestamp',
        endAt: '',
        location: '',
        notes: '',
        completed: false,
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    // Accept valid ISO-8601 timestamps (with Z, offset, or local YYYY-MM-DDTHH:MM)
    expect(
      engine.canCreate(`users/${ALICE.uid}/sharedEvents/se_ok`, ALICE, {
        ownerId: ALICE.uid,
        title: 'Dinner',
        kind: 'date_plan',
        startAt: '2026-12-16T19:30:00.000Z',
        endAt: '',
        location: 'Home',
        sharedNote: 'Pasta night',
        completed: false,
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Reject forged pre-checked shopping item on create
    expect(
      engine.canCreate(`partnerships/${pid}/shoppingItems/shp_forged`, BOB, {
        pairId: pid,
        addedByUid: BOB.uid,
        addedByName: 'Bob Lin',
        name: 'Coffee beans',
        quantity: '1 bag',
        category: 'pantry',
        checked: true,
        checkedByName: 'Alice Mercer',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);
  });

  it('25. Account deletion revokes awaiting_confirmation accepted invites so inviter cannot confirm a deleted account', () => {
    const code = 'SHFT-DELA-9901';
    const pid = makePairId(ALICE.uid, BOB.uid);

    // Alice creates an invite and Bob accepts it (awaiting_confirmation)
    expect(
      engine.canCreate(`partnerInvites/${code}`, ALICE, {
        inviteCode: code,
        inviterUid: ALICE.uid,
        inviterDisplayName: 'Alice Mercer',
        status: 'pending',
        acceptedByUid: '',
        acceptedByDisplayName: '',
        createdAt: now,
        expiresAt: future,
        updatedAt: now,
      })
    ).toBe(true);

    expect(
      engine.canUpdate(`partnerInvites/${code}`, BOB, {
        status: 'awaiting_confirmation',
        acceptedByUid: BOB.uid,
        acceptedByDisplayName: 'Bob Lin',
        updatedAt: now,
      })
    ).toBe(true);

    // Bob deletes his account: step 2 revokes his awaiting_confirmation invite
    expect(
      engine.canUpdate(`partnerInvites/${code}`, BOB, {
        status: 'revoked',
        updatedAt: now,
      })
    ).toBe(true);

    // Charlie (unrelated) still cannot read or tamper with the revoked invite
    expect(engine.canGet(`partnerInvites/${code}`, CHARLIE)).toBe(false);

    // Alice can NO LONGER confirm the revoked invite or create a broken partnership with deleted Bob
    expect(
      engine.canCommitBatch(ALICE, [
        {
          type: 'update',
          path: `partnerInvites/${code}`,
          data: { status: 'confirmed', updatedAt: now },
        },
        {
          type: 'create',
          path: `partnerships/${pid}`,
          data: {
            pairId: pid,
            userA: ALICE.uid < BOB.uid ? ALICE.uid : BOB.uid,
            userB: ALICE.uid < BOB.uid ? BOB.uid : ALICE.uid,
            members: ALICE.uid < BOB.uid ? [ALICE.uid, BOB.uid] : [BOB.uid, ALICE.uid],
            userADisplayName: 'Alice Mercer',
            userBDisplayName: 'Bob Lin',
            inviteCode: code,
            status: 'active',
            linkedAt: now,
          },
        },
      ])
    ).toBe(false);
  });

  it('26. V5 My Money & My Life are strictly owner-only by default; opt-in sharedBills & sharedSavingsGoals are limited to active linked partners and revoked on unlink', () => {
    const pid = linkAliceAndBob('SHFT-V5PR-5001');

    // 1. Alice creates private paySettings, savingsGoals, privateShoppingItems, and projects
    expect(
      engine.canCreate(`users/${ALICE.uid}/paySettings/current`, ALICE, {
        ownerId: ALICE.uid,
        payMode: 'hourly',
        hourlyRate: 22.5,
        annualSalary: 0,
        isNetPayEntered: false,
        monthlyNetPay: 0,
        overtimeMultiplier: 1.5,
        nightPremiumRate: 3,
        weekendPremiumRate: 2,
        bankHolidayMultiplier: 2,
        currency: 'GBP',
        updatedAt: now,
      })
    ).toBe(true);

    expect(
      engine.canCreate(`users/${ALICE.uid}/savingsGoals/sav_01`, ALICE, {
        ownerId: ALICE.uid,
        title: 'Private Emergency Fund',
        targetAmount: 5000,
        currentAmount: 1200,
        monthlyContribution: 250,
        targetDate: '2027-06-01',
        notes: 'High interest account',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    expect(
      engine.canCreate(`users/${ALICE.uid}/privateShoppingItems/pshp_01`, ALICE, {
        ownerId: ALICE.uid,
        listName: 'Pharmacy',
        name: 'Private prescription',
        quantity: '1',
        category: 'pharmacy',
        checked: false,
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    expect(
      engine.canCreate(`users/${ALICE.uid}/projects/prj_01`, ALICE, {
        ownerId: ALICE.uid,
        title: 'Career certification',
        status: 'active',
        targetDate: '2027-03-01',
        notes: 'Study on off-days',
        checklist: ['0:Book exam', '1:Order textbook'],
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Linked partner Bob AND unrelated Charlie MUST be blocked from reading or modifying ANY private V5 doc
    for (const actor of [BOB, CHARLIE]) {
      expect(engine.canGet(`users/${ALICE.uid}/paySettings/current`, actor)).toBe(false);
      expect(engine.canGet(`users/${ALICE.uid}/savingsGoals/sav_01`, actor)).toBe(false);
      expect(engine.canList(`users/${ALICE.uid}/savingsGoals`, actor)).toBe(false);
      expect(engine.canGet(`users/${ALICE.uid}/privateShoppingItems/pshp_01`, actor)).toBe(false);
      expect(engine.canList(`users/${ALICE.uid}/privateShoppingItems`, actor)).toBe(false);
      expect(engine.canGet(`users/${ALICE.uid}/projects/prj_01`, actor)).toBe(false);
      expect(engine.canList(`users/${ALICE.uid}/projects`, actor)).toBe(false);
      expect(
        engine.canUpdate(`users/${ALICE.uid}/savingsGoals/sav_01`, actor, {
          currentAmount: 9999,
          updatedAt: now,
        })
      ).toBe(false);
      expect(engine.canDelete(`users/${ALICE.uid}/projects/prj_01`, actor)).toBe(false);
    }

    // 2. Alice explicitly opts in to share ONE bill & ONE savings goal in active partnership
    expect(
      engine.canCreate(`partnerships/${pid}/sharedBills/sbill_01`, ALICE, {
        pairId: pid,
        addedByUid: ALICE.uid,
        addedByName: 'Alice Mercer',
        title: 'Flat Rent',
        category: 'Housing',
        amount: 1400,
        dueDate: '2026-12-01',
        recurring: 'monthly',
        splitMode: '50_50',
        isPaid: false,
        notes: 'Due 1st of month',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    expect(
      engine.canCreate(`partnerships/${pid}/sharedSavingsGoals/ssav_01`, ALICE, {
        pairId: pid,
        addedByUid: ALICE.uid,
        addedByName: 'Alice Mercer',
        title: 'Japan Trip',
        targetAmount: 4000,
        currentAmount: 800,
        monthlyContribution: 300,
        targetDate: '2027-10-01',
        notes: 'Flights & rail pass',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Spoofing addedByUid must fail
    expect(
      engine.canCreate(`partnerships/${pid}/sharedBills/sbill_spoof`, BOB, {
        pairId: pid,
        addedByUid: ALICE.uid, // Spoofed!
        addedByName: 'Alice Mercer',
        title: 'Fake Bill',
        category: 'Other',
        amount: 50,
        dueDate: '',
        recurring: 'none',
        splitMode: '50_50',
        isPaid: false,
        notes: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    // Linked partner Bob CAN read & collaborate on opt-in sharedBills & sharedSavingsGoals
    expect(engine.canGet(`partnerships/${pid}/sharedBills/sbill_01`, BOB)).toBe(true);
    expect(engine.canList(`partnerships/${pid}/sharedBills`, BOB)).toBe(true);
    expect(
      engine.canUpdate(`partnerships/${pid}/sharedBills/sbill_01`, BOB, {
        isPaid: true,
        updatedAt: now,
      })
    ).toBe(true);
    expect(engine.canGet(`partnerships/${pid}/sharedSavingsGoals/ssav_01`, BOB)).toBe(true);
    expect(
      engine.canUpdate(`partnerships/${pid}/sharedSavingsGoals/ssav_01`, BOB, {
        currentAmount: 950,
        updatedAt: now,
      })
    ).toBe(true);

    // Unrelated Charlie is completely blocked
    expect(engine.canGet(`partnerships/${pid}/sharedBills/sbill_01`, CHARLIE)).toBe(false);
    expect(engine.canList(`partnerships/${pid}/sharedBills`, CHARLIE)).toBe(false);
    expect(engine.canGet(`partnerships/${pid}/sharedSavingsGoals/ssav_01`, CHARLIE)).toBe(false);
    expect(
      engine.canUpdate(`partnerships/${pid}/sharedSavingsGoals/ssav_01`, CHARLIE, {
        currentAmount: 0,
        updatedAt: now,
      })
    ).toBe(false);

    // 3. Unlinking immediately revokes Bob's access to sharedBills & sharedSavingsGoals
    expect(engine.canDelete(`partnerships/${pid}`, ALICE)).toBe(true);
    expect(engine.canGet(`partnerships/${pid}/sharedBills/sbill_01`, BOB)).toBe(false);
    expect(engine.canGet(`partnerships/${pid}/sharedSavingsGoals/ssav_01`, BOB)).toBe(false);
    expect(
      engine.canUpdate(`partnerships/${pid}/sharedBills/sbill_01`, BOB, {
        isPaid: false,
        updatedAt: now,
      })
    ).toBe(false);
  });

  it('27. V5 adversarial hardening: blocks paySettings listing, contradictory net pay, malformed checklists, unverified writes, and partner hijacking/tampering of sharedBills & sharedSavingsGoals', () => {
    const pid = linkAliceAndBob('SHFT-V5AD-7701');

    // 1. paySettings: owner cannot list (singleton), contradictory isNetPayEntered=true & monthlyNetPay=0 rejected
    expect(
      engine.canCreate(`users/${ALICE.uid}/paySettings/current`, ALICE, {
        ownerId: ALICE.uid,
        payMode: 'hourly',
        hourlyRate: 21,
        annualSalary: 0,
        isNetPayEntered: true,
        monthlyNetPay: 0, // Contradictory!
        overtimeMultiplier: 1.5,
        nightPremiumRate: 2.5,
        weekendPremiumRate: 1.5,
        bankHolidayMultiplier: 2,
        currency: 'GBP',
        updatedAt: now,
      })
    ).toBe(false);

    expect(
      engine.canCreate(`users/${ALICE.uid}/paySettings/current`, ALICE, {
        ownerId: ALICE.uid,
        payMode: 'hourly',
        hourlyRate: 21,
        annualSalary: 0,
        isNetPayEntered: true,
        monthlyNetPay: 2800,
        overtimeMultiplier: 1.5,
        nightPremiumRate: 2.5,
        weekendPremiumRate: 1.5,
        bankHolidayMultiplier: 2,
        currency: 'GBP',
        updatedAt: now,
      })
    ).toBe(true);

    expect(engine.canGet(`users/${ALICE.uid}/paySettings/current`, ALICE)).toBe(true);
    expect(engine.canList(`users/${ALICE.uid}/paySettings`, ALICE)).toBe(false);
    expect(engine.canList(`users/${ALICE.uid}/paySettings`, BOB)).toBe(false);
    expect(engine.canList(`users/${ALICE.uid}/paySettings`, CHARLIE)).toBe(false);

    // 2. projects: reject malformed checklist strings without '0:' or '1:' prefix
    expect(
      engine.canCreate(`users/${ALICE.uid}/projects/prj_bad1`, ALICE, {
        ownerId: ALICE.uid,
        title: 'Bad checklist',
        status: 'active',
        targetDate: '',
        notes: '',
        checklist: ['Missing prefix'],
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    expect(
      engine.canCreate(`users/${ALICE.uid}/projects/prj_bad2`, ALICE, {
        ownerId: ALICE.uid,
        title: 'Bad end prefix',
        status: 'active',
        targetDate: '',
        notes: '',
        checklist: ['0:Valid first step', '2:Invalid prefix'],
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    expect(
      engine.canCreate(`users/${ALICE.uid}/projects/prj_ok`, ALICE, {
        ownerId: ALICE.uid,
        title: 'Kitchen refresh',
        status: 'active',
        targetDate: '2027-02-01',
        notes: '',
        checklist: ['0:Pick tiles', '1:Measure counter'],
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // 3. Unverified account is blocked from writing V5 private and shared collections
    expect(
      engine.canCreate(`users/${UNVERIFIED_ALICE.uid}/savingsGoals/sav_unv`, UNVERIFIED_ALICE, {
        ownerId: UNVERIFIED_ALICE.uid,
        title: 'Unverified pot',
        targetAmount: 500,
        currentAmount: 0,
        monthlyContribution: 50,
        targetDate: '',
        notes: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);
    expect(
      engine.canCreate(`partnerships/${pid}/sharedBills/sb_unv`, UNVERIFIED_ALICE, {
        pairId: pid,
        addedByUid: UNVERIFIED_ALICE.uid,
        addedByName: 'Alice',
        title: 'Unverified bill',
        category: 'Utilities',
        amount: 90,
        dueDate: '2026-12-20',
        recurring: 'monthly',
        splitMode: '50_50',
        isPaid: false,
        notes: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(false);

    // 4. Shared bill & shared savings goal anti-hijacking & field-level ownership
    expect(
      engine.canCreate(`partnerships/${pid}/sharedBills/sb_alice`, ALICE, {
        pairId: pid,
        addedByUid: ALICE.uid,
        addedByName: 'Alice Mercer',
        title: 'Electricity',
        category: 'Utilities',
        amount: 160,
        dueDate: '2026-12-28',
        recurring: 'monthly',
        splitMode: '50_50',
        isPaid: false,
        notes: 'Octopus direct debit',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    expect(
      engine.canCreate(`partnerships/${pid}/sharedSavingsGoals/ss_alice`, ALICE, {
        pairId: pid,
        addedByUid: ALICE.uid,
        addedByName: 'Alice Mercer',
        title: 'House Deposit',
        targetAmount: 20000,
        currentAmount: 4500,
        monthlyContribution: 600,
        targetDate: '2028-06-01',
        notes: 'Joint ISA target',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Bob CAN toggle isPaid on Alice's shared bill and CAN top up currentAmount on Alice's shared savings goal
    expect(
      engine.canUpdate(`partnerships/${pid}/sharedBills/sb_alice`, BOB, {
        isPaid: true,
        updatedAt: now,
      })
    ).toBe(true);
    expect(
      engine.canUpdate(`partnerships/${pid}/sharedSavingsGoals/ss_alice`, BOB, {
        currentAmount: 4750,
        updatedAt: now,
      })
    ).toBe(true);

    // Bob CANNOT tamper with Alice's shared bill terms (amount, title, splitMode, recurring)
    expect(
      engine.canUpdate(`partnerships/${pid}/sharedBills/sb_alice`, BOB, {
        amount: 10,
        updatedAt: now,
      })
    ).toBe(false);
    expect(
      engine.canUpdate(`partnerships/${pid}/sharedBills/sb_alice`, BOB, {
        title: 'Tampered',
        splitMode: 'info',
        updatedAt: now,
      })
    ).toBe(false);

    // Bob CANNOT tamper with Alice's shared savings goal terms (title, targetAmount, monthlyContribution)
    expect(
      engine.canUpdate(`partnerships/${pid}/sharedSavingsGoals/ss_alice`, BOB, {
        targetAmount: 100,
        updatedAt: now,
      })
    ).toBe(false);
    expect(
      engine.canUpdate(`partnerships/${pid}/sharedSavingsGoals/ss_alice`, BOB, {
        title: 'My Motorcycle',
        updatedAt: now,
      })
    ).toBe(false);

    // Bob CANNOT delete Alice's shared bill or shared savings goal, nor hijack them into Bob's private account!
    expect(engine.canDelete(`partnerships/${pid}/sharedBills/sb_alice`, BOB)).toBe(false);
    expect(engine.canDelete(`partnerships/${pid}/sharedSavingsGoals/ss_alice`, BOB)).toBe(false);
    expect(
      engine.canCommitBatch(BOB, [
        {
          type: 'create',
          path: `users/${BOB.uid}/savingsGoals/sav_stolen`,
          data: {
            ownerId: BOB.uid,
            title: 'House Deposit',
            targetAmount: 20000,
            currentAmount: 4750,
            monthlyContribution: 600,
            targetDate: '2028-06-01',
            notes: 'Stolen',
            createdAt: now,
            updatedAt: now,
          },
        },
        {
          type: 'delete',
          path: `partnerships/${pid}/sharedSavingsGoals/ss_alice`,
        },
      ])
    ).toBe(false);

    // Creator Alice CAN edit terms and CAN delete/unshare her own shared bill & savings goal
    expect(
      engine.canUpdate(`partnerships/${pid}/sharedBills/sb_alice`, ALICE, {
        amount: 175,
        updatedAt: now,
      })
    ).toBe(true);
    expect(
      engine.canUpdate(`partnerships/${pid}/sharedSavingsGoals/ss_alice`, ALICE, {
        targetAmount: 22000,
        updatedAt: now,
      })
    ).toBe(true);
    expect(engine.canDelete(`partnerships/${pid}/sharedBills/sb_alice`, ALICE)).toBe(true);
    expect(engine.canDelete(`partnerships/${pid}/sharedSavingsGoals/ss_alice`, ALICE)).toBe(true);
  });

  it('28. V5 unlink cleanup by non-creator partner & full V5 account deletion leave zero residual access or orphaned docs', () => {
    const pid = linkAliceAndBob('SHFT-V5DL-8802');

    // Both partners create private V5 docs and share one bill & one savings goal each
    expect(
      engine.canCreate(`users/${ALICE.uid}/paySettings/current`, ALICE, {
        ownerId: ALICE.uid,
        payMode: 'salaried',
        hourlyRate: 0,
        annualSalary: 42000,
        isNetPayEntered: false,
        monthlyNetPay: 0,
        overtimeMultiplier: 1.5,
        nightPremiumRate: 0,
        weekendPremiumRate: 0,
        bankHolidayMultiplier: 2,
        currency: 'GBP',
        updatedAt: now,
      })
    ).toBe(true);
    expect(
      engine.canCreate(`users/${ALICE.uid}/savingsGoals/sav_a`, ALICE, {
        ownerId: ALICE.uid,
        title: 'Alice Savings',
        targetAmount: 3000,
        currentAmount: 500,
        monthlyContribution: 200,
        targetDate: '',
        notes: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);
    expect(
      engine.canCreate(`users/${ALICE.uid}/privateShoppingItems/pshp_a`, ALICE, {
        ownerId: ALICE.uid,
        listName: 'Personal',
        name: 'Running socks',
        quantity: '2',
        category: 'other',
        checked: false,
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);
    expect(
      engine.canCreate(`users/${ALICE.uid}/projects/prj_a`, ALICE, {
        ownerId: ALICE.uid,
        title: 'Garden shed',
        status: 'active',
        targetDate: '',
        notes: '',
        checklist: ['0:Clear patio'],
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Alice shares a bill; Bob shares a bill
    expect(
      engine.canCreate(`partnerships/${pid}/sharedBills/sb_alice`, ALICE, {
        pairId: pid,
        addedByUid: ALICE.uid,
        addedByName: 'Alice Mercer',
        title: 'Rent',
        category: 'Housing',
        amount: 1200,
        dueDate: '2026-12-01',
        recurring: 'monthly',
        splitMode: '50_50',
        isPaid: false,
        notes: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);
    expect(
      engine.canCreate(`partnerships/${pid}/sharedBills/sb_bob`, BOB, {
        pairId: pid,
        addedByUid: BOB.uid,
        addedByName: 'Bob Lin',
        title: 'Internet',
        category: 'Utilities',
        amount: 45,
        dueDate: '2026-12-10',
        recurring: 'monthly',
        splitMode: '50_50',
        isPaid: false,
        notes: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // Bob unlinks: deletes his own shared bill first, then deletes partnership Master Gate
    expect(engine.canDelete(`partnerships/${pid}/sharedBills/sb_bob`, BOB)).toBe(true);
    expect(engine.canDelete(`partnerships/${pid}/sharedBills/sb_alice`, BOB)).toBe(false);
    expect(engine.canDelete(`partnerships/${pid}`, BOB)).toBe(true);

    // Immediately after unlink, NEITHER partner can read or modify anything under partnerships/{pid}/**
    expect(engine.canGet(`partnerships/${pid}/sharedBills/sb_alice`, BOB)).toBe(false);
    expect(engine.canGet(`partnerships/${pid}/sharedBills/sb_alice`, ALICE)).toBe(false);
    expect(engine.canList(`partnerships/${pid}/sharedBills`, BOB)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/partnerAvailability/current`, BOB)).toBe(false);

    // Alice deletes her entire account including all V1–V5 private & partner-visible docs
    const aliceAllPaths = [
      `users/${ALICE.uid}/partnerShifts/shift_01`,
      `users/${ALICE.uid}/privateShiftDetails/shift_01`,
      `users/${ALICE.uid}/privateEvents/pe_01`,
      `users/${ALICE.uid}/sharedEvents/se_01`,
      `users/${ALICE.uid}/sleepLogs/sleep_01`,
      `users/${ALICE.uid}/wellbeingCheckins/wb_01`,
      `users/${ALICE.uid}/moneyEntries/mon_01`,
      `users/${ALICE.uid}/budgets/bud_01`,
      `users/${ALICE.uid}/lifeTasks/task_01`,
      `users/${ALICE.uid}/habits/hab_01`,
      `users/${ALICE.uid}/goals/goal_01`,
      `users/${ALICE.uid}/notes/note_01`,
      `users/${ALICE.uid}/paySettings/current`,
      `users/${ALICE.uid}/savingsGoals/sav_a`,
      `users/${ALICE.uid}/privateShoppingItems/pshp_a`,
      `users/${ALICE.uid}/projects/prj_a`,
      `users/${ALICE.uid}/partnerAvailability/current`,
      `users/${ALICE.uid}`,
    ];
    for (const p of aliceAllPaths) {
      expect(engine.canDelete(p, ALICE), `Alice must be able to delete ${p}`).toBe(true);
    }
    const leftovers = Array.from(engine.db.keys()).filter(
      (k) => k === `users/${ALICE.uid}` || k.startsWith(`users/${ALICE.uid}/`)
    );
    expect(leftovers).toEqual([]);
  });

  it('keeps optional aiAssistantEnabled strictly owner-only and type-checked on users/{uid}', () => {
    linkAliceAndBob();

    // Owner can toggle aiAssistantEnabled on/off
    expect(
      engine.canUpdate(`users/${ALICE.uid}`, ALICE, {
        aiAssistantEnabled: true,
        updatedAt: now,
      })
    ).toBe(true);
    expect(
      engine.canUpdate(`users/${ALICE.uid}`, ALICE, {
        aiAssistantEnabled: false,
        updatedAt: now,
      })
    ).toBe(true);

    // Non-boolean value and shadow-field injection rejected
    expect(
      engine.canUpdate(`users/${ALICE.uid}`, ALICE, {
        aiAssistantEnabled: 'yes',
        updatedAt: now,
      })
    ).toBe(false);
    expect(
      engine.canUpdate(`users/${ALICE.uid}`, ALICE, {
        aiAssistantEnabled: true,
        isAdmin: true,
        updatedAt: now,
      })
    ).toBe(false);

    // Unverified email user cannot toggle aiAssistantEnabled
    expect(
      engine.canUpdate(`users/${ALICE.uid}`, UNVERIFIED_ALICE, {
        aiAssistantEnabled: true,
        updatedAt: now,
      })
    ).toBe(false);

    // Linked partner and outsider CANNOT read, list, or toggle Alice's aiAssistantEnabled
    expect(engine.canGet(`users/${ALICE.uid}`, BOB)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}`, CHARLIE)).toBe(false);
    expect(engine.canList('users', ALICE)).toBe(false);
    expect(engine.canList('users', BOB)).toBe(false);
    expect(engine.canList('users', CHARLIE)).toBe(false);
    expect(
      engine.canUpdate(`users/${ALICE.uid}`, BOB, {
        aiAssistantEnabled: true,
        updatedAt: now,
      })
    ).toBe(false);
    expect(
      engine.canUpdate(`users/${ALICE.uid}`, CHARLIE, {
        aiAssistantEnabled: true,
        updatedAt: now,
      })
    ).toBe(false);

    // Unlinking immediately revokes Bob's partner-visible reads while Alice keeps her account
    const pid = makePairId(ALICE.uid, BOB.uid);
    expect(engine.canDelete(`partnerships/${pid}`, ALICE)).toBe(true);
    expect(engine.canGet(`users/${ALICE.uid}/partnerAvailability/current`, BOB)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/partnerShifts/shift_01`, BOB)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/sharedEvents/se_01`, BOB)).toBe(false);

    // Owner deleting account removes users/{uid} cleanly (including aiAssistantEnabled)
    expect(engine.canDelete(`users/${ALICE.uid}`, ALICE)).toBe(true);
    expect(engine.db.has(`users/${ALICE.uid}`)).toBe(false);
  });

  it('30. Atomic unlink batch removes partner sharedBills & sharedSavingsGoals cleanly with zero stale docs on re-link', () => {
    const pid = linkAliceAndBob('SHFT-RELK-9901');

    // Alice and Bob each share a bill and a savings goal
    expect(
      engine.canCreate(`partnerships/${pid}/sharedBills/sb_alice_old`, ALICE, {
        pairId: pid,
        addedByUid: ALICE.uid,
        addedByName: 'Alice Mercer',
        title: 'Pre-unlink Council Tax',
        category: 'Housing',
        amount: 195,
        dueDate: '2026-12-20',
        recurring: 'monthly',
        splitMode: '50_50',
        isPaid: false,
        notes: 'Old cycle',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);
    expect(
      engine.canCreate(`partnerships/${pid}/sharedSavingsGoals/ss_alice_old`, ALICE, {
        pairId: pid,
        addedByUid: ALICE.uid,
        addedByName: 'Alice Mercer',
        title: 'Pre-unlink Holiday Pot',
        targetAmount: 3000,
        currentAmount: 900,
        monthlyContribution: 250,
        targetDate: '2027-07-01',
        notes: 'Old plan',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);
    expect(
      engine.canCreate(`partnerships/${pid}/sharedBills/sb_bob_old`, BOB, {
        pairId: pid,
        addedByUid: BOB.uid,
        addedByName: 'Bob Lin',
        title: 'Broadband',
        category: 'Utilities',
        amount: 40,
        dueDate: '2026-12-18',
        recurring: 'monthly',
        splitMode: '50_50',
        isPaid: false,
        notes: '',
        createdAt: now,
        updatedAt: now,
      })
    ).toBe(true);

    // While partnership remains active, Bob STILL cannot delete Alice's shared bill or savings goal alone
    expect(engine.canDelete(`partnerships/${pid}/sharedBills/sb_alice_old`, BOB)).toBe(false);
    expect(engine.canDelete(`partnerships/${pid}/sharedSavingsGoals/ss_alice_old`, BOB)).toBe(
      false
    );

    // Outsider Charlie and unverified Bob CANNOT perform an atomic teardown batch either
    const teardownOps = [
      { type: 'delete' as const, path: `partnerships/${pid}/sharedBills/sb_alice_old` },
      { type: 'delete' as const, path: `partnerships/${pid}/sharedSavingsGoals/ss_alice_old` },
      { type: 'delete' as const, path: `partnerships/${pid}/sharedBills/sb_bob_old` },
      { type: 'delete' as const, path: `partnerships/${pid}` },
    ];
    expect(engine.canCommitBatch(CHARLIE, teardownOps)).toBe(false);
    expect(
      engine.canCommitBatch(
        { uid: BOB.uid, token: { email: BOB.token.email, email_verified: false } },
        teardownOps
      )
    ).toBe(false);

    // Verified linked partner Bob CAN atomically clean up all shared bills/goals in the SAME batch that deletes partnerships/{pid}
    expect(engine.canCommitBatch(BOB, teardownOps)).toBe(true);

    // Zero orphaned docs remain under partnerships/{pid}
    const residualShared = Array.from(engine.db.keys()).filter(
      (k) => k === `partnerships/${pid}` || k.startsWith(`partnerships/${pid}/`)
    );
    expect(residualShared).toEqual([]);

    // Partner access is immediately revoked
    expect(engine.canGet(`users/${ALICE.uid}/partnerAvailability/current`, BOB)).toBe(false);
    expect(engine.canGet(`users/${ALICE.uid}/partnerShifts/shift_01`, BOB)).toBe(false);

    // If Alice and Bob later re-link with a fresh invite (same deterministic pairId), ZERO stale pre-unlink docs reappear
    const relinkPid = linkAliceAndBob('SHFT-RELK-9902');
    expect(relinkPid).toBe(pid);
    expect(engine.db.has(`partnerships/${pid}/sharedBills/sb_alice_old`)).toBe(false);
    expect(engine.db.has(`partnerships/${pid}/sharedSavingsGoals/ss_alice_old`)).toBe(false);
    expect(engine.db.has(`partnerships/${pid}/sharedBills/sb_bob_old`)).toBe(false);
  });
});




