# Module 03: Cards, Loans, Deposits — Business Requirements

Status: Architect's defaults per ADR-0018 §3 (no owner check-in during this run).
Every decision is recorded in ADR-0019 to ADR-0026 for the owner's end-of-run
review. Revised 2026-11-18 after the design review (technical-design §14).

Sources:
- SOW §4 (customer and admin features), quoted:
  - "apply for loans and cards"
  - "submit loan, card … account and deposit enquiries/applications"
  - "view application status"
  - "review loan, card … applications"
- SOW §7 (exclusions, quoted): "real loan approval, credit bureau checks or loan
  disbursement", "actual card issuance or card-network processing", "real
  deposits".
- UI reference screens:
  - Cards: My cards / Card details / Controls & limits / Block / replace /
    Change PIN / Apply for a card
  - Loans: Loan marketplace / EMI & eligibility / Apply / Track application /
    Loan details / Payment history
  - Deposits: My deposits / Create deposit / Deposit details / Premature
    withdrawal
  - dashboard widgets: Loans, Credit card, Coming up, "Apply for loan",
    "Open a deposit"
  - admin Loan operations and Products list, used for figures only

Scope (ADR-0018): cards, loans and deposits only. **Insurance and investments
are out of scope.** They keep their "coming in a later module" placeholders.

Everything is sandbox money. No card network, credit bureau, payment rail or
lender is ever contacted.

## 1. Actors

| Actor | Can |
|---|---|
| Activated customer | See and control their cards: lock, toggles, limits, block/replace, change PIN, simulate a purchase. Apply for a credit card and loans. Take the pre-approved loan. Track applications. See loans, schedules and payment history, and foreclose. Open, view and prematurely withdraw FDs/RDs. Pay the card bill |
| Non-activated customer | Nothing in this module. Every route returns 403 (ADR-0003) |
| Credit Manager (seeded admin "Karan Malhotra"; `loans.approve` + `cards.approve`, ADR-0026) | List and open applications, start review, approve (with note; card limit) or decline (with note). API only until Module 06 |
| Other admins (Operations Manager, Compliance Officer, Product Manager, IAM Administrator) | No access to applications (403). An admin holding only one of the two permissions sees and acts on only that application type |
| Unknown admin name | Refused (403) on every admin route. Sign-in stays name-based with no password, and only the five seeded admins exist (ADR-0026) |
| System scheduler | Generate card statements, collect EMIs and retry failures, accrue/credit/pay deposit interest, collect RD instalments, mature deposits |

## 2. Workflows

### 2.1 Debit card issue (ADR-0019 §1–2)
- Trigger: a savings, salary or current account opens, plus a one-time backfill
  for existing accounts.
- Savings and salary accounts get a *Platinum Debit Card*; current accounts get
  a *Business Debit Card*.
- The card is active immediately, shown as `•••• •••• •••• 1234` with network
  "SANDBOX". Only the last four digits exist; no full card number is
  generated or stored.
- Each account has exactly one non-blocked debit card.

### 2.2 My cards / Card details
- Header: "N debit cards · N credit card".
- Each tile shows: product name, kind (DEBIT / CREDIT), masked number, holder
  name, valid-thru date, and status (Active / Locked by you / Blocked).
- Debit tiles also show "Linked to Savings 4821".
- Credit tiles also show "₹38,420 due 20 Nov".
- Details shows the above plus: issued date, controls summary, card activity
  (approved and declined purchases and, for credit cards, the joining fee and
  bill payments; history carries over to a replacement card), and PIN last
  set.
- Credit card details also show: credit limit, available credit, outstanding,
  latest statement (balance, minimum due, due date), and statement list.

### 2.3 Controls & limits (ADR-0019 §3, ADR-0020 §7)
- Lock or unlock.
- Toggles for online, international and contactless.
- Daily limits per channel: ATM, in-store, online and contactless, each within
  its maximum. The day's usage belongs to the account, so it carries over to
  a replacement card.
- Changes take effect immediately and need no OTP.
- Every change is audit-logged.

### 2.4 Block / replace (ADR-0019 §4)
- Pick a reason (lost, stolen, damaged) and confirm: "This can't be undone."
- The card is blocked permanently and a replacement is issued at once, with a
  new number, a new expiry and the same controls.
- Credit card replacements keep the same balance and statements.

### 2.5 Change PIN (ADR-0019 §5)
- Steps: Request OTP → enter OTP + new PIN + confirm PIN → "PIN changed".
- PIN rules: 4 digits, not all the same digit, not a straight sequence.
- Nothing about the PIN is stored.

### 2.6 Sandbox: simulate a purchase (ADR-0020 §3)
- Clearly labelled sandbox action on each active card.
- Inputs: merchant, amount, channel, international yes/no.
- Approved: money moves (debit card → linked account; credit card → card
  outstanding).
- Declined: the reason is shown in plain language. Nothing moves, and an alert
  is created.
- Checks run in one fixed order (ADR-0020 §3): blocked, locked, ATM on a
  credit card, channel disabled, international, contactless ₹5,000 cap,
  daily limit, then funds or credit.

### 2.7 Apply for a credit card (ADR-0020 §1, ADR-0021)
- The Signature Credit Card is offered: ₹2,500 joining fee, "3.5% p.m." shown
  as information.
- Infinite Metal Card is shown as "Invite only".
- Form fields: employment type, monthly income, consent checkbox
  ("I agree this is a sandbox application").
- Submit → reference `NXC-CC-2611-00012` → Track application.
- On approval: the card is issued ACTIVE with the approved limit (₹30,000 to
  ₹10,00,000 in steps of ₹10,000), and the ₹2,500 joining fee is posted to it.

### 2.8 Credit card bill (ADR-0020 §4–6)
- Monthly statement on the 1st, due on the 20th.
- Pay card bill: from account (savings, current or salary only), then amount
  (total due / minimum / full outstanding / custom) → Review → OTP → receipt.
- A payment can never take the card above zero, even when two payments are
  made at once. The excess is refused with "more than you owe".
- The old "NEXUS Credit Card" entry under Bill payments is removed. Card bills
  are paid only through Pay card bill.
- Overdue badge if the minimum is not paid by the due date. The customer is
  alerted once per statement.
- No interest or late fee in the sandbox.

### 2.9 Loan marketplace & EMI / eligibility (ADR-0023 §1–3)
- Four product cards with figures exactly as designed, plus the pre-approved
  banner when eligible.
- The EMI calculator takes amount, tenure and rate, and shows EMI, total
  interest, total payable and a principal/interest split.
- Eligibility takes monthly income, existing EMIs (auto-filled from NEXUS loans)
  and tenure. It shows:
  - the maximum eligible amount: the largest whole-rupee amount whose
    rounded-up EMI, plus existing EMIs, is ≤ 50% of income
  - the offered rate (from the sandbox score)
  - "Sandbox score 784"

### 2.10 Apply for a loan (ADR-0021)
- Steps: product → amount and tenure (EMI shown live) → details (purpose,
  employment type, monthly income, disbursal account) → review → submit.
- Result: reference `NXL-PL-2611-04417`, status Submitted.
- Validation: amount and tenure within product range; one open application per
  product; 30-day wait after a decline. The one-at-a-time rules hold even
  when two submissions arrive at once.

### 2.11 Pre-approved personal loan (ADR-0021 §4, ADR-0023 §3)
- "Get it now" → amount (₹50,000 up to the offer) and tenure → review (rate,
  EMI, ₹ fee, net credited) → OTP → "Money is in your account".
- Shown under Track application with the timeline Approved → Disbursed (no
  Submitted or Under review steps, because there was no review).
- Only one active pre-approved loan at a time.

### 2.12 Track application
- List of all the customer's loan and card applications: reference, product,
  amount/limit, submitted date, status chip.
- Detail shows a timeline: Submitted → Under review → Approved / Declined
  (→ Disbursed), each with a date.
- Declined applications show the standard text (ADR-0021 §7).

### 2.13 Admin application review (ADR-0021 §3, ADR-0026) — API in this module
- **Prerequisite:** real admin roles and permissions are built first
  (ADR-0026).
  - Five seeded admins, one per role. Sign-in is by name, with no password.
  - An unknown name is refused.
  - KYC review moves onto the same check (Compliance Officer only).
- Queue filtered by type and status, showing recommendation, sandbox score,
  FOIR and age. An admin sees only the application types their role may
  decide.
- Actions: start review; approve (note; card limit); decline (note).
- Every decision is audit-logged with the admin's id and role.
- Loan approval disburses instantly.

### 2.14 Loan details / payment history / foreclose (ADR-0023 §4–8)
- Details:
  - product, loan number, rate, principal
  - outstanding, % paid, next EMI amount and date
  - tenure progress, disbursal/repayment account
  - full amortisation schedule (month, due date, EMI, principal, interest,
    balance, status)
- Payment history: every collection attempt (paid / failed — "not taken") with
  reference.
- Foreclose: quote for today → choose account → OTP → loan closed.
  - The amount is outstanding principal + the interest of every EMI due so
    far but not yet paid + interest for the days since the last due date
    (ADR-0023 §8).
  - It is recomputed at confirm.
  - An EMI collected at the same moment is never charged twice.

### 2.15 Deposits (ADR-0024)
- **My deposits:**
  - header "N fixed · N recurring · ₹ invested · ₹ interest earned"
  - summary tiles: principal invested, maturity value, average rate, next
    maturity
  - table: deposit (name, number, type), principal, rate, tenure progress
    ("14 of 24 months" / "15 of 36 instalments"), maturity amount and date,
    Details
- **Create deposit:**
  - type: Regular FD (cumulative / quarterly payout), Tax Saver FD, Recurring
    Deposit. Sweep FD is shown as unavailable.
  - amount (or monthly instalment), tenure, funding account
  - a live quote showing rate, maturity date and maturity value
  - Review → OTP → receipt
- **Deposit details:** all terms, interest credited or paid so far, the
  transaction list (funding, instalments, interest, maturity) and the linked
  account.
- **Premature withdrawal:** quote (rate applied = slab − 1%, interest
  recalculated, amount credited) → OTP → closed.
  - Not available for Tax Saver ("Locked until <date>").
  - Not available on or after the maturity date, because maturity pays out
    automatically.
  - An RD held under 6 months uses the FD rate for the days held, minus 1%.
- **Maturity:** automatic credit to the linked account, plus an alert.
  - The quoted maturity value is paid exactly for every FD, and for every RD
    whose instalments were all collected on their due dates.
  - A late RD instalment earns interest from the day it was actually
    collected.
  - For a quarterly-payout FD, the maturity credit is the principal; the
    interest was paid out each quarter.
- **RD:** instalments are auto-debited monthly. A failed instalment is retried
  daily, with an alert.

### 2.16 Dashboard and nav
- These replace the Module 02 placeholders for /cards, /loans and /deposits.
- **Loans widget:** each active loan with rate, "Left to pay X of Y", "% paid ·
  next EMI ₹ on date". Empty state: "Apply for a loan".
- **Credit card widget:** masked card, holder, expiry, To pay and Pay by, and
  "Pay card bill". Empty state: "Apply for a credit card".
- **"Coming up"** now includes EMIs, the card bill due and RD instalments,
  for the next 30 days.
  - Each item says whether it is taken automatically (EMIs, RD instalments,
    scheduled transfers) or must be paid by the customer (card bill).
  - The comfort-mode home uses that wording too: "will be paid
    automatically" vs "Please pay … by …".
- **"Open a deposit"** quick action now works.
- **My Accounts totals** match the design's tiles:
  - Total relationship value = bank balances + deposits
  - Deposits (FD + RD)
  - Investments ("coming in a later module", counts as 0)
  - Relationship tier, from the total relationship value

  Credit card balances are never counted. "Change this month" and spending
  insights cover bank accounts only.

## 3. Business rules

- All Module 02 rules hold:
  - integer paise and the double-entry ledger; postings are immutable
    (ADR-0014)
  - idempotency key on every money-moving request
  - OTP of 6 digits, valid for 5 minutes (10 in comfort mode), 3 attempts
- **OTP needed:** card bill, deposit open, premature withdrawal, foreclosure,
  pre-approved loan, change PIN.
- **No OTP:** controls, block, applications, simulated purchase (ADR-0025 §2).
- **Card numbers:** only the last four digits exist. No CVV (ADR-0019 §2).
- **Credit limit** is enforced by the ledger's available-balance check. The
  card balance can never go above zero; the ledger itself refuses it.
- **Bank accounts only:** credit-card and deposit ledger accounts can never be
  used as a payment or schedule source, an own-account transfer target, a
  payee, a disbursal account or a funding account. They never appear in My
  Accounts.
- **Not found means not found:** an id that doesn't exist and an id that
  belongs to someone else get the same "not found" answer.
- **Credit limit range:** ₹30,000 to ₹10,00,000, in steps of ₹10,000.
- **Dates:** every "today", "daily", "monthly" and "due" rule in this module
  uses the Indian (IST) calendar date of the sandbox clock.
- **Concurrent actions are safe:**
  - an OTP confirm executes at most once
  - a scheduled EMI or RD instalment and a customer's foreclosure or
    withdrawal never both take effect on the same money
  - the one-at-a-time rules can't be beaten by sending two requests together
- **Own-money exemption:** card bill payments and deposit funding don't count
  toward the ₹10,00,000 daily transfer limit.
- **Sandbox score** is deterministic, 650–850, and labelled as a sandbox score
  (ADR-0022).
- **Loans:**
  - rate fixed at submission
  - EMI by reducing balance, rounded up to the rupee
  - no penalty on missed EMIs
  - foreclosure only, with no fee
- **Deposits:**
  - minimum FD ₹10,000; minimum RD ₹500/month
  - Tax Saver: ₹1,50,000 per financial year, no premature withdrawal
  - premature withdrawal penalty: 1%
- **New customers** start with no loans, credit cards or deposits (ADR-0025 §3).
- **Audit-logged** (ADR-0005):
  - every customer card control change
  - every application submission and status transition
  - every admin decision, with the admin's id and role (ADR-0026)
  - every overdue card statement (system)
  - every product money movement
  - every loan/deposit/card status transition

## 4. Out of scope for this module

- Insurance and investments (ADR-0018). They keep their placeholders.
- Sweep FD (ADR-0024 §1).
- Infinite Metal Card (invite only).
- Card add-ons not in the design: CVV display, full-number reveal, virtual card
  wallets, card-to-card EMI conversion, rewards points.
- Credit card interest, late fees and GST. Card bill auto-pay.
- Loan part-prepayment, moratorium, floating rates, top-ups, balance transfer,
  co-applicants and document upload.
- Admin approval limits by amount.
- Customer withdrawal of applications. Deposit auto-renewal, partial withdrawal
  and senior-citizen rates.
- Any real card network, credit bureau, payment or lending integration (SOW §7).
- Admin screens (Module 06). Only the review APIs and the RBAC foundation
  (ADR-0026) are built here. Admin-user and role management (`users.manage`)
  come in Module 06.
- Admin passwords or real admin authentication (pre-production checklist §1).

## 5. Open questions

None. Every open point was decided as an architect's default under ADR-0018 §3
and recorded in:
- ADR-0019 (debit cards, controls, PIN)
- ADR-0020 (credit card model)
- ADR-0021 (applications and review)
- ADR-0022 (sandbox score)
- ADR-0023 (loans)
- ADR-0024 (deposits)
- ADR-0025 (cross-cutting rules, concurrency)
- ADR-0026 (admin RBAC foundation, a prerequisite built in this module)

The owner reviews them at the end of the run.
