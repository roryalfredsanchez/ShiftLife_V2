# ShiftLife Security Specification (Phase 0 — Payload-First Security TDD)

## 1. Data Invariants

1. **Global Default Deny**: Any path not explicitly matched is denied for both reads and writes.
2. **Absolute Private Isolation**: All 11 private user collections (`/users/{uid}`, `privateShiftDetails`, `privateEvents`, `sleepLogs`, `wellbeingCheckins`, `moneyEntries`, `budgets`, `lifeTasks`, `habits`, `goals`, `notes`) permit read/write **exclusively** when `request.auth.uid == uid`. Even an actively linked partner receives `PERMISSION_DENIED`.
3. **Physical Document Separation**: Shift/trip times live in `partnerShifts/{shiftId}` while pay, overtime money, and private shift notes live in `privateShiftDetails/{shiftId}`. `partnerShifts` enforces a strict `hasOnly()` allowlist so private fields can never be stored there.
4. **Partner Read-Only Boundary**: An active linked partner (`exists(/partnerships/{pairId})` with `status == 'active'`) can **only** `get`/`list` `partnerShifts`, `partnerAvailability/current`, and `sharedEvents`. All writes (`create`, `update`, `delete`) by a partner are strictly denied.
5. **Non-Forgeable Atomic Linking**: Creating `/partnerships/{pairId}` requires an existing, pending, non-expired `/partnerInvites/{inviteCode}` created by the other user, AND `getAfter(...)` proves that the invite transitions to `status == 'accepted'` with `acceptedByUid == request.auth.uid` in the exact same batch.
6. **Instant Revocation**: Either partner may `delete` `/partnerships/{pairId}` at any time. Because `isLinkedPartner(ownerUid)` checks `exists(/partnerships/{pairId})`, revocation is instantaneous.
7. **Verified Identity & Immutability**: All write operations require `request.auth.token.email_verified == true`, server timestamps (`request.time`), regex-validated document IDs (`isValidId`), and immutable `ownerId`/`createdAt` fields.

---

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Attack Vector | Target Path | Actor | Expected Result |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **Unauthenticated Read** | `/users/alice/partnerShifts/s1` | Anonymous (`null`) | `PERMISSION_DENIED` |
| 2 | **Stranger Reads Partner Schedule** | `/users/alice/partnerShifts/s1` | Charlie (unlinked) | `PERMISSION_DENIED` |
| 3 | **Linked Partner Reads Private Pay/Overtime** | `/users/alice/privateShiftDetails/s1` | Bob (linked partner) | `PERMISSION_DENIED` |
| 4 | **Linked Partner Reads Sleep & Fatigue** | `/users/alice/sleepLogs/sl1` & `/users/alice/wellbeingCheckins/w1` | Bob (linked partner) | `PERMISSION_DENIED` |
| 5 | **Linked Partner Reads Money, Bills & Budgets** | `/users/alice/moneyEntries/m1` & `/users/alice/budgets/b1` | Bob (linked partner) | `PERMISSION_DENIED` |
| 6 | **Linked Partner Reads Private Events, Tasks, Habits, Goals, Notes & PII** | `/users/alice` + all private subcollections | Bob (linked partner) | `PERMISSION_DENIED` |
| 7 | **Linked Partner Attempts to Edit Partner Schedule** | `update` / `create` / `delete` on `/users/alice/partnerShifts/s1` | Bob (linked partner) | `PERMISSION_DENIED` |
| 8 | **Forged Partnership Without Invite** | `create` `/partnerships/alice_charlie` | Charlie | `PERMISSION_DENIED` |
| 9 | **Post-Unlink Stale Access** | `get` / `list` `/users/alice/partnerShifts/s1` after unlink | Bob (ex-partner) | `PERMISSION_DENIED` |
| 10 | **Ghost/Private Field Injection into Partner Shift** | `create` `/users/alice/partnerShifts/s2` containing `hourlyRate: 45` | Alice | `PERMISSION_DENIED` |
| 11 | **Identity Spoofing & Unverified Email Write** | `create` with `ownerId: "bob"` or `email_verified: false` | Alice | `PERMISSION_DENIED` |
| 12 | **Terminal State Replay & ID Poisoning** | `update` accepted invite back to `pending`, or 200-char doc ID | Alice / Bob | `PERMISSION_DENIED` |

---

## 3. Automated Verification

All 12 adversarial vectors plus positive functional assertions (owner CRUD, atomic invite + accept, partner read-only access while linked, instant unlink revocation) are verified automatically in `firestore.rules.test.ts` via `npx vitest run`.
