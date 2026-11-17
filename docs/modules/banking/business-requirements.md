# Module 02: Banking — Business Requirements

Status: Confirmed with the owner 2026-11-17 (ADR-0010 to ADR-0016).
Sources: SOW §4 customer features ("view banking dashboard, accounts, balances
and transaction history; add beneficiaries and make simulated internal
transfers"); UI reference screens: dashboard (standard, comfort, mobile), My
Accounts, account details, Payments & Transfers, transfer wizard + receipt;
design system v2 comfort-mode rules.

Everything is sandbox money (SOW §1, §7). No real account, rail, biller or
UPI network is ever contacted.

## 1. Actors

| Actor | Can |
|---|---|
| Activated customer | See accounts, balances, history, statements; open extra accounts; add/remove beneficiaries; transfer, pay bills, pay by UPI; schedule recurring transfers; switch comfort mode |
| Non-activated customer | Nothing in this module — every banking route returns 403 (ADR-0003); UI sends them to onboarding status |
| System scheduler | Run scheduled/recurring transfers, settle simulated external payments, accrue and credit interest |
| Admin (Module 05) | Monitor accounts/transactions; fast-forward the sandbox clock (tests/demos) |

## 2. Workflows

### 2.1 Account opening on activation (ADR-0011)
Trigger: customer activation. One savings account opens with a ₹1,00,000
balance (opening credit + sample history, final balance exactly ₹1,00,000),
a UPI ID (`<name><n>@nxbk`), a customer ID (`NX ######## `), and an assigned
RM. Idempotent — never a second initial account.

### 2.2 Open another account (ADR-0016 §3)
Savings, current (₹2,00,000 overdraft) or salary; instant, ₹0, no new KYC.
NRI shown as "requires branch visit". Max 5 open accounts per customer
(derived default — flag if wrong).

### 2.3 View dashboard / accounts / history / statements
Balances show available (balance + overdraft − holds), ledger and on-hold.
History lists every posting, plus failed payments ("didn't go — not taken",
no money moved). Filters: all / credits / debits / reversed; date range.
Statements download as PDF or CSV for any date range.

### 2.4 Beneficiaries
Add NEXUS beneficiary (account number → name confirmed by lookup) or other-bank
beneficiary (name, account number, IFSC: 11 chars, 5th char `0`). New
beneficiary cap: ₹50,000 total in first 24 hours (ADR-0015). Remove anytime.

### 2.5 Transfer (wizard: Beneficiary → Amount → Remarks → Review → Authenticate → Done)
Mode: internal (NEXUS↔NEXUS, instant, free) or NEFT / IMPS / RTGS for other
banks. Limits: IMPS ≤ ₹5,00,000 + ₹5.90 fee; RTGS ≥ ₹2,00,000; daily total
≤ ₹10,00,000; available balance must cover amount + fee. OTP required before
money moves. NEFT/RTGS to other banks show "Processing" until simulated
settlement (~1 min sandbox), then "Success". Receipt: reference, UTR, date,
status, download.

### 2.6 UPI payment (ADR-0016 §4)
Pay a UPI ID. `@nxbk` handles resolve to a NEXUS customer (instant internal);
any other handle is a simulated external payee. Same daily limit; OTP required.

### 2.7 Bill pay (ADR-0016 §4)
Pick biller (electricity, mobile, broadband, gas, water, DTH, credit card) →
enter consumer number → fetch sandbox bill (deterministic amount) → pay with
OTP.

### 2.8 Scheduled / recurring transfers (ADR-0015 §4)
One-time future, monthly or quarterly, optional number of runs. OTP at setup.
Pause, resume, edit amount, cancel. Each run uses the same limits; a failed run
is recorded and the customer is notified; the schedule continues.

### 2.9 Interest (ADR-0016 §1)
Savings 3.50% p.a. accrues daily, credited at quarter end. Current: 0%.
Salary accounts earn 3.50% (salary is a savings variant). (architect's default — owner to review, ADR-0018 §3)

### 2.10 Notifications
Every successful/failed payment, scheduled run, interest credit and account
opening creates an alert (bell count in header).

### 2.11 Comfort mode (ADR-0013)
Toggle in header/profile; offered at login to customers 60+ (age from KYC date
of birth). Simpler home (Balance, Send money, Pay bills, Call my RM), larger
type/targets, plain-language statuses ("Money sent"), second confirmation for
payments above ₹50,000, warning on first payment to a new person, "Call us" on
every money screen.

## 3. Business rules

- All amounts in integer paise; double-entry ledger; postings immutable
  (ADR-0014). Balance never written directly.
- Idempotency key on every money-moving request.
- OTP: 6 digits, 5 minutes (10 in comfort mode), 3 attempts, then the payment
  fails as "authentication failed".
- Tier: Classic < ₹10L, Privilege ≥ ₹10L, Wealth ≥ ₹50L (ADR-0016 §2).
- Every money movement and every beneficiary add/remove is audit-logged
  (ADR-0005).

## 4. Out of scope for this module

Cards, loans, deposits, insurance, investments, rewards, support (later modules
per ADR-0013). Their dashboard widgets and nav items show a "coming in a later
module" placeholder until built. Admin screens: Module 06 (ADR-0018).

## 5. Open questions

None. Defaults confirmed by the owner on 2026-11-17: max 5 open accounts per
customer; transaction OTP valid 5 minutes (10 in comfort mode) with 3
attempts; UPI capped at ₹1,00,000 per payment. Sandbox external settlement
delay (~1 minute) is a demo setting, not a business rule.
