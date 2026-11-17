# ADR-0005: A basic audit log is a Phase 1 requirement, not deferred

- Status: Accepted
- Date: 2026-11-17
- Module: Customer Identity, Registration & Authentication (Module 01)

## Context

Open question #8: neither source document explicitly commits to an audit
trail, but banking-adjacent software conventionally needs one, and the
admin KYC review workflow (approve/reject/request-info) is exactly the
kind of action regulators and support teams expect to be traceable.

## Decision

Every admin action on a KYC submission (approve, reject, request-more-info)
and every customer-visible status transition (email verified, mobile
verified, activation) writes an immutable audit record: actor, action,
target entity, timestamp, and (for admin actions) a reason/note. Stored in
its own `audit_log` table, append-only at the application layer (no update
or delete endpoints).

## Why

Retrofitting an audit trail after other tables and admin flows are built is
expensive — every mutation site has to be revisited. Adding it now, while
there are only a handful of mutation points in Module 01, costs very
little and sets the pattern for every later module.

## Advantages

- Cheap now (few mutation points in Module 01) vs. expensive later (many
  more mutation points once accounts/transactions modules exist).
- Gives admins and compliance a "who did what, when" answer from day one,
  which the UI reference's admin console (KYC queue, risk flags) implicitly
  expects.

## Disadvantages

- One more table and one more write per mutating action — minor
  performance/storage cost, negligible at Phase 1 sandbox scale.
- Audit log content itself has no UI in Module 01 (no admin "audit log
  viewer" screen is being built yet) — it's write-now, surface-later.

## Related

- Business requirements §4 "Audit record" (previously flagged OPEN QUESTION, now resolved by this ADR).
