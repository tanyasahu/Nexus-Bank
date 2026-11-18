# ADR-0031: Audit log screen — read-only, filters, CSV export

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18
- Module: Admin (Module 06)
- Builds on: [ADR-0005](0005-audit-log-required.md)

## Context

ADR-0005 wrote the audit log "write now, surface later". Module 06 is the
surface. The design's "Activity logs" tab (inside AdminRoles; the nav item is
"Audit Logs") shows time, actor, action, target, IP·device and result, with an
"Export for audit" button and the label "tamper-evident".

## Decision

1. **A top-level "Audit Logs" screen**, not a tab inside user management. It is
   read-only.
2. **No update or delete endpoints exist or will exist.** The only audit routes
   are `GET /admin/audit-log`, `GET /admin/audit-log/actions` and
   `GET /admin/audit-log/export.csv`. Three layers enforce append-only:
   - **Routes:** a test asserts no `PUT`, `PATCH` or `DELETE` route has a path
     starting `/admin/audit-log`.
   - **Code:** `AuditService` stays the only writer and has no update or delete
     method. A test greps `src/` and fails if `auditLogEntry.update`,
     `updateMany`, `delete`, `deleteMany` or `upsert` appears.
   - **Database:** the migration adds a trigger that rejects `UPDATE` and
     `DELETE` on `audit_log_entries`.
3. **Filters:** date range (IST dates, inclusive), actor type
   (Customer / Admin / System), actor (admin picker, resolved from
   `AdminUser`), action (from the list in `…/actions`), customer (by id), and a
   free-text search over action and reason. Newest first, 25 per page by
   default.
4. **Columns:** time (IST), actor (name and role for admins, "System" for
   system), action (readable label, code on hover), target (customer name and
   number, link when the viewer holds `customers.view`), reason, and a row
   expander showing `metadata` as key/value pairs.
5. **Cut columns and labels:** IP·Device (not captured), Result (every row is
   a success; failures are not audited), and "tamper-evident" (no hash chain;
   the screen says "Append-only").
6. **CSV export: yes, with its own permission `audit.export`.**
   - Same filters, up to 10,000 rows, newest first. Past the cap the response
     header `X-Export-Truncated: true` is set and the UI says so.
   - Columns: `id, createdAt, actorType, actorId, actorName, action,
     customerId, customerNumber, reason, metadata` (JSON string).
   - Cells that start with `=`, `+`, `-` or `@` are prefixed with `'`
     (spreadsheet formula injection).
   - **The export is itself audited:** `AUDIT_LOG_EXPORTED` with the filters
     and row count.
7. **Reads are not audited** (viewing the log, customers or KYC). Phase 1 data
   is sample data. A production build would audit PII views (the design's
   "Viewed unmasked PAN"); that is listed for the pre-production checklist.
8. **Indexes** are added for the queries: `(customerId, createdAt)`,
   `(actorId, createdAt)`, `(action, createdAt)`, `(createdAt)`.

## Why

An audit log that cannot be read is not much use, and one that can be edited is
worse than none. Three independent guards cost very little. Exporting is a
normal compliance need, and logging the export closes the loop.

## Advantages

- Compliance can answer "who did what, when, and why" from the UI.
- Append-only is enforced in routes, code and the database.

## Disadvantages

- The trigger blocks any maintenance that deletes audit rows. That is intended;
  a dev database is reset with `migrate reset`, not `DELETE`.
- Offset pagination can drift while new rows arrive. Acceptable at sandbox scale.

## Related

- [ADR-0005](0005-audit-log-required.md), [ADR-0026](0026-admin-rbac-foundation-in-module-03.md) §7, [ADR-0035](0035-admin-permissions-and-role-matrix.md)
