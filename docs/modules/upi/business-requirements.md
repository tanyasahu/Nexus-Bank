# Module 08: UPI Transactions — Business Requirements

- Status: Draft for owner review (2026-12-02)
- Sources: SOW §2 (payments) and §7 (out of scope: "Live UPI, IMPS, NEFT,
  RTGS or payment gateway integration"); design canvas `Payments.dc.html`
  (UPI tab, PIN dialog, "Your UPI IDs", recent payees, "Reversed" status),
  `MobileDashboard.dc.html` ("Scan UPI"), `AdminFraud` (collect-request scam
  pattern); owner instructions 2026-12-02; ADR-0042, ADR-0043, ADR-0044.

## 1. Purpose and scope

A customer signs in to the NEXUS mobile app, taps **Pay via UPI**, and
completes a UPI payment the way a real UPI app works: choose or scan a
payee, see the verified name, enter the amount, authorise with a 6-digit UPI
PIN, and get a result. When the payee is a NEXUS customer, **both accounts
are updated** (sender debited, receiver credited) in one ledger entry.

**Simulated, always (SOW §7, ADR-0043).** No NPCI, PSP, bank switch or real
money. The "UPI network" is our own backend. External handles (not
`@nxbk`) are simulated payees: only the sender's side posts.

In scope:
- Native Android app (bare React Native CLI, ADR-0042): sign-in, home,
  pay, scan QR, my QR, collect requests, set/reset UPI PIN, history, receipt.
- Backend UPI module serving both the mobile app and the web UPI tab.
- Pay to a UPI ID or a mobile number; QR scan and pay; collect requests;
  UPI PIN; simulated pending, failure and reversal outcomes.
- The web UPI tab moves from OTP to the UPI PIN flow (the design shows PIN
  on web too), so there is one UPI path.

Out of scope: real UPI/NPCI, iOS build (needs a Mac; ADR-0042), UPI Lite,
mandates/AutoPay, international UPI, credit-line UPI, the admin fraud screen
(see §9 Q4).

## 2. Actors

| Actor | Can do |
|---|---|
| Activated customer (mobile or web) | Manage own UPI IDs (view, primary), set/reset UPI PIN, pay, scan, request money, approve/decline incoming requests, view history |
| Non-activated customer | Nothing — every UPI route returns 403 (ADR-0003). App shows onboarding status and sends them to the web app |
| Payee (NEXUS customer) | Receives credit and a "Money received" notification; can be the target of a collect request |
| System scheduler | Settles pending UPI payments, applies simulated reversals, expires PIN prompts and collect requests |
| Admin | Sees UPI payments in the existing admin transactions screen (Module 06); no new admin actions here |

## 3. Workflows

### 3.1 UPI IDs (handles)
- Trigger: customer activation (existing), or this module's migration for
  existing customers.
- Main path: each customer has a primary handle `<name><n>@nxbk` (already
  exists, ADR-0016) linked to the primary savings account, plus a mobile
  handle `<10-digit mobile>@nxbk` linked to the same account.
- Alternatives: customer marks a different own account as the account
  behind a handle (design: "Primary · Savings 4821", "Current 7730").
- Resulting state: handles are unique across NEXUS; a closed account's
  handles stop receiving (payer sees "can't receive money right now").

### 3.2 Set or reset UPI PIN (ADR-0044 §2)
- Preconditions: the account has an active debit card (Module 03).
- Main path: choose account → enter the debit card's last 4 digits and
  expiry (simulated card check) → enter the OTP (simulated, `devOtp`) →
  enter a new 6-digit PIN twice → PIN set.
- Failures: wrong card details (generic "details don't match"), wrong or
  expired OTP, PIN that is all-same or sequential digits, mismatch.
- Resulting state: PIN active for that account; for the next 24 hours UPI
  payments from it are capped (ADR-0044 §3 cooling).

### 3.3 Pay to a UPI ID or mobile number
- Trigger: "Pay via UPI" (mobile home), the UPI tab (web), or a recent payee.
- Preconditions: activated; source account active with a UPI PIN set.
- Main path:
  1. Enter a UPI ID or 10-digit mobile number → backend resolves it and
     returns the verified name (and "Merchant" for merchants).
  2. Enter amount and optional note; app shows today's UPI usage
     ("UPI limit ₹1,00,000 per day · ₹2,846 used today").
  3. "Proceed to enter UPI PIN" → backend creates the payment
     (`AWAITING_PIN`) after checking all rules.
  4. Enter the 6-digit PIN → backend verifies it, re-checks rules, posts
     the ledger entry.
  5. Result: **Success** (NEXUS payee: both balances change now),
     **Pending** (simulated delay: app polls, then Success or Reversed),
     or **Failed** (nothing taken).
- Alternatives: cancel at the PIN screen (payment `CANCELLED`); the PIN
  prompt expires after 5 minutes (`EXPIRED`).
- Failures: unknown handle, own handle, limit exceeded, insufficient funds,
  frozen/closed account, wrong PIN (attempts left shown), PIN locked.

### 3.4 Scan QR and pay
- Main path: "Scan UPI" opens the camera → reads a UPI QR
  (`upi://pay?pa=…&pn=…&am=…&tn=…`) → same as 3.3 from step 1, with payee
  (and amount/note if present in the QR) pre-filled. A fixed amount in the
  QR cannot be edited.
- Failures: not a UPI QR, malformed QR, camera permission denied (app
  offers to type the UPI ID instead).
- **My QR:** shows the customer's own QR for a chosen handle, optionally
  with an amount, for another customer to scan.

### 3.5 Collect requests (request money)
- Requester: enters payer's UPI ID or mobile (must be `@nxbk`; external
  payers can't be asked in the sandbox), amount, note → request `PENDING`.
- Payer: sees it in "Requests" with a warning if the requester is flagged
  or new → **Approve**: choose account, enter PIN → payment runs as 3.3
  step 4 → request `APPROVED`; or **Decline** → `DECLINED`.
- Requester may **Cancel** while pending. Pending requests **expire**
  (ADR-0044 §4).
- The UI always says "Approving will send money from your account" — the
  collect-scam pattern the design's admin fraud screen tracks.

### 3.6 Simulated outcomes and reversals (ADR-0044 §5)
- In the sandbox, special amounts trigger a pending, delayed-success,
  remote-decline or reversal outcome so the unhappy paths can be shown and
  tested. A reversal posts a second, opposite ledger entry and the payment
  shows **Reversed** (design status). Money is never lost: both sides end
  where they started.

### 3.7 History and receipt
- UPI payments appear in the app's history and in the existing web
  transfer history and account statements, with the 12-digit UPI reference.

## 4. Conceptual entities

| Entity | Meaning |
|---|---|
| UPI handle | `name@nxbk` address pointing at one of the customer's accounts |
| UPI PIN credential | Hashed 6-digit PIN for one account, with attempt counter and lock |
| UPI payment | A `Payment` row with `kind = UPI`, plus UPI reference, payer/payee handles and source (manual, QR, collect) |
| Collect request | A request from one NEXUS customer to another to pay an amount |
| Merchant directory | Simulated merchants (e.g. `bigbasket@nxbk`) with display name and category |

## 5. Lifecycles

UPI payment: `AWAITING_PIN → SUCCESS | PROCESSING | FAILED | CANCELLED |
EXPIRED`; `PROCESSING → SUCCESS | REVERSED`. Only `SUCCESS`/`PROCESSING`
have moved money; `REVERSED` has moved it back.

Collect request: `PENDING → APPROVED | DECLINED | CANCELLED | EXPIRED`.
`APPROVED` is set only when its payment reaches `SUCCESS` or `PROCESSING`.

UPI PIN: `NOT_SET → ACTIVE ⇄ LOCKED` (lock after 3 wrong PINs, 24 hours;
reset via 3.2 also unlocks).

## 6. Business rules

1. Simulated rail only; nothing calls NPCI or a PSP (SOW §7, ADR-0043).
2. Limits (ADR-0044 §3): ₹1,00,000 per UPI payment and per day of UPI
   (design), counting toward the ₹10,00,000 overall daily limit (ADR-0015);
   ₹5,000 total in the 24 hours after a PIN is first set or reset.
3. PIN: 6 digits, stored only as a salted hash; 3 wrong attempts lock it
   for 24 hours; never logged, never returned.
4. Rules are checked when the payment is created and again, under a row
   lock, when the PIN is accepted (same as Module 02).
5. Idempotency: create and authorise take an `Idempotency-Key`; a retry
   never moves money twice (ADR-0014).
6. NEXUS ↔ NEXUS: one balanced journal entry debits the sender and credits
   the receiver in the same transaction. External: credit goes to the
   EXTERNAL system account.
7. Audit: every executed, failed, reversed payment, PIN set/reset/lock and
   collect status change is written to the append-only audit log.
8. Notifications: payer and NEXUS payee are notified on success, pending,
   failure and reversal; payer is notified of incoming collect requests.

## 7. Access by stage

Only activated customers with an active account. A frozen or closed
account cannot pay or receive (existing `ACCOUNT_RESTRICTED`).

## 8. Edge cases

- Paying your own handle → refused (`SAME_ACCOUNT`); paying your other
  account by its handle is allowed (internal move).
- Payee account closed between resolve and PIN → fails at execution, nothing
  taken.
- Two devices authorise the same payment → row lock; one executes, the
  other gets the existing receipt.
- App killed while Pending → history shows Pending; scheduler finishes it.
- Collect approved twice → second approval sees `APPROVED`, returns the
  existing payment.
- Mobile number that is not a NEXUS customer → "No UPI ID is linked to this
  number" (no fallback to external).
- QR with a different currency than INR → refused.

## 9. Open questions

1. Should the web app also get QR scan (webcam)? Default: no, mobile only.
2. Can a customer create extra custom handles (e.g. `shop@nxbk`)? Default:
   no, only the two automatic ones.
3. Should merchants be real NEXUS accounts so their balances visibly change?
   Default (ADR-0044 §6): merchants are simulated external payees.
4. Admin fraud view for collect requests (design `AdminFraud`): deferred to
   a later admin module; this module only marks flagged requesters.

## 10. Assumptions and risks

- **Android only** on this Windows machine; the Android SDK is not yet
  installed (needed to build/run the app and its end-to-end tests).
- Cookie sessions from the native cookie store (ADR-0042 §4) work on
  Android; if they prove unreliable, a bearer-token path needs its own ADR.
- Magic amounts are a sandbox affordance and must be clearly labelled.

## 11. Resolved decisions (2026-12-02)

| Question | Decision | ADR |
|---|---|---|
| Real or simulated UPI | Simulated rail; owner chose | 0043 |
| Mobile technology | Bare React Native CLI, Android first; owner chose | 0042 |
| Feature set | Pay to UPI ID/mobile, UPI PIN, QR scan & pay, collect requests; owner chose | 0043 |
| Unhappy paths | Simulated pending/failure/reversal; owner chose | 0043, 0044 §5 |
| Limits, PIN policy, expiries, merchants | Architect's defaults | 0044 |
