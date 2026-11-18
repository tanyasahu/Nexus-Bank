# ADR-0032: Admin transactions view — read-only, with ledger drill-down; no reversal or release

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18
- Module: Admin (Module 06)
- Builds on: [ADR-0014](0014-double-entry-ledger.md), [ADR-0015](0015-transfer-rules.md)

## Context

The AdminTransactions artboard has tabs (All, Pending, Failed, Reversed,
Suspicious, Refunds, Reconciliation), a filter bar, a table, and a drawer with
audit history and three buttons: Release, Open fraud case, Reverse. It also has
a "Bulk reverse N eligible" action.

In the codebase:
- A `Payment` is what a customer initiated. Its status is AWAITING_OTP,
  PROCESSING, SUCCESS or FAILED. A **failed payment moves no money** ("didn't
  go — not taken", Module 02). There is no held status.
- The ledger (`JournalEntry` + `LedgerPosting`) is the record of all money
  movement, including system activity (EMI, interest, card purchases,
  disbursals) that has no `Payment`.
- The only way to correct a posting is a compensating `REVERSAL` entry
  (ADR-0014). Nothing creates one today.
- Settlement is simulated: external payments go PROCESSING → SUCCESS after a
  delay.

## Decision

1. **Two read-only views in one screen, "Transactions":**
   - **Payments**: customer-initiated payments, with filters for status (All /
     Awaiting OTP / Processing / Success / Failed, each with a real count),
     kind, method, amount range, date range and search (reference, UTR, customer
     name or number, payee).
   - **Ledger entries**: every journal entry, with filters for type, date range
     and search (reference, description, account number). This is the "all
     activity" view and includes system entries.
2. **Drill-down drawer** for both: header (reference, method, amount, status),
   customer, payee, initiated and completed times, UTR, failure reason, then the
   **postings table** (account, narration, signed amount, balance after) and the
   audit history for the payment. System and customer accounts are labelled
   (for example "FEE_INCOME", "XXXX XXXX 4821").
3. **Admin cannot reverse, release, hold or edit anything in Phase 1.**
   Reasons:
   - A failed payment has no money to give back.
   - There is no held state to release.
   - A manual reversal would be the only admin path that moves money. It needs
     limits, a second approver and rules for what a reversal does to a frozen or
     closed customer, none of which the owner has specified.
   - Doing it safely is a design task of its own, not a button.
   The drawer therefore has no action buttons. "Bulk reverse", Refunds and
   Reconciliation tabs, and the Suspicious tab are cut (ADR-0027, ADR-0028).
4. **If a reversal is added later**, it must be a new `REVERSAL` journal entry
   created through `LedgerService.post`, linking to the original reference,
   posting the exact opposite lines, once only (unique link), with a required
   reason, its own permission (`transactions.reverse`), and an audit entry. It
   would also need an ADR on whether it needs a second approver. The `Reversed`
   filter already exists on the Ledger view (type = REVERSAL) and will simply
   begin to show rows.
5. **The ledger view shows what already balances.** Each entry shows
   `sumPaise = 0`; a non-zero entry would be a bug and is flagged in red (this
   cannot occur through `LedgerService`, but the check is cheap and makes the
   invariant visible).
6. **Export is cut** from this screen (only the audit log exports, ADR-0031).

## Why

The screen is for operational visibility. Making it read-only means the admin
console cannot create ledger errors, and keeps ADR-0014's single-writer rule.

## Advantages

- Operators can trace any rupee from a customer's payment to its postings.
- Failed payments are easy to find and explain.
- No new money-moving code path.

## Disadvantages

- Nothing can be fixed from the console if a sandbox payment looks wrong.
- The drawer is less actionable than the design's.

## Related

- [ADR-0014](0014-double-entry-ledger.md), [ADR-0027](0027-admin-screens-built-and-cut.md), [ADR-0028](0028-no-fraud-monitoring-screen.md), [ADR-0031](0031-admin-audit-log-screen.md)
