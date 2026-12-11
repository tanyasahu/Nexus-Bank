# Module 08: UPI — how the phone app and the backend work together

One sequence diagram between the phone app, the backend and the database: pay
by UPI ID or mobile number, pay by QR, and every outcome (success, pending,
reversed, failed). Below it, what happens at each step and why. Sign-in, PIN
set-up and requests for money are explained in the text. Everything is simulated
(SOW §7, ADR-0043): no real UPI, NPCI,
bank or card network is called.

Related: [upi-flow.md](upi-flow.md) (detailed backend rules per call),
[demo-guide.md](demo-guide.md) (demo script and API tables),
[technical-design.md](technical-design.md).

## 1. The pieces

| Piece | Where it runs | Job |
|---|---|---|
| **Phone app** (NEXUS UPI, React Native) | the phone | Screens only. It holds no money rules, no tokens and no PIN. It asks the backend for everything. |
| **Backend API** (NestJS, port 3001) | the PC | All rules: who you are, limits, PIN, ledger, audit. |
| **Keycloak** (port 8080) | the PC | The sign-in server. Checks the password and issues tokens. |
| **PostgreSQL** | the PC | Customers, accounts, the double-entry ledger, UPI payments, PINs, audit log. |
| **Scheduler** | inside the backend | Every 30 seconds it finishes pending payments and expires old prompts and requests. |
| **USB cable** (demo setup) | between phone and PC | `adb reverse tcp:3001 tcp:3001` makes the phone's `localhost:3001` reach the PC's backend. |

## 2. Sequence diagram: phone app, backend and database

Only the three parts that matter: the phone app, the backend and the database.
It covers paying by UPI ID or mobile number, paying by QR scan, and every
outcome: success, pending then success, pending then reversed, and failed.
Sign-in and the one-time PIN set-up come first and are the same for every payment.

```mermaid
sequenceDiagram
    autonumber
    participant App as Phone app
    participant API as Backend (NestJS)<br/>+ scheduler every 30 s
    participant DB as PostgreSQL

    rect rgba(120, 120, 120, 0.10)
    Note over App,DB: 0. Before any payment (once per session or account)
    App->>API: POST /auth/login {mobile, password}
    API->>DB: find customer, check password (Keycloak does the check)
    API-->>App: cookies (httpOnly), then GET /banking/overview for balances
    App->>API: POST /upi/pin/start, then POST /upi/pin (card check, OTP, 6-digit PIN)
    API->>DB: store salted PIN hash, start the 24 h Rs 5,000 cap
    end

    rect rgba(80, 120, 230, 0.10)
    Note over App,DB: 1. Choose the payee
    alt Pay by UPI ID or mobile number
        App->>App: customer types the UPI ID or mobile number
    else Pay by QR scan
        App->>App: camera reads upi://pay?pa=..&pn=..&am=..&tn=.. on the phone<br/>(no API call), fills payee, amount, note
    end
    App->>API: GET /upi/resolve?q=payee
    API->>DB: UPI ID or mobile to customer and account
    alt unknown payee
        API-->>App: 422 UPI_HANDLE_NOT_FOUND or UPI_MOBILE_NOT_LINKED
    else found
        API-->>App: name, verified, flagged
    end
    App->>API: GET /upi/limits?accountId=
    API->>DB: sum of today's UPI payments
    API-->>App: per-payment, daily and new-PIN limits
    end

    rect rgba(60, 170, 120, 0.12)
    Note over App,DB: 2. Create the payment (no money moves yet)
    App->>API: POST /upi/payments [Idempotency-Key]<br/>{fromAccountId, payee, amountPaise, note, source: MANUAL or QR}
    API->>DB: check rules: not own account, PIN set, account active,<br/>per-payment and daily limit, new-PIN cap, balance
    alt a rule is broken
        API-->>App: 422 code and message (FAILED screen, nothing saved)
    else ok
        API->>DB: INSERT payment AWAITING_PIN (PIN prompt valid 5 min)
        API-->>App: paymentId, expiresInSeconds
    end
    end

    rect rgba(80, 120, 230, 0.10)
    Note over App,DB: 3. Authorize with the UPI PIN
    App->>API: POST /upi/payments/:id/authorize {pin} [Idempotency-Key]
    API->>DB: read PIN hash and attempts
    alt wrong PIN, tries left
        API-->>App: 422 UPI_PIN_INVALID {attemptsLeft}, stay on PIN screen
    else 3rd wrong PIN, or PIN already locked
        API->>DB: lock PIN for 24 h, payment status FAILED
        API-->>App: FAILED, PIN locked, nothing taken
    else PIN prompt older than 5 min
        API->>DB: payment status EXPIRED
        API-->>App: 422 UPI_PIN_EXPIRED
    else PIN correct
        alt amount ends in .13 (sandbox decline)
            API->>DB: payment status FAILED (UPI_REMOTE_DECLINED), nothing posted
            API-->>App: FAILED, money not moved
        else any other amount
            rect rgba(60, 170, 120, 0.15)
            Note over API,DB: one database transaction
            API->>DB: lock payer account row, re-check balance and limits
            API->>DB: ledger: debit payer account, credit payee account<br/>(one balanced journal entry)
            API->>DB: payment status SUCCESS, or PROCESSING if amount ends in .11 or .12
            API->>DB: audit row, notification rows
            end
            alt normal amount
                API-->>App: SUCCESS receipt with the UPI reference (happy flow)
            else amount ends in .11 or .12
                API-->>App: PROCESSING (pending), money already debited
            end
        end
    end
    end

    rect rgba(230, 160, 60, 0.14)
    Note over App,DB: 4. Pending payment finishes (only for .11 and .12)
    loop every few seconds while PROCESSING
        App->>API: GET /upi/payments/:id
        API->>DB: read status
        API-->>App: PROCESSING
    end
    Note over API,DB: scheduler runs every 30 s, about 1 minute after posting
    alt .11 pending then success
        API->>DB: payment status SUCCESS, audit, notify both customers
    else .12 pending then reversed
        rect rgba(60, 170, 120, 0.15)
        Note over API,DB: one database transaction
        API->>DB: lock payment, mirror ledger entry: credit payer back, debit payee
        API->>DB: payment status REVERSED, reversal journal id, audit
        end
    end
    App->>API: GET /upi/payments/:id (next poll)
    API-->>App: SUCCESS, or REVERSED "Money returned"
    end

    Note over App: Result screen: Success, Pending, Failed or Reversed.<br/>The payee's phone sees it under History, Received, after the credit is posted.
```

## 3. What happens at each step, and why

### Connection (demo setup)
**What:** the phone is plugged into the PC and `adb reverse tcp:3001 tcp:3001`
links the two ports. The app is built to call `http://localhost:3001`.
**Why:** it works on any network. A Wi-Fi setup needs the PC's address baked
into the app, a firewall rule and a network that lets devices talk to each
other, and any of those can fail at a venue. The cost is that the phone stays
plugged in. The build uses plain HTTP, which Android only allows for
`localhost` here. TLS is deferred on purpose (pre-production security checklist).

### A. Sign in
**What:** the app first wipes its cookie store, then sends the mobile number and
password. The backend asks Keycloak to check them (a password grant). On a
customer's very first login, the backend also creates their Keycloak user from the
old sandbox password hash. Keycloak returns two tokens, which the backend puts in
`httpOnly` cookies. Then the app calls `/banking/overview`.
**Why:**
- *Keycloak:* ADR-0038 and ADR-0039 allow real sign-in as one of the few real
  integrations. Passwords live in Keycloak, not in the app or in our tables.
- *Cookies, not tokens in the app:* ADR-0040 and ADR-0042. The app never reads,
  stores or logs a token, a password or a PIN. The same cookie session serves the
  web portal.
- *Wipe first:* found while testing. An old, expired `nexus_session` cookie was
  being sent next to the new one. The backend rejected the request, cleared both
  cookies and the app signed the customer out a few seconds after sign-in.
- *Short access token (5 minutes), longer refresh token (30 minutes):* a leaked
  access token is useful for only minutes.

### B. Every later request
**What:** the backend checks the token's signature against Keycloak's public
keys. If it has expired, the backend quietly swaps it using the refresh token and
sends new cookies. Then it finds the customer. A guard answers 403
`NOT_ACTIVATED` for someone who hasn't finished onboarding.
**Why:** the app stays dumb and the server decides who you are on every call.
Identity never comes from the request body. If the session can't be repaired, the
backend clears it, the answer is 403, and the app returns to sign-in.

### C. Home load
**What:** balances, the last three UPI payments and incoming requests, fetched
together. **Why:** one trip for a full screen. Balances come from the ledger, not
from a stored number in the app.

### D. Set the UPI PIN
**What:** the app asks for the debit card's last 4 digits and expiry. The backend
checks that card belongs to the chosen account, then issues a simulated OTP,
shown on screen. With the OTP, the customer picks a 6-digit PIN. The backend stores
only a salted hash. Weak PINs such as 123456 are refused.
**Why:** the PIN is separate from the password, as in real UPI, and set per
account. Proving you hold the linked card is how real banks confirm it's you.
After a new PIN, only Rs 5,000 can be sent for 24 hours, so someone who gets hold
of the account and resets the PIN can't empty it. The OTP is simulated and shown
on screen because no real SMS or card network is allowed in Phase 1.

### E. Choose who to pay
**What:** either type a UPI ID or mobile number, or scan a QR. A QR is just text,
`upi://pay?pa=<UPI ID>&pn=<name>&am=<amount>&cu=INR&tn=<note>`. The app reads it on
the phone and fills in payee, amount and note. Either way it then asks the backend
to look the payee up (`resolve`) and fetches the limits.
**Why:** the QR needs no backend call of its own, and both ways end in the same
checks, so there is one set of rules. The payment is later recorded with
`source=QR` or `MANUAL` for the audit trail. Showing the payee's verified name
before the PIN lets the customer catch a wrong number. A fixed amount in the QR
can't be edited, as in real UPI.

### F. Pay (two steps on purpose)
**What:**
1. **Create** checks the rules and saves a payment waiting for the PIN
   (`AWAITING_PIN`). The prompt is valid for 5 minutes. No money moves.
2. **Authorize** sends the PIN. The backend checks the hash. If it's right, one
   database transaction locks the rows, re-checks the rules, debits the payer,
   credits the payee and writes the audit row. Three wrong PINs lock the PIN for
   24 hours.

**Why:**
- *Two steps:* the customer sees name, amount and limits before typing the PIN.
  The PIN is never sent with the create call, and a prompt can be cancelled or can
  expire.
- *One transaction with the audit row:* money and its audit record can't
  disagree (ADR-0037). A double-entry ledger means every payment is a balanced
  pair of entries, so totals always add up. Checked live: Rohan and Priya together
  still held Rs 2,00,000 after several payments.
- *`Idempotency-Key`:* a retry after a flaky network can't pay twice. The same
  key returns the first result.
- *Limits (ADR-0044):* Rs 1,00,000 per payment and per day, and the Rs 5,000
  cap on a new PIN.
- *Sandbox outcomes (ADR-0043, ADR-0044):* amounts ending `.11`, `.12` and `.13`
  trigger pending then success, pending then reversal, and decline. That makes the
  rare real-world cases demonstrable and testable. The Scheduler finishes pending
  ones about a minute later.
- *`expiresInSeconds`:* the server tells the app how long is left, so the phone's
  clock and the bank's clock never have to agree.

### G. Ask for money (collect request)
**What:** one customer asks another for money. The other sees it under Requests.
Approving creates a payment waiting for the PIN, then the same authorize step as
F. They can decline instead, and the requester can cancel. Requests expire after
24 hours.
**Why:** receiving a request never moves money. Only the payer's own approval
and PIN do. The app warns about requests from people you've never paid, a common
scam pattern.

## 4. Rules at a glance

| Rule | Value |
|---|---|
| Per payment | Rs 1,00,000 |
| Per day (UPI) | Rs 1,00,000 |
| First 24 hours after a new PIN | Rs 5,000 in total |
| PIN | 6 digits, 3 wrong tries lock it for 24 hours |
| PIN prompt | valid 5 minutes |
| Collect request | valid 24 hours |
| Access token / refresh token | 5 minutes / 30 minutes |
| Sandbox amounts | `.11` pending then success, `.12` pending then reversed, `.13` declined |
| Scheduler | every 30 seconds, pending payments finish about 1 minute after posting |

## 5. Where to look in the code

| Topic | File |
|---|---|
| App calls to the backend | `mobile/src/api/upi.ts`, `mobile/src/api/client.ts` |
| Session and cookie wipe | `mobile/src/session.tsx`, `mobile/src/api/cookies.ts` |
| QR reading and building | `mobile/src/lib/qr.ts`, `mobile/src/screens/ScanScreen.tsx` |
| Screens | `mobile/src/screens/` |
| Routes | `backend/src/modules/upi/upi.controller.ts` |
| Pay, authorize, cancel | `backend/src/modules/upi/upi-payments.service.ts` |
| PIN | `backend/src/modules/upi/upi-pin.service.ts` |
| Rules and limits | `backend/src/modules/upi/upi-rules.ts`, `upi.config.ts` |
| Pending, reversal, expiry | `backend/src/modules/upi/upi-settlement.service.ts` |
| Session check on every request | `backend/src/modules/customer-identity/common/middleware/session.middleware.ts` |
| Sign-in and Keycloak | `backend/src/modules/customer-identity/auth/`, `keycloak.client.ts` |
| Retries | `backend/src/modules/banking/common/idempotency.service.ts` |
