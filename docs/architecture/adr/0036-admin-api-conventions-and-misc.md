# ADR-0036: Admin API conventions and smaller decisions

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18
- Module: Admin (Module 06)

## Context

Several smaller questions came up while specifying Module 06. Each has one
sensible answer in Phase 1, so they are recorded together instead of as ten
one-paragraph ADRs.

## Decision

1. **List endpoints** share one shape: `?page` (default 1), `?pageSize` (default
   20, max 100), response `{ items, total, page, pageSize }` plus a `counts`
   object where the screen shows counts. Sorting is by a whitelisted `sort`
   value, never a free column name. Money is integer paise (`...Paise`).
   Dates are ISO timestamps; date-only inputs are IST business dates
   `YYYY-MM-DD`, inclusive, using the same half-open range rule as Module 03.
2. **Search `q`:** case-insensitive "contains". Customer search matches first
   name, last name, a "first last" pair (each space-separated word must match
   one of the two), email, customer number, and mobile digits. It never
   searches PAN or Aadhaar.
3. **Unknown ids are 404; malformed ids are 400** (UUID pipe), as in Module 03.
   Business-rule failures are 422 with a `code`. Permission failures are 403
   `PERMISSION_DENIED` or `ADMIN_UNKNOWN` (ADR-0026).
4. **Masking.** Admin views show account numbers in full (they are the key an
   operator searches by) and cards as `panLast4` only (ADR-0019). Mobile is
   masked to the last four digits in lists and shown in full on the profile.
   PAN and Aadhaar are masked to the last four everywhere except the KYC review
   screen, where a reviewer must compare them (sample data, SOW §7). No
   endpoint ever returns a PIN, OTP or password hash.
5. **Reads are not audited** (ADR-0031 §7). **Every admin write is**, including
   the existing application and KYC decisions.
6. **KYC admin API is reshaped, paths kept.** `GET /admin/kyc/queue` and
   `GET /admin/kyc/:id` now return the enveloped shapes in technical design §5.8
   (pagination, counts, derived checks, resolved reviewer name). Decisions keep
   their paths and bodies. Invalid-state errors move from 400 to 422
   `INVALID_STATE`, matching the project convention. The Module 01 KYC admin
   integration tests and the `kyc-flow-api` specs are updated in the same change.
   The design's "can re-apply after 7 days" is not shown, because ADR-0006 allows
   unlimited resubmission.
7. **Admin applications API is extended, not replaced.** `GET
   /admin/applications` gains `q` and `customerId` filters and accepts any
   status list. Everything else in cards-loans-deposits TD §5.6 stands.
8. **Where code lives.** New admin controllers and services are in
   `backend/src/modules/admin/`. `CustomerStatusService` lives in
   `customer-identity/customer-status/`, because banking depends on it for
   enforcement and banking must not import from the admin module.
9. **Tabs are deep links.** The customer profile, Cards, Loans and Users
   screens use a `?tab=` query parameter, and the Transactions drawer uses
   `?open=<id>`, so any state can be linked and reloaded.
10. **Admin sign-in is unchanged** (name-based, ADR-0026 §5). There is no session
    expiry in Phase 1, so the "Session expires in" text is cut. A suspended
    admin is refused on the next request.
11. **Admin is desktop-first** (ADR-0027 §5): minimum designed width 1024 px, no
    comfort mode, no page-level horizontal scroll at any width.
12. **Display time zone is IST** everywhere, taken from the sandbox clock.
13. **Customer-facing text about a restriction is generic** and never reveals
    the admin's reason (ADR-0029 §6).
14. **No outbound calls.** Nothing in Module 06 calls a real service.

## Why

Shared conventions mean the frontend can build one table component and one
filter bar, and the two agents never have to ask.

## Advantages

- One list pattern, one error pattern, one masking rule.
- Reshaped KYC API is consistent with the rest.

## Disadvantages

- The KYC reshape touches Module 01's tests and pages.
- Full account numbers in admin views are fine for sandbox data only.

## Related

- [ADR-0006](0006-draft-autosave-and-uniqueness-and-resubmission.md), [ADR-0007](0007-kyc-review-model.md), [ADR-0019](0019-debit-cards-and-card-controls.md), [ADR-0026](0026-admin-rbac-foundation-in-module-03.md), [ADR-0031](0031-admin-audit-log-screen.md)
