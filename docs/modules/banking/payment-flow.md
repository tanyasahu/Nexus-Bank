# Module 02: Banking — Payment flow (sequence diagram)

How one transfer moves from the customer's click in the transfer wizard to a
posted ledger entry, across the Next.js frontend and the NestJS backend. Bill
and card-bill payments use the same quote → create → confirm endpoints with a
different `kind`. UPI moves to its own PIN-based flow in Module 08 (ADR-0043):
see [`../upi/upi-flow.md`](../upi/upi-flow.md); the web UPI tab no longer calls
`/banking/payments` (it would get `UPI_MOVED`) and `banking-api.ts` no longer has a
UPI payment kind or `resolveUpi`. All money movement is simulated (SOW §7).

**Keep this diagram in sync.** Any change to the flow below (an endpoint,
request/response shape, a status, a rule check, the OTP or idempotency
handling, ledger posting, notifications/audit, or settlement) updates this
diagram in the same commit. The files it is drawn from:

| Layer | File |
|---|---|
| Transfer wizard | `frontend/app/(bank)/payments/transfer/page.tsx` |
| Payment hook (idempotency key, create/confirm/resend) | `frontend/components/payments/use-payment.ts` |
| API client | `frontend/lib/banking-api.ts`, `frontend/lib/api.ts` |
| Session and guard | `backend/src/modules/customer-identity/common/middleware/session.middleware.ts`, `.../common/guards/activated.guard.ts` |
| Controller | `backend/src/modules/banking/banking.controller.ts` |
| Idempotency | `backend/src/modules/banking/common/idempotency.service.ts` |
| Payments, OTP | `backend/src/modules/banking/payments/payments.service.ts`, `otp.service.ts` |
| Ledger | `backend/src/modules/banking/ledger/ledger.service.ts` |
| Settlement tick | `backend/src/modules/banking/sandbox/scheduler.service.ts` |

API contract details are in [technical-design.md §4 Payments](technical-design.md#payments-transfer-upi-bill--two-step-with-otp).

## Payment status lifecycle

`AWAITING_OTP` → `SUCCESS` (internal) · `AWAITING_OTP` → `PROCESSING` → `SUCCESS`
(other banks) · `AWAITING_OTP` → `FAILED` (rule, freeze, or OTP attempts used up).

## Sequence

```mermaid
sequenceDiagram
    autonumber
    actor Customer
    participant TransferPage as Transfer page<br/>(payments/transfer/page.tsx)
    participant BankingApiClient as banking-api.ts<br/>(fetch, credentials: include)
    participant SessionMiddleware as SessionMiddleware<br/>+ ActivatedGuard
    participant BankingController
    participant IdempotencyService
    participant PaymentsService
    participant OtpService
    participant LedgerService
    participant Database as PostgreSQL (Prisma)
    participant NotificationsAndAudit as Notifications + Audit
    participant SchedulerService as SchedulerService (30s tick)

    %% ---------- Step 0-2: payee, amount, remarks -> quote ----------
    Customer->>TransferPage: Pick payee, enter amount and remarks
    TransferPage->>BankingApiClient: banking.quote(req)
    BankingApiClient->>SessionMiddleware: POST /banking/payments/quote (cookie)
    SessionMiddleware->>SessionMiddleware: cookie → req.customerId (sandbox id or Keycloak token, refreshed once)<br/>guard: activated and not CLOSED, else 403
    SessionMiddleware->>BankingController: quote(customerId, dto)
    BankingController->>PaymentsService: quote()
    PaymentsService->>Database: assertCanDebit, resolve payee/mode,<br/>rules: active account, same account, limits, balance, fee
    alt rule broken
        PaymentsService-->>TransferPage: 4xx BankingRuleError {code, message}
        TransferPage-->>Customer: show quoteError
    else ok
        PaymentsService-->>TransferPage: {mode, amount, fee, total, payeeName, warnings[]}
        TransferPage-->>Customer: Review step (+ "confirm twice" if > ₹50,000, new-payee warning)
    end

    %% ---------- Step 3: create payment ----------
    Customer->>TransferPage: Click "Send ₹X"
    TransferPage->>BankingApiClient: createPayment(req, Idempotency-Key)
    BankingApiClient->>SessionMiddleware: POST /banking/payments
    SessionMiddleware->>BankingController: createPayment(customerId, key, dto)
    BankingController->>PaymentsService: create()
    PaymentsService->>Database: find payment by (customerId, idempotencyKey)
    alt key already used (retry / double click)
        PaymentsService->>OtpService: re-issue OTP if still AWAITING_OTP
    else new
        PaymentsService->>Database: re-resolve + re-run rules (bill amount must match)
        PaymentsService->>Database: INSERT payment status=AWAITING_OTP, reference<br/>(P2002 race → return the row that won)
        PaymentsService->>OtpService: issue(PAYMENT, paymentId)
        OtpService->>Database: store sha256 hash + expiresAt
    end
    PaymentsService-->>TransferPage: {paymentId, status, otpExpiresAt, devOtp (sandbox, no SMS)}
    TransferPage-->>Customer: OTP step (countdown, resend)

    opt Resend
        TransferPage->>BankingController: POST /banking/payments/:id/resend-otp
        BankingController->>PaymentsService: resendOtp() → OtpService.issue()
    end

    %% ---------- Step 4: confirm with OTP ----------
    Customer->>TransferPage: Enter OTP
    TransferPage->>BankingApiClient: confirmPayment(id, otp, new Idempotency-Key)
    BankingApiClient->>SessionMiddleware: POST /banking/payments/:id/confirm
    SessionMiddleware->>BankingController: confirm()
    BankingController->>IdempotencyService: run(customer, key, route)
    alt same key seen before
        IdempotencyService-->>TransferPage: stored receipt (replay)
    else first time
        IdempotencyService->>PaymentsService: confirm(customerId, id, otp)
        PaymentsService->>Database: owned() check
        alt not AWAITING_OTP anymore
            PaymentsService-->>TransferPage: existing receipt (idempotent)
        else
            PaymentsService->>OtpService: verify(paymentId, otp)
            alt wrong code, attempts left
                PaymentsService-->>TransferPage: 4xx OTP_INVALID {attemptsLeft} (not stored, so retry re-evaluates)
            else attempts exhausted
                PaymentsService->>Database: status=FAILED (AUTH_FAILED)
                PaymentsService->>NotificationsAndAudit: notify PAYMENT_FAILED + audit
                PaymentsService-->>TransferPage: FAILED receipt "No money was taken"
            else ok
                PaymentsService->>PaymentsService: execute(paymentId)
                PaymentsService->>Database: re-check rules (balance may have changed)
                alt rule now fails
                    PaymentsService->>Database: status=FAILED (+code)
                    PaymentsService->>NotificationsAndAudit: notify + audit PAYMENT_FAILED
                else
                    rect rgb(235,245,255)
                    note over PaymentsService,Database: one $transaction (30s timeout)
                    PaymentsService->>Database: SELECT … FOR UPDATE on payment row
                    PaymentsService->>LedgerService: post journal: debit sender, credit payee or EXTERNAL,<br/>fee lines → FEES system account
                    LedgerService->>Database: journal entry + lines (freeze → ACCOUNT_RESTRICTED)
                    PaymentsService->>Database: status = SUCCESS (internal) or PROCESSING (external)<br/>journalEntryId, UTR
                    end
                    PaymentsService->>NotificationsAndAudit: notify sender (+ receiver if NEXUS customer)<br/>audit PAYMENT_EXECUTED
                end
                PaymentsService-->>IdempotencyService: receipt
                IdempotencyService->>Database: store response for key
                IdempotencyService-->>TransferPage: receipt
            end
        end
    end
    TransferPage-->>Customer: Done step: Success / Processing / Failed (+ PDF receipt)

    %% ---------- Async: simulated rail settlement ----------
    loop every 30s
        SchedulerService->>PaymentsService: settleProcessing()
        PaymentsService->>Database: PROCESSING older than delay → SUCCESS (conditional update)
        PaymentsService->>NotificationsAndAudit: audit PAYMENT_SETTLED, notify "Money reached …"
    end
```

Scheduled transfers reuse `PaymentsService.execute()` with a SYSTEM actor and
no OTP step; they are not drawn here.
