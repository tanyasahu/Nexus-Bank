# ADR-0026: Admin RBAC foundation is built in Module 03 (prerequisite); Module 06 adds admin screens and admin-user management

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18
- Module: Cards, Loans, Deposits (Module 03) prerequisite; cross-cutting (admin)
- Implements: [ADR-0012](0012-admin-role-based-access.md)

## Context

ADR-0012 (owner's choice) decided that admin access is real, server-enforced
role-based access control, with simulated *identity* in Phase 1. It has not
been built yet:

- `backend/src/modules/customer-identity/common/guards/admin-role.guard.ts`
  only checks that an `x-admin-id` header (or `req.adminId`) is present. Any
  non-empty string passes. There is no role and no permission check.
- There is no `AdminUser`, role or permission table in
  `backend/prisma/schema.prisma`.
- The admin sign-in page (`frontend/app/admin/login/page.tsx`) asks for "Your
  name" and stores whatever is typed as the `x-admin-id` header.
- The same guard protects `/admin/kyc/*` and `/sandbox/*`.

Module 03 adds the first admin routes that need *different* permissions
(`loans.approve`, `cards.approve`, ADR-0021 §3). They can't be built on a
presence check. Module 06 is where the admin screens live (ADR-0018), but
waiting for it would mean shipping Module 03's review API unprotected.

## Decision

1. **The RBAC foundation is built at the start of Module 03, before any
   `/admin/applications` route.** It is a prerequisite, listed in
   technical-design §9.1. Module 06 later adds the admin screens, admin-user
   management (`users.manage`), and the permission-matrix screen. Module 03
   builds no admin UI beyond what is listed in technical-design §9.1.
2. **Data model.**
   - `AdminRole { code, name, permissions: string[] }`.
   - `AdminUser { id, name, loginKey (unique), roleCode, status: ACTIVE | SUSPENDED }`.
     `loginKey` is the name lower-cased, trimmed, with inner whitespace
     collapsed to one space.
   - **One role per admin user in Phase 1.** This narrows ADR-0012's "one or
     more roles". Every seeded user needs only one role, and a single role
     makes the audit's `role` field unambiguous. If Module 06 adds multiple
     roles per user, it adds a join table, and the audit then records the role
     that granted the permission used.
   - Roles, permissions and users are reference data. They are seeded
     idempotently at startup by an `AdminBootstrapService`, in the same way
     `BankingBootstrapService` seeds system accounts. Role permissions are
     authoritative in code: on startup each role's `permissions` is set to
     the code constant.
3. **Roles and permissions** (role names from ADR-0012 and the design's
   "Users, roles & permissions" screen):

   | Role (code) | Permissions in Phase 1 |
   |---|---|
   | Operations Manager (`OPERATIONS_MANAGER`) | `sandbox.control` |
   | Compliance Officer (`COMPLIANCE_OFFICER`) | `kyc.review`, `sandbox.control` |
   | Credit Manager (`CREDIT_MANAGER`) | `loans.approve`, `cards.approve`, `sandbox.control` |
   | Product Manager (`PRODUCT_MANAGER`) | `products.publish`, `sandbox.control` |
   | IAM Administrator (`IAM_ADMINISTRATOR`) | `users.manage`, `sandbox.control` |

   - Phase 1 routes enforce `kyc.review`, `loans.approve`, `cards.approve`
     and `sandbox.control`. `products.publish` and `users.manage` are seeded
     now but have no route until Module 06.
   - **Separation of duties:** the Credit Manager can't review KYC or manage
     users, and the IAM Administrator can't approve loans or KYC.
   - `sandbox.control` (advance the sandbox clock, run jobs) is held by every
     role. It is a demo and test tool, not a banking function, and it goes
     away with the sandbox controller before any production use
     (pre-production checklist).
4. **Seeded admin users, one per role** (fictional people):

   | id | Name (what the admin types) | Role |
   |---|---|---|
   | `adm-priya-menon` | Priya Menon | Operations Manager |
   | `adm-neha-kulkarni` | Neha Kulkarni | Compliance Officer |
   | `adm-karan-malhotra` | Karan Malhotra | Credit Manager |
   | `adm-rhea-kapadia` | Rhea Kapadia | Product Manager |
   | `adm-vivek-rao` | Vivek Rao | IAM Administrator |

   Neha Kulkarni, Rhea Kapadia and Vivek Rao are the names the design puts
   next to those roles. The other two names are invented, because the design
   doesn't name an Operations Manager or Credit Manager.
5. **Sign-in stays simple and name-based** (production-readiness boundary in
   CLAUDE.md; pre-production checklist §1). There is no password.
   - The admin types their name on the existing sign-in page, and the console
     sends it in the existing `x-admin-id` header. The header keeps its name,
     so no client change is forced.
   - The guard resolves the header to an `AdminUser`. It matches `AdminUser.id`
     exactly first, then `loginKey` (the normalised name). So "neha  kulkarni"
     and "adm-neha-kulkarni" both resolve to Neha Kulkarni.
   - **An unknown name, a missing header, or a SUSPENDED user gets 403**
     `{ code: "ADMIN_UNKNOWN" }`. Nothing is auto-created and there is no
     fallback user.
   - `GET /admin/me → { id, name, role: { code, name }, permissions }` lets the
     sign-in page reject an unknown name at once, and lets the console hide
     menus the admin lacks (ADR-0012).
6. **Enforcement.**
   - `AdminRoleGuard` is rewritten to resolve the `AdminUser` as above. It
     sets `req.admin = { id, name, roleCode, roleName, permissions }`.
   - A `@RequirePermission(...permissions)` decorator, with **any-of**
     semantics, and a `PermissionGuard`. A missing permission gets 403
     `{ code: "PERMISSION_DENIED" }`.
   - **Fail closed:** an `/admin/*` or `/sandbox/*` handler without
     `@RequirePermission` is rejected with 403, so a forgotten decorator can't
     open a route.
7. **Audit.** Every admin action writes `actorType: ADMIN`,
   `actorId: AdminUser.id`, and `metadata.adminId` and `metadata.role` (the
   role code), plus the action's own fields (ADR-0005). KYC's `reviewedBy`
   becomes the `AdminUser.id`, not the typed name.
8. **Existing routes move onto the check.**
   - `/admin/kyc/*` needs `kyc.review`.
   - `/sandbox/*` needs `sandbox.control`.
9. **Reads are scoped by permission**, not only writes.
   - `GET /admin/applications` returns only the application types the admin
     may act on: LOAN with `loans.approve`, CREDIT_CARD with `cards.approve`.
     The `counts` are scoped the same way. The route needs at least one of the
     two permissions (else 403).
   - Asking explicitly for a type the admin can't act on (`?type=LOAN` without
     `loans.approve`) gets 403 `PERMISSION_DENIED`.
   - Reading or acting on a single application whose type the admin can't act
     on gets 404, the same as an unknown id.

## Why

- ADR-0012 already decided that RBAC is real. This ADR only settles *when* it
  is built (now, because Module 03 needs it) and the Phase 1 details ADR-0012
  left open: seed users, the unknown-name rule, and one role per user.
- Building the foundation before the first permission-scoped route means no
  admin endpoint ever ships behind a presence-only check.

## Advantages

- Separation of duties is enforced on the server from Module 03 onward.
- The audit log records the person and their role for every admin action.
- Moving to Keycloak later changes only how the guard resolves the identity.
  The permission checks stay the same.

## Disadvantages

- Module 01 code changes: the KYC admin routes and `reviewedBy`. Module 01
  integration tests and full-stack Playwright specs that send arbitrary
  `x-admin-id` values must switch to seeded names.
- The admin sign-in page needs small copy and validation changes (it calls
  `GET /admin/me`), ahead of Module 06.
- Name-based sign-in is not authentication. Anyone who knows a seeded name can
  act as that admin. This is acceptable only in the Phase 1 sandbox, and it is
  already listed in the pre-production checklist §1.
