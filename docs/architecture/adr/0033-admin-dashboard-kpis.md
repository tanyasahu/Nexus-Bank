# ADR-0033: Admin dashboard — real KPIs only

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18
- Module: Admin (Module 06)

## Context

The AdminDashboard artboard ("Operations overview") has eight KPI tiles, an
hourly volume-by-channel chart, success rate by channel, a fraud-alerts table,
work queues, customer acquisition, revenue MTD, and a failed-transactions
panel. All figures in the design are invented (48.62 L customers, ₹1,84,320 Cr
deposits, 99.34% success, GNPA 1.86%).

CLAUDE.md and ADR-0018 forbid inventing numbers. The sandbox database holds a
handful of customers, so every figure must be computed live from it, in
integer paise, using the sandbox business date (IST).

## Decision

1. **Every figure is computed from the database on request.** There is no
   cached or seeded KPI. The response carries `generatedAt` and the UI shows
   "Data as of 10:30 IST · refreshes every 60 s" (it polls every 60 s).
2. **KPI tiles kept** (label → definition). A tile is omitted if the admin lacks
   the permission for its data (ADR-0035):

   | Tile (design label) | Definition | Sub-line | Needs |
   |---|---|---|---|
   | Total customers | count of `Customer` | "N new in last 7 days" | `customers.view` |
   | Activated customers (new; replaces "Active accounts") | `activated = true` | "N restricted" (DEBIT_FROZEN + TOTAL_FROZEN) | `customers.view` |
   | Total deposits | sum of `balancePaise` of ACTIVE customer accounts of type SAVINGS, CURRENT, SALARY, DEPOSIT | "of which term deposits ₹X" | `accounts.view` |
   | Loan portfolio | sum of `outstandingPrincipalPaise` of ACTIVE loans | "N active loans · M overdue" | `loans.view` |
   | Payments today (design "Txn volume today") | value of SUCCESS + PROCESSING payments created today (IST business date) | "N payments" | `transactions.view` |
   | Payment success rate | SUCCESS ÷ (SUCCESS + FAILED) of payments created today; "—" if none | "N failed of M" | `transactions.view` |
   | Pending KYC | `KycSubmission` in PENDING_REVIEW | "N awaiting customer info · oldest waiting X h" | `kyc.review` |
   | Pending applications | loan + card applications SUBMITTED or UNDER_REVIEW (only the types the admin may act on) | "₹X requested" (loans only) | `loans.approve` or `cards.approve` |
   | Admin users (shown only to users.manage) | ACTIVE admin users | "N suspended" | `users.manage` |

3. **Charts and panels kept, with real data:**
   - **Payment volume by method**: daily value for the last 7 business days,
     one line per method: UPI, IMPS, NEFT, RTGS and "Other" (INTERNAL, BILLPAY).
     Design colours are kept. Hourly "today" was replaced by daily because a
     sandbox day is often empty.
   - **Success rate by method**: same window, same groups, with count and value.
     The amber notice appears only when a method with at least 10 payments is
     below 95%: "UPI success rate is below 95% over the last 7 days." (no
     partner-bank text).
   - **Work queues** (replaces the design list): KYC verification, Loan
     applications, Card applications, Overdue EMIs. Each shows its count and a
     real sub-line (oldest waiting time, or "N under review"), and links to its
     screen.
   - **New customers per month**: the last 6 months by `createdAt` (current month
     partial, labelled "MTD"), replacing "Customer acquisition" with real counts.
   - **Failed payments** (replaces both the Fraud alerts table and the Failed
     transactions panel): a table of the 5 most recent failed payments
     (reference, customer, method, reason, amount) with a "View all failed
     payments →" link, and a breakdown by reason for the last 7 days.
   - **Income · MTD** (replaces "Revenue · MTD"): fees and charges (credits to
     `FEE_INCOME`) and loan interest (credits to `LOAN_INTEREST_INCOME`) for the
     current IST month, with a total. Net interest income, interchange and
     insurance & wealth do not exist and are dropped.
4. **Dropped** (no data): GNPA, month-on-month and "vs 7-day average" deltas,
   SLA-breach counts, "Txn volume ₹ Cr", fraud alerts, region and period
   selects, Export, the status pill, the session timer, the location text.
5. **Money format:** `en-IN` grouping with ₹, full rupees (for example
   ₹4,12,300), never "Cr" or "L" abbreviations, because sandbox values are small
   and abbreviating would blur them.
6. **One endpoint:** `GET /admin/dashboard` (permission `dashboard.view`) returns
   each section or `null` when the admin may not see it. The page renders only
   non-null sections. An admin with `dashboard.view` and no section sees "No
   metrics are available for your role."

## Why

Operators open the console to see what is waiting for them, and that is all
real here: queues, failures, balances and activity. The design's layout is
kept; only the numbers' source changed.

## Advantages

- Nothing on the dashboard can be wrong because it was typed in.
- Each admin sees only data their role may see.

## Disadvantages

- Small sandbox data makes charts sparse until customers and payments exist
  (the demo seed script helps).
- Aggregates run on every poll. Fine at sandbox scale; a production build would
  cache or pre-aggregate.

## Related

- [ADR-0027](0027-admin-screens-built-and-cut.md), [ADR-0028](0028-no-fraud-monitoring-screen.md), [ADR-0035](0035-admin-permissions-and-role-matrix.md)
