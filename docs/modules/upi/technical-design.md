# Module 08: UPI Transactions — Technical Design

- Status: Draft (2026-12-02)
- Requirements: [business-requirements.md](business-requirements.md)
- Decisions: ADR-0042 (mobile app), ADR-0043 (simulated rail, one path),
  ADR-0044 (rules and values)
- Flow: [upi-flow.md](upi-flow.md) (sequence diagrams; keep in sync)

## 1. Conventions
- Money in integer paise (`BigInt` in Prisma, `number` in JSON), as Module 02.
- All UPI rules/values in `backend/src/modules/upi/upi.config.ts`.
- Every money-moving write: one `$transaction`, payment row `FOR UPDATE`,
  ledger entry, status change and primary audit row inside it (ADR-0037);
  notifications after commit.
- Errors are `BankingRuleError(code, message, details?)` → 422 with stable
  codes (listed in §5).

## 2. Data model (Prisma additions)

```prisma
enum PaymentStatus {            // existing; add:
  AWAITING_PIN                   // UPI only
  CANCELLED                      // UPI only
  EXPIRED                        // UPI only
  REVERSED                       // UPI only
}
enum OtpPurpose { UPI_PIN }      // add value
enum UpiSource { MANUAL QR COLLECT }
enum CollectStatus { PENDING APPROVED DECLINED CANCELLED EXPIRED }

model UpiHandle {
  id         String   @id @default(uuid())
  handle     String   @unique            // lower-case, e.g. "aarav.kapoor@nxbk"
  customerId String
  accountId  String                       // account it pays from / credits to
  kind       String                       // "NAME" | "MOBILE"
  isPrimary  Boolean  @default(false)
  createdAt  DateTime @default(now())
  @@index([customerId])
  @@map("upi_handles")
}

model UpiPin {
  accountId      String    @id
  customerId     String
  pinHash        String                   // sha256(salt:pin), ADR-0044 §2
  salt           String
  failedAttempts Int       @default(0)
  lockedUntil    DateTime?
  setAt          DateTime                 // starts the ₹5,000 cooling window
  @@map("upi_pins")
}

model UpiMerchant {
  handle   String @id                     // "bigbasket@nxbk"
  name     String                         // "BigBasket"
  category String                         // "Groceries"
  @@map("upi_merchants")
}

model UpiCollectRequest {
  id                 String        @id @default(uuid())
  requesterId        String                 // customer asking for money
  requesterHandle    String
  payerId            String
  payerHandle        String
  amountPaise        BigInt
  note               String?
  status             CollectStatus @default(PENDING)
  paymentId          String?  @unique
  expiresAt          DateTime
  createdAt          DateTime @default(now())
  decidedAt          DateTime?
  idempotencyKey     String
  @@unique([requesterId, idempotencyKey])
  @@index([payerId, status])
  @@index([status, expiresAt])
  @@map("upi_collect_requests")
}

model UpiFlaggedHandle {                    // seeded; drives the payer warning
  handle String @id
  reason String
  @@map("upi_flagged_handles")
}
```

`Payment` gains nullable UPI columns: `payerHandle`, `upiRef` (12 digits,
`@unique`), `upiSource UpiSource?`, `collectRequestId String?` (indexed, not unique: a payer may retry after a failed approval),
`pinExpiresAt DateTime?`, `simOutcome String?` (`PENDING_SUCCESS` |
`PENDING_REVERSE` | null), `reversalJournalEntryId String?`. Existing
`upiId` keeps the payee handle. `Customer.upiId` stays as a mirror of the
primary handle (Module 02 code reads it).

Migration `20261202120000_upi`: tables above; backfill two handles per
existing activated customer (name handle from `Customer.upiId`, mobile
handle `<mobile>@nxbk`, both on the primary savings account); seed
merchants and flagged handles. Activation listener creates both handles
for new customers.

## 3. Backend module (`backend/src/modules/upi/`)

| File | Role |
|---|---|
| `upi.module.ts` | Imports Banking (Payments, Ledger, Otp, Accounts, Notifications), Audit |
| `upi.controller.ts` | REST surface §5; `@UseGuards(ActivatedGuard)` |
| `upi.config.ts` | ADR-0044 values |
| `handles.service.ts` | List handles, change linked account, resolve (handle or mobile), merchant + flagged lookup |
| `upi-pin.service.ts` | Start set/reset (card check → OTP), set PIN, verify PIN (attempts, lock) |
| `upi-payments.service.ts` | Create (`AWAITING_PIN`), authorise, cancel, get, history; calls the shared executor |
| `collect.service.ts` | Create, list, approve (creates payment with `upiSource=COLLECT`), decline, cancel |
| `upi-rules.ts` | Pure functions: PIN format, limits incl. cooling, sim outcome from amount, QR parse/build |
| `upi-settlement.service.ts` | Scheduler jobs: settle/reverse `PROCESSING`, expire `AWAITING_PIN` and collects |

**Shared executor.** `PaymentsService.execute(paymentId)` (Module 02)
requires `AWAITING_OTP`. It becomes `execute(paymentId, { from:
'AWAITING_OTP' | 'AWAITING_PIN' })` so UPI reuses the same lock, rule
re-check, ledger posting, freeze handling and notifications. UPI-specific
outcome (simulation) is decided before posting: `.13` → fail without
posting; `.11`/`.12` → post and set `PROCESSING` with `simOutcome`.

**Reversal.** `reverse(paymentId)` in one transaction: lock row, require
`PROCESSING` + `simOutcome = PENDING_REVERSE`, post the mirror entry (credit
payer, debit payee or EXTERNAL), set `REVERSED` and
`reversalJournalEntryId`, audit `UPI_PAYMENT_REVERSED`.

**Module 02 cleanup (ADR-0043 §3).** `PaymentsService.create` refuses
`kind = UPI` with `UPI_MOVED` (422); `/banking/upi/resolve` is removed in
favour of `/upi/resolve`; web UPI tab switches to `/upi/*`.

Scheduler: register `upi.settle`, `upi.expirePins`, `upi.expireCollects`
in the existing `SchedulerService` (30 s tick).

## 4. State machines

Payment (UPI):
```
AWAITING_PIN --pin ok, rules ok, sim none--> SUCCESS
AWAITING_PIN --pin ok, sim .11/.12--------> PROCESSING
AWAITING_PIN --rule fails / sim .13 / PIN locked--> FAILED
AWAITING_PIN --wrong PIN (attempts left)--> AWAITING_PIN
AWAITING_PIN --cancel--> CANCELLED      AWAITING_PIN --5 min--> EXPIRED
PROCESSING --1 min, PENDING_SUCCESS--> SUCCESS
PROCESSING --1 min, PENDING_REVERSE--> REVERSED
```
Collect: `PENDING → APPROVED` (its payment reached SUCCESS/PROCESSING),
`→ DECLINED` (payer), `→ CANCELLED` (requester), `→ EXPIRED` (scheduler).
If the payment created by an approval fails or expires, the request stays
`PENDING` so the payer can try again.

Implementation notes (as built, 2026-12-02):
- `SAME_ACCOUNT` is checked at create, not resolve (resolve doesn't know the
  source account; paying your other account by its handle is allowed).
- With no simulated outcome, payments to merchants and external handles go
  straight to `SUCCESS` (Module 02 used `PROCESSING` for externals).
- The 1-minute settle/reverse delay runs from posting (journal `valueDate`).
  Module 02's `settleProcessing` skips rows with a `simOutcome`.
- A reversal that fails (payee already spent the money) is logged and
  retried on the next tick; the payment stays `PROCESSING`.
- Locked PIN at authorise → 200 with a `FAILED` receipt (`UPI_PIN_LOCKED`);
  at create → 422 `UPI_PIN_LOCKED {lockedUntil}`.
- PIN challenge id is `<accountId>.<uuid>`, bound to the OTP and customer.
- Extra codes: `UPI_QR_INVALID`, `INVALID_AMOUNT`, `OTP_INVALID`,
  `OTP_EXPIRED`; overall daily limit uses `DAILY_LIMIT`.

PIN: wrong → `failedAttempts++`; at 3 → `lockedUntil = now + 24h`,
attempts reset; correct → attempts reset. Locked PIN at authorise → payment
`FAILED` (`UPI_PIN_LOCKED`).

## 5. API (all under `/upi`, session cookie, activated only)

```
GET  /upi/handles → [{ handle, kind, isPrimary, accountId, accountLabel,
                      accountType: "Savings"|"Current"|"Salary", accountNumberMasked: "••4821" }]
PATCH /upi/handles/:handle { accountId } → handle

GET  /upi/resolve?q=<handle|10-digit mobile>
     → { handle, name, verified: true, merchant?: { category }, flagged: boolean }

GET  /upi/pin/status → [{ accountId, accountType, accountNumberMasked,
                          state: NOT_SET|ACTIVE|LOCKED, coolingUntil?, lockedUntil? }]
POST /upi/pin/start { accountId, cardLast4, expiryMonth, expiryYear }
     → { challengeId, otpExpiresAt, devOtp }
POST /upi/pin { challengeId, otp, pin } → { accountId, state: ACTIVE, coolingUntil }

GET  /upi/limits → { perPaymentPaise, dailyPaise, usedTodayPaise, coolingCapPaise? }
POST /upi/payments [Idempotency-Key]
     { fromAccountId, payee, amountPaise, note?, source: MANUAL|QR }
     → { paymentId, status: AWAITING_PIN, payeeName, pinExpiresAt, expiresInSeconds }
POST /upi/payments/:id/authorize [Idempotency-Key] { pin }
     → receipt { paymentId, direction: SENT|RECEIVED, status, upiRef, amountPaise, payeeName, payerHandle,
                payeeHandle, counterpartyName, counterpartyHandle, createdAt, completedAt?, failureCode? }
     counterparty* = the OTHER party: SENT → payee display name + handle; RECEIVED → the PAYER's
     display name (customer first + last, else the handle) + payer handle. payeeName is unchanged
     (always the payee, i.e. me when RECEIVED). Also on every GET /upi/payments item.
POST /upi/payments/:id/cancel → receipt
GET  /upi/payments/:id → receipt          (app polls while PROCESSING; also a
                                          UPI credit to one of my accounts → RECEIVED)
GET  /upi/payments?page=&pageSize=&direction=ALL|SENT|RECEIVED (default ALL,
     case-insensitive, anything else 400) → { items: receipts, total, page, pageSize }
     SENT: payments I made (not AWAITING_PIN). RECEIVED: UPI payments by other
     customers credited to my accounts (SUCCESS, PROCESSING, REVERSED). A payment
     between two of my own accounts is listed once, as SENT.

POST /upi/collect [Idempotency-Key] { payer, amountPaise, note?, requesterHandle? }
GET  /upi/collect?role=incoming|outgoing → requests (with requester flagged/new)
POST /upi/collect/:id/approve [Idempotency-Key] { fromAccountId }
     → { paymentId, status: AWAITING_PIN, pinExpiresAt, expiresInSeconds }   (then /authorize)
POST /upi/collect/:id/decline → request

`expiresInSeconds` (integer >= 0) = expiry minus the SandboxClock `now()`; present on PIN-prompt
responses (create, collect approve) and on every collect request (0 once not PENDING). Clients use
it for countdowns and never compare `pinExpiresAt`/`expiresAt` with their own clock (the sandbox
clock can be advanced).
POST /upi/collect/:id/cancel  → request
```

Error codes (422): `UPI_HANDLE_NOT_FOUND`, `UPI_MOBILE_NOT_LINKED`,
`SAME_ACCOUNT`, `UPI_PIN_NOT_SET`, `UPI_PIN_INVALID {attemptsLeft}`,
`UPI_PIN_LOCKED {lockedUntil}`, `UPI_PIN_WEAK`, `UPI_CARD_MISMATCH`,
`UPI_LIMIT_PER_PAYMENT`, `UPI_LIMIT_DAILY`, `UPI_COOLING_LIMIT`,
`DAILY_LIMIT`, `INSUFFICIENT_FUNDS`, `ACCOUNT_RESTRICTED`,
`UPI_PIN_EXPIRED`, `UPI_REMOTE_DECLINED`, `COLLECT_NOT_PENDING`,
`COLLECT_PAYER_EXTERNAL`, `UPI_MOVED`. 404 for another customer's
payment/request. 403 `NOT_ACTIVATED` (ActivatedGuard; message unchanged) for a
customer who hasn't finished onboarding; 403 `ACCOUNT_CLOSED` for a closed one.

Error body on every `/upi` route (`UpiErrorFilter`, controller-scoped):
Nest's usual `{ statusCode, error, code?, message, ...extras }` plus
`details: { ...extras }` (always present, `{}` when none) — the mobile app
reads extras such as `attemptsLeft`/`lockedUntil`/`status` from `details`.
The extras also stay at the top level because the web frontend and the other
modules read them there; the global error shape is unchanged.

QR format (built and parsed by `upi-rules.ts`, used by mobile):
`upi://pay?pa=<handle>&pn=<name>&am=<rupees.paise>&cu=INR&tn=<note>`.

## 6. Mobile app (`mobile/`, ADR-0042)

```
mobile/
  android/                      bare RN Android project
  src/api/client.ts             fetch wrapper: base URL, JSON, Idempotency-Key, ApiError
  src/api/upi.ts                typed calls for §5 + auth login/logout + /banking/overview
  src/navigation/               native stack: Auth stack, App stack
  src/screens/LoginScreen.tsx
  src/screens/HomeScreen.tsx        balances, Pay via UPI, Scan, Request, My QR, recent
  src/screens/PayScreen.tsx         payee → verified name → amount/note
  src/screens/PinScreen.tsx         6-digit pad, attempts left, cancel, expiry
  src/screens/ResultScreen.tsx      success / pending (poll) / failed / reversed
  src/screens/ScanScreen.tsx        vision-camera QR → PayScreen
  src/screens/MyQrScreen.tsx
  src/screens/RequestsScreen.tsx    incoming/outgoing collect
  src/screens/RequestMoneyScreen.tsx
  src/screens/SetPinScreen.tsx      card check → OTP → PIN twice
  src/screens/HistoryScreen.tsx
  src/theme/tokens.ts               from design canvas mobile artboards
  __tests__/                        Jest + RNTL
  e2e/maestro/*.yaml                on-device flows
```
Config: `API_URL` (default `http://10.0.2.2:3001`). Cookies come from the
Android cookie store (ADR-0042 §4). Sandbox `devOtp` is shown labelled
"Sandbox code", as on web.

Web (`frontend/`): the UPI tab of `/payments/upi` calls `/upi/*`, adds the
PIN dialog from the design and a "Set UPI PIN" flow; QR stays mobile-only.

## 7. Testing (ADR-0008)

Test-first (unit, `upi-rules.spec.ts`, service specs):
PIN format/weak PINs; attempt counting and 24 h lock; limits incl. daily
UPI cap and ₹5,000 cooling; sim outcome from amount; QR build/parse
round-trip and rejects; collect state machine; expiries.

Integration (`*.int.spec.ts`, live DB), one per endpoint plus flows:
- NEXUS → NEXUS pay: payer balance −X, payee balance +X, one balanced
  journal entry, audit row, both notified.
- Pay by mobile number; pay merchant (EXTERNAL credited).
- Wrong PIN ×3 → locked → payment FAILED, no ledger rows.
- `.11` → PROCESSING → SUCCESS after settle; `.12` → REVERSED, both
  balances restored, two entries; `.13` → FAILED, nothing posted.
- Idempotent create/authorise replays; double authorise from two clients.
- Collect: create → approve → authorise → APPROVED; decline; cancel;
  expire; approve-after-expire refused.
- Module 02 `kind = UPI` refused with `UPI_MOVED`.

Mobile: RNTL tests per screen and a mocked-API flow test (login → pay →
PIN → success; wrong PIN; pending → reversed). Maestro: login → pay a
second demo customer → check both balances via API.

Web: Playwright UI spec for the PIN flow; full-stack `upi-api.spec.ts`.

Done gate: all of the above green, plus a live smoke test (two demo
customers, real backend and DB, app on emulator) before calling the module
done.
