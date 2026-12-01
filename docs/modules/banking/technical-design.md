# Module 02: Banking — Technical Design

Status: Implementation spec. Builds on `business-requirements.md` and ADRs
0010–0016. **§4 is the API contract** — frontend and backend must both match
it exactly; change it here first, then in code.

## 1. Conventions

- **Money:** integer paise everywhere. DB `BigInt`; API JSON numbers named
  `...Paise` (safe: max JS safe integer ≈ ₹90 trillion). Frontend formats with
  `en-IN` grouping (₹1,00,000.00). Never floats (ADR-0014).
- **Auth:** every `/banking/*` route requires the customer session cookie
  (`@CurrentCustomer`) **and** `ActivatedGuard` (ADR-0003).
- **Idempotency:** every POST that moves money or creates a money instruction
  takes an `Idempotency-Key` header (UUID, client-generated per user action).
  Same key + same customer → same stored response, no second execution.
- **Errors:** NestJS standard `{ statusCode, message, error }`. Business rule
  failures are 422 with a `code` field (e.g. `LIMIT_DAILY_EXCEEDED`) so the UI
  can show plain-language text.
- **Sandbox clock:** all "now" comes from `SandboxClock` (real time + offset),
  so tests can fast-forward scheduled runs and interest.

## 2. Data model (Prisma additions)

```prisma
model Customer {            // additions
  customerNumber   String?  @unique   // "NX" + 8 digits, set at activation
  upiId            String?  @unique   // "<first><last><n>@nxbk"
  rmId             String?
  rm               RelationshipManager? @relation(fields: [rmId], references: [id])
  comfortMode      Boolean  @default(false)
  comfortPrompted  Boolean  @default(false) // 60+ offer shown once
}

model RelationshipManager { id, name, phone, email, initials }

enum AccountType   { SAVINGS CURRENT SALARY SYSTEM }
enum AccountStatus { ACTIVE CLOSED }

model Account {
  id                  String  @id @default(uuid())
  customerId          String?            // null for SYSTEM accounts
  accountNumber       String  @unique    // 12 digits
  ifsc                String  @default("NXBK0000123")
  branch              String  @default("Koramangala, Bengaluru")
  type                AccountType
  status              AccountStatus @default(ACTIVE)
  isPrimary           Boolean @default(false)
  systemCode          String? @unique    // SANDBOX_FUNDING | EXTERNAL_CLEARING | BILLERS | FEE_INCOME | INTEREST_EXPENSE
  balancePaise        BigInt  @default(0) // cache; only updated with postings in one tx (ADR-0014)
  overdraftLimitPaise BigInt  @default(0)
  holdPaise           BigInt  @default(0)
  interestRateBps     Int     @default(0) // 350 = 3.50% p.a.
  accruedMilliPaise   BigInt  @default(0) // fractional interest not yet credited
  lastAccruedOn       DateTime?           // date (UTC midnight) accrual ran through
  openedAt            DateTime @default(now())
}

model JournalEntry {
  id             String   @id @default(uuid())
  reference      String   @unique   // "NXB" + yymmdd + 8 digits, shown to customers
  type           JournalType        // OPENING | SAMPLE | TRANSFER | UPI | BILL | FEE | INTEREST | SETTLEMENT | REVERSAL
  description    String
  category       String?            // Rent & home | Food & groceries | Bills | Shopping | Travel | Transfers | Other
  valueDate      DateTime           // business date (sample history is back-dated)
  createdAt      DateTime @default(now())
  postings       LedgerPosting[]
}

model LedgerPosting {          // immutable; sum(amountPaise) per entry = 0
  id                String  @id @default(uuid())
  journalEntryId    String
  accountId         String
  amountPaise       BigInt   // + credit, − debit
  balanceAfterPaise BigInt
  narration         String   // what this account's holder sees ("IMPS · to XXXX 2290")
  createdAt         DateTime @default(now())
}

model Beneficiary {
  id, customerId, name, nickname?, accountNumber, ifsc, bankName,
  kind  BeneficiaryKind   // INTERNAL | EXTERNAL
  internalAccountId String?   // set when kind = INTERNAL
  createdAt (24h cooling window), deletedAt?
}

model Biller { id, name, category, consumerLabel }   // seeded

model OtpChallenge {
  id, customerId, purpose (PAYMENT | SCHEDULE), targetId,
  otpHash, expiresAt, attempts Int @default(0), consumedAt?
}

model Payment {
  id               String @id @default(uuid())
  customerId       String
  fromAccountId    String
  kind             PaymentKind    // TRANSFER | UPI | BILL
  mode             PaymentMode    // INTERNAL | NEFT | IMPS | RTGS | UPI | BILLPAY
  beneficiaryId    String?
  toAccountId      String?        // resolved internal account
  upiId            String?
  billerId         String?
  consumerNumber   String?
  amountPaise      BigInt
  feePaise         BigInt @default(0)
  remarks          String?
  status           PaymentStatus  // AWAITING_OTP | PROCESSING | SUCCESS | FAILED
  failureCode      String?
  utr              String?
  journalEntryId   String?
  scheduledTransferId String?
  idempotencyKey   String
  createdAt, completedAt?
  @@unique([customerId, idempotencyKey])
}

model ScheduledTransfer {
  id, customerId, fromAccountId, beneficiaryId, amountPaise, mode, remarks,
  frequency (ONCE | MONTHLY | QUARTERLY), dayOfMonth Int,
  nextRunAt DateTime, runsTotal Int?, runsDone Int @default(0),
  status (AWAITING_OTP | ACTIVE | PAUSED | CANCELLED | COMPLETED),
  idempotencyKey, createdAt
}

model Notification { id, customerId, title, body, kind, readAt?, createdAt }

model IdempotencyRecord {
  id, customerId, key, route, responseJson Json, createdAt
  @@unique([customerId, key, route])
}

model SandboxClockState { id Int @id @default(1), offsetMs BigInt @default(0) }
```

## 3. Backend modules (`backend/src/modules/banking/`)

```
ledger/          LedgerService.post(entry, postings[]) — the ONLY writer of postings
                 and Account.balancePaise. One DB tx, accounts locked FOR UPDATE in
                 id order (deadlock-safe), asserts sum = 0 and available ≥ 0 for
                 customer debits. System accounts may go negative.
accounts/        open initial / extra accounts, list, details, activity, statements (PDF/CSV),
                 tier calc, customer number + UPI ID generation
onboarding/      listens for `customer.activated` → AccountsService.openInitial (idempotent);
                 GET /banking/accounts also self-heals if the event was missed
beneficiaries/   add (internal lookup / external IFSC validation), list, remove
payments/        create payment (validate limits) → OTP challenge → confirm → LedgerService
                 limits.ts — every limit/fee constant in one place (ADR-0015)
                 settlement — PROCESSING external payments → SUCCESS after delay
schedules/       scheduled/recurring transfers + runner
billers/         seeded billers, deterministic sandbox bill amounts
interest/        daily accrual + quarter-end credit
notifications/   create/list/mark-read
sandbox/         SandboxClock + scheduler loop (every 30 s) + POST /sandbox/clock/advance (admin)
common/          IdempotencyInterceptor, money helpers
```

`ActivationService.recompute` emits `customer.activated` (via
`@nestjs/event-emitter`) when `activated` flips to true — the only Module 01
change. Banking never writes Customer activation fields.

## 4. API contract

All responses below are JSON. `Money` = integer paise.

### Overview
```
GET /banking/overview
→ { customer: { firstName, lastName, customerNumber, upiId, tier: "CLASSIC"|"PRIVILEGE"|"WEALTH",
                comfortMode, comfortPrompted, age|null,
                rm: { name, phone, initials } },
    totals: { totalBalancePaise, changeThisMonthPaise },
    accounts: AccountSummary[],
    recent: ActivityItem[] (last 6),
    comingUp: { kind: "SCHEDULED", title, amountPaise, date }[],
    unreadAlerts }
GET /banking/insights?months=6
→ { monthly: { month: "2026-06", inPaise, outPaise }[],
    categories: { category, amountPaise }[]  (current month debits),
    savedPaise, savedPercent, note: string|null }
PATCH /banking/preferences  { comfortMode?: boolean, comfortPrompted?: boolean } → { comfortMode, comfortPrompted }
```

### Accounts
```
AccountSummary = { id, accountNumberMasked: "XXXX XXXX 4821", type, nickname|null, status,
                   isPrimary, balancePaise, availablePaise, overdraftLimitPaise, holdPaise,
                   interestRateBps, ifsc }
   // nickname: always null in Phase 1 (no account-nickname feature/column yet); kept in the
   // contract so the UI can render it once added.
   // interestRateBps: SAVINGS and SALARY 350 (salary is a savings variant), CURRENT 0.
GET  /banking/accounts                         → AccountSummary[]
POST /banking/accounts   {type: "SAVINGS"|"CURRENT"|"SALARY"}   [Idempotency-Key]
                                               → AccountSummary          (422 ACCOUNT_LIMIT_REACHED)
GET  /banking/accounts/:id                     → AccountSummary & { accountNumber, branch, openedAt,
                                                  interestEarnedFyPaise, nextInterestCreditOn, nominee|null }
GET  /banking/accounts/:id/activity?from&to&type=all|credit|debit|reversed&page=1&pageSize=20
→ { items: ActivityItem[], total, page, pageSize }
ActivityItem = { id, date, description, narration, reference, status: "SUCCESS"|"PROCESSING"|"FAILED"|"REVERSED",
                 amountPaise (signed), balanceAfterPaise|null, category|null }
GET  /banking/accounts/:id/balance-history?months=3|6|12 → { points: { date, balancePaise }[] }
GET  /banking/accounts/:id/statement?from&to&format=pdf|csv → file download
GET  /banking/transactions?accountId&from&to&type&q&page&pageSize → same shape as activity, all accounts
```

### Beneficiaries
```
Beneficiary = { id, name, nickname|null, accountNumberMasked, ifsc, bankName, kind,
                coolingUntil|null, remainingCoolingLimitPaise|null, createdAt }
GET    /banking/beneficiaries                 → Beneficiary[]
GET    /banking/beneficiaries/lookup?accountNumber → { name, bankName: "NEXUS BANK" } (internal only; 404 if none)
POST   /banking/beneficiaries  { kind, name?, nickname?, accountNumber, ifsc? } → Beneficiary
        422: INVALID_IFSC | BENEFICIARY_EXISTS | CANNOT_ADD_OWN_ACCOUNT
DELETE /banking/beneficiaries/:id             → 204
```

### Payments (transfer, UPI, bill) — two-step with OTP

End-to-end sequence (frontend → backend → ledger): [payment-flow.md](payment-flow.md).
```
GET  /banking/limits → { dailyLimitPaise, usedTodayPaise, impsMaxPaise, impsFeePaise, rtgsMinPaise,
                         newBeneficiaryCapPaise, upiMaxPaise }
POST /banking/payments/quote { kind, mode?, beneficiaryId?, upiId?, amountPaise }
     → { mode, amountPaise, feePaise, totalPaise, payeeName, warnings: string[] }   (422 on rule failure)
POST /banking/payments  [Idempotency-Key]
     { kind: "TRANSFER", fromAccountId, beneficiaryId, mode, amountPaise, remarks? }
   | { kind: "TRANSFER", fromAccountId, toOwnAccountId, amountPaise, remarks? }
       // own-account transfer: mode INTERNAL, no fee, not counted toward the daily limit,
       // no new-payee cap (moving your own money isn't "sending"). Added so customers can
       // fund extra accounts (ADR-0016 §3); beneficiaries can't be your own accounts.
   | { kind: "UPI", fromAccountId, upiId, amountPaise, remarks? }
   | { kind: "BILL", fromAccountId, billerId, consumerNumber, amountPaise }
     → { paymentId, status: "AWAITING_OTP", otpExpiresAt, devOtp }   (devOtp: sandbox only)
POST /banking/payments/:id/confirm  { otp }  [Idempotency-Key]
     → Receipt = { paymentId, kind: "TRANSFER"|"UPI"|"BILL", status: "SUCCESS"|"PROCESSING"|"FAILED",
                   reference, utr|null, amountPaise, feePaise, payeeName, mode, remarks|null,
                   createdAt, completedAt|null, failureCode|null }
     Idempotency-Key is REQUIRED (400 if missing). Same key + same payment → the stored
     response is replayed. Rule errors (422) are not stored, so a retry re-evaluates.
     422: OTP_INVALID (attemptsLeft) | OTP_EXPIRED | then 200 FAILED receipt
          (failureCode "AUTH_FAILED") on the 3rd wrong OTP in total. Wrong attempts are
          counted per payment across resends; a resend does not reset them.
POST /banking/payments/:id/resend-otp → { otpExpiresAt, devOtp }
     At most 3 resends per payment; the 4th → 422 OTP_RESEND_LIMIT.
     422 NOT_AWAITING_OTP if the payment is already finished.
GET  /banking/payments/:id → Receipt
GET  /banking/payments?page&pageSize → { items: Receipt[], total, page, pageSize } (transfer history;
     includes FAILED payments and failed scheduled runs — "didn't go — not taken")
GET  /banking/payments/:id/receipt.pdf → file
Rule codes: INSUFFICIENT_FUNDS | LIMIT_DAILY_EXCEEDED | LIMIT_IMPS_MAX | LIMIT_RTGS_MIN |
            LIMIT_NEW_BENEFICIARY | INVALID_UPI_ID | ACCOUNT_NOT_OWNED | SAME_ACCOUNT
```

### UPI, bills
```
GET /banking/upi/resolve?upiId → { upiId, payeeName, internal: boolean }   (422 INVALID_UPI_ID)
GET /banking/billers → { id, name, category, consumerLabel }[]
GET /banking/billers/:id/bill?consumerNumber → { billerId, billerName, consumerNumber, customerName, amountPaise, dueDate }
```

### Scheduled transfers
```
ScheduledTransfer = { id, beneficiaryName, fromAccountMasked, amountPaise, mode, frequency, dayOfMonth,
                      nextRunAt, runsTotal|null, runsDone,
                      status: "AWAITING_OTP"|"ACTIVE"|"PAUSED"|"CANCELLED"|"COMPLETED",
                      failureReason: "AUTHENTICATION_FAILED"|null, remarks|null }
   // failureReason is set only when setup was cancelled by the 3rd wrong OTP
   // (derived: CANCELLED + 3 wrong attempts on the schedule's OTP challenges).
GET   /banking/schedules → ScheduledTransfer[]
POST  /banking/schedules [Idempotency-Key] { fromAccountId, beneficiaryId, mode, amountPaise, frequency,
                                              startDate, runsTotal?, remarks? }
      → { scheduleId, status: "AWAITING_OTP", otpExpiresAt, devOtp }
POST  /banking/schedules/:id/confirm { otp } [Idempotency-Key, required] → ScheduledTransfer
      Same key → stored response replayed. 422 OTP_INVALID (attemptsLeft) on a wrong code;
      3rd wrong code in total (across resends) → 200 with status "CANCELLED",
      failureReason "AUTHENTICATION_FAILED" (audit-logged as SCHEDULE_AUTH_FAILED).
POST  /banking/schedules/:id/otp/resend → { otpExpiresAt, devOtp }   (devOtp: sandbox only)
      Mirrors payment resend: at most 3 resends; 4th → 422 OTP_RESEND_LIMIT;
      422 NOT_AWAITING_OTP once confirmed or cancelled.
PATCH /banking/schedules/:id { amountPaise?, status?: "PAUSED"|"ACTIVE"|"CANCELLED" } → ScheduledTransfer
```

### Notifications, sandbox
```
GET  /banking/notifications → { items: { id, title, body, kind, createdAt, read }[], unread }
POST /banking/notifications/read-all → 204
POST /sandbox/clock/advance { days?: number, hours?: number }   (admin only) → { now }
POST /sandbox/run-jobs (admin only) → { ranAt }
```

## 5. Key algorithms

- **Available balance** = balance + overdraftLimit − hold.
- **Daily limit** = sum of today's (sandbox-clock IST date) SUCCESS + PROCESSING
  customer payments (amount, not fee) + this payment ≤ ₹10,00,000.
- **New-beneficiary cap** = if beneficiary.createdAt > now − 24h: sum of its
  SUCCESS/PROCESSING payments + this ≤ ₹50,000.
- **Mode rules:** INTERNAL only for internal beneficiaries; IMPS ≤ ₹5L + ₹5.90
  fee; RTGS ≥ ₹2L; NEFT any. UPI ≤ ₹1,00,000 per payment (derived — standard
  UPI cap; flag at check-in).
- **Execution:** confirm → verify OTP → re-validate all rules (balance may have
  changed) → `LedgerService.post` → SUCCESS (internal/UPI-internal/bill) or
  PROCESSING (external NEFT/RTGS/IMPS/UPI) → settlement job marks SUCCESS after
  60 s sandbox delay (money already left via EXTERNAL_CLEARING).
- **Interest:** daily: `accrued += balance × rateBps × 1000 / 10000 / 365`
  (milli-paise), for each day since `lastAccruedOn` using current balance
  (approximation for skipped days, documented). Quarter end: credit
  floor(accrued/1000) paise from INTEREST_EXPENSE; keep remainder.
- **Seeding at activation:** sample history over the last 60 days (salary-like
  credit, groceries UPI, electricity bill, a transfer), then an opening credit
  sized so the final balance is exactly ₹1,00,000.
- **Tier:** total of customer account balances: < ₹10L Classic, ≥ ₹10L
  Privilege, ≥ ₹50L Wealth.

## 6. Frontend routes (Next.js)

```
/dashboard                 Overview (standard) or simple home (comfort mode)
/accounts                  My Accounts (+ open new account)
/accounts/[id]             Account details + activity + balance history
/transactions              All transactions (filters, search)
/payments                  Payments & Transfers tabs: Transfer | UPI payment | Beneficiaries |
                           Transfer history | Scheduled transfers (+ daily limit bar)
/payments/transfer         Wizard: Beneficiary → Amount → Remarks → Review → Authenticate → Done
/payments/upi              UPI pay flow (same review/OTP/receipt components)
/payments/bills            Bill pay flow
/beneficiaries             Beneficiary list + add
/statements                Statement download
/alerts                    Notifications
/profile                   + Accessibility tab (comfort mode)
/cards /loans /deposits /insurance /investments /rewards /support
                           "Coming in a later module" placeholders inside the shell
```
Shared: `CustomerShell` (sidebar, top bar with alerts/help/settings/Call us/avatar/tier,
RM card, mobile bottom tab bar), `Money` formatter, comfort-mode context.

## 7. Derived screens (not from design) — owner review

- `/statements` page layout (design has the nav item, no screen).
- `/alerts` notification list (design has the bell, no screen).
- `/payments/bills` and the UPI tab content (design has the actions, no screens).
- Add-beneficiary form (design shows field styles, not the full form).
- Placeholder pages for later modules.

## 8. Testing (ADR-0008)

- Unit (TDD): LedgerService (zero-sum, overdraft, concurrent debits), limits,
  interest accrual/credit, tier, IFSC/UPI validation, deterministic bill amounts,
  schedule next-run dates.
- Integration: payment create → confirm → balances; idempotent retries.
  Harness: `backend/src/modules/banking/banking.int.spec.ts` boots the real AppModule on a
  random port (scheduler disabled) and calls it over HTTP with Node `fetch`, against the
  real DB at `DATABASE_URL` (backend/.env). Runs as part of `npx jest`; needs Postgres up.
  Test customers (`it-*@test.nexus.local`) are left in place — audit rows are append-only.
- Playwright full-stack: activated customer sees ₹1,00,000; add internal
  beneficiary (second customer) and transfer with OTP; both balances change;
  daily-limit rejection; bill pay; UPI; scheduled transfer runs after clock
  advance; comfort mode toggle and simple home; mobile viewport bottom bar.
