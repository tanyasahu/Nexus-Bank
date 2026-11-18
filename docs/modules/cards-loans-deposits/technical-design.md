# Module 03: Cards, Loans, Deposits — Technical Design

Status: Implementation spec. It builds on `business-requirements.md`, ADRs
0019–0026 and Module 02's technical design. Revised after the 2026-11-18
design review (§14).

**§5 is the API contract.** Frontend and backend must both match it exactly. To
change it, change it here first, then in code.

**§9.1 is a prerequisite.** The admin RBAC foundation (ADR-0026) is built
before any `/admin/applications` route.

## 1. Conventions (inherited from Module 02 unless stated)

- **Money:** integer paise. DB `BigInt`. JSON numbers are named `...Paise`.
  Rates are integer basis points, named `...Bps` (1049 = 10.49%). Never use
  floats.
  - EMI uses exact rational arithmetic (BigInt numerator/denominator, or
    `Prisma.Decimal` with enough precision to give the same result).
  - Interest rows and day accruals use integer arithmetic only (§7).
- **Dates (IST everywhere in Module 03):**
  - A "business date" is the IST calendar date of `SandboxClock.now()`. Every
    Module 03 "today", "daily", "monthly", "quarter end", "due on" and
    financial-year rule uses it (ADR-0025 §5).
  - Date-only fields are stored as `DateTime` at 00:00 UTC of that IST date.
    In JSON they are `"YYYY-MM-DD"`. Timestamps are ISO-8601.
  - `istStart(d)` means 00:00 IST of business date `d`, as a UTC instant.
    Ranges over postings are always half-open: `valueDate ≥ istStart(a)` and
    `valueDate < istStart(b + 1)`.
  - Module 02's savings interest job keeps using UTC days. That is unchanged
    and out of scope here.
- **Auth:**
  - Customer routes require the customer session plus `ActivatedGuard`.
  - Admin routes require `AdminRoleGuard` (which resolves a seeded
    `AdminUser`) plus `@RequirePermission(...)` (ADR-0026).
- **Idempotency:**
  - Every POST marked `[Idempotency-Key]` uses Module 02's
    `IdempotencyService`. The same key, scope and route returns the stored
    response.
  - The scope is the customer id, or `admin:<AdminUser.id>` for admin routes.
- **Errors:**
  - Business-rule failures return 422 `{ statusCode, message, error, code }`.
  - **Unknown or not-owned ids (accounts, cards, loans, deposits,
    applications, product actions, payments) always return 404.** There is
    one answer for both, so the response doesn't leak whether an id exists.
    There is no `ACCOUNT_NOT_OWNED` code.
  - An account the customer owns but which isn't a bank account (a
    `CREDIT_CARD` or `DEPOSIT` ledger account), used where a bank account is
    required, returns 422 `ACCOUNT_NOT_ELIGIBLE`.
- **Bank accounts:** `BANK_ACCOUNT_TYPES = [SAVINGS, CURRENT, SALARY]` is
  defined once, in `banking/common/account-types.ts`. Every "customer bank
  account" rule uses it (§9.2).
- **OTP (ADR-0025 §2):** OTP-gated actions use one two-step pattern.
  - Step 1 creates a `ProductAction` with status `AWAITING_OTP` and returns
    `{ actionId, status, otpExpiresAt, devOtp }`.
  - Step 2 is `POST /product-actions/:id/confirm { otp }`. Its exact,
    concurrency-safe algorithm is in §4.3.
  - A wrong OTP returns `OTP_INVALID` (with `attemptsLeft`) or `OTP_EXPIRED`.
    After the 3rd wrong attempt the action is `FAILED` with
    `failureCode: "OTP_FAILED"`.
  - Card bill payment reuses Module 02's `Payment` flow instead (§9.3).
- **Masking:** cards appear only as `panLast4`. No full card number exists
  anywhere, in the database or in memory (ADR-0019 §2). The frontend renders
  `•••• •••• •••• 4417`. Loan, deposit and bank account numbers follow Module
  02's masking (`XXXX XXXX 4821`) in list views.
- **Routing:** in every controller, static routes (`/cards/products`,
  `/cards/demo-merchants`, `/cards/applications`, `/loans/products`,
  `/loans/pre-approved`, `/loans/emi`, `/loans/eligibility`,
  `/loans/applications`, `/deposits/products`, `/deposits/rates`,
  `/deposits/quote`) are declared **before** the `:id` routes. Ids are also
  validated as UUIDs (`ParseUUIDPipe`), so a static segment can never be
  captured as an id.

## 2. Data model (Prisma additions)

```prisma
// ---------- Module 02 enums extended ----------
enum AccountType { SAVINGS CURRENT SALARY SYSTEM CREDIT_CARD DEPOSIT }
enum JournalType { OPENING SAMPLE TRANSFER UPI BILL INTEREST SETTLEMENT REVERSAL
                   FEE CARD_PURCHASE CARD_BILL LOAN_DISBURSAL LOAN_REPAYMENT
                   DEPOSIT_FUNDING DEPOSIT_INTEREST DEPOSIT_MATURITY DEPOSIT_PREMATURE }
enum PaymentKind { TRANSFER UPI BILL CARD_BILL }          // + CARD_BILL
enum OtpPurpose  { PAYMENT SCHEDULE PRODUCT_ACTION }      // + PRODUCT_ACTION
model Payment { ... cardId String? }                      // set when kind = CARD_BILL
// Account numbers: bank accounts keep Module 02's numeric "50" + 10 digits.
// CREDIT_CARD ledger accounts: "CC-" + 8 random digits. DEPOSIT ledger accounts:
// "DP-" + depositNumber. Neither can be typed into a numeric payee/lookup field.

// ---------- Admin RBAC (prerequisite, ADR-0026) ----------
enum AdminUserStatus { ACTIVE SUSPENDED }
model AdminRole {
  code        String   @id        // OPERATIONS_MANAGER | COMPLIANCE_OFFICER | CREDIT_MANAGER | PRODUCT_MANAGER | IAM_ADMINISTRATOR
  name        String              // "Credit Manager"
  permissions String[]            // set from code constant on every boot
  @@map("admin_roles")
}
model AdminUser {
  id        String          @id   // "adm-karan-malhotra"
  name      String                // "Karan Malhotra"
  loginKey  String          @unique // lower(trim(collapse-spaces(name)))
  roleCode  String
  status    AdminUserStatus @default(ACTIVE)
  createdAt DateTime        @default(now())
  @@map("admin_users")
}

// ---------- Cards ----------
enum CardKind     { DEBIT CREDIT }
enum CardProduct  { PLATINUM_DEBIT BUSINESS_DEBIT SIGNATURE_CREDIT }
enum CardStatus   { ACTIVE LOCKED BLOCKED }
enum BlockReason  { LOST STOLEN DAMAGED }
enum CardChannel  { ATM POS ONLINE CONTACTLESS }
enum CardTxnStatus { APPROVED DECLINED }

model Card {
  id                     String      @id @default(uuid())
  customerId             String
  kind                   CardKind
  product                CardProduct
  status                 CardStatus  @default(ACTIVE)
  panLast4               String      // "4417" — the ONLY card-number data stored; no fingerprint, no hash
  holderName             String      // "AARAV KAPOOR"
  expiryMonth            Int         // 1-12
  expiryYear             Int         // 4-digit
  accountId              String      // DEBIT: linked bank account; CREDIT: its CREDIT_CARD ledger account
  activeDebitForAccountId String?    @unique   // = accountId while a DEBIT card is not BLOCKED; null otherwise
  onlineEnabled          Boolean     @default(true)
  internationalEnabled   Boolean     @default(false)
  contactlessEnabled     Boolean     @default(true)
  atmLimitPaise          BigInt
  posLimitPaise          BigInt
  onlineLimitPaise       BigInt
  contactlessLimitPaise  BigInt
  pinSetAt               DateTime?   // PIN itself never stored (ADR-0019 §5)
  issuedAt               DateTime
  blockedAt              DateTime?
  blockReason            BlockReason?
  replacesCardId         String?     @unique
  applicationId          String?     @unique   // CREDIT only
  @@index([customerId])
}

model CardTransaction {
  id             String        @id @default(uuid())
  cardId         String
  accountId      String        // = Card.accountId at the time; daily usage is keyed on this (§7)
  channel        CardChannel
  merchant       String        // 2-40 chars
  international  Boolean
  amountPaise    BigInt
  status         CardTxnStatus
  declineCode    String?
  businessDate   DateTime      // IST business date, for daily-limit sums
  journalEntryId String?
  idempotencyKey String
  createdAt      DateTime      @default(now())
  @@unique([cardId, idempotencyKey])
  @@index([accountId, channel, businessDate])
}

model CardStatement {           // keyed to the CREDIT_CARD ledger account so it survives replacement
  id                    String    @id @default(uuid())
  creditAccountId       String
  periodStart           DateTime  // date (1st of month M)
  periodEnd             DateTime  // date (last day of M)
  statementDate         DateTime  // date (1st of M+1)
  dueDate               DateTime  // date (20th of M+1)
  statementBalancePaise BigInt    // outstanding (positive) at end of periodEnd (§6 job 6)
  minimumDuePaise       BigInt
  overdueNotifiedAt     DateTime? // set once by cards.flagOverdue (conditional update)
  createdAt             DateTime  @default(now())
  @@unique([creditAccountId, periodStart])
}

// ---------- Applications ----------
enum ApplicationType    { LOAN CREDIT_CARD }
enum ApplicationChannel { STANDARD PRE_APPROVED }
enum ApplicationStatus  { SUBMITTED UNDER_REVIEW APPROVED DECLINED DISBURSED }
enum Recommendation     { APPROVE REFER DECLINE }
enum EmploymentType     { SALARIED SELF_EMPLOYED STUDENT OTHER }
enum ProductCode        { PL HL VL ED CC_SIGNATURE }

model Application {
  id                    String   @id @default(uuid())
  reference             String   @unique   // NXL-PL-2611-04417 | NXC-CC-2611-00012
  customerId            String
  type                  ApplicationType
  channel               ApplicationChannel @default(STANDARD)
  productCode           ProductCode
  // loan fields (null for cards)
  amountPaise           BigInt?
  tenureMonths          Int?
  rateBps               Int?
  emiPaise              BigInt?
  processingFeePaise    BigInt?
  purpose               String?            // free text, 3-200 chars; PRE_APPROVED: "Pre-approved personal loan"
  disbursalAccountId    String?
  // applicant declarations — null for PRE_APPROVED (not collected)
  employmentType        EmploymentType?
  monthlyIncomePaise    BigInt?
  // auto-check snapshot (ADR-0021 §2) — reviewer-only
  sandboxScore          Int
  ageYears              Int
  existingEmiPaise      BigInt
  foirBps               Int?               // STANDARD loans only; 4200 = 42%; null for cards and PRE_APPROVED
  recommendation        Recommendation     // PRE_APPROVED: APPROVE
  recommendationReasons Json               // string[] e.g. ["SCORE_GE_750","FOIR_LE_50"]; PRE_APPROVED: ["PRE_APPROVED"]
  recommendedLimitPaise BigInt?            // cards only
  // lifecycle
  status                ApplicationStatus  @default(SUBMITTED)
  submittedAt           DateTime
  reviewStartedAt       DateTime?          // PRE_APPROVED: null
  decidedAt             DateTime?
  disbursedAt           DateTime?
  decidedByAdminId      String?            // AdminUser.id; null for SYSTEM (pre-approved)
  decidedByRole         String?            // AdminRole.code at decision time
  decisionNote          String?            // internal
  overridden            Boolean?
  approvedLimitPaise    BigInt?            // cards
  loanId                String?  @unique
  cardId                String?  @unique
  idempotencyKey        String
  @@unique([customerId, idempotencyKey])
  @@index([status, type, submittedAt])
  @@index([customerId, productCode, status])
}

model ReferenceCounter { key String @id  value Int @default(0) }  // key e.g. "NXL-PL-2611", "LOAN", "FD", "RD"

// ---------- Loans ----------
enum LoanStatus        { ACTIVE CLOSED }
enum LoanCloseReason   { REPAID FORECLOSED }
enum InstalmentStatus  { SCHEDULED OVERDUE PAID CANCELLED }
enum RepaymentKind     { EMI FORECLOSURE }
enum AttemptStatus     { SUCCESS FAILED }

model Loan {
  id                        String   @id @default(uuid())
  loanNumber                String   @unique   // "LN" + 10 digits
  customerId                String
  applicationId             String   @unique
  productCode               ProductCode
  preApproved               Boolean  @default(false)  // copied from Application.channel; drives "one active pre-approved loan"
  principalPaise            BigInt
  rateBps                   Int
  tenureMonths              Int
  emiPaise                  BigInt
  processingFeePaise        BigInt
  emiDay                    Int      // 1-28
  repaymentAccountId        String   // = disbursal account (a bank account)
  disbursedOn               DateTime // date
  disbursalJournalId        String
  outstandingPrincipalPaise BigInt   // updated only in the same tx as a repayment posting
  status                    LoanStatus @default(ACTIVE)
  closedOn                  DateTime?
  closeReason               LoanCloseReason?
  @@index([customerId])
}

model LoanInstalment {
  id                    String   @id @default(uuid())
  loanId                String
  seq                   Int      // 1..n
  dueDate               DateTime // date
  emiPaise              BigInt
  principalPaise        BigInt
  interestPaise         BigInt
  openingPrincipalPaise BigInt
  closingPrincipalPaise BigInt
  status                InstalmentStatus @default(SCHEDULED)
  paidOn                DateTime?
  lastAttemptOn         DateTime?        // date; at most one attempt per business date
  @@unique([loanId, seq])
  @@index([status, dueDate])
}

model LoanRepayment {           // every attempt, success or failure (Payment history tab)
  id             String        @id @default(uuid())
  loanId         String
  instalmentId   String?       // null for FORECLOSURE
  kind           RepaymentKind
  attemptedOn    DateTime      // date
  amountPaise    BigInt
  principalPaise BigInt
  interestPaise  BigInt
  fromAccountId  String
  status         AttemptStatus
  failureCode    String?       // INSUFFICIENT_FUNDS | ACCOUNT_CLOSED
  journalEntryId String?
  createdAt      DateTime      @default(now())
  @@unique([instalmentId, attemptedOn])
}

// ---------- Deposits ----------
enum DepositProduct { REGULAR_FD TAX_SAVER_FD RECURRING }
enum InterestPayout { CUMULATIVE QUARTERLY }
enum DepositStatus  { ACTIVE MATURED CLOSED_PREMATURE }
enum RdInstalmentStatus { SCHEDULED OVERDUE PAID FORFEITED }

model Deposit {
  id                     String   @id @default(uuid())
  depositNumber          String   @unique  // FD: "0042"+6 digits; RD: "0081"+6 digits
  customerId             String
  product                DepositProduct
  payout                 InterestPayout    // RECURRING always CUMULATIVE
  ledgerAccountId        String   @unique  // its DEPOSIT Account (accountNumber "DP-" + depositNumber)
  linkedAccountId        String            // funding + payout + maturity account (a bank account)
  rateBps                Int
  principalPaise         BigInt            // FD amount; RD: instalment × count (planned)
  instalmentPaise        BigInt?           // RD only
  tenureMonths           Int               // FD: months part; RD: instalment count
  tenureExtraDays        Int     @default(0) // FD only: days part
  openedOn               DateTime          // date
  maturityDate           DateTime          // date
  projectedMaturityPaise BigInt            // QUARTERLY payout: = principal (§7)
  paidInPaise            BigInt  @default(0)   // actual principal received
  accruedMilliPaise      BigInt  @default(0)
  lastAccruedOn          DateTime?             // last date accrued (inclusive); written in the same tx as any post (§6)
  interestCreditedPaise  BigInt  @default(0)   // capitalised into deposit
  interestPaidOutPaise   BigInt  @default(0)   // sent to linked account (payout)
  status                 DepositStatus @default(ACTIVE)
  closedOn               DateTime?
  closingPayoutPaise     BigInt?
  @@index([customerId])
  @@index([status, maturityDate])
}

model RdInstalment {
  id             String   @id @default(uuid())
  depositId      String
  seq            Int
  dueDate        DateTime
  amountPaise    BigInt
  status         RdInstalmentStatus @default(SCHEDULED)
  paidOn         DateTime?
  lastAttemptOn  DateTime?
  journalEntryId String?
  @@unique([depositId, seq])
  @@index([status, dueDate])
}

// ---------- OTP-gated pending actions ----------
enum ProductActionKind   { DEPOSIT_OPEN DEPOSIT_PREMATURE LOAN_PREAPPROVED LOAN_FORECLOSE CARD_PIN_CHANGE }
enum ProductActionStatus { AWAITING_OTP DONE FAILED }

model ProductAction {
  id             String   @id @default(uuid())
  customerId     String
  kind           ProductActionKind
  targetId       String?  // card / loan / deposit id the action acts on (null for DEPOSIT_OPEN, LOAN_PREAPPROVED)
  payload        Json     // validated request body (never contains a PIN)
  status         ProductActionStatus @default(AWAITING_OTP)
  failureCode    String?
  resultJson     Json?    // the confirm response body, returned verbatim on any later confirm
  idempotencyKey String
  createdAt      DateTime @default(now())
  completedAt    DateTime?
  @@unique([customerId, idempotencyKey])
}
```

For `CARD_PIN_CHANGE`, the new PIN is sent with the confirm call. It is
validated **before** the OTP is checked (§4.3) and then thrown away. It never
appears in `payload`, `resultJson`, logs or the audit log.

## 3. State machines

All transitions are audit-logged (§10). A transition that isn't listed is
rejected with 422 `INVALID_STATE`. Every transition re-reads the entity's
status **after** taking its row lock (§4.2).

### 3.1 Card
```
            lock                         block(reason)
 ACTIVE  ───────────▶  LOCKED  ─────────────────────────▶ BLOCKED (terminal)
   ▲      ◀───────────    │                                   │
   │        unlock        └─────── block(reason) ─────────────┤
   └──────────────── block(reason) from ACTIVE ───────────────┘
 On BLOCKED: same tx issues replacement Card (ACTIVE, new panLast4, expiry = now+5y,
 copied controls/limits, replacesCardId = old.id, same accountId). Debit:
 activeDebitForAccountId moves from old to new. Credit: same CREDIT_CARD ledger account.
```
- Controls (toggles and limits) can be changed only when the card is ACTIVE
  or LOCKED.
- Change PIN works only when the card is ACTIVE.
- Simulate purchase: if the card is LOCKED or BLOCKED, the attempt is recorded
  as DECLINED.
- If the linked bank account is closed (Module 02 `CLOSED`), the debit card is
  blocked by the system with reason DAMAGED, and no replacement is issued.
  (Module 02 has no account-closing flow yet, so this is a guard only.)

### 3.2 Application
```
SUBMITTED ──start-review──▶ UNDER_REVIEW ──approve──▶ APPROVED ──(same tx, loans)──▶ DISBURSED
    │                            │
    ├──approve/decline───────────┴──decline──▶ DECLINED
    (deciding from SUBMITTED also stamps reviewStartedAt = decidedAt)
Cards end at APPROVED (card issued in the same tx; cardId set).
PRE_APPROVED channel: created directly as DISBURSED in the confirm tx, with
  submittedAt = decidedAt = disbursedAt = now, reviewStartedAt = null,
  decidedByAdminId = null, recommendation APPROVE, reasons ["PRE_APPROVED"].
  Its customer timeline is Approved → Disbursed (no Submitted / Under review rows).
```

### 3.3 Loan and instalment
```
Loan:        ACTIVE ──last instalment PAID──▶ CLOSED(REPAID)
             ACTIVE ──foreclosure confirmed──▶ CLOSED(FORECLOSED)
Instalment:  SCHEDULED ──collected on/after dueDate──▶ PAID
             SCHEDULED ──collection failed──▶ OVERDUE ──collected on retry──▶ PAID
             SCHEDULED|OVERDUE ──foreclosure──▶ CANCELLED
             (the interest of every CANCELLED instalment with dueDate ≤ today is
              settled inside the foreclosure amount, §7)
```
`overdue` on the loan API is derived: true if any instalment is OVERDUE.

### 3.4 Deposit and RD instalment
```
Deposit:      ACTIVE ──maturityDate reached (job)──▶ MATURED            (DEPOSIT ledger account → CLOSED)
              ACTIVE ──premature withdrawal confirmed, today < maturityDate,
                       not TAX_SAVER──▶ CLOSED_PREMATURE                  (DEPOSIT ledger account → CLOSED)
RdInstalment: SCHEDULED ──paid──▶ PAID ; SCHEDULED ──failed──▶ OVERDUE ──paid──▶ PAID
              SCHEDULED|OVERDUE ──deposit matures/closes──▶ FORFEITED
```
Once a DEPOSIT ledger account is CLOSED, `LedgerService` rejects any further
posting to it (`ACCOUNT_CLOSED`). That is a second guard behind the status
re-check.

### 3.5 ProductAction
```
AWAITING_OTP ──correct OTP + re-validation ok + post ok──▶ DONE (resultJson stored)
AWAITING_OTP ──3rd wrong OTP──▶ FAILED(OTP_FAILED)
AWAITING_OTP ──correct OTP but re-validation or post fails──▶ FAILED(<rule code>)
DONE | FAILED ──any further confirm──▶ unchanged; stored result returned (§4.3)
```

## 4. Ledger, locking and concurrency

### 4.1 GL accounts and posting patterns

New system accounts are seeded by `BankingBootstrapService` (codes added to
`SYSTEM`):
- `LOAN_FUNDING` 000000000006
- `LOAN_INTEREST_INCOME` 000000000007
- `CARD_SETTLEMENT` 000000000008

Existing system accounts reused: `FEE_INCOME`, `INTEREST_EXPENSE`.

Every movement goes through one `LedgerService.post` call, in one journal entry.
Postings in each entry sum to 0. In the table, `+` means credit and `−` means
debit.

| Movement | JournalType | Postings | Customer narration |
|---|---|---|---|
| Debit card purchase | CARD_PURCHASE | linked acct −A; CARD_SETTLEMENT +A | `Card ••4417 · <merchant>` |
| Credit card purchase | CARD_PURCHASE | CREDIT_CARD acct −A; CARD_SETTLEMENT +A | `<merchant>` (card statement) |
| Credit card joining fee | FEE | CREDIT_CARD acct −₹2,500; FEE_INCOME +₹2,500 | `Joining fee · Signature Credit Card` |
| Pay card bill | CARD_BILL | from acct −A; CREDIT_CARD acct +A | `Card bill · ••5521` / `Payment received — thank you` |
| Loan disbursal + fee | LOAN_DISBURSAL | LOAN_FUNDING −P; repayment acct +P; repayment acct −F; FEE_INCOME +F (F omitted when 0) | `Personal Loan disbursed · LN…` and `Processing fee · LN…` |
| EMI | LOAN_REPAYMENT | repayment acct −EMI; LOAN_FUNDING +principal; LOAN_INTEREST_INCOME +interest | `Personal Loan EMI 3/36 · LN…` |
| Foreclosure | LOAN_REPAYMENT | from acct −T; LOAN_FUNDING +principal; LOAN_INTEREST_INCOME +interest | `Loan foreclosure · LN…` |
| FD open / RD instalment | DEPOSIT_FUNDING | linked acct −A; DEPOSIT acct +A | `Fixed deposit 0042… opened` / `RD instalment 4/36 · 0081…` |
| Interest capitalised (cumulative, RD) | DEPOSIT_INTEREST | INTEREST_EXPENSE −I; DEPOSIT acct +I — valueDate = istStart(q+1) | `Interest · Q3` |
| Interest payout (quarterly) | DEPOSIT_INTEREST | INTEREST_EXPENSE −I; linked acct +I — valueDate = istStart(q+1) | `FD interest · 0042… · Q3` (matches design "FD 0042187733 · Q3") |
| Maturity | DEPOSIT_MATURITY | (final interest as above, in same entry) DEPOSIT acct −B; linked acct +B | `FD 0042… matured` |
| Premature withdrawal | DEPOSIT_PREMATURE | adjustment: INTEREST_EXPENSE ∓X; DEPOSIT acct ±X; then DEPOSIT acct −B; linked acct +B | `FD 0042… closed early` |

Rules:
- **Funds check.** Customer debits are checked against available balance
  (balance + overdraft − hold) by `LedgerService`, on each account's **net**
  movement within the entry, as in Module 02. That check covers:
  - card purchases (for credit cards, the overdraft field is the credit limit)
  - card bill payments
  - EMI and foreclosure debits
  - deposit funding
  - the loan disbursal fee: the repayment account's net in that entry is
    `P − F > 0`, so no flag or exemption is needed. There is no
    `allowCustomerNegative` option.
- **No card overpayment, as a ledger invariant.**
  - `AccountState` gains `type: AccountType`.
  - `applyLines` rejects an entry whose resulting balance on any
    `CREDIT_CARD` account is `> 0`, with `CARD_OVERPAYMENT`.
  - Because `LedgerService` locks every touched account `FOR UPDATE` before
    it reads state, this holds under concurrency. Two bill payments that each
    fit the outstanding amount, but don't fit together, can't both post. The
    card-bill service's `amount ≤ outstanding` check is only a friendly early
    error.
- **No negative deposit.** A DEPOSIT account has overdraft 0, so the funds
  check already prevents a negative balance. The premature-withdrawal
  arithmetic also clamps the adjustment, so the deposit can always pay out
  ≥ 0.
- **Same transaction.** `Loan.outstandingPrincipalPaise`,
  `Deposit.paidInPaise`, `interestCreditedPaise`, `interestPaidOutPaise`,
  `accruedMilliPaise` and `lastAccruedOn` are updated inside the same Prisma
  transaction as the post. `LedgerService.post` accepts an outer `tx` for
  this.
- **Closing a deposit.** The DEPOSIT ledger `Account.status` is set to CLOSED
  in the same transaction as the maturity or premature payout that brings it
  to 0.

### 4.2 Locking rules (apply to every mutation in this module)

- **Global lock order.** Every transaction takes locks in this order, and
  skips the ones it doesn't need:
  1. the per-customer advisory lock
  2. the `product_actions` row
  3. the `applications` row
  4. the `cards` / `loans` / `deposits` row
  5. instalment rows (`loan_instalments` / `rd_instalments`), by seq
  6. accounts, by id (taken inside `LedgerService.post`)

  Nothing ever locks an account and then an entity.
- **Entity lock.** Every loan, deposit and card mutation starts with
  `SELECT … FROM <entity> WHERE id = $1 FOR UPDATE`. It then **re-reads and
  re-checks** the entity's status, and the instalment's status and
  `lastAttemptOn`, and posts in the **same** transaction. This applies to:
  - EMI collection, foreclosure confirm, RD collection, accrual and
    capitalisation, maturity, premature-withdrawal confirm
  - card lock/unlock/controls/block, PIN confirm, simulate purchase
- **Per-customer advisory lock.**
  `SELECT pg_advisory_xact_lock(hashtext('m03:' || customerId))` serialises
  the "one at a time" rules, each of which is a check-then-insert:
  - one open application per product, plus the 30-day reapply rule
    (application submit)
  - one active credit card (card application submit and card approval)
  - the Tax Saver ₹1,50,000-per-FY cap (DEPOSIT_OPEN confirm)
  - one active pre-approved loan (LOAN_PREAPPROVED confirm)

  The `m03:` prefix keeps it separate from Module 02's account-opening lock.
- **Rejected work leaves no partial state.** A business-rule failure inside a
  transaction rolls the transaction back. Any record of the failure (a
  `FAILED` ProductAction, a `DECLINED` CardTransaction, a `FAILED`
  LoanRepayment or RD attempt) is written **after** the rollback, in its own
  short write, guarded so it can only move from the expected prior state
  (for example `UPDATE … WHERE status = 'AWAITING_OTP'`) or keyed on a unique
  constraint, so it is idempotent.

### 4.3 ProductAction confirm (`POST /product-actions/:id/confirm`)

1. Load the action where `id` and `customerId` match. If none, 404.
2. If `status` is DONE or FAILED, return the stored `resultJson` /
   `failureCode` response unchanged. There is no OTP check and no work.
3. `CARD_PIN_CHANGE` only: validate `newPin`/`confirmPin` (`PIN_INVALID`,
   `PIN_MISMATCH`) **before** the OTP is checked. A PIN typo then doesn't
   consume the code or use up an attempt.
4. Open a transaction:
   1. Take the advisory lock if the kind needs it (§4.2).
   2. `SELECT status FROM product_actions WHERE id = $1 FOR UPDATE`.
   3. If the status is no longer AWAITING_OTP (a concurrent confirm finished
      first), commit and return the stored result, as in step 2.
   4. `otp.verify(actionId, otp)`. Attempts are recorded in their own write,
      so they persist even if this transaction rolls back.
      - Wrong code, not exhausted: throw `OTP_INVALID` with `attemptsLeft`.
      - Expired: throw `OTP_EXPIRED`.
      - 3rd wrong code: set FAILED(`OTP_FAILED`) and commit.
   5. Lock the target entity (§4.2) and **re-validate** every rule for the
      kind against the state now (balances, status, eligibility, caps,
      `today < maturityDate`, …).
   6. Post through `LedgerService` in this transaction.
   7. Set the action to DONE, with `resultJson` and `completedAt`, then commit.
5. If step 4.5 or 4.6 throws a `BankingRuleError`, the transaction rolls back.
   The action is then set to FAILED(<code>) with
   `UPDATE … WHERE status = 'AWAITING_OTP'`, and that FAILED response is
   returned.

Result: two concurrent confirms with the correct OTP execute once. The second
waits on the row lock, sees DONE, and returns the identical stored result.

`POST /product-actions/:id/resend-otp` checks that the action is AWAITING_OTP
(else 422 `INVALID_STATE`) and is subject to Module 02's resend cap
(422 `OTP_RESEND_LIMIT`).

## 5. API contract

`Money` = integer paise. All customer routes are behind `ActivatedGuard`.
Every customer route can also return 404 for an unknown or not-owned id.

### 5.1 Shared
```
ProductActionCreated = { actionId, status: "AWAITING_OTP", otpExpiresAt, devOtp }
POST /product-actions/:id/confirm { otp, newPin?, confirmPin? }  (no Idempotency-Key needed: the ProductAction row is the replay record, §4.3; a header sent anyway is ignored)
     → { actionId, kind, status: "DONE"|"FAILED", failureCode|null, result: <kind-specific, below>|null }
     (DONE/FAILED actions return their stored response — §4.3)
     422: OTP_INVALID {attemptsLeft} | OTP_EXPIRED | PIN_INVALID | PIN_MISMATCH
POST /product-actions/:id/resend-otp → { otpExpiresAt, devOtp }
     422: INVALID_STATE | OTP_RESEND_LIMIT
GET  /products/summary          // dashboard widgets + Module 03 "Coming up" items
→ { cards: { debitCount, creditCount },
    creditCard: { cardId, panLast4, holderName, expiry: "08/30", toPayPaise, payByDate|null, overdue } | null,
    loans: { loanId, productName, rateBps, principalPaise, outstandingPrincipalPaise, paidPercent,
             nextEmiPaise|null, nextEmiDate|null, overdue }[],
    deposits: { fixedCount, recurringCount, principalInvestedPaise, interestEarnedPaise,
                maturityValuePaise, averageRateBps, nextMaturityDate|null },
    comingUp: ComingUpItem[] }
ComingUpItem = { kind: "SCHEDULED"|"EMI"|"CARD_BILL"|"RD_INSTALMENT", title, amountPaise, date, autoPay: boolean,
               cardId: string|null, loanId: string|null, depositId: string|null }   // deep-link target; null for SCHEDULED
     // window: date in [today, today + 30 days] (IST), sorted by date.
     // autoPay: SCHEDULED/EMI/RD_INSTALMENT true (taken automatically); CARD_BILL false (customer must pay).
     // CARD_BILL appears only while toPayPaise > 0; date = dueDate; amount = toPayPaise.
     //   A past-due bill with toPayPaise > 0 stays visible, dated the window start (today), autoPay false,
     //   like overdue EMI / RD items — it never disappears while money is still owed.
     // Overdue EMI/RD instalments appear with date = today (they are retried daily).
     // date format: Module 03 items (EMI/CARD_BILL/RD_INSTALMENT) are IST dates "YYYY-MM-DD";
     //   SCHEDULED items keep Module 02's ISO timestamp (nextRunAt, 09:00 IST). Both parse with
     //   new Date(); the window and sort use the IST calendar date of either form.
     // Providers: comingUp(customerId, from, to) with from/to = IST dates "YYYY-MM-DD", inclusive.
GET  /products/sandbox-score → { score, label: "Sandbox score", note }
```
Module 02's `GET /banking/overview` merges the same `ComingUpItem`s through the
`COMING_UP_PROVIDERS` registry (§9.2 item 9). `/products/summary.comingUp`
returns only the Module 03 items.

### 5.2 Cards
```
CardSummary = { id, kind: "DEBIT"|"CREDIT", product, productName, status: "ACTIVE"|"LOCKED"|"BLOCKED",
                panLast4, holderName, expiry: "MM/YY", network: "SANDBOX",
                linkedAccount: { id, type, accountNumberMasked } | null,          // DEBIT
                credit: { limitPaise, availablePaise, outstandingPaise, toPayPaise,
                          minimumDuePaise|null, dueDate|null, overdue } | null }   // CREDIT
CardDetail  = CardSummary & { issuedAt, pinSetAt|null, replacesCardId|null, replacesCardLast4|null,
                controls: CardControls, usageToday: { atmPaise, posPaise, onlinePaise, contactlessPaise } }
                // usageToday is per account (carried across block/replace) — §7
CardControls = { onlineEnabled, internationalEnabled, contactlessEnabled,
                 limits: { atmPaise, posPaise, onlinePaise, contactlessPaise },
                 maxLimits: { atmPaise, posPaise, onlinePaise, contactlessPaise },
                 contactlessPerTxnCapPaise: 500000 }

// static routes first
GET   /cards/products → { code, name, kind, joiningFeePaise, interestText: "3.5% p.m.", available: boolean,
                          unavailableReason|null }[]   // Signature (available), Infinite Metal (invite only)
GET   /cards/demo-merchants → { name, channel, international }[]
      (seeded: Sandbox Grocers/POS, Demo Electronics/ONLINE, Test Café/CONTACTLESS,
       Sample Fuel Station/POS, Overseas Web Store/ONLINE+intl, NEXUS ATM/ATM)
POST  /cards/applications  (§5.3)
GET   /cards?includeBlocked=false            → CardSummary[]   (self-heals missing debit cards)
// :id routes
GET   /cards/:id                             → CardDetail
GET   /cards/:id/transactions?page&pageSize  → { items: { id, date, merchant, channel, international,
                                                  amountPaise, status, declineCode|null, declineText|null }[], total }
      // card authorisations only (approved + declined) of this card
GET   /cards/:id/activity?page&pageSize      → { items: CardActivityItem[], total }
      CardActivityItem = { id, date, kind: "PURCHASE"|"DECLINED"|"FEE"|"PAYMENT"|"OTHER",
                           description, amountPaise (signed, − = spend), reference|null, status: "APPROVED"|"DECLINED"|"POSTED" }
      // merges, newest first by (date, createdAt, id):
      //  - CardTransactions of every card sharing this card's accountId (so history survives replacement)
      //  - CREDIT only: ledger postings on the CREDIT_CARD account whose journal type is not CARD_PURCHASE
      //    (joining FEE, CARD_BILL payments) — purchases come from CardTransaction, never twice
      //  - DEBIT: card transactions only (the linked account's other activity belongs to Module 02)
POST  /cards/:id/lock                        → CardDetail      422 INVALID_STATE
POST  /cards/:id/unlock                      → CardDetail      422 INVALID_STATE
PATCH /cards/:id/controls  { onlineEnabled?, internationalEnabled?, contactlessEnabled?,
                             limits?: { atmPaise?, posPaise?, onlinePaise?, contactlessPaise? } } → CardDetail
      422: LIMIT_OUT_OF_RANGE | LIMIT_STEP (multiples of 100000 paise) | ATM_NOT_SUPPORTED (credit atm ≠ 0) | INVALID_STATE
POST  /cards/:id/block { reason: "LOST"|"STOLEN"|"DAMAGED" }  [Idempotency-Key]
      → { blockedCardId, replacement: CardDetail }       422 INVALID_STATE
POST  /cards/:id/pin/request [Idempotency-Key] → ProductActionCreated     (kind CARD_PIN_CHANGE; 422 INVALID_STATE unless ACTIVE)
      confirm with { otp, newPin, confirmPin } → result: { pinSetAt }
      PIN rule: /^\d{4}$/, not all same digit, not 0123..6789/9876..3210 ascending/descending run
POST  /cards/:id/simulate-purchase [Idempotency-Key]
      { merchant (2-40), amountPaise (100 .. 100000000), channel: "ATM"|"POS"|"ONLINE"|"CONTACTLESS",
        international: boolean }
      → 200 { transactionId, status: "APPROVED"|"DECLINED", declineCode|null, declineText|null,
              amountPaise, reference|null, availableAfterPaise|null }
      Check order (the ONE order — same as ADR-0020 §3); first failing check wins:
        1 CARD_BLOCKED  2 CARD_LOCKED  3 ATM_NOT_SUPPORTED (credit card, ATM)
        4 CHANNEL_DISABLED (online/contactless toggle off, or that channel's limit = 0)
        5 INTERNATIONAL_DISABLED  6 CONTACTLESS_TXN_CAP (> ₹5,000)
        7 DAILY_LIMIT_EXCEEDED  8 INSUFFICIENT_FUNDS (debit) | CREDIT_LIMIT_EXCEEDED (credit)
      Checks 7–8 run inside the transaction after the card row lock (§7).
GET   /cards/:id/statements → { id, periodStart, periodEnd, statementDate, dueDate,
                                statementBalancePaise, minimumDuePaise, paidSincePaise, status: "PAID"|"PARTIAL"|"UNPAID"|"OVERDUE" }[]
GET   /cards/:id/statements/:statementId.pdf → file (period postings + totals; boundaries per §6 job 6)
```

Card bill uses Module 02 payments, extended (full change list in §9.3):
```
POST /banking/payments/quote  { kind: "CARD_BILL", fromAccountId, cardId, amountPaise }
     → as Module 02 { mode: "INTERNAL", amountPaise, feePaise: 0, totalPaise, payeeName, warnings: [] }
POST /banking/payments [Idempotency-Key] { kind: "CARD_BILL", fromAccountId, cardId, amountPaise }
     → { paymentId, status: "AWAITING_OTP", otpExpiresAt, devOtp }
     confirm / receipt exactly as Module 02 (mode "INTERNAL", payeeName "Signature Credit Card ••5521")
     404: card or from-account unknown / not owned
     422: CARD_OVERPAYMENT | INSUFFICIENT_FUNDS | ACCOUNT_NOT_ELIGIBLE (from is not a bank account)
          | CARD_NOT_CREDIT (own debit card) | INVALID_AMOUNT
     Not counted in the daily limit (ADR-0020 §6).
```

### 5.3 Applications (customer)
```
ApplicationSummary = { id, reference, type: "LOAN"|"CREDIT_CARD", channel, productCode, productName,
                       amountPaise|null, tenureMonths|null, rateBps|null, emiPaise|null,
                       status: "SUBMITTED"|"UNDER_REVIEW"|"APPROVED"|"DECLINED"|"DISBURSED",
                       submittedAt, timeline: { status, at }[], customerMessage|null,
                       loanId|null, cardId|null, approvedLimitPaise|null }
     // timeline: STANDARD → Submitted, Under review, Approved|Declined, (Disbursed);
     //           PRE_APPROVED → Approved, Disbursed.
GET  /applications                → ApplicationSummary[]   (newest first)
GET  /applications/:id            → ApplicationSummary
POST /cards/applications [Idempotency-Key]
     { productCode: "CC_SIGNATURE", employmentType, monthlyIncomePaise (≥ 100000), consent: true }
     → ApplicationSummary (SUBMITTED)
     422: CARD_EXISTS | APPLICATION_OPEN | REAPPLY_TOO_SOON | PRODUCT_UNAVAILABLE | CONSENT_REQUIRED
POST /loans/applications [Idempotency-Key]
     { productCode: "PL"|"HL"|"VL"|"ED", amountPaise, tenureMonths, purpose, employmentType,
       monthlyIncomePaise (≥ 100000, i.e. ₹1,000 — same floor as the card application), disbursalAccountId, consent: true }
     → ApplicationSummary (SUBMITTED, rateBps/emiPaise/processingFeePaise fixed)
     422: AMOUNT_OUT_OF_RANGE | TENURE_OUT_OF_RANGE | APPLICATION_OPEN | REAPPLY_TOO_SOON |
          ACCOUNT_NOT_ELIGIBLE | CONSENT_REQUIRED
```
`customerMessage` is set only when the application is DECLINED. It carries the
standard text from ADR-0021 §7. The recommendation, score inputs and admin note
are never in customer responses. Both submit routes take the per-customer
advisory lock (§4.2).

### 5.4 Loans
```
LoanProduct = { code, name, tagline, rateFromBps, maxAmountPaise, minAmountPaise, minTenureMonths,
                maxTenureMonths, processingFee: { kind: "PERCENT"|"FLAT"|"NIL", bps|null, amountPaise|null },
                feeText: "Up to 1%"|"0.35%"|"₹4,999"|"Nil", tenureText: "12–72 months"|"Up to 30 years"|... }
GET /loans/products → LoanProduct[]   (exact design texts: §8)
GET /loans/pre-approved → { eligible: boolean, ineligibleReason: "SCORE_TOO_LOW"|"ACTIVE_PREAPPROVED_LOAN"|null, maxAmountPaise|null, minAmountPaise: 5000000, rateBps|null,
                            minTenureMonths: 12, maxTenureMonths: 72, feeBps: 100 }
GET /loans/emi?amountPaise&tenureMonths&rateBps
    → { emiPaise, totalInterestPaise, totalPayablePaise, schedulePreview: EmiRow[] (first 12) }
      EmiRow = { seq, emiPaise, principalPaise, interestPaise, closingPrincipalPaise }
GET /loans/eligibility?productCode&monthlyIncomePaise&tenureMonths
    → { sandboxScore, offeredRateBps, existingEmiPaise, maxEmiPaise, maxEligibleAmountPaise,
        productMaxAmountPaise }
POST /loans/pre-approved [Idempotency-Key] { amountPaise, tenureMonths, disbursalAccountId }
    → ProductActionCreated (kind LOAN_PREAPPROVED)
    confirm result: { applicationId, reference, loanId, creditedPaise (P − fee), feePaise }
    422: NOT_ELIGIBLE | AMOUNT_OUT_OF_RANGE (outside ₹50,000 .. offer) | TENURE_OUT_OF_RANGE | ACCOUNT_NOT_ELIGIBLE
    (all re-validated at confirm, under the advisory lock)

LoanSummary = { id, loanNumber, productCode, productName, rateBps, principalPaise, outstandingPrincipalPaise,
                paidPercent (int, principal repaid / principal), emiPaise, nextEmiDate|null,
                instalmentsPaid, tenureMonths, status: "ACTIVE"|"CLOSED", overdue, disbursedOn }
GET /loans → LoanSummary[]
GET /loans/:id → LoanSummary & { repaymentAccount: { id, accountNumberMasked }, applicationReference,
                 processingFeePaise, closeReason|null, closedOn|null, totalInterestPaise }
GET /loans/:id/schedule → { rows: { seq, dueDate, emiPaise, principalPaise, interestPaise,
                            closingPrincipalPaise, status }[] }
GET /loans/:id/repayments?page&pageSize → { items: { id, kind, attemptedOn, amountPaise, principalPaise,
                            interestPaise, status, failureCode|null, reference|null }[], total }
GET /loans/:id/foreclosure-quote → { asOf, outstandingPrincipalPaise, dueUnpaidInterestPaise,
                            brokenPeriodDays, brokenPeriodInterestPaise, totalPaise, feePaise: 0 }
    422: INVALID_STATE (loan CLOSED)
POST /loans/:id/foreclose [Idempotency-Key] { fromAccountId } → ProductActionCreated (LOAN_FORECLOSE)
    confirm locks the loan, re-computes the quote on the confirm date (§7), posts that amount;
    result: { loanId, paidPaise, reference }
    422: INVALID_STATE | INSUFFICIENT_FUNDS | ACCOUNT_NOT_ELIGIBLE
```

### 5.5 Deposits
```
DepositProductInfo = { code, name, payoutOptions, minAmountPaise, maxAmountPaise|null, tenureText, rateText,
                       prematureAllowed, available, unavailableReason|null }
GET /deposits/products → DepositProductInfo[]   // REGULAR_FD, TAX_SAVER_FD, RECURRING, SWEEP_FD(available=false)
GET /deposits/rates → { product, fromDays|fromMonths, toDays|toMonths, rateBps }[]
GET /deposits/quote?product&payout&amountPaise (FD) | instalmentPaise (RD)&tenureMonths&tenureDays (FD)
    → { rateBps, openedOn, maturityDate, projectedMaturityPaise, projectedInterestPaise,
        quarterlyPayoutEstimatePaise|null, taxSaverRemainingThisFyPaise|null }
    // QUARTERLY payout: projectedMaturityPaise = principal; projectedInterestPaise = Σ projected payouts
    422: AMOUNT_TOO_LOW | TENURE_OUT_OF_RANGE | PAYOUT_NOT_ALLOWED | TAX_SAVER_FY_CAP | INSTALMENT_STEP

DepositSummary = { id, depositNumber, product, productName, payout, rateBps, principalPaise, paidInPaise,
                   instalmentPaise|null, progress: { done, total, unit: "months"|"days"|"instalments" },
                   openedOn, maturityDate, projectedMaturityPaise, status }
GET /deposits → { summary: { fixedCount, recurringCount, principalInvestedPaise, maturityValuePaise,
                  averageRateBps (principal-weighted), nextMaturityDate|null, interestEarnedPaise },
                  items: DepositSummary[] }
GET /deposits/:id → DepositSummary & { linkedAccount: { id, accountNumberMasked }, accruedInterestPaise,
                  interestCreditedPaise, interestPaidOutPaise, prematureAllowed, lockedUntil|null,
                  closedOn|null, closingPayoutPaise|null,
                  instalments: { seq, dueDate, amountPaise, status }[] | null,
                  transactions: ActivityItem[] }   // postings on its DEPOSIT account + payouts to linked
POST /deposits [Idempotency-Key]
    { product: "REGULAR_FD"|"TAX_SAVER_FD"|"RECURRING", payout?, amountPaise (FD) | instalmentPaise (RD),
      tenureMonths, tenureDays? (FD only), fundingAccountId }
    → ProductActionCreated (DEPOSIT_OPEN). confirm result: DepositSummary
    422: as quote + INSUFFICIENT_FUNDS | ACCOUNT_NOT_ELIGIBLE
    (Tax Saver cap re-checked at confirm under the advisory lock)
GET  /deposits/:id/premature-quote → { asOf, daysHeld, appliedRateBps, recomputedInterestPaise,
                  interestAlreadyCreditedPaise, interestAlreadyPaidOutPaise, payoutPaise }
     422: PREMATURE_NOT_ALLOWED (Tax Saver) | INVALID_STATE (not ACTIVE, or today ≥ maturityDate)
POST /deposits/:id/premature-withdrawal [Idempotency-Key] {} → ProductActionCreated (DEPOSIT_PREMATURE)
     422: PREMATURE_NOT_ALLOWED | INVALID_STATE
     confirm re-checks ACTIVE and today < maturityDate under the deposit lock;
     result: { depositId, payoutPaise, creditedToAccountMasked }
```
Deposit funding is never counted toward the daily payment limit.

Deposit rules pinned down during implementation (revision c, 2026-11-18):
- **RD instalment above ₹1,00,000** → 422 `AMOUNT_TOO_HIGH`. This code is
  added to the quote/POST 422 list. Check order: `AMOUNT_TOO_LOW`, then
  `INSTALMENT_STEP`, then `AMOUNT_TOO_HIGH`, then `TENURE_OUT_OF_RANGE`, then
  `PAYOUT_NOT_ALLOWED`, then `TAX_SAVER_FY_CAP`.
- **Regular FD tenure.** maturityDate = openedOn + tenureMonths (clamped to
  the month end) + tenureDays. Valid when it is ≥ 7 days away and ≤ openedOn
  + 120 months. The slab uses the total days, with year boundaries at
  365 / 730 / 1095 days. Quarterly payout needs maturityDate ≥ openedOn +
  6 months.
- **Tax Saver** needs tenureMonths = 60 and tenureDays = 0 (absent).
- **`quarterlyPayoutEstimatePaise`** is the projected payout for the first
  full calendar quarter. If there is no full quarter, it is the first payout.
- **`GET /deposits` summary** (and `/products/summary.deposits`) counts
  ACTIVE deposits only. `principalInvestedPaise` = Σ paidInPaise.
  `averageRateBps` is weighted by paidInPaise and rounded half-up.
  `interestEarnedPaise` = Σ (credited + paid out) over ACTIVE deposits.
  `items` lists every deposit, newest first.
- **`closingPayoutPaise`** = the amount moved out of the DEPOSIT account at
  maturity or closure. For a quarterly-payout deposit, the final interest is
  paid to the linked account in the same entry and is counted in
  `interestPaidOutPaise`, not in `closingPayoutPaise`.
- **`prematureAllowed`** on detail = not Tax Saver, status ACTIVE, and
  today < maturityDate. `lockedUntil` = maturityDate for Tax Saver, else null.
- **RD coming-up item:** title `RD instalment <seq>/<n> · <depositNumber>`.
  It covers SCHEDULED instalments due ≤ `to`, plus OVERDUE ones; anything due
  before `from` is shown dated `from` (today).
- **Premature withdrawal interest figures (N7).** The settlement adjustment
  is reflected in `interestCreditedPaise`: it becomes
  `max(0, interestCredited + adjustment)`, so after a recovery
  `interestCredited + interestPaidOut` equals the recomputed interest (unless the
  recovery was clamped by the balance). `interestPaidOutPaise` is never changed.
- **Premature recomputation events** = the DEPOSIT account's
  `DEPOSIT_FUNDING` postings, each on the IST date of its valueDate.
  Unposted `accruedMilliPaise` is discarded at closure.

### 5.6 Admin application review (RBAC per ADR-0026)
```
Permission: type LOAN → "loans.approve"; type CREDIT_CARD → "cards.approve".
Every route: AdminRoleGuard + @RequirePermission("loans.approve", "cards.approve") (any-of),
then per-type scoping:
  - list/counts include only permitted types
  - ?type=<not permitted> → 403 PERMISSION_DENIED
  - ?type=<not a known type> → 400 (validation; it is not a permission question)
  - :id of a not-permitted type → 404 (same as unknown)

GET  /admin/me → { id, name, role: { code, name }, permissions: string[] }      (any seeded admin)
AdminApplication = ApplicationSummary & { customer: { id, name, customerNumber },
     employmentType|null, monthlyIncomePaise|null, sandboxScore, ageYears, existingEmiPaise, foirBps|null,
     recommendation, recommendationReasons: string[], recommendedLimitPaise|null,
     decidedBy: { id, name, role }|null, decisionNote|null, overridden|null, disbursalAccountMasked|null }
GET  /admin/applications?type&status&recommendation&page&pageSize (default status=SUBMITTED,UNDER_REVIEW;
     oldest first) → { items: AdminApplication[], total, counts: { submitted, underReview, approvedToday, declinedToday } }
GET  /admin/applications/:id → AdminApplication
POST /admin/applications/:id/start-review → AdminApplication     422 INVALID_STATE
POST /admin/applications/:id/approve { note (3-500), creditLimitPaise? } [Idempotency-Key]
     → AdminApplication (cards: APPROVED + card issued + joining fee; loans: DISBURSED)
     422: INVALID_STATE | NOTE_REQUIRED | LIMIT_OUT_OF_RANGE | LIMIT_STEP | DISBURSAL_ACCOUNT_UNAVAILABLE | CARD_EXISTS
POST /admin/applications/:id/decline { note (3-500) } [Idempotency-Key] → AdminApplication
     422: INVALID_STATE | NOTE_REQUIRED
```
- **Locking.** Decisions run in one transaction: the per-customer advisory
  lock (card approvals, for `CARD_EXISTS`), then the application row
  (`SELECT … FOR UPDATE`). If two reviewers act at once, the second gets
  `INVALID_STATE`.
- **Idempotency** is scoped to `admin:<AdminUser.id>`. The same admin
  retrying with the same key gets the stored response. A different admin, or
  a new key, gets `INVALID_STATE` once the application is decided.
- **Card limit:** ₹30,000–₹10,00,000 in steps of ₹10,000 (ADR-0021 §3).
- **Audit:** every admin route writes `actorId = AdminUser.id`, with
  `metadata.adminId` and `metadata.role` (§10).

### 5.7 Sandbox (existing)
`POST /sandbox/clock/advance` and `POST /sandbox/run-jobs` already exist. They
now need `sandbox.control` (ADR-0026, held by every seeded admin). The new jobs
run in the same loop, so fast-forwarding drives EMIs, statements, interest and
maturity.

## 6. Scheduler jobs (SandboxClock)

`SchedulerService.runOnce()` runs the following jobs in this order. Jobs 2, 3
and 6–9 are Module 03 jobs, registered through the `SCHEDULED_JOBS` registry
(§9.2 item 10).

1. `payments.settleProcessing()` (Module 02)
2. **`loans.collectDue()`**
3. **`deposits.collectRdInstalments()`**
4. `schedules.runDue()` (Module 02). It runs after the automatic EMI and RD
   debits, so a same-day scheduled transfer can't take the money an EMI or
   RD instalment needed.
5. `interest.run()` (Module 02, UTC days, unchanged)
6. **`cards.generateStatements()`**
7. **`cards.flagOverdue()`**
8. **`deposits.accrue()`**
9. **`deposits.matureDue()`**

`runOnce` behaviour (Module 02 change, §9.2 item 10):
- Each job runs in its own `try/catch`, so one failing job never stops the
  later jobs.
- Inside each job, failures are caught per entity: logged, then the next
  entity is processed.
- If `runOnce` is called while a run is in progress, it **queues exactly one
  more run** to start when the current one finishes, and returns a promise
  that resolves when that queued run completes. More calls during that time
  join the same queued run.
- Every job is safe to re-run on the same date.

Job details:

- **2. `loans.collectDue()`**
  - Selects instalments with status SCHEDULED and dueDate ≤ today, or status
    OVERDUE, where `lastAttemptOn` is null or < today. Ordered by loanId, then
    seq.
  - Per loan, oldest first. For each instalment, in its own transaction:
    1. lock the loan, then the instalment (§4.2)
    2. re-check: loan ACTIVE; instalment SCHEDULED or OVERDUE; `lastAttemptOn`
       null or < today. If any check fails, skip.
    3. set lastAttemptOn = today
    4. post the EMI
  - **Success:**
    - instalment PAID; LoanRepayment SUCCESS; outstanding −= principal
    - notify `EMI_PAID`
    - if it was the last instalment, the loan becomes CLOSED (REPAID) and
      `LOAN_CLOSED` is sent
  - **Insufficient funds:**
    - rollback, then a separate write: LoanRepayment FAILED (unique on
      `[instalmentId, attemptedOn]`), instalment OVERDUE and
      `lastAttemptOn = today`
    - notify `EMI_FAILED` ("We'll try again tomorrow. No penalty is charged
      in the sandbox.")
    - skip the loan's later instalments for today
  - **Clock jumps:** when the clock advances several days in one go, each run
    makes one attempt per instalment per run date. Missed calendar days are
    not replayed (documented approximation).
- **3. `deposits.collectRdInstalments()`** works like EMIs, for RdInstalment.
  - It locks the deposit, then the instalment, and re-checks deposit ACTIVE
    and the instalment's status.
  - Success: `DEPOSIT_FUNDING` with valueDate = now, paidInPaise += amount,
    notify `RD_INSTALMENT_PAID`.
  - Failure: OVERDUE, notify `RD_INSTALMENT_FAILED`.
- **6. `cards.generateStatements()`**
  - For each CREDIT_CARD account, and for each month M not yet stated with
    statementDate (1st of M+1) ≤ today, create a `CardStatement`.
  - **Boundaries (IST, half-open):**
    - the period covers postings with
      `istStart(1st of M) ≤ valueDate < istStart(1st of M+1)`
    - statementBalance = −Σ amountPaise of the account's postings with
      `valueDate < istStart(1st of M+1)`. This is a sum, so it doesn't depend
      on insertion order.
    - Wherever a "last posting" is shown (the PDF's opening and closing
      balance rows, activity lists), postings are ordered by
      `(valueDate, createdAt, id)`.
  - Skip the statement if its balance is 0.
  - Minimum due: ADR-0020 §4.
  - Notify `CARD_STATEMENT` and write the `CARD_STATEMENT_GENERATED` audit
    entry.
  - Idempotent through `@@unique([creditAccountId, periodStart])`.
- **7. `cards.flagOverdue()`**
  - Looks at statements where `dueDate < today`, payments since
    statementDate are below the minimum due, and `overdueNotifiedAt` is null.
  - `UPDATE card_statements SET overdueNotifiedAt = now WHERE id = $1 AND
    overdueNotifiedAt IS NULL`. Only if 1 row changed: notify `CARD_OVERDUE`
    and write the system audit entry `CARD_OVERDUE`. This sends the notice
    exactly once, even when runs overlap.
- **8. `deposits.accrue()`**: see "Deposit accrual" below.
- **9. `deposits.matureDue()`**
  - For each ACTIVE deposit with maturityDate ≤ today, in one transaction:
    1. lock the deposit and re-check ACTIVE
    2. accrual must already be complete through maturityDate − 1. Job 8 runs
       first; if it isn't complete, run the accrual for this deposit inside
       this transaction first.
    3. post the remaining floor(accrued/1000) as final interest (to the
       DEPOSIT account, or to the linked account for payout deposits) and
       move the DEPOSIT balance to the linked account, in one
       DEPOSIT_MATURITY entry
    4. forfeit unpaid RD instalments
    5. set status MATURED and closingPayoutPaise; set the DEPOSIT ledger
       account to CLOSED
  - Notify `DEPOSIT_MATURED`.

**Deposit accrual (job 8, and the shared projection).**
- **One pure function** shared by the job, the projection and the premature
  recomputation:
  `dayAccrualMilliPaise(balancePaise, rateBps) = floor(balancePaise × rateBps / 3650)`.
  That is balance × rate × 1000 milli-paise ÷ (10000 × 365), floored **per
  day**, with 365 days in every year.
- **`balance(d)`** for business date d is the sum of `amountPaise` over the
  DEPOSIT account's postings with `valueDate < istStart(d + 1)`. It is a sum,
  not a cached balance or the last `balanceAfterPaise`.
- **Posting valueDates on DEPOSIT accounts:**
  - funding and RD instalments: valueDate = now, at collection
  - capitalisation for quarter end q: valueDate = istStart(q + 1). So
    balance(q) excludes it and balance(q + 1) includes it; compounding starts
    the day after the quarter end.
  - quarterly payouts to the linked account use the same valueDate.
- **The job.** For each ACTIVE deposit, for each date d from
  (lastAccruedOn + 1, or openedOn) through min(today − 1, maturityDate − 1):
  - accrued += dayAccrualMilliPaise(balance(d), rateBps)
  - if d is a quarter end (31 Mar / 30 Jun / 30 Sep / 31 Dec): in **one
    transaction**:
    1. lock the deposit
    2. post floor(accrued/1000) paise (DEPOSIT account for CUMULATIVE and
       RECURRING; linked account for QUARTERLY payout) with valueDate
       istStart(d + 1)
    3. update interestCreditedPaise or interestPaidOutPaise
    4. set accruedMilliPaise = remainder and lastAccruedOn = d

    Then notify `DEPOSIT_INTEREST`.
  - After the last day, in one transaction: set accruedMilliPaise and
    lastAccruedOn = the last d.

  Because every post and its accrual cursor commit together, a crash or a
  re-run resumes from lastAccruedOn + 1 and never double-posts.
- **Why job order is not load-bearing (the precise rule):**
  - The job only accrues days d ≤ today − 1.
  - The only postings ever made to a DEPOSIT account with valueDate earlier
    than istStart(today) are this job's own capitalisations. It posts them in
    day order before it accrues any later day.
  - Every other posting (funding, RD instalments, maturity, premature payout)
    has valueDate = now, which is ≥ istStart(today).
  - So balance(d) for every d the job accrues is final when the job reads it.
  - The jobs are still ordered as above (collection before accrual, accrual
    before maturity) for readability.
- **Projection.**
  `projectDeposit(product, payout, amount|instalment, openedOn, maturityDate, rateBps)`
  replays the same per-day loop in memory: the same `dayAccrualMilliPaise`,
  the same quarter-end and valueDate rule, and the same final-interest rule
  at maturity.
  - For an RD it assumes instalment k is collected on its dueDate, so it
    counts in balance(dueDate_k) onwards.
  - It returns projectedMaturityPaise (QUARTERLY payout: = principal),
    projected interest and the payout estimates.
  - The quote, the open endpoint and the premature recomputation (with the
    penalised rate and the actual posting dates) all use it.
- **Exact equality between quote and actual** (paid at maturity = projected,
  to the paisa) is guaranteed and tested **only for FDs, and for RDs whose
  every instalment was collected on its dueDate**. An RD instalment collected
  late (after a failure, or after a clock jump that skipped the due date) has
  a later valueDate. It then earns less interest than projected, and the RD
  pays out the actual accrued amount. This is documented, not hidden
  (ADR-0024 §5).

## 7. Key algorithms

- **Sandbox score:** see ADR-0022. `sandboxScore(id)` is pure and exported.
- **Age:** whole years between the KYC date of birth and today (IST). If there
  is no DOB (it shouldn't happen for activated customers), age = 0, which
  makes the recommendation DECLINE.
- **EMI:**
  - r = rateBps / 120000, exactly.
  - emi = ceilToRupee(P·r·(1+r)^n / ((1+r)^n − 1)), computed exactly. With
    BigInt: `P × bps × A^n / (120000 × (A^n − 120000^n))`, where
    A = 120000 + bps, then ceiling to a multiple of 100 paise.
  - Rows (integer arithmetic): interest_k = roundHalfUp(open_k × rateBps /
    120000) paise; principal_k = emi − interest_k. Row n: principal_n =
    open_n, emi_n = open_n + interest_n.
  - Rows are stored at disbursal.
  - Due dates: seq k is due on (disbursedOn + k months), with the day set to
    emiDay = min(day(disbursedOn), 28).
  - **Reference fixture:** ₹6,00,000 at 10.49% for 36 months. Exact EMI
    ₹19,498.637… → **EMI ₹19,499**. Row 1: interest ₹5,245.00, principal
    ₹14,254.00, closing ₹5,85,746.00. **Last EMI (row 36) ₹19,483.71**
    (principal ₹19,314.87 + interest ₹168.84). **Total interest
    ₹1,01,948.71; total payable ₹7,01,948.71.**
- **Eligibility:**
  - maxEmi = max(0, 50% × income − existingEmi).
  - maxAmount: start from floorToRupee(maxEmi × ((1+r)^n − 1) / (r(1+r)^n)),
    capped at the product max. Then **step down ₹1 at a time until
    emi(maxAmount, n, rate) ≤ maxEmi**, using the same ceiling-rupee EMI
    function. The ceiling can push the EMI of the raw annuity amount over
    maxEmi.
  - If the result is below the product minimum, return 0.
  - Pre-approved offer: ADR-0023 §3.
- **Offered rate:** rateFrom + spread by score band (ADR-0023 §2). There is no
  separate cap. The highest PL rate is 10.49% + 2.00% = 12.49%, inside the
  admin design's "10.49–16%" range.
- **Foreclosure (ADR-0023 §8):**
  ```
  total = outstandingPrincipal
        + Σ interestPaise of every instalment with status ∈ {SCHEDULED, OVERDUE} and dueDate ≤ today
        + roundHalfUp(outstandingPrincipal × rateBps × days / (10000 × 365))
  days   = today − anchor
  anchor = latest dueDate ≤ today among ALL instalments (any status), else disbursedOn
  ```
  - Principal portions of those due-but-unpaid instalments are already in
    outstandingPrincipal.
  - A SCHEDULED instalment due today that the job hasn't collected yet counts
    as due-but-unpaid.
  - The posting splits into principal = outstandingPrincipal and interest =
    the rest.
  - On confirm, every SCHEDULED or OVERDUE instalment becomes CANCELLED, and
    the loan becomes CLOSED (FORECLOSED), in the same transaction, under the
    loan lock.
- **Card daily usage (carried across block/replace):** Σ APPROVED
  `CardTransaction.amountPaise` for (accountId = card.accountId, channel,
  businessDate = today).
  - A replacement card shares the predecessor's accountId, so blocking and
    replacing a card doesn't reset the day's usage.
  - For a debit card, accountId is the linked bank account. Only one
    non-blocked debit card can exist per account, so the sum covers exactly
    this card's lineage.
  - **Purchase transaction:**
    1. `SELECT … FROM cards WHERE id = $1 FOR UPDATE`
    2. re-read the status and controls
    3. checks 1–7 of §5.2 (the usage sum is read under the lock)
    4. post (the ledger's funds check is check 8)
    5. insert the APPROVED CardTransaction
    6. commit
  - On a decline (a check fails, or the ledger throws INSUFFICIENT_FUNDS),
    the transaction is rolled back. The DECLINED CardTransaction is then
    inserted in a separate write (idempotent on `[cardId, idempotencyKey]`),
    followed by the notification and the audit entry.
- **Card "to pay":** max(0, latest statement balance − Σ CARD_BILL credits to
  the card account with valueDate ≥ istStart(statementDate)).
- **Credit limit default from the recommendation:** ADR-0021 §2 (floor
  ₹30,000, steps of ₹10,000).
- **Premature payout:**
  - daysHeld = today − openedOn. If daysHeld < 7, interest = 0.
  - slab:
    - FD (Regular): the FD day slab for daysHeld.
    - RD: if monthsHeld ≥ 6, the RD month slab for monthsHeld. If monthsHeld
      < 6, the **FD day slab for daysHeld** (7–45 days → 6.25%, 46–179 days
      → 6.50%), because the RD table starts at 6 months.
  - appliedRate = max(0, slab − 100 bps).
  - I' = projection over [openedOn, today) at appliedRate, using the actual
    posting dates (RD instalments as actually collected).
  - X = I' − (credited + paidOut).
    - If X ≥ 0: post INTEREST_EXPENSE −X → DEPOSIT +X.
    - Else: post DEPOSIT −min(|X|, balance) → INTEREST_EXPENSE +.
  - Then transfer the remaining balance to the linked account and close the
    DEPOSIT ledger account.
  - Rejected with INVALID_STATE if today ≥ maturityDate. Maturity pays
    automatically.
- **Number generation:**
  - Card: only `panLast4` is generated: 4 random digits, regenerated if they
    equal the last 4 of another non-blocked card of the same customer, so
    tiles are distinguishable. No full number is generated or stored.
  - CREDIT_CARD ledger account number: `CC-` + 8 random digits (unique).
  - DEPOSIT ledger account number: `DP-` + depositNumber.
  - Loan: `LN` + 10 digits from a ReferenceCounter.
  - FD: `0042` + 6-digit counter. RD: `0081` + 6-digit counter.
  - Application references: ADR-0021 §5. The counter key is
    `prefix-product-YYMM` (IST), and it resets monthly.

## 8. Product reference data (seeded constants, `products.constants.ts`)

These texts are verbatim from the UI reference and must not be reworded.

| Code | Name | Tagline | Interest from | Up to | Tenure | Processing fee |
|---|---|---|---|---|---|---|
| PL | Personal Loan | For weddings, travel, renovation or emergencies | 10.49% | 40 L | 12–72 months | Up to 1% |
| HL | Home Loan | Buy, build or renovate. Balance transfer available | 8.35% | 10 Cr | Up to 30 years | 0.35% |
| VL | Vehicle Loan | New or used cars and two-wheelers, up to 100% on-road | 8.90% | 1 Cr | Up to 7 years | 4,999 |
| ED | Education Loan | India and abroad. Moratorium during course + 1 year | 9.25% | 1.5 Cr | Up to 15 years | Nil |

- Pre-approved banner: "Pre-approved personal loan up to ₹12,00,000 · From
  10.49% p.a. · money in your account in 10 seconds · no documents". When the
  offer is ₹5,00,000 at 11.74%, the amount and rate show those values.
- Cards:
  - Signature Credit Card: ₹2,500 joining fee · 3.5% p.m.
  - Infinite Metal Card: ₹10,000 fee · invite only
  - Platinum Debit Card
  - Business Debit Card
- Deposits:
  - Regular FD: 6.25–7.25% · 7 d–10 yr
  - Tax Saver FD: 7.00% · 5 yr lock-in
  - Sweep FD: 6.80%, not available
  - Recurring Deposit: slabs per ADR-0024 §2

## 9. Prerequisites and changes to existing code (listed for review)

### 9.1 Prerequisite: admin RBAC foundation (ADR-0026) — Module 01 code and schema

Built and tested **before** any `/admin/applications` route.

1. **Schema and seed.** `AdminRole` and `AdminUser` (§2), plus a migration.
   An `AdminBootstrapService` seeds the five roles with their permissions and
   the five users (ADR-0026 §3–4) idempotently on startup.
2. **`AdminRoleGuard` rewritten.** It resolves `x-admin-id` to an `AdminUser`
   (exact id, then normalised name) and sets `req.admin`. A missing header,
   an unknown name or a SUSPENDED user gets 403 `ADMIN_UNKNOWN`.
3. **`@RequirePermission(...)` and `PermissionGuard`.** Any-of semantics;
   403 `PERMISSION_DENIED`. Fails closed for an `/admin/*` or `/sandbox/*`
   handler without the decorator.
   - As built: `PermissionGuard` is a global guard (`APP_GUARD`), so the
     fail-closed rule also covers a controller that forgets
     `@UseGuards(AdminRoleGuard)`. For admin routes it resolves the admin
     itself first (so `ADMIN_UNKNOWN` always wins over `PERMISSION_DENIED`).
   - The decorator may sit on the handler or the controller class.
   - `GET /admin/me` needs no permission. It is declared with an explicit
     `@AllowAnyAdmin()` decorator instead, so the fail-closed rule still
     refuses a handler that has neither.
   - Code: `customer-identity/admin-rbac/`.
4. **Audit.** An `adminAudit(req.admin, entry)` helper (in
   `admin-rbac/admin-identity.ts`) gives `actorType: ADMIN`,
   `actorId: AdminUser.id` and `metadata: { adminId, role }`, merged into
   the entry's own metadata, for every admin audit write.
5. **KYC admin routes** move to `@RequirePermission('kyc.review')`.
   `reviewedBy` = `AdminUser.id`. KYC audit rows get `{ adminId, role }`.
6. **Sandbox routes** move to `@RequirePermission('sandbox.control')`.
7. **`GET /admin/me`** (§5.6).
8. **Test fixtures:** Module 01 KYC integration tests and the existing
   full-stack Playwright specs send seeded names (for example
   `x-admin-id: Neha Kulkarni` for KYC, `Karan Malhotra` for applications).
9. **Frontend (for the frontend agent):** the admin sign-in page keeps its
   name field, calls `GET /admin/me` on submit, and shows "We don't recognise
   that name. Use one of the sandbox admin names." on 403. Its stub comments
   about "any non-empty x-admin-id" are updated. No other admin UI is built in
   Module 03.

### 9.2 Module 02 changes (12 items)

1. **One bank-account type set.**
   - `BANK_ACCOUNT_TYPES` lives in `banking/common/account-types.ts`, and
     every item below imports it.
   - `AccountsService.owned(customerId, id)` becomes bank-only: not found or
     not owned → 404; owned but not a bank type → 422
     `ACCOUNT_NOT_ELIGIBLE`. This covers every existing caller: details,
     statements, balance history, activity, payment `fromAccountId` and
     `toOwnAccountId`, and schedule `fromAccountId`.
   - New `ownedAnyType(customerId, id)` (404 only) for module-internal use
     (Module 03 resolving a card's or deposit's ledger account).
   - `list()` returns bank types only.
   - `openExtra`'s 5-account limit counts ACTIVE bank accounts only.
2. **Payee resolution is bank-only.**
   - `BeneficiariesService.lookup()` and `add(INTERNAL)` filter
     `type IN BANK_ACCOUNT_TYPES` (not just `not SYSTEM`).
   - `PaymentsService.resolveUpi()`'s primary-account lookup adds the same
     filter.
   - CREDIT_CARD and DEPOSIT accounts also get non-numeric numbers (`CC-…`,
     `DP-…`, §7), so they can't match a numeric account-number lookup either.
3. **Ledger overpayment invariant.**
   - `AccountState.type`; `LedgerService.postIn` maps `a.type`.
   - `applyLines` throws `CARD_OVERPAYMENT` if any CREDIT_CARD account's
     resulting balance is > 0 (§4.1).
4. **Enum, schema and system-account additions.** `AccountType`,
   `JournalType`, `PaymentKind`, `OtpPurpose`, `Payment.cardId` (§2). The
   three new `SYSTEM` codes are seeded by `BankingBootstrapService`.
5. **CARD_BILL payment branch.** The complete list is in §9.3.
6. **Remove the seeded `nexus-card` biller.**
   - Delete it from the `BILLERS` constant in `banking-bootstrap.service.ts`.
     Otherwise the startup seed would recreate it.
   - Add a migration `DELETE FROM billers WHERE id = 'nexus-card'`.
   - Past BILL payments keep their stored `payeeName`/`billerId` strings,
     which have no foreign key, so history still renders.
   - Card bills are paid only through CARD_BILL, which credits the real card
     account. A biller would have sent the money to the `BILLERS` system
     account.
7. **`account.opened` event.** `openInitial` and `openExtra` emit
   `account.opened { accountId, customerId, type }` after commit. The
   `DebitCardIssuer` listener in Module 03 issues the card.
8. **Overview totals and insights.**
   - `totals` becomes `{ totalBalancePaise, changeThisMonthPaise,
     depositsPaise, relationshipValuePaise }`:
     - `totalBalancePaise` = Σ balances of the customer's bank accounts
     - `depositsPaise` = Σ balances of the customer's ACTIVE DEPOSIT ledger
       accounts
     - `relationshipValuePaise` = total + deposits (investments are out of
       scope, ADR-0018, and contribute 0)
     - `customer.tier = tierFor(relationshipValuePaise)` (ADR-0016 §2,
       ADR-0024 §4). CREDIT_CARD balances are never included.
   - These match the design's My Accounts tiles (UI reference ~474–476):
     "Total relationship value", "Deposits (FD + RD)", "Investments"
     (placeholder: "coming in a later module") and "Relationship tier".
   - **`changeThisMonthPaise`:** Σ postings on **bank accounts only**, with
     Module 02's existing month boundary. FD funding therefore shows as a
     drop, and card purchases (on the CREDIT_CARD account) don't show.
   - **Insights:** bank accounts only. A journal entry is left out of
     income/spending if:
     - it has postings on 2 or more of the customer's bank accounts (own
       transfer, as today)
     - or its type is OPENING (as today), LOAN_DISBURSAL (a loan isn't
       income), DEPOSIT_FUNDING, DEPOSIT_MATURITY or DEPOSIT_PREMATURE
       (moving own money into or out of a deposit)

     Counted: CARD_BILL as spending (category "Credit card bill"),
     LOAN_REPAYMENT as spending (category "Loan EMI"), DEPOSIT_INTEREST
     payouts as income, and debit-card CARD_PURCHASE as spending (category
     from the merchant, else "Card spends").
9. **Coming-up registry.**
   - BankingModule exports a `COMING_UP_PROVIDERS` registry (see below). Its
     providers implement
     `comingUp(customerId, from, to): Promise<ComingUpItem[]>`.
   - The overview's `comingUp` = Module 02's schedule items (`kind
     SCHEDULED`, `autoPay: true`) plus every provider's items, within
     [today, today + 30 days] (IST), sorted by date.
   - The item shape gains `autoPay` (§5.1). The `take: 5` limit is replaced
     by the 30-day window.
10. **Scheduler.**
    - A `SCHEDULED_JOBS` registry: jobs are `{ name, slot, run() }`, with
      slot `BEFORE_TRANSFERS` or `AFTER_INTEREST`, and they run in
      registration order within a slot (order in §6).
    - Each job gets its own `try/catch`.
    - `runOnce` queues one more run if called while running (§6).
11. **`InterestService`** filters `type IN BANK_ACCOUNT_TYPES`. This is
    belt-and-braces: CREDIT_CARD and DEPOSIT rates are already 0.
12. **`BankingModule` exports:**
    - `AccountsService`, `LedgerService`, `OtpService`,
      `NotificationsService`, `IdempotencyService`, `SandboxClock`,
      `BankingBootstrapService` (for `systemAccountId`)
    - the two registries, `SCHEDULED_JOBS` and `COMING_UP_PROVIDERS`

    `PaymentsService` is not exported. Module 03 never calls it: card-bill
    "to pay" and card activity read ledger postings through Prisma, and the
    Pay button links into the Module 02 payment flow. Module 03 imports
    `AuditModule` directly, as BankingModule does.

**Wiring without circular dependencies.** Module 03 imports BankingModule.
BankingModule never imports Module 03, and there is no `forwardRef`. NestJS
has no native multi-providers, so each token is a small registry class that
BankingModule provides and exports under that token name
(`@Inject(SCHEDULED_JOBS) jobs: Registry<ScheduledJob>`). Module 03's
`CardsJobs`, `LoansJobs`, `DepositsJobs` and `ProductsComingUp` call
`registry.register(this)` in `onModuleInit`. `SchedulerService` and
`OverviewService` read the registries at run time. Card-bill resolution in
`PaymentsService` reads the `cards` table through Prisma (§9.3), so Module 02
needs no Module 03 provider.

### 9.3 CARD_BILL in `PaymentsService` — complete change list

1. **DTO** (`banking.dto.ts` `PaymentDto`): `kind` accepts `CARD_BILL`;
   `cardId` (UUID) is required when kind is CARD_BILL and rejected otherwise.
   `CreatePaymentInput` gets
   `{ kind: 'CARD_BILL'; fromAccountId; cardId; amountPaise }`.
2. **`resolve()` CARD_BILL branch:**
   - `prisma.card.findFirst({ id: cardId, customerId })`; none → 404.
   - `kind !== CREDIT` → 422 `CARD_NOT_CREDIT`.
   - The card may be in any status: a blocked card's replacement shares the
     account.
   - Returns `{ mode: 'INTERNAL', toAccountId: card.accountId,
     payeeName: 'Signature Credit Card ••' + panLast4, beneficiary: null,
     ownTransfer: true, category: 'Credit card bill', cardId }`.
3. **`rules()`:**
   - `from` comes from bank-only `owned()`, so a card or deposit account as
     the source → 422 `ACCOUNT_NOT_ELIGIBLE`.
   - The `ownTransfer` path applies (no daily limit, no fee).
   - CARD_BILL also checks `amount ≤ outstanding` (−card account balance),
     else 422 `CARD_OVERPAYMENT`. This is the early, friendly check; the
     ledger invariant is the guarantee.
4. **Quote:** `{ kind: 'CARD_BILL', fromAccountId, cardId, amountPaise }`.
   `fromAccountId` is required, as for every other kind.
5. **`create()`:** stores `cardId`, `toAccountId = card.accountId`,
   `beneficiaryId = null` and `category 'Credit card bill'`.
6. **`execute()` ruleInput ternary:** an explicit CARD_BILL branch,
   `{ kind: 'CARD_BILL', fromAccountId, cardId: p.cardId!, amountPaise }`.
   Today the fall-through `else` would treat it as a BILL.
7. **`usedToday()`:** `where` adds `kind: { not: 'CARD_BILL' }`, next to the
   existing own-transfer exclusion (`NOT { kind: TRANSFER, beneficiaryId:
   null }`).
8. **JournalType mapping in `execute()`:** CARD_BILL → `JournalType.CARD_BILL`;
   description `Card bill · ••5521`.
9. **Narration in `execute()`:** the from line `Card bill · ••5521`, the card
   line `Payment received — thank you`. This replaces the generic
   `Transfer · to …` / `Transfer · from …`.
10. **Status:** `toAccountId` is set, so the payment completes as SUCCESS
    with no settlement delay. `afterExecuted` sends no "money received"
    notification, because `beneficiaryId` is null.

## 10. Notifications and audit events

**Notifications** (`kind`, with title text). Every notification increments the
header bell.

| kind | When | Title |
|---|---|---|
| CARD_ISSUED | debit/credit card issued (not for backfill) | "Your Platinum Debit Card ••4417 is ready" |
| CARD_LOCKED / CARD_UNLOCKED | lock change | "Card ••4417 locked" |
| CARD_BLOCKED | block + replacement | "Card ••4417 blocked. New card ••8820 issued" |
| CARD_PIN_CHANGED | PIN change | "PIN changed for card ••4417" |
| CARD_TXN_DECLINED | simulated purchase declined | "Card payment declined: <declineText>" |
| CARD_STATEMENT | statement generated | "Card statement: ₹X due by 20 Dec" |
| CARD_OVERDUE | minimum missed (once per statement, `overdueNotifiedAt`) | "Card bill overdue" |
| APPLICATION_SUBMITTED / _UNDER_REVIEW / _APPROVED / _DECLINED | each transition | "Loan application NXL-… approved" |
| LOAN_DISBURSED | disbursal | "₹X credited to XXXX 4821" |
| EMI_PAID / EMI_FAILED | collection | "EMI ₹X paid" / "EMI ₹X didn't go — we'll retry tomorrow" |
| LOAN_CLOSED | repaid/foreclosed | "Your Personal Loan is closed" |
| DEPOSIT_OPENED / DEPOSIT_INTEREST / DEPOSIT_MATURED / DEPOSIT_CLOSED_EARLY | lifecycle | "FD 0042… matured: ₹X credited" |
| RD_INSTALMENT_PAID / RD_INSTALMENT_FAILED | collection | as EMI |

Card bill payments use Module 02's existing payment notifications.

**Audit log** (`AuditLogEntry`, append-only, ADR-0005). The actor is
CUSTOMER, ADMIN or SYSTEM. **Every ADMIN entry has `actorId = AdminUser.id`
and `metadata.adminId` and `metadata.role`** (ADR-0026 §7). `metadata` holds
ids and amounts, never a PIN or any card-number digits beyond `panLast4`.

- **Customer:**
  - CARD_LOCKED, CARD_UNLOCKED, CARD_CONTROLS_CHANGED (before/after), CARD_BLOCKED
  - CARD_PIN_CHANGED
  - CARD_PURCHASE_SIMULATED (status, declineCode)
  - APPLICATION_SUBMITTED
  - LOAN_PREAPPROVED_ACCEPTED, LOAN_FORECLOSED
  - DEPOSIT_OPENED, DEPOSIT_PREMATURE_WITHDRAWN
  - PRODUCT_ACTION_OTP_FAILED, PRODUCT_ACTION_FAILED (rule code at confirm)
- **Admin:**
  - APPLICATION_REVIEW_STARTED
  - APPLICATION_APPROVED, APPLICATION_DECLINED, with
    `{ adminId, role, note, recommendation, overridden, creditLimitPaise? }`
  - KYC_APPROVED / KYC_REJECTED / KYC_ADDITIONAL_INFO_REQUESTED (Module 01's
    existing action names, unchanged so the audit history stays consistent;
    now with `{ adminId, role }`)
- **System:**
  - CARD_ISSUED (reason: ACCOUNT_OPENED | BACKFILL | REPLACEMENT | APPLICATION)
  - LOAN_DISBURSED
  - EMI_COLLECTED, EMI_FAILED, LOAN_CLOSED
  - CARD_STATEMENT_GENERATED, **CARD_OVERDUE** (statementId, minimumDuePaise,
    paidSincePaise)
  - RD_INSTALMENT_COLLECTED, RD_INSTALMENT_FAILED
  - DEPOSIT_INTEREST_CREDITED, DEPOSIT_MATURED
  - APPLICATION_STATUS_CHANGED, for every transition including pre-approved
    auto-approval

## 11. Frontend routes (Next.js, inside `CustomerShell`)

Each page uses the design's tab bar. Tabs are routes, so they can be
deep-linked. Static segments (`apply`, `emi`, `pre-approved`, `applications`,
`new`) are distinct folders, and Next resolves them before `[id]`.

```
/cards                          My cards (tiles; "Apply for a card" header button)
/cards/[id]                     Card details (+ activity feed; credit: statements list, Pay card bill button)
/cards/[id]/controls            Controls & limits
/cards/[id]/block               Block / replace
/cards/[id]/pin                 Change PIN (OTP → PIN)
/cards/apply                    Apply for a card (Signature; Infinite Metal "invite only")
/cards/[id]/simulate            DERIVED: Sandbox purchase simulator (badge "Sandbox")
/cards/[id]/pay                 DERIVED: Pay card bill (reuses Module 02 review/OTP/receipt components)
/loans                          Loan marketplace (+ pre-approved banner; header "N active loans · ₹ outstanding · Sandbox score N")
/loans/emi                      EMI & eligibility
/loans/apply?product=PL         Apply wizard: Amount & tenure → Details → Review → Submitted
/loans/pre-approved             DERIVED: instant-loan flow (Amount → Review → OTP → Done)
/loans/applications             Track application (loans + cards)
/loans/applications/[id]        DERIVED: application timeline detail
/loans/[id]                     Loan details (+ amortisation schedule, foreclose button)
/loans/[id]/payments            Payment history
/loans/[id]/foreclose           DERIVED: foreclosure quote → OTP → done
/deposits                       My deposits
/deposits/new                   Create deposit (type → amount/tenure with live quote → Review → OTP → receipt)
/deposits/[id]                  Deposit details
/deposits/[id]/withdraw         Premature withdrawal (quote → OTP → done; Tax Saver shows lock-in message)
```

Dashboard and My Accounts (Module 02 pages) changes:
- The Loans and Credit card widgets render from `GET /products/summary`. They
  show empty states when there's nothing to display.
- The "Apply for loan" and "Open a deposit" quick actions link to `/loans` and
  `/deposits/new`.
- "Coming up" shows the merged 30-day list.
- My Accounts shows the four totals tiles from `overview.totals` (§9.2
  item 8).
- **Comfort mode changes the simple home too.** Its "Coming up" list now
  includes EMIs, RD instalments and the card bill, and the wording depends on
  `autoPay`:
  - `autoPay: true`: "On <day>: <title> ₹X will be paid automatically."
  - `autoPay: false`: "Please pay <title> ₹X by <day>."

  (The current comfort copy says "will be paid automatically" for every item,
  which would be false for the card bill.) Product pages follow ADR-0025 §6.

## 12. Derived screens (not from design) — owner review

- **Sandbox purchase simulator** (`/cards/[id]/simulate`): there's no design;
  it exists because there is no card network.
- **Pay card bill flow:** the design has the button but no screen. It reuses
  the Module 02 payment wizard.
- **Pre-approved loan flow:** the design has only the "Get it now" banner.
- **Application timeline detail:** the design has the "Track application" tab
  but no detail screen.
- **Foreclosure flow.**
- **Credit card statements list and PDF, card activity feed.**
- **Empty states** for the Loans, Credit card and Deposits widgets and pages.
  The design only shows populated states.
- **The design's "CIBIL 784"** is rendered as "Sandbox score 784" (ADR-0022).

## 13. Test plan (ADR-0008)

Tests marked **[B1]**–**[B7]** guard the 2026-11-18 review blockers (§14). A
regression in any of them must fail at least one marked test.

**Unit (TDD, written first).**
- `sandboxScore`: range 650–850, deterministic, and known fixture ids map to
  known scores.
- **EMI** (exact values, §7 fixture):
  - ₹6,00,000 at 10.49% for 36 months →
    - EMI 1,949,900 paise
    - row 1: interest 524,500 / principal 1,425,400 / closing 58,574,600
    - row 2: interest 512,040 / principal 1,437,860
    - row 36: EMI 1,948,371 = principal 1,931,487 + interest 16,884
    - total interest 10,194,871
    - total payable 70,194,871
  - Schedule sums: Σprincipal = P, last closing = 0.
  - Rounding at boundaries.
  - EMI date clamping (31 Jan → 28 Feb → 28 Mar).
- **Eligibility:**
  - ceil-EMI step-down: for a fixture where the raw annuity amount's EMI
    exceeds maxEmi by ₹1, the result is lower and its EMI ≤ maxEmi
  - product cap
  - below-minimum → 0
  - score bands
  - FOIR
- **Recommendation:** every boundary (age 21, scores 680 and 750, FOIR 50% and
  65%, income ₹25k and ₹50k), plus the card limit formula (floor ₹30,000,
  steps of ₹10,000, cap ₹5,00,000).
- **[B6] Foreclosure quote** (loan above, disbursed 15 Jan 2026, emiDay 15,
  rate 1049 bps):
  - (a) 16 Jan 2026, nothing due: days 1 → interest 17,244; total
    **60,017,244**
  - (b) 25 Feb 2026, EMI 1 paid: outstanding 58,574,600; days 10 → interest
    168,342; total **58,742,942**
  - (c) 25 Feb 2026, EMI 1 OVERDUE: 60,000,000 + 524,500 + 172,438 (10 days)
    = **60,696,938**
  - (d) 15 Feb 2026, EMI 1 due today, not yet collected: 60,000,000 +
    524,500 + 0 = **60,524,500**
  - (e) 15 Feb 2026, EMI 1 collected today: **58,574,600**
  - (f) 20 Mar 2026, EMI 1 paid, EMI 2 OVERDUE: 58,574,600 + 512,040 +
    84,171 (5 days) = **59,170,811**
- **[B7] Deposits:**
  - `dayAccrualMilliPaise` floors per day; 365-day year in a leap year
  - `balance(d)` uses `valueDate < istStart(d+1)`; a capitalisation with
    valueDate istStart(q+1) is excluded from balance(q) and included in
    balance(q+1)
  - FD fixture: ₹1,00,000 at 7.00%, 15 Jan 2026 → 15 Jan 2027
    - cumulative: projectedMaturity **10,719,001** paise
    - quarterly payout: projectedMaturity **10,000,000**; payouts 145,753 (31
      Mar), 174,520 (30 Jun), 176,439 (30 Sep), 176,438 (31 Dec), final
      26,849 at maturity (Σ 699,999)
  - the projection and the job share one function (the job's replay of the
    fixture produces the same numbers)
  - slab lookup at every boundary (7/45/46/179/180 days, 1 y, 2 y, 3 y, 10 y)
  - premature:
    - < 7 days → 0
    - RD held 4 months → FD day slab − 1%
    - RD held 7 months → RD slab − 1%
    - penalty floor 0
    - over-credited recovery
  - Tax Saver FY cap across 31 Mar / 1 Apr (IST)
- **[B3] Ledger core:** `applyLines` with a CREDIT_CARD account at −10,000:
  +10,000 → ok (balance 0); +10,001 → `CARD_OVERPAYMENT`; a DEPOSIT or
  SAVINGS account going positive is unaffected.
- **Cards:**
  - panLast4 distinct among a customer's non-blocked cards
  - PIN rule
  - the single check order: one test per decline code proving the earlier
    code wins when two checks fail
  - daily usage per (accountId, channel, IST business date), and carried to a
    replacement card
  - limit step and range validation, including credit-card variants
  - statement generation: zero balance skipped; minimum due (5% vs ₹200 vs
    balance); IST month boundaries (a posting at 23:59 IST on the 31st is in
    the period, one at 00:00 IST on the 1st is not)
  - "to pay" and overdue
- **Scheduler:**
  - a job that throws doesn't stop later jobs
  - `runOnce` while running → exactly one queued re-run, which sees the
    advanced clock
  - job order: EMI/RD collection runs before `schedules.runDue`

**Integration (every REST endpoint, through the HTTP layer with a real Postgres
test DB).**
- Every route in §5: happy path, a not-activated 403, a not-owned 404, an
  unknown-id 404 (same body as not-owned), and each listed 422 code at least
  once.
- **[B1] RBAC:**
  - unknown name → 403 `ADMIN_UNKNOWN`; missing header → 403; SUSPENDED user
    → 403
  - name matching is case- and space-insensitive; the id also works
  - Karan Malhotra (Credit Manager) can list, approve and decline both types;
    Neha Kulkarni (Compliance Officer) gets 403 on `/admin/applications` and
    200 on `/admin/kyc/queue`; Karan gets 403 on `/admin/kyc/*`
  - a role holding only `cards.approve` (test-seeded) sees only CREDIT_CARD
    items and counts, gets 403 for `?type=LOAN`, and 404 for a LOAN
    application id
  - every admin audit row (application and KYC) has `actorId` = AdminUser.id
    and `metadata.role`
  - `/sandbox/*` without a seeded admin → 403
  - a handler without `@RequirePermission` under `/admin` → 403 (fail-closed
    test controller)
  - `GET /admin/me` returns the role and permissions
- **[B2] Bank-only paths.** For both a DEPOSIT ledger account id and a
  CREDIT_CARD ledger account id owned by the customer:
  - payment `fromAccountId` → 422 `ACCOUNT_NOT_ELIGIBLE` (TRANSFER, UPI, BILL
    and CARD_BILL)
  - own-transfer `toOwnAccountId` → 422 `ACCOUNT_NOT_ELIGIBLE`
  - schedule `fromAccountId` → 422 `ACCOUNT_NOT_ELIGIBLE`
  - another customer's `beneficiaries/lookup` and `add(INTERNAL)` with that
    account's number → not found
  - `GET /banking/accounts` doesn't list it
  - the 5-account limit ignores it
  - loan `disbursalAccountId`, deposit `fundingAccountId` and foreclosure
    `fromAccountId` → 422 `ACCOUNT_NOT_ELIGIBLE`
  - the same ids belonging to another customer → 404 everywhere
- **[B3] Concurrent CARD_BILL.** Outstanding ₹10,000. Two CARD_BILL payments
  of ₹6,000 are created (each passes the early check), then confirmed
  concurrently. Exactly one SUCCESS and one FAILED `CARD_OVERPAYMENT`; card
  balance −4,000; the ledger reconciles.
- **[B4] Concurrent double-confirm.** For DEPOSIT_OPEN and LOAN_FORECLOSE: two
  simultaneous confirms with the correct OTP → both 200 with identical bodies;
  exactly one journal entry, one Deposit / one closure; one audit row. A third
  confirm later returns the same stored body without an OTP check. A confirm
  on a FAILED action returns the stored failure.
- **[B5] Races:**
  - EMI vs foreclosure: an instalment due today. Run `loans.collectDue()` and
    the foreclosure confirm concurrently, repeated ×20. Each time: the loan is
    CLOSED; no instalment is both PAID and CANCELLED; at most one EMI
    posting; the amount paid matches the quote recomputed for whichever order
    won; `LOAN_FUNDING` net = −Σ outstanding.
  - RD instalment vs premature withdrawal: an instalment due today. Run
    `deposits.collectRdInstalments()` and the premature confirm concurrently,
    ×20. Each time: the deposit is CLOSED_PREMATURE; the DEPOSIT account
    balance is 0 and CLOSED; either the instalment is PAID and included in
    the payout, or FORFEITED and not debited; the linked account balance is
    conserved.
  - Premature withdrawal on maturityDate (job not yet run) → 422
    `INVALID_STATE`, and the confirm of an action created the day before
    maturity → FAILED `INVALID_STATE`.
- **Idempotency:** a repeated key on block, simulate-purchase, applications,
  pre-approved, deposit open, admin approve/decline (same admin) and confirm
  executes once. The same key from a different admin is not replayed.
- **OTP:** wrong ×3 → FAILED; expiry; resend; `OTP_RESEND_LIMIT`; a PIN typo
  doesn't consume the OTP.
- **Ledger reconciliation after each money flow:** every journal sums to 0;
  Σ postings = cached balance for every touched account; `LOAN_FUNDING` net =
  −Σ outstanding principal across loans.
- **Other concurrency:**
  - two simultaneous approve calls → one succeeds
  - two simultaneous purchases that together exceed the daily limit → one
    DECLINED `DAILY_LIMIT_EXCEEDED` (card row lock)
  - two simultaneous loan applications for the same product → one
    `APPLICATION_OPEN`
  - two Tax Saver opens that together exceed the FY cap → one
    `TAX_SAVER_FY_CAP`
- **Overview:**
  - `relationshipValuePaise` = bank + deposits
  - opening an FD from savings leaves `relationshipValuePaise` and the tier
    unchanged (the money only moved) while `totalBalancePaise` drops and
    `depositsPaise` rises
  - a customer with ₹6,00,000 in savings and a ₹5,00,000 FD is PRIVILEGE
  - CREDIT_CARD balances never count
  - `comingUp` 30-day window and `autoPay` values
- **Card activity:** shows the joining fee, purchases (once each) and bill
  payments; history survives block/replace.
- **Backfill:** existing accounts without cards get exactly one each, and a
  re-run issues none.
- **Admin:** note required; audit rows written with `overridden`; card limit
  range and step.
- **Scheduler, using `/sandbox/clock/advance` + `/sandbox/run-jobs`:**
  - EMI success
  - EMI failure → OVERDUE → retried next day → PAID
  - loan auto-closes after the last EMI
  - statement on the 1st, overdue after the 20th, `CARD_OVERDUE` notified
    once across two runs
  - FD quarter-end payout
  - cumulative capitalisation
  - RD instalment failure and retry
  - maturity credits the linked account with exactly `projectedMaturityPaise`
    (FD; RD with every instalment collected on its due date) and closes the
    DEPOSIT account
  - an accrual re-run after a simulated crash between quarter posts doesn't
    double-post
- **Starting state:** a newly activated customer has 1 debit card, 0 loans,
  0 deposits and 0 applications.
- **Migration:** the `nexus-card` biller is absent after migrate + boot.

**Playwright UI-only** (`frontend/e2e/`, mocked API, no backend).
- Cards: tiles, masked numbers everywhere (assert no 16-digit string in the
  DOM), lock toggle, limits slider validation, block confirmation.
- Loans: marketplace texts verbatim, EMI calculator updates, apply wizard
  validation.
- Deposits: list, create with live quote, Tax Saver withdraw disabled,
  Sweep FD unavailable.
- Comfort home: card bill item uses the "Please pay … by" wording.
- Mobile viewport and comfort-mode second confirmation above ₹50,000.

**Playwright full-stack** (`*-api.spec.ts`, live backend; admin calls use
seeded names).
- `cards-api.spec.ts`: new customer sees one debit card → lock → simulated
  purchase declined → unlock → purchase approved and account balance drops →
  change PIN with devOtp → block and replace (new last 4 shown).
- `credit-card-api.spec.ts`: apply → admin (Karan Malhotra) approves via API
  → card shows the limit and a ₹2,500 outstanding → purchase → advance the
  clock to the 1st → statement → pay the bill with OTP → "to pay" is 0.
- `loans-api.spec.ts`:
  - apply PL → admin approve → savings credited (principal − fee) → schedule
    visible → advance one month → EMI paid in payment history → foreclose →
    loan closed
  - pre-approved loan for a high-score fixture customer; timeline shows
    Approved → Disbursed
  - EMI failure on a drained account shows "didn't go"
- `deposits-api.spec.ts`: open a cumulative FD → savings debited → advance to
  maturity → linked account credited with the quoted maturity value. Open an
  RD → instalment collected next month. Premature withdrawal of a Regular FD
  matches the quote.
- `admin-rbac-api.spec.ts` **[B1]**: Neha Kulkarni can't see applications;
  Karan Malhotra can; an unknown name is refused at sign-in.

**Smoke before calling the module done (CLAUDE.md).** Run the stack with
docker compose against a fresh database and do one manual pass of each journey
above. Check that the ledger reconciliation query returns zero discrepancies.

## 14. Revision log — 2026-11-18 design review

Blockers:
- **B1 RBAC:** new ADR-0026. §9.1 prerequisite (AdminRole/AdminUser, seeded
  users, the rewritten guard, `@RequirePermission`, audit `{adminId, role}`,
  KYC and sandbox routes moved, `GET /admin/me`). §5.6 per-type scoping.
  Tests [B1].
- **B2 bank-only:** `BANK_ACCOUNT_TYPES` defined once; bank-only `owned()` and
  `ownedAnyType()`; beneficiary lookup/add and UPI filtered; `CC-` / `DP-`
  account numbers (§1, §2, §7, §9.2 items 1–2). Tests [B2].
- **B3 overpayment:** a ledger invariant in `applyLines` (`AccountState.type`,
  `CARD_OVERPAYMENT`) (§4.1, §9.2 item 3). Tests [B3].
- **B4 ProductAction confirm:** row lock, AWAITING_OTP required,
  re-validation, post and DONE in one transaction; stored result on repeat
  (§3.5, §4.3). Tests [B4].
- **B5 entity locking:** global lock order; entity lock and re-check on every
  mutation; premature withdrawal refused on or after maturityDate (§4.2, §5.5,
  §6, §7). Tests [B5].
- **B6 foreclosure:** the formula counts every non-PAID instalment due on or
  before today, and the anchor is defined (§7). Fixed expected values [B6].
- **B7 RD accrual:** `balance(d)` defined from postings; capitalisation
  valueDate = istStart(q+1); the precise rule for why job order is not
  load-bearing; exact equality only for FDs and on-time RDs (§6). Tests [B7].

Should-fix:
1. The CARD_BILL change list is complete (§9.3).
2. The `nexus-card` biller is removed from the constant and by a migration
   (§9.2 item 6).
3. Overview totals: `depositsPaise` and `relationshipValuePaise`; the tier
   comes from relationship value; bank-only `changeThisMonth` and insights
   rules (§9.2 item 8).
4. Module wiring: the exports list and the `SCHEDULED_JOBS` /
   `COMING_UP_PROVIDERS` registries, with no `forwardRef` (§9.2).
5. Statements: IST half-open boundaries; the balance comes from a sum;
   ordering is (valueDate, createdAt, id) (§6 job 6).
6. Card purchase: card row `FOR UPDATE` before the usage sum; the DECLINED
   row is written after the rollback (§7).
7. Per-customer advisory lock for the one-at-a-time rules (§4.2).
8. Pre-approved Application values defined; employment and income nullable
   (§2, §3.2).
9. One answer for not-owned (404); `ACCOUNT_NOT_ELIGIBLE` added;
   `ACCOUNT_NOT_OWNED` removed (§1, §5).
10. Change PIN validates the PINs before `otp.verify` (§4.3).
11. Credit limit: floor ₹30,000, steps of ₹10,000 (ADR-0021).
12. RD premature under 6 months uses the FD day slab (§7).
13. Coming-up `autoPay`; comfort wording; the "unchanged" claim corrected
    (§5.1, §11).
14. `CardStatement.overdueNotifiedAt` and the `CARD_OVERDUE` system audit
    event (§2, §6, §10).
15. Scheduler: queued re-run and per-job try/catch, listed as §9.2 item 10.
16. The accrual cursor is saved in the same transaction as each post (§6).
17. One purchase check order in the TD and ADR-0020 (§5.2).
18. `GET /cards/:id/activity` (§5.2).
19. Admin list/get scoped per permission; approve and decline idempotency
    scoped to the admin (§5.6).

Nits: EMI fixture recomputed exactly (EMI ₹19,499, last ₹19,483.71, interest
₹1,01,948.71); `allowCustomerNegative` removed; eligibility step-down;
non-binding 16% cap dropped; one per-day-floor accrual function; quarterly
`projectedMaturity` = principal; RD quote/POST both use `instalmentPaise`;
pre-approved `minAmountPaise` and Approved → Disbursed timeline; `panLast4`
only (no fingerprint, no full number); daily usage keyed by account, so it
carries across replacement; DEPOSIT ledger accounts closed at maturity or
closure; EMI/RD collection before scheduled transfers; static routes before
`:id`; `OTP_RESEND_LIMIT` / `INVALID_STATE` added; IST everywhere (Module 02
interest stays UTC); 30-day coming-up window; ADR-0025 §4 change count fixed.

### Revision 2026-11-18 (b): contract gaps from frontend build
Closed six gaps the frontend agent hit while building against §5:
- `ComingUpItem` gains `cardId`/`loanId`/`depositId` for deep links.
- `GET /loans/pre-approved` gains `ineligibleReason`.
- `EmiRow` is defined for `schedulePreview`.
- `CardDetail.replacesCardLast4` is added.
- `CardActivityItem.status` is an enum.
- `DepositProductInfo.payoutOptions` is typed.

### Revision 2026-11-18 (c): deposit implementation details
§5.5 gains the "Deposit rules pinned down during implementation" list:
- the `AMOUNT_TOO_HIGH` code
- FD tenure and slab day boundaries
- the quarterly estimate definition
- summary scope
- `closingPayoutPaise` semantics
- the RD coming-up title and dating

Module 02 `Receipt.kind` includes `"CARD_BILL"` (§9.3). The apply wizard's live EMI uses the product's
"from" rate until eligibility (which needs income) returns the actual rate. That
is accepted UX, not a gap.

### Revision 2026-11-18 (c): cards implementation notes
These are details §5.2 and §6 leave open, settled while building the Cards backend. No contract field changed.
- `GET /cards/products` codes are `CC_SIGNATURE` and `CC_INFINITE_METAL`. Applying with any code other than
  `CC_SIGNATURE` returns 422 `PRODUCT_UNAVAILABLE`.
- `CardActivityItem` for a DECLINED authorisation carries the attempted amount, signed negative, with
  `status: "DECLINED"`. No money moved.
- `paidSincePaise` on every statement in `GET /cards/:id/statements` means CARD_BILL credits with
  valueDate ≥ istStart(that statement's statementDate). For an older statement this includes later payments.
- A CARD_BILL coming-up item uses its dueDate, so it leaves the [today, today+30] window once the due date
  has passed. An overdue card bill shows through `credit.overdue` instead.
- `GET /cards` self-heal also applies the §3.1 closed-account guard (block DAMAGED, no replacement).
- Limit validation order is `ATM_NOT_SUPPORTED`, then `LIMIT_OUT_OF_RANGE`, then `LIMIT_STEP`. PIN
  validation order is `PIN_INVALID`, then `PIN_MISMATCH`.
- The startup debit-card backfill can be skipped with `DISABLE_CARD_BACKFILL=true` (env, ops only).

### Revision 2026-11-18 (c): loans and applications, as built
Recorded by the Loans implementation. Only the loans and applications sections are affected.
- **Code layout.** `cards-loans-deposits/` holds sibling Nest modules, not one module:
  `applications/`, `product-actions/`, `loans/`, `cards/`, `deposits/`. The shared pieces
  use registries, in the same pattern as §9.2's `SCHEDULED_JOBS`:
  - `PRODUCT_ACTION_HANDLERS`: each product registers a handler per `ProductActionKind`.
    `ProductActionsService` owns the §4.3 confirm protocol.
  - `APPLICATION_APPROVERS`: LOAN (disburse → DISBURSED) and CREDIT_CARD register an
    approver. `ApplicationAdminService` owns locking, the state check, the note,
    idempotency and audit.
  - `lockCustomer(tx, id)` (the §4.2 advisory lock) is exported from `product-actions`.
- **Recommendation reasons** (`recommendationReasons`): DECLINE → any of `AGE_LT_21`,
  `SCORE_LT_680`, `FOIR_GT_65`. APPROVE → `["SCORE_GE_750","FOIR_LE_50"]`. REFER →
  `[SCORE_GE_750|SCORE_680_749, FOIR_LE_50|FOIR_50_65]`. FOIR thresholds compare exactly.
  `foirBps` is stored rounded half-up.
- **Eligibility:** "50% of income" is floored to the paisa.
- **Whole rupees:** a loan or pre-approved amount that isn't a whole rupee returns 422
  `AMOUNT_OUT_OF_RANGE`.
- **Early funds check:** `POST /loans/:id/foreclose` checks today's quote against available
  balance (422 `INSUFFICIENT_FUNDS`, as listed). The confirm step re-checks it through the
  ledger.
- **`overridden` on decline** = recommendation ≠ DECLINE (on approve: ≠ APPROVE).
- **`LoanSummary.nextEmiDate`** = due date of the earliest SCHEDULED/OVERDUE instalment, so
  an overdue EMI shows its past due date. It is null when the loan is CLOSED.
- **Admin status codes:** `start-review`, `approve` and `decline` return 200. Customer
  creates return 201.
- **EMI coming-up items** come from `LoansJobs.comingUp` (registered in
  `COMING_UP_PROVIDERS`), not from a combined `ProductsComingUp` class.
