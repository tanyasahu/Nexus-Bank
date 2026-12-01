# Module 06: Admin Console — Technical Design

Status: Implementation spec. It builds on `business-requirements.md`, ADRs
0027–0036, the Module 02 technical design (`docs/modules/banking/`) and the
Module 03 technical design (`docs/modules/cards-loans-deposits/`).

**§5 is the API contract.** Frontend and backend must both match it exactly. To
change it, change it here first, then in code. **§4.2 is the route → permission
table**; the fail-closed test (§9.3) is generated from it.

**§6 lists changes to existing Module 01–03 code.** Module 06 is not only new
files: the customer-status freeze is enforced inside the Module 02 ledger.

## 1. Conventions (inherited from Modules 02 and 03 unless stated)

- **Money:** integer paise. DB `BigInt`. JSON numbers named `...Paise`. Never
  floats. The frontend formats with `en-IN` grouping and full rupees
  (`₹4,12,300`, with paise only when non-zero, as in the customer app). No
  "L" / "Cr" abbreviations (ADR-0033 §5).
- **Dates:** IST business dates from `SandboxClock`. Date-only fields and
  inputs are `"YYYY-MM-DD"`. Range filters `from` / `to` are inclusive IST dates
  and become half-open instants: `>= istStart(from)` and `< istStart(to + 1)`.
  Timestamps are ISO-8601. The UI renders IST.
- **Auth:** header `x-admin-id` (ADR-0026). `AdminRoleGuard` resolves the
  admin on every request. `PermissionGuard` is global and fail-closed.
  `@RequirePermission(a, b)` is any-of. `GET /admin/me` and `GET
  /admin/nav-counts` use `@AllowAnyAdmin()`.
- **Errors:**
  - Standard NestJS shape `{ statusCode, message, error }`.
  - Business-rule failures: 422 with a `code` (and extra fields where listed).
  - 400: malformed input (DTO validation, bad UUID, missing `Idempotency-Key`).
  - 403: `ADMIN_UNKNOWN` | `PERMISSION_DENIED` (| `ACCOUNT_CLOSED` for customers).
  - 404: unknown id (one answer for "unknown" and "not visible to you").
- **Lists:** `?page` (default 1), `?pageSize` (default 20, 1–100), response
  `{ items, total, page, pageSize }` plus the `counts` object where listed.
  `sort` takes only the whitelisted values listed per endpoint (400 otherwise).
  `q` is a case-insensitive "contains" (ADR-0036 §2). Comma lists (`status=A,B`)
  are any-of.
- **Idempotency:** `POST /admin/customers/:id/status` requires an
  `Idempotency-Key` (UUID), scope `admin:<AdminUser.id>`, via
  `IdempotencyService` (same as application decisions). Same key and route →
  stored response. Missing → 400.
- **Audit:** every admin write calls `adminAudit(req.admin, entry)` inside the
  same transaction as the change (§7). A failed write (4xx) writes no audit
  entry.
- **Masking (ADR-0036 §4):** account numbers full; cards `panLast4`; mobile
  masked to last four in lists, full on the customer profile; PAN and Aadhaar
  last four everywhere except the KYC review (`GET /admin/kyc/:id`).
- **Read-only modules:** accounts, payments, ledger, cards, loans and deposits
  endpoints are `GET` only. No admin route writes to the ledger.
- **Static routes before `:id`** in every controller (for example
  `/admin/loans/aging` before `/admin/loans/:id`). UUID ids use `ParseUUIDPipe`.
  Admin user ids (`adm-…`) are strings.
- **Where code lives:** `backend/src/modules/admin-console/` (controllers and read
  services: `users/`, `audit/`, and the read APIs), `customer-identity/customer-status/`
  (`CustomerStatusService`, state machine, `AdminCustomerViewService`; the service is
  *provided and exported by `BankingModule`* because Modules 02 and 03 call its guards
  and it needs the Module 02 clock and notifications, so the dependency stays one-way),
  `customer-identity/admin-rbac/` (constants, bootstrap), `customer-identity/kyc-admin/`
  (reshaped).

## 2. Data model (Prisma changes)

```prisma
enum CustomerStatus {
  ACTIVE
  DEBIT_FROZEN
  TOTAL_FROZEN
  CLOSED
}

model Customer {                       // additions
  status            CustomerStatus @default(ACTIVE)
  statusReason      String?        // reason of the last change (display only; the audit log is the history)
  statusChangedAt   DateTime?
  statusChangedById String?        // AdminUser.id
  @@index([status])
  @@index([createdAt])
}

model AdminUser {                      // additions
  statusReason    String?
  statusChangedAt DateTime?
  createdById     String?          // AdminUser.id; null for seeded users
  updatedAt       DateTime @updatedAt   // @default(now()) in the migration for existing rows
}

model AuditLogEntry {                  // indexes only; no column changes
  @@index([customerId, createdAt])
  @@index([actorId, createdAt])
  @@index([action, createdAt])
  @@index([createdAt])
}

model Payment       { @@index([status, createdAt])  @@index([createdAt]) }   // additions
model JournalEntry  { @@index([type, createdAt])    @@index([valueDate]) }
model Account       { @@index([type, status]) }
model Card          { @@index([status]) }
model Loan          { @@index([status]) }
```

- **No new tables.** Customer status history is the audit log. Role
  descriptions and the permission catalog are code constants.
- **Migration (raw SQL in the same migration), the DB-level append-only guard
  (ADR-0031 §2):**
  ```sql
  CREATE OR REPLACE FUNCTION audit_log_entries_immutable() RETURNS trigger AS $$
  BEGIN RAISE EXCEPTION 'audit_log_entries is append-only (ADR-0005)'; END;
  $$ LANGUAGE plpgsql;
  CREATE TRIGGER audit_log_entries_no_update_delete
    BEFORE UPDATE OR DELETE ON audit_log_entries
    FOR EACH ROW EXECUTE FUNCTION audit_log_entries_immutable();
  ```
- **Existing customers** default to `ACTIVE`; no backfill job.
- **Failure codes:** `LoanRepayment.failureCode` and RD instalment failures gain
  the value `ACCOUNT_RESTRICTED` (string column, no enum change).
  `CardTransaction.declineCode` gains `ACCOUNT_RESTRICTED`. Notification `kind`
  (string) gains `ACCOUNT_RESTRICTED` and `ACCOUNT_RESTORED`.
- **Constants (`rbac.constants.ts`)** gain the new permission codes, the updated
  `ADMIN_ROLES` table (§4.1), role `description` strings, and the permission
  catalog (`code`, `module`, `label`, `description`) used by `GET /admin/roles`.

## 3. State machines

All transitions are audit-logged (§7). A transition not listed is rejected with
422 `INVALID_TRANSITION`. Every transition re-reads the status **after** taking
its locks (§6.2).

### 3.1 CustomerStatus (ADR-0029)
```
          freeze                 escalate
ACTIVE ───────────▶ DEBIT_FROZEN ───────────▶ TOTAL_FROZEN
  ▲  │ ◀─────────── restore ───────┘ ◀─ step down ─┘
  │  └─────────── freeze(total) ───────────────────▶ TOTAL_FROZEN
  └───────────────── restore ◀─────────────────────────┘
ACTIVE | DEBIT_FROZEN | TOTAL_FROZEN ──close (checks pass)──▶ CLOSED   (terminal)
```
Transition table (`customerStatusMachine.canTransition(from, to)`):

| from \ to | ACTIVE | DEBIT_FROZEN | TOTAL_FROZEN | CLOSED |
|---|:-:|:-:|:-:|:-:|
| ACTIVE | – | ✓ | ✓ | ✓* |
| DEBIT_FROZEN | ✓ | – | ✓ | ✓* |
| TOTAL_FROZEN | ✓ | ✓ | – | ✓* |
| CLOSED | ✗ | ✗ | ✗ | – |

`*` only when `closeBlockers(customerId)` is empty. All transitions also
require `customer.activated = true` (422 `CUSTOMER_NOT_ACTIVATED`) and the
permission in §4.3. Check order: 404, `CUSTOMER_NOT_ACTIVATED`,
`INVALID_TRANSITION`, `CLOSE_BLOCKED`, then write.

**Close blockers** (pure function over loaded rows, so it is unit-testable):

| code | When |
|---|---|
| `BALANCE_NOT_ZERO` | any bank or credit-card account with `balancePaise != 0` (`amountPaise` = sum of absolute balances) |
| `HOLD_PRESENT` | any account with `holdPaise > 0` |
| `ACTIVE_LOAN` | any loan `ACTIVE` (`count`) |
| `ACTIVE_DEPOSIT` | any deposit `ACTIVE` (`count`) |
| `PAYMENT_IN_FLIGHT` | any payment `PROCESSING` or `AWAITING_OTP` (`count`) |
| `OPEN_APPLICATION` | any application `SUBMITTED` or `UNDER_REVIEW` (`count`) |

**Close effects** (one transaction, after the checks):
1. every customer `Account` (bank, CREDIT_CARD; DEPOSIT accounts are already
   CLOSED) → `status = CLOSED`
2. every `ACTIVE` or `LOCKED` card → `BLOCKED`, `blockReason = DAMAGED`,
   `blockedAt = now`, `activeDebitForAccountId = null`, **no replacement**
3. `ScheduledTransfer` in `ACTIVE` or `PAUSED` → `CANCELLED`
4. `Customer.status = CLOSED`, `statusReason`, `statusChangedAt`,
   `statusChangedById`
5. audit rows (§7)

### 3.2 AdminUser (ADR-0030)
```
ACTIVE ──suspend(reason)──▶ SUSPENDED ──reactivate(reason)──▶ ACTIVE
```
Role change is a separate action and does not change status. Suspend and role
change are rejected if they would leave no ACTIVE `IAM_ADMINISTRATOR`
(`LAST_IAM_ADMIN`) or target the acting admin (`SELF_CHANGE_FORBIDDEN`).

### 3.3 Existing machines reused unchanged
KycStatus (ADR-0007), Application (cards-loans-deposits TD §3.2), Card, Loan,
Deposit. The console only reads cards, loans and deposits.

## 4. Permissions

### 4.1 Role → permission matrix (ADR-0035; authoritative in `rbac.constants.ts`)

| Permission | OPERATIONS_MANAGER | COMPLIANCE_OFFICER | CREDIT_MANAGER | PRODUCT_MANAGER | IAM_ADMINISTRATOR |
|---|:-:|:-:|:-:|:-:|:-:|
| `dashboard.view` | ✓ | ✓ | ✓ | | ✓ |
| `customers.view` | ✓ | ✓ | ✓ | | |
| `customers.status` | ✓ | ✓ | | | |
| `customers.close` | ✓ | | | | |
| `accounts.view` | ✓ | ✓ | | | |
| `transactions.view` | ✓ | ✓ | | | |
| `cards.view` | ✓ | | ✓ | | |
| `loans.view` | ✓ | | ✓ | | |
| `deposits.view` | ✓ | | ✓ | | |
| `kyc.review` | | ✓ | | | |
| `loans.approve` | | | ✓ | | |
| `cards.approve` | | | ✓ | | |
| `audit.view` | ✓ | ✓ | | | ✓ |
| `audit.export` | | ✓ | | | |
| `users.manage` | | | | | ✓ |
| `products.publish` | | | | ✓ | |
| `sandbox.control` | ✓ | ✓ | ✓ | ✓ | ✓ |

Seeded users (unchanged): `adm-priya-menon` Operations Manager,
`adm-neha-kulkarni` Compliance Officer, `adm-karan-malhotra` Credit Manager,
`adm-rhea-kapadia` Product Manager, `adm-vivek-rao` IAM Administrator.

Role descriptions (shown on the Roles tab):

| Role | Description |
|---|---|
| Operations Manager | Day-to-day view of customers, accounts and payments; restricts and closes customers. |
| Compliance Officer | Reviews KYC, restricts customers, reads and exports the audit log. |
| Credit Manager | Reviews and decides loan and card applications. |
| Product Manager | Owns the product catalog. No admin screens in this phase. |
| IAM Administrator | Manages admin users and reviews the audit log. |

Permission catalog (module, label) used by the matrix: Dashboard — View
dashboard; Customers — View customers / Freeze and restore customers / Close
customers; Accounts — View accounts; Transactions — View transactions; Cards —
View cards / Approve card applications; Loans — View loans / Approve loan
applications; Deposits — View deposits; KYC & Compliance — Review KYC; Audit —
View audit log / Export audit log; Users & roles — Manage admin users; Products
— Publish products (reserved, no screen); Sandbox — Control the sandbox clock.

### 4.2 Route → permission table (every admin and sandbox route)

| Method and path | `@RequirePermission` (any-of) |
|---|---|
| `GET /admin/me` | `@AllowAnyAdmin()` |
| `GET /admin/nav-counts` | `@AllowAnyAdmin()` (each count is `null` without its permission) |
| `GET /admin/dashboard` | `dashboard.view` |
| `GET /admin/customers` | `customers.view` |
| `GET /admin/customers/:id` | `customers.view` |
| `GET /admin/customers/:id/holdings` | `customers.view` |
| `GET /admin/customers/:id/kyc` | `customers.view` |
| `POST /admin/customers/:id/status` | `customers.status`, `customers.close` (service: CLOSED needs `customers.close`, any other target needs `customers.status`) |
| `GET /admin/accounts`, `GET /admin/accounts/:id`, `GET /admin/accounts/:id/postings` | `accounts.view` |
| `GET /admin/payments`, `GET /admin/payments/:id` | `transactions.view` |
| `GET /admin/ledger`, `GET /admin/ledger/:id` | `transactions.view` |
| `GET /admin/cards`, `GET /admin/cards/:id` | `cards.view` |
| `GET /admin/loans`, `GET /admin/loans/aging`, `GET /admin/loans/:id` | `loans.view` |
| `GET /admin/deposits`, `GET /admin/deposits/:id` | `deposits.view` |
| `GET /admin/kyc/queue`, `GET /admin/kyc/:submissionId` | `kyc.review` |
| `POST /admin/kyc/:submissionId/approve`, `/reject`, `/request-info` | `kyc.review` |
| `GET /admin/applications`, `GET /admin/applications/:id` | `loans.approve`, `cards.approve` (type-scoped, ADR-0026 §9) |
| `POST /admin/applications/:id/start-review`, `/approve`, `/decline` | `loans.approve`, `cards.approve` (type-scoped) |
| `GET /admin/roles` | `users.manage` |
| `GET /admin/users` | `users.manage` |
| `POST /admin/users`, `POST /admin/users/:id/role`, `/suspend`, `/reactivate` | `users.manage` |
| `GET /admin/audit-log`, `GET /admin/audit-log/actions` | `audit.view` |
| `GET /admin/audit-log/export.csv` | `audit.export` |
| `POST /sandbox/clock/advance`, `POST /sandbox/run-jobs` | `sandbox.control` |

There is **no** `PUT`, `PATCH` or `DELETE` route anywhere under `/admin`.

### 4.3 Service-level permission refinement
`CustomerStatusService.change(admin, id, toStatus, …)`: if `toStatus = CLOSED`
and `!admin.permissions.includes('customers.close')` → 403 `PERMISSION_DENIED`;
if `toStatus != CLOSED` and no `customers.status` → 403 `PERMISSION_DENIED`.
This check runs before any database lock.

## 5. API contract

`Money` = integer paise. Shared shapes:

```
AdminRef     = { id, name }
CustomerRef  = { id, name, customerNumber: string|null }
Page<T>      = { items: T[], total, page, pageSize }
CustomerStatus = "ACTIVE" | "DEBIT_FROZEN" | "TOTAL_FROZEN" | "CLOSED"
```

### 5.1 Identity, navigation, dashboard

```
GET /admin/me  (existing, unchanged)
→ { id, name, role: { code, name }, permissions: string[] }

GET /admin/nav-counts
→ { kycPending: number|null, loanApplications: number|null, cardApplications: number|null }
   // kycPending: KycSubmission PENDING_REVIEW        (null without kyc.review)
   // loanApplications: LOAN applications SUBMITTED|UNDER_REVIEW   (null without loans.approve)
   // cardApplications: CREDIT_CARD applications SUBMITTED|UNDER_REVIEW (null without cards.approve)

GET /admin/dashboard                                              [dashboard.view]
→ {
    generatedAt: ISO, businessDate: "YYYY-MM-DD",
    customers:    { total, activated, newLast7Days, debitFrozen, totalFrozen, closed } | null,     // customers.view
    deposits:     { activeBankAccounts, totalDepositsPaise, termDepositsPaise } | null,            // accounts.view
    loans:        { activeLoans, outstandingPrincipalPaise, overdueLoans } | null,                 // loans.view
    payments:     { todayCount, todayValuePaise, succeededToday, failedToday, successRatePct: number|null } | null, // transactions.view
    kyc:          { pendingReview, additionalInfo, oldestPendingHours: number|null } | null,       // kyc.review
    applications: { loans: { open, submitted, underReview, requestedPaise } | null,
                    cards: { open, submitted, underReview } | null } | null,                       // per approve permission; null if neither
    admins:       { active, suspended } | null,                                                    // users.manage
    charts: {
      paymentVolume:   { days: string[7], series: { method: "UPI"|"IMPS"|"NEFT"|"RTGS"|"OTHER", valuePaise: number[7] }[] } | null,
      successByMethod: { method, successRatePct: number|null, count, valuePaise }[] | null,
      newCustomers:    { months: { month: "YYYY-MM", count, partial: boolean }[6] } | null,       // customers.view
      income:          { month: "YYYY-MM", feesPaise, loanInterestPaise, totalPaise } | null,
      failedByReason:  { label, count }[] | null,
      recentFailed:    { id, reference, createdAt, customer: CustomerRef, method, failureCode, reason, amountPaise }[] | null
    },                                                // paymentVolume, successByMethod, income, failedByReason, recentFailed: transactions.view
    workQueues: { key: "KYC"|"LOAN_APPLICATIONS"|"CARD_APPLICATIONS"|"OVERDUE_EMIS", name, count, subline, href }[]
  }
```
Definitions (ADR-0033; all on the IST business date from `SandboxClock`):
- `payments`: payments with `createdAt` in today's IST window. `todayValuePaise`
  sums `amountPaise` of SUCCESS and PROCESSING. `successRatePct = round2(100 ×
  succeeded ÷ (succeeded + failed))`, `null` when the denominator is 0.
- `paymentVolume.days`: the last 7 business dates ending today, oldest first.
  Each series value is the sum of `amountPaise` of SUCCESS and PROCESSING payments
  by method group for that date. Groups: UPI→UPI; IMPS; NEFT; RTGS; INTERNAL and
  BILLPAY→OTHER. A series is always present for all five groups (zeros allowed).
- `successByMethod`: last 7 business dates, same groups; `count` and `valuePaise`
  over SUCCESS + FAILED + PROCESSING; `successRatePct` = SUCCESS ÷ (SUCCESS +
  FAILED).
- `failedByReason`: FAILED payments of the last 7 business dates grouped by the
  reason label (§5.4 label table), descending by count.
- `recentFailed`: the 5 newest FAILED payments.
- `income`: credits (positive postings) to the system accounts `FEE_INCOME` and
  `LOAN_INTEREST_INCOME` with `valueDate` in the current IST month.
- `newCustomers`: the last 6 calendar months (IST) ending with the current one;
  `partial = true` for the current month.
- `kyc.oldestPendingHours`: now − oldest PENDING_REVIEW `updatedAt`, whole hours.
- `workQueues` (only entries the admin may see; order as listed):

  | key | Needs | count | subline | href |
  |---|---|---|---|---|
  | KYC | `kyc.review` | PENDING_REVIEW submissions | `oldest waiting {h} h` or `Nothing waiting` | `/admin/kyc` |
  | LOAN_APPLICATIONS | `loans.approve` | open loan applications | `{n} under review` | `/admin/loans?tab=applications` |
  | CARD_APPLICATIONS | `cards.approve` | open card applications | `{n} under review` | `/admin/cards?tab=applications` |
  | OVERDUE_EMIS | `loans.view` | loans with an OVERDUE instalment | `oldest {n} days past due` or `None overdue` | `/admin/loans?tab=overdue` |

### 5.2 Customers

```
AdminCustomerListItem = { id, customerNumber|null, name, email, mobileMasked: "XXXXXX4187",
    tier: "CLASSIC"|"PRIVILEGE"|"WEALTH"|null, relationshipValuePaise, status: CustomerStatus,
    kycStatus, activated, createdAt, lastLoginAt: ISO|null }
   // relationshipValuePaise = sum of balancePaise of the customer's ACTIVE SAVINGS/CURRENT/SALARY
   //   accounts (the same sum Module 02 uses for tier). tier = tierFor(sum), null if not activated.
   // lastLoginAt = newest LOGIN_SUCCESS audit entry for the customer.
GET /admin/customers?q&status&kycStatus&activated&sort&page&pageSize
   status: comma list of CustomerStatus. kycStatus: comma list of KycStatus. activated: true|false.
   sort: createdAt_desc (default) | name_asc | value_desc | lastLogin_desc
→ Page<AdminCustomerListItem> & { counts: { total, active, debitFrozen, totalFrozen, closed } }
   // counts ignore the status filter, honour q, kycStatus and activated

AdminCustomer = { id, customerNumber|null, name, firstName, lastName, email, mobile, upiId|null,
    createdAt, emailVerified, mobileVerified, kycStatus, activated,
    status: CustomerStatus, statusReason|null, statusChangedAt|null, statusChangedBy: AdminRef|null,
    tier|null, relationshipValuePaise, rm: { name }|null,
    summary: { accounts, activeCards, activeLoans, activeDeposits },
    allowedTransitions: CustomerStatus[],     // legal from the current state AND the admin may do AND activated
    closeBlockers: CloseBlocker[] }           // [] unless the admin holds customers.close and status != CLOSED
CloseBlocker = { code: "BALANCE_NOT_ZERO"|"HOLD_PRESENT"|"ACTIVE_LOAN"|"ACTIVE_DEPOSIT"|"PAYMENT_IN_FLIGHT"|"OPEN_APPLICATION",
                 message, count?: number, amountPaise?: number }
GET /admin/customers/:id → AdminCustomer                                   404 unknown

GET /admin/customers/:id/holdings
→ { accounts: AdminAccountRow[], cards: AdminCardRow[], loans: AdminLoanRow[], deposits: AdminDepositRow[] }
   // all of the customer's rows, newest first; accounts are bank accounts only (see §5.3)

GET /admin/customers/:id/kyc
→ { kycStatus, submissions: { id, status, submittedAt, reviewedAt|null, reviewedBy: AdminRef|null,
                              reviewerNote|null, autoChecks: { passed, total }|null }[] }   // IN_PROGRESS drafts excluded

POST /admin/customers/:id/status   [Idempotency-Key, required]
     { toStatus: CustomerStatus, reason: string (3–500, trimmed) }
→ 200 AdminCustomer & { closed?: { accountsClosed, cardsBlocked, schedulesCancelled } }   // `closed` only when toStatus = CLOSED
     400: validation, missing key
     403: PERMISSION_DENIED (§4.3)
     404: unknown id
     422: CUSTOMER_NOT_ACTIVATED | INVALID_TRANSITION | CLOSE_BLOCKED { blockers: CloseBlocker[] }
```
Side effects of a successful call: audit (§7), a customer notification for
freeze and restore (`ACCOUNT_RESTRICTED` "Your account has a restriction" body
"Some actions are on hold. Please contact NEXUS support." / `ACCOUNT_RESTORED`
"Your account restriction was lifted" body "Everything is back to normal."),
none for close.

### 5.3 Accounts

```
AdminAccountRow = { id, accountNumber, customer: CustomerRef, type: "SAVINGS"|"CURRENT"|"SALARY",
    status: "ACTIVE"|"CLOSED", isPrimary, balancePaise, availablePaise, holdPaise, overdraftLimitPaise, openedAt }
   // availablePaise = balance + overdraft − hold (Module 02 §5)
   // Only BANK_ACCOUNT_TYPES. SYSTEM, CREDIT_CARD and DEPOSIT ledger accounts are not listed;
   // GET /admin/accounts/:id for those answers 404.
GET /admin/accounts?q&type&status&customerId&sort&page&pageSize
   q: account number, customer name, customer number. sort: openedAt_desc (default) | balance_desc
→ Page<AdminAccountRow> & { counts: { total, active, closed, totalBalancePaise } }   // counts honour q, type, customerId

GET /admin/accounts/:id
→ AdminAccountRow & { ifsc, branch, interestRateBps, customerStatus: CustomerStatus }

AdminPosting = { id, journalEntryId, reference, journalType, valueDate, createdAt, description,
                 narration, amountPaise (signed), balanceAfterPaise }
   // valueDate (here and on AdminJournalRow) is the stored instant as an ISO timestamp, not a date-only string
GET /admin/accounts/:id/postings?from&to&type=all|credit|debit&page&pageSize   (newest first; pageSize default 25)
→ Page<AdminPosting>
```

### 5.4 Payments and ledger

```
AdminPayment = { id, reference, utr|null, createdAt, completedAt|null, customer: CustomerRef,
    fromAccountNumber, kind: "TRANSFER"|"UPI"|"BILL"|"CARD_BILL",
    mode: "INTERNAL"|"NEFT"|"IMPS"|"RTGS"|"UPI"|"BILLPAY", payeeName,
    status: "AWAITING_OTP"|"PROCESSING"|"SUCCESS"|"FAILED",
    failureCode|null, failureReason|null, amountPaise, feePaise, remarks|null }
GET /admin/payments?q&status&kind&mode&minAmountPaise&maxAmountPaise&from&to&customerId&accountId&sort&page&pageSize
   q: reference, UTR, payee name, customer name, customer number, from-account number.
   from/to filter `createdAt` (IST dates). status/kind/mode: comma lists. sort: createdAt_desc (default) | amount_desc
→ Page<AdminPayment> & { counts: { all, awaitingOtp, processing, success, failed } }
   // counts honour every filter except `status`

GET /admin/payments/:id
→ AdminPayment & { toAccountNumber|null, upiId|null, billerName|null, consumerNumber|null,
                   cardLast4|null, scheduledTransferId|null,
                   journal: AdminJournalDetail|null,        // null if no money moved (FAILED, AWAITING_OTP)
                   audit: AdminAuditEntry[] }                // entries with metadata.paymentId = id, oldest first
```
`failureReason` labels (server table; the dashboard groups by this label):

| `failureCode` | Label |
|---|---|
| `INSUFFICIENT_FUNDS` | Insufficient balance |
| `LIMIT_DAILY_EXCEEDED`, `LIMIT_IMPS_MAX`, `LIMIT_RTGS_MIN`, `LIMIT_NEW_BENEFICIARY` | Limit exceeded |
| `AUTH_FAILED` | Wrong OTP (3 attempts) |
| `ACCOUNT_RESTRICTED`, `DEBIT_FROZEN`, `ACCOUNT_FROZEN` | Account restricted |
| `ACCOUNT_CLOSED` | Account closed |
| `INVALID_UPI_ID` | Invalid UPI ID |
| any other | the code with `_` → space, sentence case |

```
AdminJournalRow = { id, reference, type: JournalType, description, category|null, valueDate, createdAt,
    amountPaise,            // sum of positive postings
    postingCount, balanced: boolean,          // balanced = sum of all postings is zero
    customers: CustomerRef[] }                // distinct owners of touched customer accounts, max 3
GET /admin/ledger?q&type&from&to&accountId&customerId&sort&page&pageSize
   q: reference, description, an account number touched. from/to filter `valueDate`. type: comma list of JournalType.
   sort: createdAt_desc (default) | amount_desc
→ Page<AdminJournalRow>

AdminJournalDetail = AdminJournalRow & {
    sumPaise: number,       // sum of all postings, must be 0 (`balanced` itself is on AdminJournalRow)
    payment: { id, reference }|null,
    postings: { id, account: { id, label, type, systemCode|null, customer: CustomerRef|null },
                amountPaise (signed), balanceAfterPaise, narration }[] }
   // account.label = systemCode ?? accountNumber
GET /admin/ledger/:id → AdminJournalDetail
```

### 5.5 Cards (read-only)

```
AdminCardRow = { id, customer: CustomerRef, kind: "DEBIT"|"CREDIT", product, status: "ACTIVE"|"LOCKED"|"BLOCKED",
    panLast4, expiry: "08/30", accountNumber, issuedAt, blockedAt|null, blockReason|null,
    creditLimitPaise|null, outstandingPaise|null }     // credit only: limit = ledger overdraft; outstanding = −balance
GET /admin/cards?q&kind&status&customerId&sort&page&pageSize
   q: panLast4, customer name or number. sort: issuedAt_desc (default)
→ Page<AdminCardRow> & { counts: { total, active, locked, blocked, debit, credit } }

GET /admin/cards/:id
→ AdminCardRow & { holderName,
    controls: { onlineEnabled, internationalEnabled, contactlessEnabled,
                atmLimitPaise, posLimitPaise, onlineLimitPaise, contactlessLimitPaise },
    pinSet: boolean, replacesCardId|null, applicationReference|null,
    recentTransactions: { id, createdAt, merchant, channel, amountPaise, status, declineCode|null,
                          declineText|null, international }[],        // last 20
    statements: { periodStart, periodEnd, dueDate, statementBalancePaise, minimumDuePaise }[] }  // credit only, last 6, else []
```
`declineText` uses the Module 03 `DECLINE_TEXT` table (plus `ACCOUNT_RESTRICTED`
"Card declined: account restricted").

### 5.6 Loans (read-only) and aging

```
AdminLoanRow = { id, loanNumber, customer: CustomerRef, productCode, productName, principalPaise,
    outstandingPrincipalPaise, rateBps, tenureMonths, emiPaise, status: "ACTIVE"|"CLOSED",
    closeReason: "REPAID"|"FORECLOSED"|null, disbursedOn, nextDueDate|null,
    overdue: boolean, daysPastDue: number, overdueAmountPaise,
    lastFailureReason: string|null, customerStatus: CustomerStatus }
   // daysPastDue = businessDate − dueDate of the oldest OVERDUE instalment (0 if none)
   // overdueAmountPaise = sum of emiPaise of OVERDUE instalments
   // lastFailureReason = failureText of the newest FAILED repayment attempt, only while the loan is overdue, else null
   // customerStatus = the borrower's current status (so the Overdue tab needs no per-row request)
GET /admin/loans?q&status&productCode&overdue&customerId&sort&page&pageSize
   q: loan number, customer name or number. overdue: true. sort: disbursedOn_desc (default) | outstanding_desc | dpd_desc
→ Page<AdminLoanRow> & { counts: { total, active, closed, overdue }, outstandingPrincipalPaise }

GET /admin/loans/aging    // ACTIVE loans with an OVERDUE instalment
→ { asOf: "YYYY-MM-DD",
    buckets: { key: "1-30"|"31-60"|"61-90"|"90+", label: "1–30 days"|"31–60 days"|"61–90 days"|"Over 90 days",
               loans, overduePaise }[4] }          // all four buckets always present

GET /admin/loans/:id
→ AdminLoanRow & { applicationId, applicationReference, processingFeePaise, emiDay, repaymentAccountNumber,
    instalments: { seq, dueDate, emiPaise, principalPaise, interestPaise, status, paidOn|null }[],
    repayments: { id, attemptedOn, kind: "EMI"|"FORECLOSURE", amountPaise, status: "SUCCESS"|"FAILED",
                  failureCode|null, failureText|null }[] }          // repayments newest first
```
`failureText`: `INSUFFICIENT_FUNDS` "Insufficient funds", `ACCOUNT_CLOSED`
"Account closed", `ACCOUNT_RESTRICTED` "Account restricted".

### 5.7 Deposits (read-only)

```
AdminDepositRow = { id, depositNumber, customer: CustomerRef, product: "REGULAR_FD"|"TAX_SAVER_FD"|"RECURRING",
    payout: "CUMULATIVE"|"QUARTERLY", principalPaise, paidInPaise, rateBps, openedOn, maturityDate,
    projectedMaturityPaise, status: "ACTIVE"|"MATURED"|"CLOSED_PREMATURE", linkedAccountNumber }
GET /admin/deposits?q&product&status&customerId&sort&page&pageSize
   q: deposit number, customer name or number. sort: openedOn_desc (default) | maturity_asc
→ Page<AdminDepositRow> & { counts: { total, active, matured, closedPremature, activePrincipalPaise } }

GET /admin/deposits/:id
→ AdminDepositRow & { tenureMonths, tenureExtraDays, instalmentPaise|null,
    accruedInterestPaise,          // floor(accruedMilliPaise / 1000)
    interestCreditedPaise, interestPaidOutPaise, closedOn|null, closingPayoutPaise|null,
    instalments: { seq, dueDate, amountPaise, status, paidOn|null }[] }   // RD only, else []
```

### 5.8 KYC (reshaped; paths and bodies of the decision routes unchanged — ADR-0036 §6)

```
KycQueueItem = { submissionId, customer: { id, name, customerNumber|null, email }, status: KycStatus,
    submittedAt, ageHours, autoChecks: { passed, total }|null, reasonInQueue: string, reviewedBy: AdminRef|null }
   // submittedAt = KycSubmission.updatedAt while PENDING_REVIEW; reviewedAt while ADDITIONAL_INFO_REQUESTED
   // reasonInQueue: ADDITIONAL_INFO_REQUESTED → "Waiting for customer: <reviewerNote>"
   //                else first autoChecks failure reason, else "Routine manual review"
GET /admin/kyc/queue?status&q&page&pageSize
   status: comma list of PENDING_REVIEW | ADDITIONAL_INFO_REQUESTED | APPROVED | REJECTED
           (default PENDING_REVIEW,ADDITIONAL_INFO_REQUESTED). q: customer name, number, email.
   order: oldest `submittedAt` first; if only decided statuses are requested, `reviewedAt` newest first
→ Page<KycQueueItem> & { counts: { pendingReview, additionalInfo, approvedToday, rejectedToday } }

KycDetail = { submissionId, status, submittedAt,
    customer: { id, name, customerNumber|null, email, mobile, kycStatus, activated },
    personalInfo: object, address: object, documents: object, nominee: object|null,   // as stored (sample data)
    checks: { code: "NAME_MATCH"|"DOCUMENT_FORMAT"|"FACE_MATCH"|"ADDRESS_CONSISTENCY"|"RISK_FLAG",
              label, passed: boolean, reason|null }[],          // always the five, in this order
    autoChecks: { passed, total, faceMatchPercent, riskFlags: string[] }|null,
    reviewerNote|null, reviewedBy: AdminRef|null, reviewedAt|null,
    previousSubmissions: { id, status, submittedAt, reviewedAt|null, reviewerNote|null }[] }   // same customer, newest first
GET /admin/kyc/:submissionId → KycDetail          404 unknown or IN_PROGRESS draft
POST /admin/kyc/:submissionId/approve      { note?: string ≤ 500 }          → KycDetail
POST /admin/kyc/:submissionId/reject       { reason: string 3–500 }         → KycDetail
POST /admin/kyc/:submissionId/request-info { note: string 3–500 }           → KycDetail
     404 unknown | 422 INVALID_STATE (not PENDING_REVIEW or ADDITIONAL_INFO_REQUESTED)
```
`checks[].passed` = no entry for that `code` in `autoChecks.failures`. Labels: Name
match (PAN vs Aadhaar), Document format, Face match, Address consistency, Risk
flags. Approve and reject still call `ActivationService.recompute`. Effects and
audit names (`KYC_APPROVED`, `KYC_REJECTED`, `KYC_ADDITIONAL_INFO_REQUESTED`) are
unchanged.

### 5.9 Applications (existing, cards-loans-deposits TD §5.6; deltas only)

- `GET /admin/applications` gains `q` (reference, customer name or number),
  `customerId` and `productCode` (comma list of `PL, HL, VL, ED, CC_SIGNATURE`; 400 otherwise).
- The application detail (and each list item) gains `eligibilityChecks:
  { label, result: "PASS"|"REVIEW"|"FAIL", detail }[]`, derived from the stored
  `recommendationReasons` and auto-check snapshot (nothing recomputed): Age, Credit
  score, then Repayment burden (FOIR) for loans or Monthly income for cards; a
  pre-approved offer has one PASS check "Pre-approved offer"; an unknown reason code
  becomes a REVIEW check with a readable label. `recommendationReasons` stays.
  Code: `applications/eligibility-checks.ts`. `status` accepts any comma list of `SUBMITTED, UNDER_REVIEW,
  APPROVED, DECLINED, DISBURSED` (default unchanged: SUBMITTED,UNDER_REVIEW).
- `POST /admin/applications/:id/approve` adds 422 `CUSTOMER_RESTRICTED` when the
  customer's status is not ACTIVE (checked inside the existing locked
  transaction, before posting). Decline is unaffected.
- Everything else (shapes, locking, idempotency, audit) is unchanged.

### 5.10 Roles and admin users

```
RoleView = { code, name, description, permissions: string[], userCount, activeUserCount }
PermissionView = { code, module, label, description }
GET /admin/roles → { roles: RoleView[], permissions: PermissionView[] }
   // roles in the order of §4.1; permissions in catalog order, so the matrix is roles × permissions

AdminUserView = { id, name, role: { code, name }, status: "ACTIVE"|"SUSPENDED", statusReason|null,
                  createdAt, lastActionAt: ISO|null }       // lastActionAt = newest audit entry with actorId = id
GET /admin/users?q&roleCode&status&page&pageSize            (q: name or id; default pageSize 20)
→ Page<AdminUserView> & { counts: { total, active, suspended } }

POST /admin/users { name: string, roleCode: string } → 201 AdminUserView
     name: 2–60 chars, letters, spaces and . ' -   (id = "adm-" + lower-case name, spaces → "-")
     422: NAME_INVALID | UNKNOWN_ROLE | ADMIN_EXISTS (same loginKey or same id)
POST /admin/users/:id/role       { roleCode, reason (3–500) } → AdminUserView
     404 | 422: UNKNOWN_ROLE | INVALID_STATE (already that role) | SELF_CHANGE_FORBIDDEN | LAST_IAM_ADMIN
POST /admin/users/:id/suspend    { reason (3–500) }           → AdminUserView
     404 | 422: INVALID_STATE (already suspended) | SELF_CHANGE_FORBIDDEN | LAST_IAM_ADMIN
POST /admin/users/:id/reactivate { reason (3–500) }           → AdminUserView
     404 | 422: INVALID_STATE (already active)
```
Writes run in one transaction with the audit entry. `LAST_IAM_ADMIN` is checked
with the admin_users rows locked `FOR UPDATE`, so two concurrent suspensions
cannot both succeed.

### 5.11 Audit log (read-only)

```
AdminAuditEntry = { id, createdAt, actorType: "CUSTOMER"|"ADMIN"|"SYSTEM", actorId|null,
    actorName: string,            // admin → AdminUser.name; customer → "First Last"; SYSTEM → "System"; unknown → actorId
    actorRole: string|null,       // role name, from metadata.role, admins only
    action, actionLabel, reason|null, customer: CustomerRef|null, metadata: object|null }
GET /admin/audit-log?from&to&actorType&actorId&action&customerId&q&page&pageSize
   from/to: IST dates inclusive. actorType: CUSTOMER|ADMIN|SYSTEM (comma list). action: comma list of codes.
   q: contains, over action and reason. pageSize default 25. Order: createdAt desc, id desc (fixed).
→ Page<AdminAuditEntry>

GET /admin/audit-log/actions → { actions: { code, label }[] }     // union of the catalog (§7) and DISTINCT action in the table, by label

GET /admin/audit-log/export.csv?<same filters as the list, no paging>      [audit.export]
→ 200 text/csv; charset=utf-8, Content-Disposition: attachment; filename="audit-log-YYYYMMDD.csv"
   columns: id,createdAt,actorType,actorId,actorName,action,customerId,customerNumber,reason,metadata
   max 10,000 rows, newest first; past the cap the header `X-Export-Truncated: true` is set.
   cells starting with = + - @ are prefixed with '
   writes AUDIT_LOG_EXPORTED (§7) after the rows are selected
```

## 6. Enforcement of customer status in Modules 02 and 03 (changes to existing code)

### 6.1 `CustomerStatusService` (`customer-identity/customer-status/`)
- `customerStatusMachine` (pure): `canTransition(from, to)`, `closeBlockers(facts)`.
- `change(admin, customerId, toStatus, reason)`: the §5.2 call. The `Idempotency-Key` is
  handled by the controller (`IdempotencyService.run`, scope `admin:<id>`), which also builds the
  response with `AdminCustomerViewService.get` (the same builder `GET /admin/customers/:id` should use).
- Guards for other modules (each throws `BankingRuleError` → 422):
  - `assertActive(customerId, tx?)`: status must be ACTIVE, else (including CLOSED)
    `CUSTOMER_RESTRICTED` ("This isn't available while your account has a
    restriction. Please contact NEXUS support.").
  - `assertCanDebit(customerId, tx?)`: status ACTIVE, else `DEBIT_FROZEN` for
    DEBIT_FROZEN, `ACCOUNT_FROZEN` for TOTAL_FROZEN.
  - `assertCanCredit(customerId, tx?)`: not TOTAL_FROZEN (`ACCOUNT_FROZEN`).
  CLOSED never reaches these (blocked at `ActivatedGuard`).

### 6.2 Locking
The status change takes, in order: the per-customer advisory lock (ADR-0025 §7),
the customer row `FOR UPDATE`, the customer's accounts `FOR UPDATE` in id order
(LedgerService's order). Because `LedgerService` locks accounts first and reads
the owner status afterwards in the same transaction, a posting either completes
before the status change reads balances (and close checks see its effect), or
starts after it commits and sees the new status. No interleaving.

### 6.3 Ledger rule (`ledger-core.ts`, `ledger.service.ts`)
- `AccountState` gains `restriction: "NONE" | "DEBIT_FROZEN" | "TOTAL_FROZEN"`.
  `LedgerService.postIn` selects each non-system account's owner status in the
  same query after the `FOR UPDATE` (join `customers`).
- `applyLines(accounts, lines, journalType)` adds this step after the closed-account
  check and before the funds check:
  - skip entirely when `journalType = REVERSAL`
  - consider only accounts whose `type` is SAVINGS, CURRENT, SALARY or CREDIT_CARD
    and whose owner exists (system and DEPOSIT accounts are exempt)
  - `TOTAL_FROZEN` and any line on the account → `BankingRuleError('ACCOUNT_FROZEN')`
  - `DEBIT_FROZEN`, the account's **net** movement in the entry `< 0`, and
    `journalType != FEE` → `BankingRuleError('DEBIT_FROZEN')`
- `PostInput` already carries `type`, so the signature change is internal.

### 6.4 Pre-checks and error mapping (so the customer sees plain text)

| Where | Change |
|---|---|
| `ActivatedGuard` | Customer `CLOSED` → 403 `{ code: "ACCOUNT_CLOSED", message: "This account is closed." }` |
| `AuthService.login` | Customer `CLOSED` → 403 `ACCOUNT_CLOSED` (after password check) |
| `PaymentsService` quote, create | `assertCanDebit(customerId)` first |
| `SchedulesService.create`, `confirm` | `assertCanDebit` |
| `PaymentsService.execute` (also scheduled runs) | a `BankingRuleError` `DEBIT_FROZEN` or `ACCOUNT_FROZEN` from the ledger → payment `FAILED`, `failureCode = ACCOUNT_RESTRICTED`, no money moves |
| `AccountsService.openAccount` | `assertActive` |
| Application submit (cards, loans), pre-approved confirm, `product-actions` create for DEPOSIT_OPEN | `assertActive` |
| Loan foreclosure action create | `assertCanDebit` |
| Deposit premature-withdrawal action create | `assertCanCredit` |
| `CardPurchaseService.simulate` | a ledger `DEBIT_FROZEN`/`ACCOUNT_FROZEN` inside the purchase transaction becomes a recorded decline `ACCOUNT_RESTRICTED` (text "Card declined: account restricted"), like any other decline |
| Admin `applications/:id/approve` | `CUSTOMER_RESTRICTED` (§5.9) |
| EMI job, RD instalment job | catch the two codes → failed attempt `ACCOUNT_RESTRICTED`; normal OVERDUE and daily retry |
| Deposit interest payout and maturity jobs, savings interest credit | catch `ACCOUNT_FROZEN` → skip this run, no state change, retried next run |
| `BankingController.overview` | `customer.restriction: null | "DEBIT_FROZEN" | "TOTAL_FROZEN"` |

Customer-facing messages (frontend maps `code` → text):

| code | Text |
|---|---|
| `DEBIT_FROZEN` | Payments from your account are on hold. Please contact NEXUS support. |
| `ACCOUNT_FROZEN` | Your account is frozen. Please contact NEXUS support. |
| `CUSTOMER_RESTRICTED` | This isn't available while your account has a restriction. Please contact NEXUS support. |
| `ACCOUNT_CLOSED` | This account is closed. |
| `ACCOUNT_RESTRICTED` (failure / decline) | Account restricted |

Customer banner (new, in the customer shell): `DEBIT_FROZEN` "Some payments from
your account are on hold. Please contact NEXUS support."; `TOTAL_FROZEN` "Your
account is frozen. Please contact NEXUS support." Neither reveals a reason.

### 6.5 Other existing-code changes
1. **`AdminBootstrapService`:** seed users only if missing; never overwrite an
   existing user's `roleCode` or `status`. Roles keep being overwritten from code.
2. **`KycAdminService` / `KycAdminController`:** reshape to §5.8; `BadRequest` →
   422 `INVALID_STATE`; DTO lengths 3–500. Clarifications made in code: ids are
   `ParseUUIDPipe` (400); the three decisions keep their existing 201 status; decisions run in one
   transaction with the audit row (ADR-0037); KYC timestamps are real time, so `ageHours` and
   `approvedToday`/`rejectedToday` use real now, not the sandbox clock; `submittedAt` of a decided
   row is the submission's `createdAt` (its `updatedAt` moves at the decision); decided-only queues
   sort `reviewedAt` newest first with legacy null `reviewedAt` last.
3. **Applications admin service:** `q`, `customerId`, `CUSTOMER_RESTRICTED`. The list
   response also carries `page` and `pageSize`; `page`/`pageSize` out of range are 400 (were clamped);
   an unknown `status` value is still ignored (unchanged).
4. **`AuditService`:** add read helpers only (`query(filters)`, `distinctActions()`).
   Still no update or delete.
5. **`AdminRoleGuard` / `PermissionGuard`:** unchanged.

## 7. Audit events

`AuditLogEntry` is append-only (ADR-0005). Every ADMIN entry has
`actorId = AdminUser.id` and `metadata.adminId` and `metadata.role`.

**New in Module 06:**

| action | Actor | `customerId` | `reason` | `metadata` (besides adminId, role) | Label |
|---|---|---|---|---|---|
| `CUSTOMER_STATUS_CHANGED` | ADMIN | the customer | the reason | `{ from, to }` | Customer status changed |
| `ACCOUNT_CLOSED` | SYSTEM | the customer | – | `{ accountId, cause: "CUSTOMER_CLOSED", adminId }` | Account closed |
| `CARD_BLOCKED` (existing) | SYSTEM | the customer | – | `{ cardId, panLast4, cause: "CUSTOMER_CLOSED", blockReason: "DAMAGED", adminId }` | Card blocked |
| `SCHEDULED_TRANSFER_CANCELLED` | SYSTEM | the customer | – | `{ scheduleId, cause: "CUSTOMER_CLOSED", adminId }` | Scheduled transfer cancelled |
| `ADMIN_USER_CREATED` | ADMIN | null | – | `{ targetAdminId, roleCode }` | Admin user added |
| `ADMIN_USER_ROLE_CHANGED` | ADMIN | null | the reason | `{ targetAdminId, from, to }` | Admin role changed |
| `ADMIN_USER_SUSPENDED` | ADMIN | null | the reason | `{ targetAdminId }` | Admin suspended |
| `ADMIN_USER_REACTIVATED` | ADMIN | null | the reason | `{ targetAdminId }` | Admin reactivated |
| `AUDIT_LOG_EXPORTED` | ADMIN | null | – | `{ filters, rowCount, truncated }` | Audit log exported |

**Existing, unchanged** (shown in the viewer with these labels): KYC_APPROVED
"KYC approved", KYC_REJECTED "KYC rejected", KYC_ADDITIONAL_INFO_REQUESTED "KYC
information requested", APPLICATION_REVIEW_STARTED "Application review started",
APPLICATION_APPROVED "Application approved", APPLICATION_DECLINED "Application
declined", APPLICATION_SUBMITTED, APPLICATION_STATUS_CHANGED, LOGIN_SUCCESS
"Signed in", CARD_* , LOAN_*, EMI_*, DEPOSIT_*, RD_*, PRODUCT_ACTION_* (labels in
Module 03 §10), plus every Module 01 and 02 action in the table. The catalog in
`admin/audit/audit-actions.ts` maps code → label; any code not in it renders as
the code with `_` → space in sentence case. The catalog is not a gate: unknown
codes are still shown and filterable.

**Not audited:** reads (ADR-0031 §7), and any rejected call (BR-8).

## 8. Frontend

### 8.1 Design tokens (admin) — from `AdminNav` / `AdminDashboard` / `AdminCustomers`

The admin console uses the **v1 palette drawn in the Admin artboards**, not the
customer v2 palette. Add an `admin` colour group to `tailwind.config.ts` and use
it only under `/admin` (customer tokens such as `canvas #F4F6FB`, `border
#DCE2EE`, `slate-600 #3D4659` stay for customer pages).

| Token (suggested name) | Value | Use |
|---|---|---|
| `admin-canvas` | `#F6F8FC` | page background, table header, search box |
| `admin-surface` | `#FFFFFF` | cards, header, tables |
| `admin-border` | `#E3E8F2` | card and header borders |
| `admin-divider` | `#EEF1F7` | table row separators, list rows |
| `admin-input-border` | `#CBD3E1` | inputs, selects, secondary buttons |
| `admin-ink` | `#101B35` | text, sidebar background |
| `admin-ink-2` | `#2B3550` | secondary strong text |
| `admin-muted` | `#5A6478` | labels, helper text |
| `admin-faint` | `#9AA3B5` | decorative only |
| `admin-blue` / `-hover` | `#315CF5` / `#2447C9` | primary actions, links, active tab underline |
| `admin-blue-soft` / `-ink` | `#EEF2FF` / `#2447C9` | soft chip, "Review" button |
| `admin-selected` | `#F5F7FF` | selected row or option |
| `admin-teal` | `#16B8A6` | logo dot, avatar, NEFT line |
| `admin-amber` | `#F2A33A` | RTGS line |
| `admin-success` | `#12805C` | approve button, up delta |
| `admin-danger` | `#C8312F` | destructive button, down delta |
| Sidebar | bg `#101B35`; text `#C3CBDC` (active `#FFFFFF`); group title `#8E99B2`; active item bg `#1E2A4D`; badge bg `#2E3A5C`; sub-brand text `#9AA9C7` | `AdminSidebar` |
| Chip pairs (bg / fg) | ok `#E7F6EF/#0E6B4C` · warn `#FEF3E2/#8A4108` · fail `#FDECEC/#A52422` · neutral `#EEF1F7/#2B3550` · info `#EEF2FF/#2447C9` · dark `#101B35/#FFFFFF` | `StatusChip` variants |
| Notice bg / border | success `#E7F6EF / #B5E3CF` · danger `#FFF8F8 / #F5C2C1` · amber `#FEF3E2` (text `#8A4108`) · info `#EEF2FF` (text `#1E2F7A`) | banners |

Type and shape (Inter 400/500/600/700, `font-variant-numeric: tabular-nums` on
the whole console):

| Element | Spec |
|---|---|
| h1 | 22px / 600 |
| Subtitle under h1 | 13px, `admin-muted` |
| Card title (h2) | 16px / 600 (15px inside tab sections) |
| KPI value / label / delta | 22px / 600, letter-spacing −0.01em · 12px muted · 12px / 600 coloured |
| Card | white, 1px `admin-border`, radius 12px, padding 20px (KPI tile 14px 16px) |
| Table | 13px; `th` 11px / 600 muted, uppercase, tracking 0.04em, bg `admin-canvas`, padding 10px 8px (first 10px 16px); `td` padding 10px 8px, `border-top` 1px `admin-divider` |
| Input, select | height 36px, 1px `admin-input-border`, radius 8px, 13px |
| Buttons | secondary: height 36px, padding 0 14px, 1px `admin-input-border`, radius 8px, 600 13px · primary: bg `admin-blue`, white · danger tint: `#FDECEC / #A52422` · destructive: bg `#C8312F` white · success: bg `#12805C` white · decision buttons in review: height 42px · modal and form buttons: height 40px |
| Tabs | height 40px, padding 0 12px, 13px, active 600 `admin-ink` with 2px `admin-blue` underline, inactive 500 `admin-muted`, container bottom border 1px `admin-border`, scrolls horizontally |
| Header | height 56px, white, bottom border 1px `admin-border`, padding 0 24px |
| Sidebar | width 240px; item height 36px, radius 6px, padding 0 10px, 13px; group title 11px / 600 uppercase tracking 0.08em padding 14px 10px 6px; badge 11px / 700 white, radius 999px, padding 1px 7px |
| Main | padding 20px 24px 40px, column gap 16px |
| Chip | 11px / 600, padding 2px 8px, radius 999px (risk-style squares use radius 4px) |
| Drawer | 480px wide, right, padding 24px, overlay `rgba(16,27,53,0.45)`, shadow `0 12px 32px rgba(16,27,53,0.2)` |
| Modal | 460px, radius 16px, padding 24px, same overlay and shadow |
| Pagination | buttons 30px square, radius 6px, 1px `admin-border`; current page bg `admin-ink` white 600 |
| Chart palette | UPI `#315CF5`, IMPS `#101B35`, NEFT `#16B8A6`, RTGS `#F2A33A`, Other `#9AA3B5`; bars `#9DB4FF` with the highlighted bar `#315CF5` and a partial month at 0.6 opacity; progress track `#E3E8F2`, height 6–8px |

Layout rules: sidebar fixed at ≥1024px; below that it collapses behind a menu
button in the header. Tables sit in an `overflow-x: auto` wrapper with the
design's `min-width` (customers 980px, transactions 1000px, KYC 960px, loans
980px). No page-level horizontal scroll at any width. Focus rings 2px
`admin-blue`. All interactive controls are real buttons or links with labels
(the artboards' `aria-label` and `role="tablist"` usage is kept).

### 8.2 Frontend structure
- `frontend/lib/admin-api.ts`: typed client for every endpoint in §5, adding
  the `x-admin-id` header from the stored id (existing helper). Types in
  `frontend/lib/admin-types.ts` mirror §5 exactly.
- `frontend/components/admin/`: `AdminProvider` (calls `GET /admin/me`, exposes
  `admin`, `can(...perms)`, `navCounts`, polls `nav-counts` every 60 s),
  `AdminSidebar`, `AdminHeader`, `PageHeader`, `Card`, `KpiTile`, `DataTable`,
  `FilterBar` (search input + selects), `Pagination` (10/25/50), `StatusChip`,
  `AdminTabs` (`?tab=`), `Drawer`, `Modal`, `ReasonField`, `EmptyState`,
  `ErrorState`, `NoAccess`, `KeyValueList` (metadata), `LineChart`, `BarChart`,
  `ProgressBar` (hand-written SVG and divs, as the artboards; no chart library),
  `formatMoney`, `formatIst`.
- `frontend/components/shared/admin-shell.tsx` is replaced by the sidebar shell
  (same export name `AdminShell`). `/admin/login` is outside the shell.
- Guard: a page declares its required permissions. Missing → `NoAccess`
  ("You don't have access to this screen."). Tabs and buttons are rendered only
  when `can(...)` is true.
- API errors: 422 `message` is shown inline next to the action; 403
  `PERMISSION_DENIED` shows `NoAccess`; `ADMIN_UNKNOWN` clears the stored admin
  and returns to `/admin/login`.

### 8.3 Route list

| Route | Screen | Artboard | Permission to see |
|---|---|---|---|
| `/admin` | redirect to first visible item, or "no screens" page | AdminNav | any |
| `/admin/login` | sign-in (existing) | – | none |
| `/admin/dashboard` | Dashboard | AdminDashboard | `dashboard.view` |
| `/admin/customers` | Customer list | AdminCustomers (list) | `customers.view` |
| `/admin/customers/[id]?tab=accounts\|kyc\|transactions\|timeline\|status` | Customer profile | AdminCustomers (profile) | `customers.view` |
| `/admin/accounts`, `/admin/accounts/[id]` | Accounts | derived | `accounts.view` |
| `/admin/transactions?view=payments\|ledger&open=<id>` | Transactions + drawer | AdminTransactions | `transactions.view` |
| `/admin/cards?tab=cards\|applications`, `/admin/cards/[id]` | Cards | derived (+ AdminLoans table style) | `cards.view` (tab Cards), `cards.approve` (tab Applications) |
| `/admin/loans?tab=applications\|loans\|overdue`, `/admin/loans/[id]` | Loans | AdminLoans | `loans.view`, `loans.approve` (tab Applications) |
| `/admin/applications/[id]` | Application review (loan and card) | AdminLoans (Application review) | `loans.approve` or `cards.approve`, by type |
| `/admin/deposits`, `/admin/deposits/[id]` | Deposits | derived | `deposits.view` |
| `/admin/kyc`, `/admin/kyc/[submissionId]` | KYC queue, review | AdminKYC | `kyc.review` |
| `/admin/audit-log` | Audit Logs | AdminRoles (Activity logs) | `audit.view` |
| `/admin/users?tab=users\|roles\|matrix` | User & Role Management | AdminRoles | `users.manage` |

### 8.4 Screens: components, data, copy

Every screen: `PageHeader` (h1, optional subtitle, actions), content in `Card`s,
`ErrorState` ("We couldn't load this. Try again." with a Retry button) on a failed
fetch, and a loading skeleton. Empty tables show the design's line, "No
{things} match these filters." (Transactions: "No transactions match these
filters.").

**Shell / header** (AdminNav, AdminDashboard header). Logo svg (30px, white
rounded square, navy "N" path, teal dot) with "NEXUS BANK" and "Operations
Console". Groups and items per ADR-0034 with real badges. Header: search input
(aria-label "Search customers", placeholder "Customer name, number, mobile,
email", Enter opens `/admin/customers?q=`; only with `customers.view`), then on
the right the teal avatar with initials, the admin name (13px / 600) and the role
name (11px muted). A "Sign out" link. Cut: status pill, session timer, location.

**Dashboard** (`/admin/dashboard`, AdminDashboard). Title "Operations overview";
subtitle "{dd Mmm yyyy} · Data as of {HH:mm} IST · refreshes every 60 s".
- KPI grid `repeat(auto-fit, minmax(170px, 1fr))`, gap 12px: tiles per ADR-0033 §2
  (labels: "Total customers", "Activated customers", "Total deposits", "Loan
  portfolio", "Payments today", "Payment success rate", "Pending KYC", "Pending
  applications", "Admin users"). Sub-lines exactly as in ADR-0033; sub-line colour
  `admin-muted`, except "N restricted" and "N failed of M" shown in `admin-danger`
  when N > 0.
- Row 2 (grid `minmax(340px, 1fr)`): "Payment volume by method" card (span 2;
  subtitle "Last 7 days · ₹"; legend UPI, IMPS, NEFT, RTGS, Other; 720×220 SVG
  line chart, y-axis in ₹ with `en-IN` ticks, accessible `role="img"` label
  summarising the busiest method) and "Success rate by method" card (name, rate in
  `#0E6B4C` or `#8A4108` when < 99%, `· {n} payments`, 6px bar, bar colour
  `#16B8A6` or `#F2A33A` when < 99%; amber notice only under the ADR-0033 rule).
- Row 3: "Failed payments" card (span 2; h2 "Failed payments", count chip in
  `admin-danger` with the 7-day total, link "View all failed payments →" to
  `/admin/transactions?view=payments` with `status=FAILED`; table columns Payment
  (reference, time), Customer (name, number), Method, Reason, Amount) and "Work
  queues" card (rows: name, subline, large count; each links to its `href`).
- Row 4: "New customers per month" (bar chart, 6 months, current partial at 0.6
  opacity, value labels above bars), "Income · MTD" (total 28px / 600, two bars:
  "Fees & charges" `#315CF5` and "Loan interest" `#101B35`, each with its amount),
  "Failed payments by reason" (label and count rows, last 7 days).
- A tile or card whose section is `null` is not rendered. All sections null →
  `EmptyState` "No metrics are available for your role."

**Customers list** (AdminCustomers list). Title "Customers"; subtitle
"{total} customers · {n} restricted". Toolbar: search ("Customer name, number,
mobile, email"), selects "Status: any / Active / Debit freeze / Total freeze /
Closed" and "KYC: any / Verified / Pending / Info requested / Rejected /
In progress / Not started", Activated select. Table columns: Customer (name button
→ profile, masked mobile under it), Customer ID (`customerNumber`, "—" if none),
Segment (`tier`: Classic / Privilege / Wealth), Relationship value (right aligned,
600), KYC (chip), Status (coloured text as in the design, see chips below), Last
activity (`lastLoginAt`, relative "3 min ago" up to 24 h, then `dd Mon yyyy`,
"—" if none). Footer: "Rows per page" (10/25/50), "{from}–{to} of {total}",
pagination. Cut: checkbox column, Columns menu, bulk bar, Export, Onboard
customer, Segment/Risk/Branch filters, Risk column.

**Customer profile** (AdminCustomers profile). Header card: avatar initials
(`#EEF2FF` / `#2447C9`, 56px), name h1, status chip, line "{customerNumber} ·
{mobile} · {email} · customer since {yyyy}". Buttons: "Change status" (primary
danger tint `#FDECEC/#A52422`, only with `customers.status` or `customers.close`,
opens the Status tab). Cut: "Add note", Risk badge, PAN in header.
Tabs (`?tab=`): **Accounts** (default), **KYC**, **Transactions**, **Activity
timeline**, **Status management**. "Transactions" needs `transactions.view`;
"Activity timeline" needs `audit.view`; "Status management" needs
`customers.status` or `customers.close`.
- *Accounts:* grid `repeat(auto-fit, minmax(260px, 1fr))` of cards from
  `holdings`: each card has title (e.g. "Savings · Privilege", "Fixed deposit",
  "Credit card · Signature", "Personal loan"), status chip, number line (account
  number, `FD 0042…`, `•• 4417`, loan number), 20px balance ("₹3,02,118",
  "₹1,14,000 due", "₹8,24,000 o/s"), and a meta line (rate and maturity, limit,
  EMI and days past due). Each card links to its admin detail page if the admin
  holds the matching view permission, otherwise it is plain.
- *KYC:* status chip, a list of submissions (submitted, decision, reviewer, note)
  with auto-check score; "Open review" links to `/admin/kyc/[id]` only with
  `kyc.review`.
- *Transactions:* the Payments table (columns: time, reference, payee, method,
  status, amount) for this customer, newest first, 10 rows, link "Open in
  Transactions →".
- *Activity timeline:* `<ol>` as the design: dot (12px; colours: admin action
  `#315CF5`, status change `#C8312F`, system `#5A6478`, customer `#12805C`), time
  (130px), bold action label, meta (actor name · reason). Loaded from
  `GET /admin/audit-log?customerId=` with "Load more".
- *Status management:* card max-width 720px, h2 "Customer status management".
  Fieldset legend "Action", radio cards (border 1.5px `#315CF5` and bg `#F5F7FF`
  when selected): "Keep active" ("No restriction" — shown as **"Restore access"**
  with the same description when the customer is currently frozen), "Debit freeze"
  ("Block all debits; credits allowed"), "Total freeze" ("Block all debits and
  credits"), "Close customer" ("Closes every account and blocks every card. Only
  possible when all balances are zero and nothing is outstanding."). Options not in
  `allowedTransitions` are disabled with a one-line reason; the current state is
  marked "Current". When `closeBlockers` is non-empty the Close option is disabled
  and lists each blocker's `message` below it. Label "Reason (visible in audit
  log)" with a 3-row textarea, 3–500 characters, counter. Info banner (bg `#EEF2FF`,
  text `#1E2F7A`, 12px): "This takes effect immediately and is recorded in the
  audit log with your name and role." Buttons: "Cancel" (secondary), and the
  confirm button: "Apply freeze" / "Apply total freeze" / "Close customer"
  (`#C8312F`) or "Restore access" (`#315CF5`). Success status (role=status, bg
  `#E7F6EF`, border `#B5E3CF`): "Status changed to {Debit freeze}. It has been
  recorded in the audit log." and the header chip updates. Close asks for
  confirmation in a modal ("Close {name}? This cannot be undone.", buttons
  "Cancel" and "Close customer"). 422 messages appear under the button.
  Cut: the maker-checker banner, "Submit for approval", "Freeze pending approval",
  prefilled reason.
- *Status chip labels / colours:* Active `#0E6B4C` on `#E7F6EF`; Debit freeze
  `#A52422` on `#FDECEC`; Total freeze `#FFFFFF` on `#101B35`; Closed `#2B3550` on
  `#EEF1F7`. KYC chips: Verified (APPROVED, ok), Pending (PENDING_REVIEW, info),
  Info requested (warn), Rejected (fail), In progress and Not started (neutral).

**Accounts** (derived; table style of AdminCustomers). List: search ("Account
number, customer name or number"), Type select, Status select; columns Account,
Customer, Type, Status chip, Balance, Available, Opened; summary row of `counts`
above the table ("{n} accounts · ₹{total} total balance"). Detail: header with
account number, type, status chip, customer link; tiles Balance, Available, On
hold, Interest rate; then "Postings" table (Date, Reference, Description, Debit,
Credit, Balance after) with Type filter (All / Credit / Debit) and date range;
the reference opens the ledger drawer when the admin has `transactions.view`.

**Transactions** (AdminTransactions). Title "Transaction management". View
switch rendered as the design's tabs: **Payments**, **Ledger entries**. Payments
view: status sub-tabs (the design's tab style with count chips): "All", "Awaiting
OTP", "Processing", "Success", "Failed" (counts from `counts`; Failed chip uses
`#C8312F` bg when > 0). Filter bar: search ("Reference, UTR, payee, customer,
account"), selects Method (All methods, UPI, IMPS, NEFT, RTGS, Internal, Bill
pay), Kind (All kinds, Transfer, UPI, Bill, Card bill), Amount (Any amount,
Above ₹2,00,000, Above ₹10,00,000), a date-range control. Columns: Timestamp,
Reference (blue button, opens drawer), Customer (name, number), Payee, Method,
Status chip, Amount (right, 600). Status chips: SUCCESS "Success" ok, PROCESSING
"Processing" warn, FAILED "Failed" fail, AWAITING_OTP "Awaiting OTP" neutral.
Ledger view: filters Type (JournalType multi), date range, search ("Reference,
description, account"); columns Timestamp, Reference, Type chip, Description,
Customers, Amount; a flagged row ("Unbalanced") in `fail` colours when
`balanced = false`.
Drawer (480px, `role="dialog"`, `aria-modal`, closes on ✕, Esc and overlay):
top line "{method} · {kind}" and reference as h2 (20px / 600); amount box (26px /
600) with status chip; `dl` two-column: Customer, Payee, Initiated, Completed,
Method, UTR, Reason (if failed), Fee, Remarks; "Postings" table (Account,
Narration, Amount, Balance after); "Audit history" list (time, bold action, actor).
No action buttons. Ledger drawer shows the postings and the linked payment.
Cut: tabs Pending/Failed/Reversed/Suspicious/Refunds/Reconciliation as drawn,
Export, Release, Open fraud case, Reverse, RRN, device.

**Cards** (derived). Tabs "Cards" (`cards.view`) and "Applications" (`cards.approve`).
Cards table: Card (product name and `•••• 4417`), Customer, Kind, Status chip
(Active ok, Locked warn, Blocked fail), Linked account / limit, Issued. Detail:
header, tiles (Status, Limit and Outstanding for credit), Controls list (Online,
International, Contactless on/off; ATM, POS, Online, Contactless limits), Recent
card transactions table (Time, Merchant, Channel, Amount, Status chip, decline
text), Statements table (credit). Applications tab: the application queue table
(see Loans) filtered to `type=CREDIT_CARD`.

**Loans** (AdminLoans). Title "Loan operations". Tabs: **Applications**
(`loans.approve`), **Loans** (`loans.view`), **Overdue EMIs** (`loans.view`).
- *Applications:* four stat tiles (design's `stages` style): "Submitted",
  "Under review", "Approved today", "Declined today" (from `counts`, sublines blank
  except none). Filter: status chips (Open default, All), Product, search ("Reference
  or customer"). Table columns: Application (reference blue button → review,
  submission date under it), Applicant, Product, Amount (right), Sandbox score
  (green `#0E6B4C` ≥ 750, amber `#8A4108` 680–749, red `#A52422` < 680), FOIR ("42%"
  or "—"), Recommendation chip (Approve ok, Refer warn, Decline fail), Status chip.
  Cut: CIBIL naming, SLA column, stage names from the design.
- *Application review* (`/admin/applications/[id]`, AdminLoans review): header card
  "{reference} · {customer}" with a summary line ("Personal loan ₹6,00,000 · 36
  months · 10.49% · submitted 12 Nov 2026, 10:42") and a status chip. Three cards in
  `minmax(300px, 1fr)`: "Eligibility assessment" (rows: Age with policy note,
  Declared monthly income, Sandbox score, FOIR incl. this EMI, Existing EMIs; each
  with PASS / REVIEW / FAIL coloured text from the recommendation reasons; footer
  strip in `#E7F6EF/#0E6B4C`: "Auto-recommendation: Approve" or Refer / Decline with
  the reasons), "Applicant" (customer name and link with `customers.view`, number,
  employment type, income, disbursal account), and "Decision" (h3 "Decision", a
  timeline of Submitted / Under review / Decided with times and the admin's name,
  label "Credit note" with textarea 3–500, for cards a "Credit limit" stepper
  prefilled with `recommendedLimitPaise`, ₹30,000–₹10,00,000 step ₹10,000).
  Buttons (height 42px): "Start review" (secondary, when SUBMITTED), "Decline"
  (`#FFFFFF` bg, `#F5C2C1` border, `#A52422` text), "Approve" (`#12805C`). Override
  warning when the decision differs from the recommendation: "This goes against the
  auto-recommendation. It will be recorded as an override." After a decision the
  buttons are replaced by a status panel ("Approved. The loan was disbursed to XXXX
  4821." / "Approved. The card was issued." / "Declined."), with `decidedBy`, the
  note and an override flag. Cut: Document verification card, "Send back", approval
  workflow chain, "Undo".
- *Loans:* tiles "Active loans", "Outstanding", "Overdue", "Closed"; table columns
  Loan (number), Borrower, Product, Principal, Outstanding, EMI, Next due, Status
  chip (Active ok, Closed neutral, Overdue fail with "{n} days"). Row opens
  `/admin/loans/[id]`.
- *Overdue EMIs* (the design's "Repayment monitoring"): four aging tiles from
  `aging` (top border 4px: `#F2A33A`, `#B45309`, `#C8312F`, `#101B35`; amount in
  full rupees, "{n} loans"); table "Overdue instalments" columns Loan, Borrower, Days
  past due (bold, red when ≥ 31), Last failure reason (`failureText`), Overdue
  amount, "Customer status" (shows "Debit freeze" when relevant, which explains the
  failure). Cut: "Next action", SMA names, GNPA.
- *Loan detail:* header, tiles (Principal, Outstanding, EMI, Rate), Instalments
  table (No., Due, EMI, Principal, Interest, Status chip, Paid on), Repayment
  attempts table.

**Deposits** (derived). Table: Deposit (number), Customer, Type (Fixed deposit /
Tax-saver FD / Recurring), Principal, Rate, Opened, Matures, Status chip (Active
ok, Matured neutral, Closed early warn). Detail: tiles (Paid in, Rate, Projected
maturity, Accrued interest), facts (payout, linked account, tenure), and for RD an
Instalments table.

**KYC & Compliance** (AdminKYC). Title "KYC & Compliance". No tabs (AML, Risk,
Reports are cut), so the page opens straight on the queue.
- *Queue:* four tiles "Pending review", "Awaiting customer info", "Approved today",
  "Rejected today" (from `counts`); status filter chips (Open default, Approved,
  Rejected); table columns Application (submission id short form), Applicant (name,
  email), Auto-checks ("4 of 5 passed", green when all passed, amber when 4, red
  fewer), Reason in queue, Age ("2 d 4 h", red when > 48 h, amber > 24 h), "Review"
  button (`#EEF2FF` bg, `#2447C9`, 30px). Cut: Video KYC and Auto-approved tiles,
  City and Type columns, SLA breached tile.
- *Review* (`/admin/kyc/[submissionId]`): header card "{customer} · {customer
  number}" with subtitle ("Submitted {date} · in queue {2 d 4 h}") and a status chip
  (Manual review warn, Approved ok, Rejected fail, Info requested warn). Two columns
  (`minmax(320px, 1fr)`): left "Declared documents" with the design's button
  group ("PAN card", "Aadhaar", "Address", "Nominee") switching a key/value panel of
  the stored sample data (PAN and Aadhaar shown in full here), previous submissions
  list below; right "Automated checks" (the five `checks` rows: label, PASS in
  `#0E6B4C` / FAIL in `#A52422`, reason under it), "Screening" lines ("Face match"
  with the percentage, "Risk flags" with the list or "None"), then the decision
  area. Buttons (height 42px): "Reject" (white, `#F5C2C1` border, `#A52422` text),
  "Request more information" (secondary), "Approve KYC" (`#12805C`). Reject opens
  the design's modal ("Reject KYC for {name}?", label "Reason", select of presets
  "Name mismatch between PAN and Aadhaar", "Document tampered", "Face match below
  threshold", "Other (describe below)" plus a textarea 3–500; line "The customer is
  notified and can resubmit. This decision is logged.", buttons "Cancel" and "Reject
  KYC" `#C8312F`). Request-more-information opens a similar modal with a required
  note. Approve has an optional note. After a decision, a status panel replaces the
  buttons ("KYC approved. {name}'s account activation was recalculated." / "KYC
  rejected."). Cut: Undo, image viewer, Zoom/Rotate/Compare, OCR table, CKYCR text,
  "re-apply after 7 days".

**Audit Logs** (AdminRoles Activity logs). Title "Audit log"; subtitle "Append-only
record of customer, admin and system actions". Filter bar: date range, Actor type
select, Actor select (admin users), Action select (from `/actions`), Customer search
(by name or number, resolves to `customerId`), text search. Right: "Export CSV"
button (secondary, shown only with `audit.export`; notice "Showing the first 10,000
rows" when truncated). Table columns Time (`dd Mon, HH:mm:ss`), Actor (name, role
muted), Action (label; code in a title attribute), Target (customer name and number,
link with `customers.view`), Reason, and a chevron expander revealing `metadata` as
`KeyValueList`. Page size 25. Cut: IP·Device, Result, "tamper-evident".

**User & Role Management** (AdminRoles). Title "Users, roles & permissions".
Tabs: **Admin users**, **Roles**, **Permission matrix**.
- *Admin users:* toolbar (search "Name or ID", Role select, Status select, primary
  "Add admin user"); table columns Admin (initials avatar, name button, id muted),
  Role, Status chip (Active ok, Suspended fail), Last action (relative), row actions
  "Change role" and "Suspend" or "Reactivate" (hidden for the signed-in admin's own
  row). "Add admin user" modal: Name, Role select; errors inline (`ADMIN_EXISTS`
  "An admin with that name already exists.", `NAME_INVALID`). Change role modal
  (role select, required reason). Suspend and Reactivate modals (required reason;
  `LAST_IAM_ADMIN` "At least one active IAM Administrator is required.",
  `SELF_CHANGE_FORBIDDEN` "You can't change your own access.").
- *Roles:* cards (`minmax(...)`, from the design): role name, "{n} users", description,
  and the permission codes as small chips. No "Edit permissions".
- *Permission matrix:* read-only table (design's matrix table): rows permission label
  with the module as a group header, columns the five role names, a ✓ in
  `#12805C` (aria-label "Granted") or an empty cell. Note under the title: "Roles and
  their permissions are defined in code and change with a release." Cut: toggle bits
  V/C/A/X, dirty counter, SoD warning, "Submit for CISO approval", Discard.

## 9. Test plan (ADR-0008)

Backend tests live beside the code (`*.spec.ts` unit, `*.int.spec.ts`
integration, using the Module 02 harness: real AppModule on a random port, real
DB, scheduler disabled, `fetch` over HTTP, admin identity via `x-admin-id` with
the seeded names). Test data is not deleted (audit rows are append-only).

### 9.1 Test-first unit tests (written before the code, seen failing)
1. **`customer-status.machine.spec.ts`** — the full 4 × 4 transition table
   (every pair, allowed or not); `closeBlockers` for each blocker code, for
   several at once, and for none; CLOSED is terminal; same-state is invalid.
2. **`ledger-core.spec.ts` (extend)** — freeze rules: TOTAL_FROZEN rejects a
   credit-only entry and a debit-only entry (`ACCOUNT_FROZEN`); DEBIT_FROZEN
   rejects a net-negative entry (`DEBIT_FROZEN`), allows a net-positive entry, and
   allows the loan-disbursal shape (credit P, debit fee F, net positive);
   DEBIT_FROZEN allows a `FEE` entry; REVERSAL is exempt from both; SYSTEM and
   DEPOSIT accounts are exempt; a CREDIT_CARD purchase is blocked by DEBIT_FROZEN;
   an entry touching one frozen and one unfrozen customer is rejected; error codes
   are exact.
3. **`customer-status.service.spec.ts`** — permission refinement (§4.3) before
   any lock; `CUSTOMER_NOT_ACTIVATED`; check order; close effects (accounts closed,
   cards blocked with DAMAGED and no replacement, schedules cancelled, audit rows);
   a rejected change writes no audit entry and changes nothing.
4. **`admin-users.service.spec.ts`** — id generation, `ADMIN_EXISTS` (name and
   id collisions), `NAME_INVALID`, `SELF_CHANGE_FORBIDDEN`, `LAST_IAM_ADMIN` (incl.
   the concurrent case with two suspensions), `INVALID_STATE`, audit per action.
5. **`dashboard.service.spec.ts`** — each KPI against fixture rows (success rate
   with zero denominator is `null`; PROCESSING excluded from the rate but included
   in volume; method grouping; 7-day window edges on IST midnight; month
   partial flag; income sums only positive postings to the two system accounts;
   permission nulling per section).
6. **`audit-csv.spec.ts`** — column order, quoting of commas, quotes and
   newlines, formula-injection prefix, 10,000-row cap and the truncation header.
7. **`kyc-checks.mapper.spec.ts`** — the five `checks` derived from `failures`;
   `reasonInQueue` rules.
8. **`aging.spec.ts`** — bucket edges (1, 30, 31, 60, 61, 90, 91 days) and
   `daysPastDue` from the oldest OVERDUE instalment.

### 9.2 Integration test for every endpoint
One `describe` per route in §4.2 (file per controller). Each asserts at least:
the happy path with the exact response shape (keys and types from §5), one
validation or business error with its `code`, the permission boundary (a role
without the permission gets 403 `PERMISSION_DENIED`), and 404 for an unknown
id. In addition:

| Area | Cases that must exist |
|---|---|
| `GET /admin/me`, `nav-counts` | each seeded admin gets exactly its permissions; counts are `null` for roles without the permission and equal the DB counts otherwise |
| `GET /admin/dashboard` | per role, only permitted sections are non-null; numbers equal direct DB queries after creating fixtures (payments, loans, applications) |
| Customers list and detail | search by name, "first last", number, email, mobile; each filter; sort whitelist (400 on others); `counts`; masked mobile in list, full on detail; `allowedTransitions` and `closeBlockers` per role and state |
| `POST /customers/:id/status` | all legal transitions; every illegal pair → `INVALID_TRANSITION`; `CUSTOMER_NOT_ACTIVATED`; `CLOSE_BLOCKED` with each blocker; Compliance cannot close (403); Credit Manager cannot call it (403); missing key → 400; same key replayed → same response, one audit entry; reason too short → 400; concurrent opposite changes (one wins, the other sees the new state) |
| Freeze enforcement (cross-module) | with a real activated customer: DEBIT_FROZEN → transfer quote and create → 422 `DEBIT_FROZEN`; incoming transfer from another customer still lands; scheduled transfer run → payment FAILED `ACCOUNT_RESTRICTED`; EMI day → instalment OVERDUE with `ACCOUNT_RESTRICTED`; card purchase declined `ACCOUNT_RESTRICTED`; new application → `CUSTOMER_RESTRICTED`; reads still 200. TOTAL_FROZEN → incoming transfer fails and the sender's payment fails; interest/payout job skips; restore → everything works again. CLOSED → `ACTIVATED`-guarded route 403 `ACCOUNT_CLOSED`, login 403 |
| Accounts, payments, ledger | filters, `counts` honour filters, postings sum to 0 per entry, drawer detail includes postings and audit rows, SYSTEM account labels, 404 for non-bank account id |
| Cards, loans, deposits | list filters, detail shapes, aging buckets, `daysPastDue` after the sandbox clock advances past an overdue EMI |
| KYC | reshaped queue and detail shapes, `counts`, decisions still activate the customer, `INVALID_STATE` 422 (was 400), presets/length validation |
| Applications | `q`, `customerId`, scoping by permission unchanged, `CUSTOMER_RESTRICTED` on approve for a frozen customer, decline still works |
| Users and roles | list, create, role change, suspend then the suspended admin's next call is `ADMIN_UNKNOWN`, reactivate, guard rails, `GET /admin/roles` matches `ADMIN_ROLES` |
| Audit log | every filter; ordering; actor name resolution for admin, customer, system; `/actions`; CSV content, headers, truncation, `AUDIT_LOG_EXPORTED` written; Operations Manager (has `audit.view`, not `audit.export`) gets 403 on the export |

### 9.3 Fail-closed permission test per route
`admin-permissions.int.spec.ts`:
1. Enumerates every route registered under `/admin` and `/sandbox` from the Nest
   router and reads each handler's `@RequirePermission` / `@AllowAnyAdmin`
   metadata.
2. **Table equality:** the enumerated set (method, path, permissions) must equal
   §4.2 exactly (the spec embeds the table as data), so a new or changed route
   fails until the design is updated.
3. For every route: no `x-admin-id` → 403 `ADMIN_UNKNOWN`; an unknown name →
   403 `ADMIN_UNKNOWN`; a SUSPENDED admin → 403 `ADMIN_UNKNOWN`; for each seeded
   role that lacks all of the route's permissions → 403 `PERMISSION_DENIED` (the
   request is built with a valid UUID and body so the 403 can only come from the
   guard, not validation); for each role that holds one → not 403.
4. A test controller handler with no decorator mounted under `/admin` is refused
   (fail closed), as in `admin-rbac.int.spec.ts`.
5. The role matrix in the database equals §4.1 after bootstrap (boot twice;
   an edited user's role survives the second boot).

### 9.4 Audit append-only tests (`audit-append-only.spec.ts`)
- No route with method PUT, PATCH or DELETE has a path starting `/admin/audit-log`
  (and none anywhere under `/admin`).
- A source scan of `backend/src` fails if `auditLogEntry.update`, `updateMany`,
  `delete`, `deleteMany` or `upsert` appears anywhere.
- `AuditService` exposes no method named update, delete, remove or upsert.
- A live DB test: raw `UPDATE` and `DELETE` on `audit_log_entries` fail with the
  trigger's message.

### 9.5 Playwright (frontend/e2e)
UI-only specs mock `/api` with typed fixtures (`e2e/fixtures/admin/*.json`) and
do not need the backend. Full-stack `*-api.spec.ts` need the live backend and DB.

| Spec | Type | Covers |
|---|---|---|
| `admin-shell.spec.ts` | UI | sidebar groups and items per role fixture, badges only when > 0, no cut items anywhere (no "Fraud", "Insurance", "Marketing", "Reports", "Settings", "Payments" nav text), no-access page, "no screens" page, header content, no horizontal scroll at 1440, 1024 and 390 px |
| `admin-dashboard.spec.ts` | UI | each tile and panel renders from a fixture, null sections absent, money format, empty state |
| `admin-customers.spec.ts` | UI | list filters and pagination, profile tabs via `?tab=`, status form: disabled options with reasons, close blockers, reason validation, confirm modal for close, copy exactly as §8.4 |
| `admin-transactions.spec.ts` | UI | view switch, status sub-tabs with counts, drawer open and close (Esc, overlay, ✕), no action buttons in the drawer, failed reason shown |
| `admin-loans-cards.spec.ts` | UI | applications table, review page decision flow and override warning, card limit step, overdue tab |
| `admin-kyc.spec.ts` | UI | queue tiles and table, review checks, reject modal with presets, status panels |
| `admin-audit.spec.ts` | UI | filters, expander, export button only with `audit.export` |
| `admin-users.spec.ts` | UI | users table, modals, own row has no actions, roles cards, read-only matrix has no toggles |
| `admin-no-dead-ui.spec.ts` | UI | on every admin route, no `href="#"` links, no disabled controls without an explanatory text, no elements containing "Coming soon" (§9.6) |
| `admin-rbac-api.spec.ts` | full-stack | each seeded admin signs in and sees exactly its menus; a forbidden URL shows the no-access view and the API call returns 403 |
| `admin-customers-api.spec.ts` | full-stack | register and activate a customer; Operations Manager freezes (debit) → the customer's transfer is refused with the plain message and the banner shows; restore → transfer works; total freeze blocks incoming; close is blocked with a balance, allowed at zero; audit entry visible in the Audit screen with reason and role |
| `admin-kyc-api.spec.ts` | full-stack | submit KYC as a customer; Compliance Officer approves from the console; customer becomes activated; audit shows it (replaces the KYC admin steps in `kyc-flow-api.spec.ts`) |
| `admin-applications-api.spec.ts` | full-stack | customer applies for a loan and a card; Credit Manager reviews, approves and declines from the console; customer sees the result; frozen customer approval is refused |
| `admin-transactions-api.spec.ts` | full-stack | a customer payment and a failed payment appear in Payments; the drawer shows postings summing to 0 |
| `admin-users-api.spec.ts` | full-stack | IAM Administrator adds an admin, changes the role, suspends; the suspended admin can no longer sign in; audit shows all three |
| `admin-dashboard-api.spec.ts` | full-stack | tiles match values read through the same endpoints the other screens use (customer count equals the customers list `total`, pending KYC equals the KYC queue count) |
| `admin-audit-api.spec.ts` | full-stack | filters narrow results; CSV download (Compliance) has the header row and one row per entry; Operations Manager has no export button |

Existing specs updated: `admin-login-api.spec.ts`, `kyc-flow-api.spec.ts` and the
other `*-api` specs that read `/admin/kyc/queue` (new shapes), and
`visual-review.spec.ts` gains every admin route.

### 9.6 No-dead-UI check
`admin-no-dead-ui.spec.ts` visits every route in §8.3 as the role that sees most
of it and asserts: every link target exists (no `#anchor`-only hrefs, no 404 on
click-through for the first link of each kind), every button either performs its
action or is `disabled` next to visible text that says why, and the text of the
page contains none of: "Fraud", "AML", "Campaign", "Insurance", "Investments",
"Reconciliation", "Refund", "Reverse", "Maker", "CISO", "Export" (except on the
Audit screen with `audit.export`), "CIBIL", "Coming soon".

### 9.7 Verification gate (ADR-0008 §5, `docs/ai-assisted-development.md` §4)
Before Module 06 is "done": all tests above green; a live end-to-end smoke on a
running stack (register and activate a customer, approve KYC and a loan from the
console as the right roles, freeze and restore, close a zero-balance customer,
change an admin's role, export the audit log, check the dashboard matches the
database); `VISUAL_REVIEW=1 npx playwright test visual-review` screenshots at
1440, 1024 and 390 px with no console errors or horizontal overflow; a
`qa-reviewer` pass against `business-requirements.md` and this document.

## 10. Implementation split (two agents in parallel)

**The interface is §4.2 and §5.** Each agent works only from this document. Neither
changes the contract without updating it here first, in the same change, and
telling the other. Backend owns `backend/**`. Frontend owns `frontend/**`.
Frontend builds against typed fixtures (`frontend/e2e/fixtures/admin/*.json`,
generated from §5 examples) until the backend endpoints land, so neither blocks
the other. The fixtures are replaced by live calls in the `*-api` specs.

### 10.1 Backend work list (`backend-dev`)
Order matters for B1–B4; the rest can be done in any order and merged as ready.

1. **B1 Schema and constants.** Prisma changes (§2) and migration (including the
   audit trigger), `rbac.constants.ts` (new permissions, `ADMIN_ROLES`
   descriptions, permission catalog), `AdminBootstrapService` create-if-missing
   for users. Tests: bootstrap spec, matrix test (9.3 item 5).
2. **B2 Customer status core (test-first).** `customerStatusMachine`,
   `CustomerStatusService` (guards, `change`, close effects, locking, audit,
   notifications), then `POST /admin/customers/:id/status`. Tests 9.1 items 1 and 3.
3. **B3 Ledger freeze rule (test-first).** `ledger-core.ts` and `LedgerService`
   changes (§6.3), tests 9.1 item 2.
4. **B4 Freeze pre-checks and error mapping** across Module 02 and 03 (§6.4 table,
   including `ActivatedGuard`, login, payments, schedules, accounts, applications,
   product actions, card purchase, EMI and RD jobs, deposit and interest jobs,
   overview `restriction`). Cross-module integration tests from 9.2.
5. **B5 Read APIs: customers, accounts.** Controllers, services, DTOs, integration
   tests (§5.2, §5.3). Includes `holdings` and customer `kyc`.
6. **B6 Read APIs: payments and ledger** (§5.4), failure-label table.
7. **B7 Read APIs: cards, loans (incl. aging), deposits** (§5.5–5.7). Test 9.1 item 8.
8. **B8 KYC reshape** (§5.8, test 9.1 item 7) and update Module 01 integration tests.
9. **B9 Applications deltas** (§5.9).
10. **B10 Users and roles** (§5.10), test 9.1 item 4.
11. **B11 Audit log** read, actions, CSV export (§5.11, §7 catalog), tests 9.1 item 6
    and 9.4.
12. **B12 Dashboard and nav-counts** (§5.1), test 9.1 item 5.
13. **B13 Fail-closed permission test** (9.3), generated from §4.2. Written
    early (after B1) with the table, so each later route has to satisfy it.
14. **B14 Demo seed.** Extend `backend/scripts/seed-demo.mjs` so every screen has
    data: a frozen customer, a failed payment, an overdue EMI, open applications,
    a pending KYC, an admin-user change. No real credentials, sample data only.

### 10.2 Frontend work list (`frontend-dev`)
1. **F1 Tokens and shell.** Tailwind `admin` colour group, `AdminShell` with
   `AdminSidebar`, `AdminHeader`, `AdminProvider`, `NoAccess`, "no screens" page,
   `/admin` redirect; `admin-api.ts` and `admin-types.ts` from §5. Spec
   `admin-shell.spec.ts`.
2. **F2 Shared components** (§8.2): `DataTable`, `FilterBar`, `Pagination`,
   `StatusChip`, `AdminTabs`, `Drawer`, `Modal`, `ReasonField`, `KpiTile`,
   charts, `KeyValueList`, formatters.
3. **F3 Dashboard.**
4. **F4 Customers list and profile**, including the Status management form and the
   Accounts, KYC, Transactions and Timeline tabs.
5. **F5 Accounts.**
6. **F6 Transactions** with the drawer.
7. **F7 Loans, Applications and review; Cards; Deposits.**
8. **F8 KYC queue and review** (replace `app/admin/kyc/**`).
9. **F9 Audit Logs.**
10. **F10 User & Role Management.**
11. **F11 Customer app changes** (small): restriction banner in the customer shell
    from `overview.customer.restriction`; plain messages for the codes in §6.4;
    notification kinds `ACCOUNT_RESTRICTED` and `ACCOUNT_RESTORED`.
12. **F12 Tests:** the UI specs in 9.5, update the existing specs, add admin routes
    to `visual-review.spec.ts`; the full-stack specs once the backend endpoints exist;
    `admin-no-dead-ui.spec.ts`.

### 10.3 Integration points and hand-offs
- After **B1 + F1** the sidebar can be driven by real `GET /admin/me`.
- After **B2 + B4** the Status management form (F4) can be tested full-stack.
- After **B8** F8 can replace the old KYC pages; `kyc-flow-api.spec.ts` is updated
  in the same pull request as the backend reshape.
- A contract question goes to the lead agent; the answer is written into this
  document first.

## 11. Missing backend APIs (summary)

Existing and reused as is: `GET /admin/me`, `/admin/kyc/*` decisions (paths and
bodies), `/admin/applications*`, `/sandbox/*`.

New: `GET /admin/nav-counts`, `GET /admin/dashboard`; customers (`GET` list,
detail, holdings, kyc; `POST status`); accounts (list, detail, postings); payments
(list, detail); ledger (list, detail); cards (list, detail); loans (list, aging,
detail); deposits (list, detail); `GET /admin/roles`; users (`GET` list; `POST`
create, role, suspend, reactivate); audit log (list, actions, export.csv).

Changed: `GET /admin/kyc/queue` and `GET /admin/kyc/:id` (shapes, pagination,
counts), KYC invalid-state status (400 → 422), `GET /admin/applications` (`q`,
`customerId`), `POST /admin/applications/:id/approve` (`CUSTOMER_RESTRICTED`),
`GET /banking/overview` (`customer.restriction`), `ActivatedGuard` and login
(`ACCOUNT_CLOSED`), and the Module 02 and 03 pre-checks and jobs in §6.4.

## 12. Derived screens (not from the design) — owner review

- Accounts list and detail (design maps "Accounts" to the customer artboard).
- Cards and Deposits screens (listed in the design nav; no artboard).
- Cards "Applications" tab (loans queue pattern applied to card applications).
- Loans "Loans" (loan book) and "Overdue EMIs" tabs (built from real data in
  place of Disbursement and Portfolio analytics).
- Users screen "Admin users" modals (the design's Add employee has no form).
- Customer "Status management" reason form and close confirmation modal.
- Application review's card limit stepper and override warning (ADR-0021 rules;
  the design shows only a loan decision).
- Audit log filter bar and metadata expander (the design shows a plain table).
- The "no screens" and "no access" pages.
- Customer-side restriction banner and notification texts.
