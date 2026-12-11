# Module 08: UPI — Flow (sequence diagrams)

How a UPI payment moves from the mobile app (or the web UPI tab) through the
backend to both accounts. Everything is simulated (SOW §7, ADR-0043).
For one end-to-end diagram of the phone app and the backend, with what happens
at each step and why, see [mobile-backend-walkthrough.md](mobile-backend-walkthrough.md).

**Keep this in sync.** Any change to the UPI flow (an endpoint, request or
response shape, a status, a rule, PIN handling, collect requests, ledger
posting, settlement or reversal) updates this file in the same commit.
Drawn from `docs/modules/upi/technical-design.md` §3–§6; once built, from
`backend/src/modules/upi/*`, `mobile/src/api/upi.ts` and `mobile/src/screens/*`.

## 1. Sign in and pay to a UPI ID or mobile number

```mermaid
sequenceDiagram
    autonumber
    actor Customer
    participant MobileApp as Mobile app<br/>(React Native)
    participant SessionMiddleware as SessionMiddleware<br/>+ ActivatedGuard
    participant UpiController
    participant HandlesService
    participant UpiPaymentsService
    participant UpiPinService
    participant PaymentsExecutor as PaymentsService.execute()
    participant LedgerService
    participant Database as PostgreSQL (Prisma)
    participant NotificationsAndAudit as Notifications + Audit

    Customer->>MobileApp: Sign in
    MobileApp->>SessionMiddleware: POST /auth/login
    SessionMiddleware-->>MobileApp: Set-Cookie (stored by Android cookie store)

    Customer->>MobileApp: Pay via UPI, enter UPI ID or mobile number
    MobileApp->>SessionMiddleware: GET /upi/resolve?q=... (cookie)
    SessionMiddleware->>UpiController: resolve(customerId, q)
    UpiController->>HandlesService: resolve()
    HandlesService->>Database: handle or mobile → customer, account; merchant; flagged
    alt not found or cannot receive
        HandlesService-->>MobileApp: 422 UPI_HANDLE_NOT_FOUND / UPI_MOBILE_NOT_LINKED
    else found
        HandlesService-->>MobileApp: {handle, name, verified, merchant?, flagged}
    end

    Customer->>MobileApp: Amount, note, "Proceed to enter UPI PIN"
    MobileApp->>UpiController: POST /upi/payments [Idempotency-Key]
    UpiController->>UpiPaymentsService: create()
    UpiPaymentsService->>Database: rules: not own account (SAME_ACCOUNT), PIN set, account active,<br/>per-payment, daily UPI, cooling ₹5,000, overall daily, balance
    alt rule broken
        UpiPaymentsService-->>MobileApp: 422 code + message
    else ok
        UpiPaymentsService->>Database: INSERT payment kind=UPI, status=AWAITING_PIN, upiRef, pinExpiresAt (+5 min)
        UpiPaymentsService-->>MobileApp: {paymentId, AWAITING_PIN, payeeName, pinExpiresAt}
    end

    Customer->>MobileApp: Enter 6-digit UPI PIN
    MobileApp->>UpiController: POST /upi/payments/:id/authorize {pin} [Idempotency-Key]
    UpiController->>UpiPaymentsService: authorize()
    UpiPaymentsService->>UpiPinService: verify(accountId, pin)
    alt wrong PIN, attempts left
        UpiPinService-->>MobileApp: 422 UPI_PIN_INVALID {attemptsLeft}
    else 3rd wrong PIN or already locked
        UpiPinService->>Database: lockedUntil = now + 24h
        UpiPaymentsService->>Database: status FAILED (UPI_PIN_LOCKED)
        UpiPaymentsService-->>MobileApp: FAILED receipt, nothing taken
    else PIN ok
        alt amount ends .13 (sandbox)
            UpiPaymentsService->>Database: status FAILED (UPI_REMOTE_DECLINED), nothing posted
        else
            UpiPaymentsService->>PaymentsExecutor: execute(id, from AWAITING_PIN)
            rect rgba(80, 120, 230, 0.12)
            Note over PaymentsExecutor,Database: one $transaction
            PaymentsExecutor->>Database: SELECT ... FOR UPDATE, re-check rules
            PaymentsExecutor->>LedgerService: debit payer account, credit payee account<br/>(or EXTERNAL for merchant / non-@nxbk)
            LedgerService->>Database: one balanced journal entry
            PaymentsExecutor->>Database: SUCCESS, or PROCESSING if amount ends .11/.12 (simOutcome)
            PaymentsExecutor->>Database: audit PAYMENT_EXECUTED
            end
            PaymentsExecutor->>NotificationsAndAudit: notify payer, and payee if NEXUS customer
        end
        UpiPaymentsService-->>MobileApp: receipt {status, upiRef, ...}
    end
    MobileApp-->>Customer: Success / Pending / Failed

    opt Pending
        loop every few seconds until final
            MobileApp->>UpiController: GET /upi/payments/:id
        end
    end
```

## 1a. Web UPI tab (customer portal)

The web portal (`frontend/app/(bank)/payments/upi/page.tsx`, client `frontend/lib/upi-api.ts`)
uses the same endpoints as diagram 1, with the browser session cookie. It only
pays: PIN set-up and collect requests are mobile-only. There is no server quote
for UPI (UPI is free); the review step is built client-side from the resolved
payee and `GET /upi/limits`.

```mermaid
sequenceDiagram
    autonumber
    actor Customer
    participant Web as Web UPI tab<br/>(Next.js)
    participant UpiController as UpiController<br/>(ActivatedGuard)

    Web->>UpiController: GET /upi/pin/status, GET /upi/limits?accountId=
    alt PIN NOT_SET or LOCKED for the chosen account
        Web-->>Customer: "Set it up in the NEXUS mobile app" (Review/Pay disabled)
    end
    Customer->>Web: UPI ID or mobile, "Check name"
    Web->>UpiController: GET /upi/resolve?q=
    UpiController-->>Web: {handle, name, merchant?, flagged} or 422
    Customer->>Web: Amount, note, Review (client-side summary, fee Free)
    Customer->>Web: Pay ₹X
    Web->>UpiController: POST /upi/payments {fromAccountId, payee, amountPaise, note, source: MANUAL} [Idempotency-Key, one per reviewed payment]
    UpiController-->>Web: {paymentId, AWAITING_PIN, pinExpiresAt} or 422 (UPI_PIN_NOT_SET → mobile-app message)
    Customer->>Web: 6-digit UPI PIN (masked), "Confirm and pay"
    Web->>UpiController: POST /upi/payments/:id/authorize {pin} [Idempotency-Key]
    alt 422 UPI_PIN_INVALID
        Web-->>Customer: attempts left, stay on PIN step
    else 422 UPI_PIN_EXPIRED
        Web-->>Customer: back to review, new key on next Pay
    else receipt
        Web-->>Customer: SUCCESS / PROCESSING / FAILED / REVERSED
    end
    opt Cancel payment on the PIN step
        Web->>UpiController: POST /upi/payments/:id/cancel
    end
    opt PROCESSING
        loop every 5s until not PROCESSING
            Web->>UpiController: GET /upi/payments/:id
        end
    end
```

## 2. Settlement, reversal and expiry (scheduler)

```mermaid
sequenceDiagram
    autonumber
    participant SchedulerService as SchedulerService (30s tick)
    participant UpiSettlementService
    participant LedgerService
    participant Database as PostgreSQL (Prisma)
    participant NotificationsAndAudit as Notifications + Audit

    loop every 30s
        SchedulerService->>UpiSettlementService: settle()
        UpiSettlementService->>Database: PROCESSING UPI posted over 1 min ago (journal valueDate)
        alt simOutcome PENDING_SUCCESS
            UpiSettlementService->>Database: status SUCCESS (conditional update)
            UpiSettlementService->>NotificationsAndAudit: audit UPI_PAYMENT_SETTLED, notify both
        else simOutcome PENDING_REVERSE
            rect rgba(80, 120, 230, 0.12)
            Note over UpiSettlementService,Database: one $transaction
            UpiSettlementService->>Database: lock payment row
            UpiSettlementService->>LedgerService: mirror entry: credit payer, debit payee/EXTERNAL
            UpiSettlementService->>Database: status REVERSED, reversalJournalEntryId, audit UPI_PAYMENT_REVERSED
            end
            UpiSettlementService->>NotificationsAndAudit: notify "Money returned"
        end
        SchedulerService->>UpiSettlementService: expirePins(), expireCollects()
        UpiSettlementService->>Database: AWAITING_PIN past pinExpiresAt → EXPIRED;<br/>PENDING collects past expiresAt → EXPIRED (audited)
    end
```

## 3. Collect request (request money)

```mermaid
sequenceDiagram
    autonumber
    actor Requester
    actor Payer
    participant MobileApp as Mobile app
    participant UpiController
    participant CollectService
    participant UpiPaymentsService
    participant Database as PostgreSQL (Prisma)
    participant NotificationsAndAudit as Notifications + Audit

    Requester->>MobileApp: Request ₹X from payer's UPI ID / mobile
    MobileApp->>UpiController: POST /upi/collect [Idempotency-Key]
    UpiController->>CollectService: create()
    CollectService->>Database: payer must be @nxbk; INSERT request PENDING, expiresAt (+24h)
    CollectService->>NotificationsAndAudit: notify payer, audit COLLECT_CREATED

    Payer->>MobileApp: Open Requests (warning if requester flagged or new)
    MobileApp->>UpiController: GET /upi/collect?role=incoming
    alt Decline
        Payer->>MobileApp: Decline
        MobileApp->>UpiController: POST /upi/collect/:id/decline
        CollectService->>Database: DECLINED, audit
    else Approve
        Payer->>MobileApp: Approve, choose account
        MobileApp->>UpiController: POST /upi/collect/:id/approve [Idempotency-Key]
        UpiController->>CollectService: approve()
        CollectService->>UpiPaymentsService: create(source=COLLECT, payee=requester)
        UpiPaymentsService-->>MobileApp: {paymentId, AWAITING_PIN}
        Payer->>MobileApp: Enter UPI PIN
        Note over MobileApp,Database: same authorize path as diagram 1
        CollectService->>Database: request APPROVED when payment SUCCESS/PROCESSING, audit
    end
```

## Errors and history (contract notes)

- Every `/upi` error carries `details` with its extra fields (e.g.
  `UPI_PIN_INVALID` → `details.attemptsLeft`), alongside the usual top-level
  fields. A customer who isn't activated gets 403 `NOT_ACTIVATED` before any
  of the flows above start.
- `GET /upi/payments?direction=ALL|SENT|RECEIVED` lists both sides: the payee
  of a NEXUS-to-NEXUS UPI payment sees it as `RECEIVED` once the credit is
  posted (SUCCESS/PROCESSING, and still after REVERSED), and can open its
  receipt with `GET /upi/payments/:id`.
