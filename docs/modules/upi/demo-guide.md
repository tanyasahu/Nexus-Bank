# UPI module: demo guide

For the presenter of the Module 08 (UPI) demo. It covers what to show, in what
order, which screen calls which API, and what can go wrong. The flow diagrams
are in [upi-flow.md](upi-flow.md); the rules are in
[business-requirements.md](business-requirements.md) and
[technical-design.md](technical-design.md).

Everything is **simulated** (ADR-0043): no real UPI, NPCI, bank or card network
is called. Say this at the start.

## 1. What the demo shows

A customer signs in to the NEXUS UPI Android app, sets a UPI PIN, pays another
customer by mobile number or UPI ID, scans or shows a QR code, asks for money,
and sees both accounts update. The backend is a NestJS module (`backend/src/modules/upi`)
on the same ledger as the rest of the bank.

## 2. Before the demo (checklist)

1. Postgres, Keycloak (`localhost:8080`, realm `nexus-bank`) and the backend
   (`node dist/main`, port 3001) are running. Check `http://<pc-address>:3001/upi/handles`
   answers 403 (that means it is up and protected).
2. The scheduler is on (it is by default). It runs every 30 seconds and settles
   pending payments about 1 minute after posting, so "pending" payments finish
   in up to about 90 seconds.
3. The phone is connected to the PC by USB cable (USB debugging on). The phone
   app talks to `localhost:3001`, which `adb reverse tcp:3001 tcp:3001` forwards
   over the cable to the backend. This works on any network and needs no
   firewall rule or fixed IP. Run `adb devices` and check the phone shows as
   `device`. Turn USB debugging off again after the demo.
4. Two fresh demo customers exist, each with Rs 1,00,000 and **no UPI PIN yet**:
   Rohan Mehta (mobile 9845012216, UPI ID `rohanmehta@nxbk`, debit card last 4
   `4523`, expiry 04/32) and Priya Sharma (mobile 9845012217, UPI ID
   `priyasharma2@nxbk`, card last 4 `5780`, expiry 04/32). The shared demo
   password is in `.claude/memory/session-log.md` (gitignored), not in the repo.
5. Older test customers Aarav Kapoor (9845012214) and Meera Iyer (9845012215)
   also exist. Aarav has a PIN; Meera's PIN is locked after a test. Prefer
   Rohan and Priya, so you can show setting the PIN live.
6. After any PC restart, start Keycloak (`C:\dev\tools\keycloak-26.0.7`,
   `bin\kc.bat start-dev --http-port 8080`), Postgres, then the backend, and
   check sign-in works from a script before going on stage.
6. Have a screen recording of a full successful payment as a backup.

## 3. Demo script (about 12 minutes)

| # | Show | Say | What the app calls |
|---|---|---|---|
| 1 | Sign in as Aarav | Same cookie session as the web app (Keycloak); the app stores no tokens | `POST /auth/login`, `GET /banking/overview` |
| 2 | Home: balance, recent UPI, Pay / Scan / Request / My QR | Balances come from the ledger | `GET /banking/overview`, `GET /upi/payments?pageSize=3`, `GET /upi/collect?role=incoming` |
| 3 | Set a UPI PIN (new customer): card last 4 and expiry, OTP, 6-digit PIN | OTP is simulated and shown on screen; PIN is stored salted and hashed, never in the app | `GET /upi/pin/status`, `POST /upi/pin/start`, `POST /upi/pin` |
| 4 | Pay Meera by mobile number, Rs 100 | The name is verified before you pay; limits are shown | `GET /upi/resolve`, `GET /upi/limits`, `POST /upi/payments` |
| 5 | Enter the PIN, see the success screen | Money moves in one database transaction with an audit row; a retry cannot double-pay (idempotency key) | `POST /upi/payments/:id/authorize` |
| 6 | Check both balances | Sender down, receiver up, total unchanged | `GET /banking/overview` |
| 7 | Pay Rs 10.11, then 10.12, then 10.13 | Sandbox outcomes: .11 pending then success, .12 pending then reversed, .13 declined | `POST /upi/payments`, `authorize`, `GET /upi/payments/:id` (polled) |
| 8 | My QR on one device, Scan QR on the phone | QR is `upi://pay?pa=&pn=&am=&cu=INR&tn=`; the scan fills the payee | `GET /upi/handles`, `GET /upi/resolve`, `POST /upi/payments` (source QR) |
| 9 | Request money; approve it as the other customer | Collect requests expire after 24 hours; approving still needs the PIN | `POST /upi/collect`, `GET /upi/collect?role=`, `POST /upi/collect/:id/approve`, then authorize |
| 10 | History with All / Sent / Received | Received payments show the sender with a plus sign | `GET /upi/payments?page&pageSize` |
| 11 | Try Rs 1,00,000.01, then a large amount on a new PIN | Max Rs 1,00,000 per payment and per day; Rs 5,000 for 24 hours after a new PIN | `POST /upi/payments` returns an error code |
| 12 | Enter a wrong PIN three times | The PIN locks for 24 hours | `POST /upi/payments/:id/authorize` returns `UPI_PIN_INVALID`, then `UPI_PIN_LOCKED` |

## 4. Screen to API map (mobile)

| Screen | Calls |
|---|---|
| Login | `POST /auth/login`, `GET /banking/overview` |
| Home | `GET /banking/overview`, `GET /upi/payments`, `GET /upi/collect?role=incoming` |
| Pay | `GET /banking/overview`, `/upi/handles`, `/upi/pin/status`, `/upi/payments`, `/upi/limits`, `/upi/resolve`; then `POST /upi/payments` |
| PIN | `POST /upi/payments/:id/authorize`, `POST /upi/payments/:id/cancel`, `GET /upi/payments/:id` |
| Result | `GET /upi/payments/:id` (polls while PROCESSING) |
| Set UPI PIN | `GET /banking/overview`, `/upi/pin/status`; `POST /upi/pin/start`, `POST /upi/pin` |
| Scan QR | none itself; the scanned UPI ID goes to the Pay screen |
| My QR | `GET /banking/overview`, `GET /upi/handles` |
| Request money | `POST /upi/collect` |
| Requests | `GET /upi/collect?role=incoming` and `outgoing`, `POST /upi/collect/:id/approve`, decline, cancel |
| History | `GET /upi/payments?page&pageSize` |

`PATCH /upi/handles/:handle` (link a UPI ID to another account) exists in the
backend and in `api/upi.ts`, but no screen uses it yet.

## 5. Backend API reference

All routes need the session cookies. Calls that move money also need an
`Idempotency-Key` header (one per attempt, reused on retry).

| Method and path | Purpose | Important rules and errors |
|---|---|---|
| `POST /auth/login` | Sign in | Sets `nexus_session` (5-minute token) and `nexus_refresh` (30 minutes); the backend refreshes an expired token itself |
| `GET /banking/overview` | Accounts and balances | |
| `GET /upi/handles` | The customer's UPI IDs (`<name><n>@nxbk`, `<mobile>@nxbk`) with the linked account | |
| `GET /upi/resolve?q=` | Look up a payee (name, verified, flagged) | |
| `GET /upi/pin/status` | PIN state per account | NOT_SET, ACTIVE or LOCKED; cooling window info |
| `POST /upi/pin/start` | Check debit card last 4 and expiry, send a simulated OTP | Wrong details give a generic message |
| `POST /upi/pin` | Set the 6-digit PIN with the OTP | Weak PINs refused; starts the 24-hour Rs 5,000 cap |
| `GET /upi/limits` | Per-payment and daily limits, used today, new-PIN cap | |
| `POST /upi/payments` | Create a payment; status AWAITING_PIN | `UPI_LIMIT_PER_PAYMENT`, `UPI_LIMIT_DAILY`, `UPI_COOLING_LIMIT`, `UPI_PIN_NOT_SET`, `UPI_PIN_LOCKED`; PIN prompt lasts 5 minutes (`expiresInSeconds`) |
| `POST /upi/payments/:id/authorize` | Check the PIN and post the money | SUCCESS, PROCESSING (.11, .12) or FAILED (.13); wrong PIN `UPI_PIN_INVALID` with `attemptsLeft`; three wrong tries lock the PIN for 24 hours |
| `POST /upi/payments/:id/cancel` | Cancel at the PIN step | |
| `GET /upi/payments/:id` | Receipt | Includes `direction`, `counterpartyName`, `counterpartyHandle` |
| `GET /upi/payments` | History, sent and received | `?page&pageSize`, optional `direction` |
| `POST /upi/collect` | Ask another customer for money | Max Rs 1,00,000; expires in 24 hours |
| `GET /upi/collect?role=incoming\|outgoing` | List requests | |
| `POST /upi/collect/:id/approve` | Payer approves; creates a payment waiting for the PIN | |
| `POST /upi/collect/:id/decline`, `/cancel` | Payer declines, or requester cancels | |

Errors: rule errors are HTTP 422 with a `code` and extra details under `details`.
A customer who has not finished onboarding gets 403 `NOT_ACTIVATED`.

Background jobs (every 30 seconds): `upi.settle` finishes or reverses pending
payments about a minute after posting, `upi.expirePins` expires unused PIN
prompts, `upi.expireCollects` expires old requests.

## 6. Rules cheat sheet

- Per payment and per day: Rs 1,00,000 each.
- First 24 hours after a new PIN: Rs 5,000 in total.
- PIN: 6 digits; 3 wrong tries lock it for 24 hours.
- PIN prompt: 5 minutes. Collect request: 24 hours.
- Amounts ending .11, .12, .13 trigger the sandbox outcomes.
- Every payment and status change is audit-logged, and the audit row is written
  in the same transaction as the money.

## 7. Known issues to avoid or explain

- **Random sign-out (fixed):** the app used to drop back to Sign in with a 403
  "No authenticated customer on request" shortly after signing in. Cause: an
  old session cookie left in Android's cookie store was sent next to the new
  one, so the backend rejected the request and cleared the session. The app now
  wipes the cookie store before every sign-in and after sign-out
  (`mobile/src/api/cookies.ts`). Confirmed on the emulator: sign-in with old
  cookies still in the store, then four tab taps, no sign-out. Not yet
  confirmed on a real phone.
- The sandbox clock is about 144 days ahead (an admin or test advanced it), so
  receipts show dates in April 2027. Explain it as the simulated bank clock, or
  reset it before the demo.
- A pending payment (.11, .12) takes up to about 90 seconds to finish. Start it
  early and talk while it settles.
- Right after setting a PIN the Pay form is refreshed when you return to it; if it
  still says "PIN not set", leave the screen and reopen it.
- Typing fast on an emulator garbles text. On a real phone this is not an issue.
- The phone build is HTTP only, to the PC's address. It is a sandbox build, not
  production (TLS is deferred, see the pre-production security checklist).
