# ADR-0028: No fraud-monitoring screen; failed payments are visible in Transactions

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18
- Module: Admin (Module 06)

## Context

The design has a full Fraud Monitoring artboard (alerts with risk scores,
rules such as "FR-IMPS-07", high-risk customers, a Kanban of cases, an
investigation timeline) and a "Fraud Monitoring 23" nav badge.

The codebase has no risk engine, no rules, no scores, no device or location
signals and no case concept. SOW §7 excludes real AML and fraud engines. Any
fraud screen would show invented alerts.

The slice that *is* real: Module 02 records failed payments (`Payment.status =
FAILED` with `failureCode`), and Module 06 adds a way to restrict a customer
(ADR-0029). The Module 02 payment model has no "held" status, so a "held
payments" view has nothing to read.

## Decision

1. **No Fraud Monitoring screen, tab or nav item.** The artboard is cut whole
   (ADR-0027). No `fraud.*` permission is created.
2. **Failed payments are covered by the Transactions screen** (ADR-0032): a
   status filter (Failed), the failure reason on each row, and a "Recent failed
   payments" panel plus "Failed payments by reason" on the dashboard
   (ADR-0033). These are plain operational views, not fraud tooling, and are
   labelled "failed payments", never "alerts" or "suspicious".
3. **Restricting a customer** is a customer-status action (ADR-0029), not a
   fraud workflow. The customer list can be filtered to "Debit freeze" and
   "Total freeze" so an operator can see who is restricted.
4. **Dropped with it:** the nav badge, the dashboard "Fraud alerts" table, the
   Transactions "Suspicious" tab and the "Held · suspicious" status, the
   customer "Risk" column and "Risk profile" tab.
5. **If fraud monitoring is added later** it needs its own ADR first: what
   signals exist, what rules run, and who acts. It would build on the freeze
   and audit pieces already here.

## Why

Anything beyond failed-payment visibility would be fabricated, and ADR-0018
asked for admin to match what customers actually have.

## Advantages

- No fake alerts, scores or rules.
- Operators still see every failed payment and can restrict a customer.

## Disadvantages

- The most visually rich artboard is not represented.
- Failed payments are shown in a neutral way, without triage assignment.

## Related

- [ADR-0027](0027-admin-screens-built-and-cut.md), [ADR-0029](0029-customer-status-management.md), [ADR-0032](0032-admin-transactions-view.md), SOW §7
