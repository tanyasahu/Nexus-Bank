# ADR-0025: Module 03 cross-cutting rules — ledger accounts, OTP policy, starting state, concurrency

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18 (revised the same day after the design review)
- Module: Cards, Loans, Deposits (Module 03)

## Context

ADRs 0019–0024 decide each product. These rules cut across all of them and
need one place:
- where balances live
- which actions need an OTP
- what a new customer starts with
- how the module fits into Module 02's existing code
- how concurrent requests and scheduler runs are kept safe

## Decision

1. **Ledger representation (ADR-0014 extended).**
   - New `AccountType` values: `CREDIT_CARD` (one per credit card) and
     `DEPOSIT` (one per FD/RD).
   - Loans have **no** per-loan ledger account. Principal leaves the
     `LOAN_FUNDING` system account, and repayments return to it (principal) and
     to `LOAN_INTEREST_INCOME` (interest). The outstanding amount is tracked on
     the `Loan` row and updated in the same transaction.
   - New system accounts, seeded by the existing bootstrap:

     | Code | Number | Purpose |
     |---|---|---|
     | LOAN_FUNDING | 000000000006 | Source of loan principal; repayments of principal return here |
     | LOAN_INTEREST_INCOME | 000000000007 | Interest portion of EMIs and foreclosures |
     | CARD_SETTLEMENT | 000000000008 | Simulated card network for debit and credit card purchases |

   - Existing accounts are reused: `FEE_INCOME` (processing fees and the card
     joining fee) and `INTEREST_EXPENSE` (deposit interest).
   - `interestRateBps` stays 0 on CREDIT_CARD and DEPOSIT accounts. This keeps
     the Module 02 savings-interest job away from them. Deposit interest is run
     by the deposits job.
   - **One definition of "bank account".**
     - `BANK_ACCOUNT_TYPES = [SAVINGS, CURRENT, SALARY]` is defined once, in
       Module 02's `common/account-types.ts`. Every rule that means
       "customer bank account" uses it.
     - `AccountsService.owned()` is bank-only by default: unknown or not
       owned → 404; owned but not a bank account → 422
       `ACCOUNT_NOT_ELIGIBLE`.
     - `ownedAnyType()` exists for module-internal lookups only.
     - Covered: the account list, the open-account limit, statements,
       payment and schedule sources, own-account transfer targets, payee
       lookup and add, and UPI resolution.
   - **Non-numeric numbers.** CREDIT_CARD accounts are numbered `CC-` + 8
     digits and DEPOSIT accounts `DP-` + the deposit number. Neither can match
     a numeric payee lookup, even if a filter were missed.
   - **Tier and relationship value.** The tier calculation adds DEPOSIT
     balances and excludes CREDIT_CARD. The overview exposes
     `depositsPaise` and `relationshipValuePaise`.
   - **Ledger invariant.** The pure ledger core knows each account's type and
     rejects any entry that would leave a CREDIT_CARD balance above 0
     (`CARD_OVERPAYMENT`). It runs after the accounts are locked, so it holds
     under concurrency.
   - **No special funds-check flags.** Funds are checked on each account's
     net movement within an entry. A loan's fee debit is netted against the
     principal credit in the same entry (ADR-0023 §4).
2. **OTP policy.**

   | Action | OTP needed? |
   |---|---|
   | Moving the customer's money: pay card bill, open FD/RD, premature withdrawal, loan foreclosure, accept the pre-approved loan | Yes |
   | Change PIN | Yes |
   | Lock, unlock, control toggles, limits | No |
   | Block | No |
   | Submit a loan or card application (no money moves; admin review follows) | No |
   | Sandbox "simulate a purchase" | No |

   - OTP follows the Module 02 rules: 6 digits, 5 minutes (10 in comfort
     mode), 3 attempts, a capped number of resends (`OTP_RESEND_LIMIT`).
     After the 3rd wrong attempt, the pending action becomes FAILED and the
     customer starts again.
   - `devOtp` is returned in the sandbox.
   - **Confirm is exactly-once.** Confirming a pending product action:
     1. locks its row
     2. requires it to be awaiting OTP
     3. checks the OTP
     4. re-validates the business rules
     5. posts and marks it DONE, all in one transaction

     A confirm on an action that is already DONE or FAILED returns the
     stored result without doing anything. Two simultaneous confirms
     therefore execute once and return the same response. Change PIN
     validates the new PIN before checking the OTP, so a PIN typo doesn't use
     up the code.
3. **Starting state.** A new customer gets only Module 02's savings account
   and, from this module, its debit card. **No loans, credit cards, deposits or
   applications are seeded.** The design's sample figures ("2 active loans",
   "3 fixed · 1 recurring") are illustrations, not seed data. Dashboard widgets
   show empty states with a call to action ("Apply for a loan", "Open a
   deposit"). The Module 02 sample transaction history is unchanged.
4. **Module placement.**
   - Backend: one Nest module, `backend/src/modules/cards-loans-deposits/`,
     with routes under `/cards`, `/loans`, `/deposits`, `/products`,
     `/product-actions`, `/applications` and `/admin/applications`.
   - It imports BankingModule and reuses its LedgerService, OtpService,
     NotificationsService, IdempotencyService, SandboxClock, AccountsService
     and BankingBootstrapService.
   - **No circular dependency.** BankingModule never imports Module 03 and
     there is no `forwardRef`. BankingModule exports two registries,
     `SCHEDULED_JOBS` and `COMING_UP_PROVIDERS`. Module 03's job and
     coming-up classes register themselves into them at startup, and Module
     02's scheduler and overview read them.
   - **Prerequisite:** the admin RBAC foundation (ADR-0026) is built first.
     It changes Module 01 code: the guard, the KYC routes and the audit actor.
   - **Module 02 makes twelve changes**, listed and numbered in
     technical-design §9.2:
     1. one bank-account type set and a bank-only `owned()`
     2. bank-only payee and UPI resolution
     3. the ledger overpayment invariant
     4. enum, schema and system-account additions
     5. the `CARD_BILL` payment kind (full list in technical-design §9.3)
     6. removal of the seeded `nexus-card` biller
     7. the `account.opened` event
     8. overview totals and insights
     9. the coming-up registry, `autoPay`, and the 30-day window
     10. the scheduler registry, job order, queued re-run and per-job error
         isolation
     11. the bank-only interest job filter
     12. the BankingModule exports
5. **Business dates** are IST calendar dates derived from the SandboxClock.
   Every Module 03 "today", "daily", "monthly", "due", "quarter end" and
   "financial year" rule uses them. Ranges over ledger postings are half-open
   at 00:00 IST.
   - Module 02's savings-interest job keeps using UTC days. That is an
     existing Module 02 behaviour, documented here and not changed by Module
     03.
6. **Comfort mode (ADR-0013) applies.**
   - Money actions above ₹50,000 need a second confirmation. This covers card
     bill, deposit open, foreclosure, premature withdrawal and the pre-approved
     loan.
   - Statuses are worded in plain language.
   - "Call us" appears on every money screen.
   - The simple home's "Coming up" includes EMIs, RD instalments and the card
     bill. Each item carries `autoPay`. Items taken automatically say "will be
     paid automatically", and the card bill says "Please pay … by …", because
     the card bill is never auto-debited (ADR-0020 §5).
7. **Concurrency.**
   - **Lock order** (always this order, skipping what isn't needed):
     1. the per-customer advisory lock
     2. the pending product action
     3. the application
     4. the card, loan or deposit
     5. its instalments
     6. the ledger accounts (locked by id inside the ledger writer)
   - **Entity lock.** Every card, loan and deposit mutation, whether from a
     customer request or a scheduler job, locks the entity row first. It then
     re-checks the statuses it depends on, and posts in the same transaction.
   - **Per-customer advisory lock.** A transaction-scoped advisory lock per
     customer serialises the "one at a time" rules, each of which is a
     check-then-insert:
     - one open application per product, and the 30-day reapply wait
     - one active credit card
     - the Tax Saver yearly cap
     - one active pre-approved loan
   - **Failure records.** When a business rule fails inside a transaction,
     the transaction rolls back. The record of the failure (a declined card
     purchase, a failed EMI attempt, a failed action) is written afterwards,
     in its own idempotent write.
   - **Scheduler isolation.**
     - Each scheduler job is isolated by its own error handler.
     - A scheduler run requested while one is in progress queues one more
       run instead of being dropped.
     - Collection jobs (EMI, RD) run before Module 02's scheduled transfers.

## Why

- One set of rules for ledger placement, OTP and locking avoids per-product
  drift.
- Starting empty is the only honest state for a sandbox where products have to
  be applied for or opened.
- Putting the invariants (no card overpayment, no posting to a closed
  deposit, exactly-once confirm) where the data is locked makes them hold
  under concurrency, not only in the happy path.

## Advantages

- Every money movement is reconcilable and goes through the one ledger writer.
- New-customer state is predictable for tests.
- Every concurrency rule has a named regression test (technical-design §13,
  tests marked B1–B7).

## Disadvantages

- Module 02 needs twelve targeted changes, and Module 01 needs the RBAC
  changes. All are listed in technical-design §9.
- The empty dashboard widgets look less rich than the design's sample screen.
- Row and advisory locks serialise work per customer and per product. That is
  fine at sandbox volume, but it would need review under real load.
