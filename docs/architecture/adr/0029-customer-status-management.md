# ADR-0029: Customer status management — states, transitions, enforcement

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18
- Module: Admin (Module 06), with enforcement changes in Banking (02) and Cards/Loans/Deposits (03)

## Context

The AdminCustomers artboard has a "Customer status management" panel with four
actions: Keep active, Debit freeze ("Block all debits; credits allowed"), Total
freeze ("Block all debits and credits"), and Mark deceased / close ("Start
nominee settlement"). It also shows a maker-checker banner ("needs approval
from a Risk Officer before it takes effect") and a pending-approval state.

Today a `Customer` has no status. Only `activated` exists (ADR-0002), and it
means "may use banking features". ADR-0005 requires every customer status
transition to be audit-logged.

The design's maker-checker needs a second role ("Risk Officer") that ADR-0012
and ADR-0026 do not have. ADR-0021 §3 already dropped the design's approval
limits for the same reason.

## Decision

1. **A new `CustomerStatus`, separate from `activated` and `kycStatus`.**
   - Values: `ACTIVE` (default), `DEBIT_FROZEN`, `TOTAL_FROZEN`, `CLOSED`.
   - `activated` is untouched. Only `ActivationService` writes it (ADR-0002).
     A frozen or closed customer is still `activated`.
2. **Transitions** (single admin action, any other pair is 422 `INVALID_TRANSITION`):

   | From → To | Allowed |
   |---|---|
   | ACTIVE → DEBIT_FROZEN, TOTAL_FROZEN | yes (freeze) |
   | DEBIT_FROZEN → TOTAL_FROZEN, TOTAL_FROZEN → DEBIT_FROZEN | yes (escalate / step down) |
   | DEBIT_FROZEN, TOTAL_FROZEN → ACTIVE | yes (restore) |
   | ACTIVE, DEBIT_FROZEN, TOTAL_FROZEN → CLOSED | yes, only if the close checks pass (§5) |
   | CLOSED → anything | never (terminal) |
   | X → X | no |

   Only customers with `activated = true` can be restricted or closed (422
   `CUSTOMER_NOT_ACTIVATED`): before activation they have no accounts, so there
   is nothing to freeze.
3. **No maker-checker.** One admin with the right permission applies the change
   immediately. A written reason (3–500 characters) is required. The audit log
   records the admin's id and role, the reason, and the from and to states.
   - Freeze, restore: permission `customers.status`.
   - Close: the separate, rarer `customers.close`.
   - This deliberately departs from the design's maker-checker banner and
     pending state: the banner and the "Freeze pending approval" chip are not
     built. The design's own account-status chips (Active / Debit freeze)
     remain. The owner can add maker-checker later with a second role; the audit
     record would then gain a `requestedBy` / `approvedBy` pair.
4. **What each state blocks in banking.** All reads (balances, statements,
   history) stay available, so a frozen customer can still see their money.

   | | ACTIVE | DEBIT_FROZEN | TOTAL_FROZEN | CLOSED |
   |---|---|---|---|---|
   | Sign in | yes | yes | yes | no (403 `ACCOUNT_CLOSED`) |
   | See balances and history | yes | yes | yes | no |
   | Money **out** of a bank account or credit card (transfer, UPI, bill, card-bill payment, card purchase, EMI, RD instalment, FD funding) | yes | **blocked** | **blocked** | n/a |
   | Money **in** to a bank account (incoming transfer, loan disbursal, deposit payout, interest) | yes | yes | **blocked** | n/a |
   | Bank charges (`JournalType.FEE`) | yes | yes | blocked | n/a |
   | Open an account, apply for a card or loan, open a deposit, accept a pre-approved loan | yes | blocked | blocked | n/a |
   | Admin approves a loan or card application | yes | blocked | blocked | n/a |
   | Admin declines an application | yes | yes | yes | yes |

5. **Close checks** (all must hold, else 422 `CLOSE_BLOCKED` with a
   `blockers` list):
   - every bank account and credit card account has `balancePaise = 0` and
     `holdPaise = 0`
   - no `ACTIVE` loan, no `ACTIVE` deposit
   - no `PROCESSING` or `AWAITING_OTP` payment, no open application
     (`SUBMITTED` or `UNDER_REVIEW`)
   Closing is one transaction. It sets every customer account to `CLOSED`
   (the ledger already rejects postings to closed accounts, `ACCOUNT_CLOSED`),
   blocks every `ACTIVE` or `LOCKED` card with reason `DAMAGED` and no
   replacement (the rule already in cards-loans-deposits technical-design §3.1),
   cancels `ACTIVE` and `PAUSED` scheduled transfers, and sets the customer to
   `CLOSED`. Customer records, KYC and audit history are retained. Email and
   mobile stay reserved (no reuse).
6. **How banking enforces a freeze: one rule in the ledger, plus friendly
   pre-checks.**
   - **The rule lives in `applyLines` / `LedgerService` (ADR-0014's only
     writer of postings).** Every money movement, including scheduler jobs
     and admin-triggered ones, goes through it, so no route can forget it.
     `AccountState` gains `restriction` (read from the owner `Customer.status`
     in the same transaction, after the account row locks are taken, so a
     status change and a posting can never interleave).
   - For each account with `customerId != null` and type SAVINGS, CURRENT,
     SALARY or CREDIT_CARD:
     - `TOTAL_FROZEN`: any line on the account fails with `ACCOUNT_FROZEN`.
     - `DEBIT_FROZEN`: an entry whose **net** movement on the account is
       negative fails with `DEBIT_FROZEN`. Net is used (as in the funds check)
       so a loan disbursal that credits `P` and debits a fee `F` still posts.
   - Exempt: SYSTEM accounts, DEPOSIT ledger accounts (internal), journal type
     `REVERSAL` (a compensating entry must always be postable, ADR-0014), and
     `FEE` entries under `DEBIT_FROZEN`.
   - **Friendly pre-checks** (so the customer gets a plain message before an OTP
     is sent): payment quote/create, schedule create, account open,
     application submit, deposit open, pre-approved loan confirm, and the admin
     application approve call the shared `CustomerStatusService.assertActive` /
     `assertCanDebit`. The ledger rule is still the authority at confirm time.
   - **Customer-facing messages are generic** and never reveal the reason:
     `DEBIT_FROZEN` "Payments from your account are on hold. Please contact
     NEXUS support." and `ACCOUNT_FROZEN` "Your account is frozen. Please contact
     NEXUS support."
   - **Jobs treat a freeze like any failed attempt.** EMI and RD instalment
     collection record `failureCode = ACCOUNT_RESTRICTED` and follow the normal
     OVERDUE and daily-retry path. A deferred credit (quarterly FD interest
     payout, FD maturity payout, interest credit) under `TOTAL_FROZEN` is
     skipped and retried on the next run, with no state change. Card purchases
     are declined with `declineCode = ACCOUNT_RESTRICTED`. Module 03 charges no
     penalty on overdue instalments, so a freeze never creates a charge.
7. **Closed customers** are rejected at `ActivatedGuard` (403 `ACCOUNT_CLOSED`)
   and at login. The session cookie stays but cannot be used.
8. **Customers are told.** Each freeze and restore creates a notification
   (`ACCOUNT_RESTRICTED`, `ACCOUNT_RESTORED`, no reason text), and
   `GET /banking/overview` returns `customer.restriction`
   (`null | "DEBIT_FROZEN" | "TOTAL_FROZEN"`) so the customer UI shows a banner.
9. **Audit.** `CUSTOMER_STATUS_CHANGED` (actor ADMIN, with `reason`,
   `{ from, to }` and `{ adminId, role }`). A close also writes SYSTEM entries
   `ACCOUNT_CLOSED` and `CARD_BLOCKED` (`cause: CUSTOMER_CLOSED`) per affected
   record. `Customer.status`, `statusReason`, `statusChangedAt` and
   `statusChangedById` hold the current state for display only; the audit log
   is the history.
10. **Concurrency.** The status call takes the per-customer advisory lock
    (ADR-0025 §7), then the customer row `FOR UPDATE`, then the customer's
    accounts `FOR UPDATE` in id order (LedgerService's order), re-reads the
    status, validates, and writes. It requires an `Idempotency-Key`, scoped to
    `admin:<AdminUser.id>`, like the application routes.

## Why

- A ledger-level rule is the only place that covers every money path,
  including the scheduler, without each service remembering a guard.
- Separate states keep `activated` honest and give the design's two freezes
  and a close.
- Skipping maker-checker keeps Phase 1 on the ADR-0012 roles and matches how
  ADR-0021 treated approval limits.

## Advantages

- One enforcement point, test-first in `ledger-core.spec.ts`.
- Customers keep read access, which is how a real freeze behaves.
- Full audit trail with reason, person and role.

## Disadvantages

- Touches Module 02 (`LedgerService`, payments pre-checks, `ActivatedGuard`,
  overview) and Module 03 (jobs, applications) after those modules are built.
- A single admin can freeze a customer with no second approval. Acceptable only
  in the sandbox.
- A TOTAL_FROZEN customer's FD can pass its maturity date while frozen; it
  pays out on the first run after restore.

## Related

- [ADR-0002](0002-activation-rule.md), [ADR-0005](0005-audit-log-required.md), [ADR-0014](0014-double-entry-ledger.md), [ADR-0021](0021-application-review-and-auto-recommendation.md), [ADR-0025](0025-module03-ledger-otp-and-starting-state.md), [ADR-0035](0035-admin-permissions-and-role-matrix.md)
