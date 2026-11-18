# ADR-0030: Admin user and role management — scope of `users.manage`

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18
- Module: Admin (Module 06)
- Builds on: [ADR-0012](0012-admin-role-based-access.md), [ADR-0026](0026-admin-rbac-foundation-in-module-03.md)

## Context

ADR-0026 built `AdminRole` and `AdminUser`, kept one role per admin, and made
role permissions authoritative in code (written to the database on every boot).
It left `users.manage` with no route until Module 06. The AdminRoles artboard
shows Employees, Roles, a clickable permission matrix, access requests,
departments and an activity log, with a "Submit for CISO approval" step.

## Decision

1. **Read-only roles and permission matrix.** The Roles tab lists the five
   roles with description, permission list and user count. The matrix tab shows
   permissions (rows, grouped by module) against roles (columns) as ticks, with
   no toggles. Roles and their permissions change only in code
   (`rbac.constants.ts`), as ADR-0026 §2 decided. Editing permissions in the UI
   would be overwritten at the next boot, so it is not offered.
2. **Admin users: view, add, change role, suspend and reactivate.**
   `users.manage` allows exactly these, each through its own endpoint:
   - **Add** an admin user: name (2–60 characters) and role. The id is
     `adm-` plus the lower-case name with spaces as hyphens. A name or id that
     already exists is 422 `ADMIN_EXISTS`. They can sign in at once by name
     (ADR-0026 §5); there is no password.
   - **Change role**: one role per admin stays. Reason required.
   - **Suspend** and **reactivate**: reason required. A suspended admin is
     refused on the next request (`ADMIN_UNKNOWN`), because `resolveAdmin`
     reads the database on every request.
   - There is **no delete**. A person who leaves is suspended, so audit entries
     always resolve to a name.
3. **Guard rails** (422, with a `code`):
   - `SELF_CHANGE_FORBIDDEN`: an admin cannot change their own role or suspend
     themselves.
   - `LAST_IAM_ADMIN`: the change would leave no ACTIVE `IAM_ADMINISTRATOR`.
   - `UNKNOWN_ROLE`, `INVALID_STATE` (already suspended or active).
4. **Separation of duties.** `users.manage` grants no business permission. An
   IAM Administrator can assign a role but cannot approve a loan, review KYC,
   freeze a customer or see customer data (ADR-0035). Making oneself a Credit
   Manager is blocked by `SELF_CHANGE_FORBIDDEN`; making a colleague one is an
   audited action.
5. **No maker-checker and no approval step** for user changes (consistent with
   ADR-0029). Every change is audited with the reason.
6. **Cut:** employee profile fields, MFA display and reset, departments, access
   requests, temporary roles, editable matrix, SoD warnings, last-login time.
   "Last action" (the newest audit entry by that admin) replaces last login and
   is real.
7. **Data.** `AdminUser` gains `statusReason`, `statusChangedAt`, `createdById`
   and `updatedAt`. `AdminBootstrapService` must create the five seeded users
   only if missing and must never overwrite an existing user's `roleCode` or
   `status` (so edits survive a restart). Roles are still overwritten from code.
8. **Audit.** `ADMIN_USER_CREATED`, `ADMIN_USER_ROLE_CHANGED`,
   `ADMIN_USER_SUSPENDED`, `ADMIN_USER_REACTIVATED` (actor ADMIN, `customerId`
   null, metadata with the target admin id and before/after).

## Why

Role definitions are code, so the screen shows them truthfully. User
assignment is data and is the part an IAM Administrator really does. The guard
rails stop the two classic lock-outs: acting on yourself and removing the last
administrator.

## Advantages

- Demonstrates ADR-0012's separation of duties end to end.
- Small surface: four write endpoints, all audited.

## Disadvantages

- Role permissions cannot be changed without a deploy.
- Name-based sign-in means a new admin is usable immediately (sandbox only,
  pre-production checklist §1).

## Related

- [ADR-0005](0005-audit-log-required.md), [ADR-0029](0029-customer-status-management.md), [ADR-0035](0035-admin-permissions-and-role-matrix.md)
