# Module 06: Admin Console — Business Requirements

Status: Draft for implementation. Scope is fixed by ADR-0018 (admin screens
only for what customers have in Modules 01–03) and shaped by ADRs 0027–0036.
Sources: SOW §4 (admin), UI reference (`docs/source-design/project/Admin*.dc.html`),
ADR-0005, 0012, 0021, 0026. Every decision that is not directly from the SOW or
design is in an ADR. **Open questions: none.** Each earlier question is answered
by the ADR named next to it.

## 1. Purpose

Give bank operators a console to see, and act on, what customers do in the
customer portal: onboarding and KYC, accounts and payments, cards, loans and
deposits. Every action is permission-checked on the server and written to an
append-only audit log. Every number on screen comes from the database.

## 2. Actors

| Actor | Who | Can |
|---|---|---|
| **Operations Manager** (Priya Menon) | Day-to-day operations | See dashboard, customers, accounts, transactions, cards, loans, deposits and the audit log; freeze, restore and close customers |
| **Compliance Officer** (Neha Kulkarni) | KYC and compliance | Review KYC; freeze and restore customers; see customers, accounts, transactions; read and export the audit log |
| **Credit Manager** (Karan Malhotra) | Credit decisions | Review and decide loan and card applications; read loans, cards, deposits and the applicant's customer profile |
| **Product Manager** (Rhea Kapadia) | Product catalog (out of scope) | Nothing in this phase (ADR-0035 §5) |
| **IAM Administrator** (Vivek Rao) | Access management | See roles and the permission matrix; add, re-role, suspend and reactivate admin users; read the audit log |
| **Customer** | The bank's customer | Does not use the console. Is affected by its actions (restriction banner, notifications, decisions) |
| **System** | Schedulers and jobs | Writes audit entries; collects EMIs and instalments, which a freeze can stop |

Admin identity is the simulated, name-based sign-in of ADR-0026. The permission
model is real and server-enforced (ADR-0012).

## 3. Workflows by screen

Screen detail, copy and tokens are in the technical design §8.

### 3.1 Sign in and landing
1. The admin types their name (existing page). Unknown or suspended names are
   rejected: "We don't recognise that name. Use one of the sandbox admin names."
2. They land on the first screen their role may use (ADR-0034). A role with no
   screens sees "Your role has no admin screens in this phase."
3. Menus hide screens the role lacks. Typing a forbidden URL shows "You don't
   have access to this screen."

### 3.2 Dashboard
1. Operators see KPI tiles, payment volume and success rate by method,
   work queues, new customers per month, recent failed payments and income MTD
   (ADR-0033).
2. Tiles and panels the role may not see are not shown.
3. Data refreshes every 60 seconds and shows its "as of" time.
4. Each work queue links to its screen.

### 3.3 Customers
1. **List:** search by name, number, mobile or email; filter by status (Active,
   Debit freeze, Total freeze, Closed) and KYC status; sort; paginate.
2. **Profile:** header (name, status chip, customer number, mobile, email,
   customer since), tabs: Accounts (accounts, cards, loans, deposits), KYC,
   Transactions, Activity timeline, Status management.
3. **Status management:** pick Keep active / Debit freeze / Total freeze / Close,
   enter a reason, apply. It takes effect at once (ADR-0029). The customer is
   notified and sees a banner; money movement is blocked as in the ADR-0029
   table.
4. **Close** is allowed only when every balance is zero and nothing is
   outstanding. If not, the screen lists what blocks it.

### 3.4 KYC & Compliance
1. **Queue:** submissions waiting for review or customer info, oldest first,
   with auto-check score ("4 of 5 passed"), reason in queue, and age.
2. **Review:** applicant details and declared documents (sample data), the five
   simulated auto-checks with pass or fail and reasons, face-match percentage,
   previous submissions, then **Approve**, **Request more information** or
   **Reject** with a note or reason (ADR-0007).
3. Approving or rejecting recomputes the customer's activation (ADR-0002).
   An approved customer who meets the other conditions becomes activated and
   gets a sandbox account (ADR-0011).

### 3.5 Accounts
1. List all customer bank accounts: search by account number, customer name or
   customer number; filter by type and status.
2. Account detail: balance, available, holds, interest rate, IFSC, and the
   posting history (every credit and debit with its balance after).

### 3.6 Transactions
1. **Payments** view and **Ledger entries** view with filters and search
   (ADR-0032). Failed payments are filterable and show their reason.
2. Click a row to open the drawer: payment facts, the postings it created, and
   its audit history. There are no reverse or release actions.

### 3.7 Cards, Loans, Deposits
1. **Cards:** list and detail (status, controls, recent card transactions,
   statements). Read-only. A "Card applications" tab for the Credit Manager.
2. **Loans:** tabs Applications (loan applications), Loans (loan book),
   Overdue EMIs (overdue instalments with days past due and aging buckets).
   Loan detail shows the instalment schedule and repayment attempts.
3. **Application review (loan and card):** the application, the sandbox
   score and FOIR, the auto-recommendation and its reasons, the customer's
   declared income and existing EMIs, then **Start review**, **Approve** (with
   note, and a credit limit for cards) or **Decline** (with note) (ADR-0021).
   An override of the recommendation is recorded.
4. **Deposits:** list and detail (FD and RD, rate, maturity, instalments).
   Read-only.

### 3.8 Audit Logs
1. Filter by date, actor type, actor, action, customer and text; page through
   results (ADR-0031).
2. Expand a row to see its details. Compliance can export the filtered result as
   CSV; the export is itself logged.
3. Nobody can edit or delete an entry.

### 3.9 User & Role Management
1. **Users:** list admin users with role, status and last action; add a user;
   change a user's role; suspend or reactivate (reason required) (ADR-0030).
2. **Roles:** the five roles with their permissions and user counts.
3. **Permission matrix:** read-only grid of permissions by role.

## 4. Business rules

### 4.1 Access and separation of duties
- **BR-1.** Every `/admin/*` route needs a seeded, active admin and the route's
  permission, or the call is refused (403). A route with no declared permission
  is refused (fail closed, ADR-0026 §6).
- **BR-2.** Permissions per role are exactly the table in ADR-0035. Nobody can
  both approve credit and manage users. Only the Operations Manager can close a
  customer.
- **BR-3.** Menus, tabs and buttons the role cannot use are not shown. The
  server enforces regardless of what the UI shows.
- **BR-4.** An admin cannot change their own role or suspend themselves, and the
  last active IAM Administrator cannot be removed.

### 4.2 Audit (ADR-0005)
- **BR-5.** **Every admin action that changes data is audit-logged**, with the
  admin's id and role, the target, the reason or note, and the before and after
  where relevant. This includes the existing KYC and application decisions and
  every new action in this module (customer status, admin user changes, audit
  export).
- **BR-6.** **Every customer status transition is audit-logged** with reason,
  from, to, and who. A customer close also logs each account closed and card
  blocked.
- **BR-7.** The audit log is append-only: no endpoint, service method or
  database operation updates or deletes an entry.
- **BR-8.** An action that fails validation writes no audit entry and changes
  nothing (a rejected change is not a status transition).

### 4.3 Customer status (ADR-0029)
- **BR-9.** A reason of 3–500 characters is required for every status change.
- **BR-10.** Allowed transitions are only those in ADR-0029 §2. Closed is final.
- **BR-11.** A frozen customer can sign in and see everything. Debit freeze
  blocks money out; total freeze also blocks money in. Both block opening
  accounts, applying for products and admin approval of applications.
- **BR-12.** A freeze is enforced inside the ledger, so every path (customer
  action, scheduled payment, EMI, instalment, deposit job) obeys it.
- **BR-13.** Restricted customers are told, in general terms only, by a
  notification and a banner. The reason is never shown to the customer.
- **BR-14.** An EMI or instalment missed because of a freeze follows the normal
  overdue and retry path; no penalty is charged.
- **BR-15.** Close is blocked while any balance, hold, active loan, active
  deposit, processing payment or open application exists.

### 4.4 KYC and applications
- **BR-16.** KYC decisions follow ADR-0007. A decision needs a note or reason
  (3–500 characters) except Approve, where the note is optional.
- **BR-17.** Application decisions follow ADR-0021: decision note 3–500
  characters, card limit ₹30,000–₹10,00,000 in steps of ₹10,000, one decision
  per application, idempotent retries.
- **BR-18.** Credit Manager sees only loan and card applications. Customers who
  are not ACTIVE cannot be approved for a loan or card.

### 4.5 Read-only areas
- **BR-19.** Accounts, transactions, ledger entries, cards, loans and deposits
  are read-only. The console never moves money (ADR-0032). All ledger writes
  stay in `LedgerService`.

### 4.6 Data honesty
- **BR-20.** Every figure on every screen is computed from the database. The
  console shows no invented, seeded or hard-coded metric.
- **BR-21.** Nothing in this module calls a real payment, KYC, bureau, fraud or
  AML service (SOW §7).

## 5. Out of scope

Removed on purpose (ADR-0018 §2, ADR-0027). None of these has any UI:

- Insurance, investments, product catalog, campaigns and marketing, support
  operations, reports and analytics, system settings.
- Fraud monitoring, case management, fraud rules and scoring (ADR-0028); AML
  monitoring, risk categorisation, regulatory filing (STR, CTR, CKYCR).
- Maker-checker approvals, multiple admin roles per user, temporary access,
  access requests, departments, MFA and its reset, editable permissions.
- Manual payment reversal, release, bulk reverse, refund queue,
  reconciliation, settlement batches (ADR-0032).
- Loan disbursement queue, approval limits, counter-offers, documents, SLAs.
- Notes on customers, bulk customer actions, customer export, admin onboarding
  of customers, relationship-manager assignment.
- Exports other than the audit log CSV.
- Audit of read access and PII views; tamper-evident hashing (pre-production
  checklist).
- Real authentication of admins (pre-production checklist §1).

## 6. Decisions index (no open questions)

| Topic | ADR |
|---|---|
| Screens built and cut | 0027 |
| Fraud monitoring | 0028 |
| Customer status, freeze enforcement, maker-checker | 0029 |
| Admin users and roles | 0030 |
| Audit log screen and export | 0031 |
| Transactions view, no reversal | 0032 |
| Dashboard KPIs | 0033 |
| Navigation and badges | 0034 |
| Permission codes and role matrix | 0035 |
| API conventions, masking, KYC reshape | 0036 |
| Application review rules | 0021 |
| RBAC foundation | 0026 |

## 7. Acceptance summary

1. Each role sees only its own menus and data, and a forbidden API call is 403.
2. A freeze stops the right money movements immediately, and lifting it
   restores them. A close tidies accounts and cards in one step.
3. KYC and application decisions work from the console and are audited.
4. Every admin change appears in the audit log with person, role and reason;
   no path edits it.
5. Every dashboard number matches a database query.
6. No cut item leaves a link, tab, button or placeholder.
