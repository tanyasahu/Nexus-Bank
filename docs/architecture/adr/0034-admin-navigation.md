# ADR-0034: Admin navigation — groups, items, permission per item, real badges

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18
- Module: Admin (Module 06)

## Context

AdminNav has three groups and 19 items; most have no screen in scope. The
design's badges (Loans 142, KYC 386, Fraud 23 in red) are invented.
ADR-0012 says the console hides menus the admin lacks permission for; the server
enforces regardless.

## Decision

1. **Groups and items** (design order and wording kept):

   | Group | Item | Route | Shown when the admin holds any of |
   |---|---|---|---|
   | Operations | Dashboard | `/admin/dashboard` | `dashboard.view` |
   | | Customers | `/admin/customers` | `customers.view` |
   | | Accounts | `/admin/accounts` | `accounts.view` |
   | | Transactions | `/admin/transactions` | `transactions.view` |
   | | Cards | `/admin/cards` | `cards.view`, `cards.approve` |
   | | Loans | `/admin/loans` | `loans.view`, `loans.approve` |
   | | Deposits | `/admin/deposits` | `deposits.view` |
   | Compliance | KYC & Compliance | `/admin/kyc` | `kyc.review` |
   | Admin | Audit Logs | `/admin/audit-log` | `audit.view` |
   | | User & Role Management | `/admin/users` | `users.manage` |

   A group with no visible item is not rendered. Items cut by ADR-0027 are not
   rendered for anyone.
2. **Badges are real counts** from `GET /admin/nav-counts`, refreshed on
   navigation and every 60 s. Badges are shown only when the count is above
   zero:
   - Cards: card applications SUBMITTED or UNDER_REVIEW (needs `cards.approve`)
   - Loans: loan applications SUBMITTED or UNDER_REVIEW (needs `loans.approve`)
   - KYC & Compliance: submissions in PENDING_REVIEW (needs `kyc.review`)
   - No badge is "urgent" red. The red badge belonged to Fraud Monitoring.
   - The count a role cannot see is `null` and is not rendered.
3. **Landing route.** `/admin` redirects to the first visible item. An admin
   with no visible item (the seeded Product Manager, ADR-0035) sees a page
   "Your role has no admin screens in this phase." with their name, role and a
   sign-out button.
4. **Direct URL access** to a screen the admin may not use shows
   "You don't have access to this screen." (the API would answer 403), never a
   blank page, and never an error toast storm.
5. **Header:** search box (placeholder "Customer name, number, mobile, email"),
   which opens `/admin/customers?q=…` and is shown only with `customers.view`;
   admin initials, name, and role name ("Operations Manager"); Sign out. The
   status pill, session timer and "Mumbai HO" are cut.
6. **Tabs inside a screen** are shown only when the admin holds the tab's
   permission (for example the Cards "Applications" tab needs `cards.approve`).

## Why

Navigation should never promise something that is not there, and a badge is
only useful if it is true.

## Advantages

- Menus match what the role can do; no dead links.
- Counts reflect real queues.

## Disadvantages

- One more small endpoint (`nav-counts`) to keep cheap.
- A role with no permissions has an empty console (see ADR-0035).

## Related

- [ADR-0012](0012-admin-role-based-access.md), [ADR-0027](0027-admin-screens-built-and-cut.md), [ADR-0035](0035-admin-permissions-and-role-matrix.md)
