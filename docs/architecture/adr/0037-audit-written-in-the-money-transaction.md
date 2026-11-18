# ADR-0037: The primary audit row is written in the same transaction as the change

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18
- Module: Cross-cutting (Module 03 first; Module 02 and 06 follow the same rule)
- Builds on: [ADR-0005](0005-audit-log-in-phase-1.md)

## Context

The Module 03 QA review found that audit rows for money movements, admin
decisions and status transitions were written after the transaction
committed. A crash, or an audit write that throws, between the commit and
the audit write leaves a change with no audit row. For an append-only log
that exists to answer "who did what", a missing row is the failure that
matters.

## Decision

1. The primary audit row for a **money movement, admin decision or
   customer/entity status transition** is written **inside the same DB
   transaction** as the change. Neither can exist without the other.
   `AuditService.write(input, tx?)` takes an optional Prisma transaction
   client for this.
2. **Notifications stay after commit and best-effort.** A failed
   notification is logged, never rolls back the change.
3. **Where the audited event is itself a rollback** (a DECLINED card
   purchase, a FAILED product action, an OTP failure on an action that
   rolled back), the row is written outside the rolled-back transaction in
   its own write. Errors there are logged at error level, never swallowed
   silently.
4. Derived system events that merely restate the same change (for example
   `APPLICATION_STATUS_CHANGED`) are written in the same transaction as the
   change they describe.

## Why

An audit row that can be lost independently of the change it describes is
not a record. The cost is that a failing audit insert now fails the
business operation; that is the intended trade for a bank.

## Advantages

- No change without its audit row.
- Tests can prove it by forcing the audit write to throw and checking the
  change did not persist.

## Disadvantages

- Audit availability is now coupled to the business write (same database,
  so negligible in Phase 1).

## Related

- ADR-0005, ADR-0026, technical-design §4.2 (rejected work and its records).
