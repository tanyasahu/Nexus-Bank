# ADR-0035: Admin permission codes and the role matrix for Module 06

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18
- Module: Admin (Module 06)
- Amends: [ADR-0026](0026-admin-rbac-foundation-in-module-03.md) §3 (the "Permissions in Phase 1" column only). Role codes, names, seeded users, one-role-per-user and enforcement are unchanged.

## Context

ADR-0026 seeded five roles with six permission codes. Module 06 adds screens
that need finer permissions, and ADR-0012's separation of duties should hold
for them: whoever approves a loan should not manage users, whoever manages users
should not read customer data.

## Decision

1. **New permission codes** (existing codes keep their meaning):

   | Code | Grants |
   |---|---|
   | `dashboard.view` | Dashboard (sections are further filtered by the data permissions below) |
   | `customers.view` | Customer list and profile, holdings, KYC status summary, customer search |
   | `customers.status` | Freeze, step down and restore a customer (ADR-0029) |
   | `customers.close` | Close a customer (ADR-0029) |
   | `accounts.view` | Accounts list, detail, postings |
   | `transactions.view` | Payments and Ledger entries, with postings |
   | `cards.view` | Cards list and detail (read-only) |
   | `loans.view` | Loans list, detail, instalments, overdue list (read-only) |
   | `deposits.view` | Deposits list and detail (read-only) |
   | `audit.view` | Audit log screen and filters |
   | `audit.export` | CSV export of the audit log |
   | `users.manage` | Roles and matrix (read), admin users (read, add, change role, suspend, reactivate) (ADR-0030) |

   Existing: `kyc.review`, `loans.approve`, `cards.approve`, `sandbox.control`
   (unchanged), `products.publish` (kept, still no route: products are out of
   scope, ADR-0018 §2).
2. **Semantics.** Routes use any-of (`@RequirePermission(a, b)`), as in
   ADR-0026 §6. `customers.status` / `customers.close` are checked again inside
   the service for the target state. Read permissions never allow a write.
3. **Role → permission table** (replaces the ADR-0026 §3 table):

   | Permission | Operations Manager | Compliance Officer | Credit Manager | Product Manager | IAM Administrator |
   |---|:-:|:-:|:-:|:-:|:-:|
   | `dashboard.view` | ✓ | ✓ | ✓ | | ✓ |
   | `customers.view` | ✓ | ✓ | ✓ | | |
   | `customers.status` | ✓ | ✓ | | | |
   | `customers.close` | ✓ | | | | |
   | `accounts.view` | ✓ | ✓ | | | |
   | `transactions.view` | ✓ | ✓ | | | |
   | `cards.view` | ✓ | | ✓ | | |
   | `loans.view` | ✓ | | ✓ | | |
   | `deposits.view` | ✓ | | ✓ | | |
   | `kyc.review` | | ✓ | | | |
   | `loans.approve` | | | ✓ | | |
   | `cards.approve` | | | ✓ | | |
   | `audit.view` | ✓ | ✓ | | | ✓ |
   | `audit.export` | | ✓ | | | |
   | `users.manage` | | | | | ✓ |
   | `products.publish` | | | | ✓ | |
   | `sandbox.control` | ✓ | ✓ | ✓ | ✓ | ✓ |

4. **Separation of duties this encodes:**
   - Credit Manager decides applications but cannot restrict customers, review
     KYC, read the audit log or manage users.
   - Compliance Officer reviews KYC and may freeze or restore, but cannot close a
     customer or approve credit.
   - Only the Operations Manager can close a customer.
   - IAM Administrator manages admin users and reads the audit log (access
     review) but sees no customer or payment data.
   - Nobody can both approve credit and manage users.
5. **Product Manager has no screens in this phase.** Product catalog and
   campaigns are out of scope (ADR-0018), so `products.publish` has no route.
   The role stays seeded because ADR-0012 (owner's choice) names it, and so the
   permission matrix is honest. A Product Manager signs in to a page saying their
   role has no admin screens (ADR-0034 §3). The owner may want to drop the role;
   that is a one-line change in `rbac.constants.ts`.
6. **Seeded users are unchanged** (ADR-0026 §4): Priya Menon, Neha Kulkarni,
   Karan Malhotra, Rhea Kapadia, Vivek Rao.
7. **Roles are code.** `ADMIN_ROLES` in `rbac.constants.ts` is updated and
   written to the database on every boot (ADR-0026 §2). Role descriptions for
   the Roles screen live beside it in code.
8. **A fail-closed permission test per route** (technical design §9.3) reads
   the route table, so adding a route without a permission fails the build.

## Why

Per-screen read permissions let each role see only its own work. Separate
status and close permissions reflect that closing is irreversible.

## Advantages

- Server-enforced, per-route, matching ADR-0012.
- The matrix screen can be generated from the same constants, so it never
  disagrees with enforcement.

## Disadvantages

- More codes to seed and test than a coarse "admin.view".
- Product Manager's empty console may look odd in a demo.

## Related

- [ADR-0012](0012-admin-role-based-access.md), [ADR-0026](0026-admin-rbac-foundation-in-module-03.md), [ADR-0029](0029-customer-status-management.md), [ADR-0030](0030-admin-user-and-role-management.md), [ADR-0034](0034-admin-navigation.md)
