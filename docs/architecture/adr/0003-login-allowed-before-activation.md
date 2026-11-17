# ADR-0003: Login succeeds before activation; access is gated downstream

- Status: Accepted
- Date: 2026-11-17
- Module: Customer Identity, Registration & Authentication (Module 01)

## Context

Open question #1 in the business requirements draft (architecturally the
most significant): can a person log in before their KYC/activation is
complete? This determines whether login is blocked by business status or
only by credential validity.

## Decision

Login is a pure authentication check (credentials valid → session
established), independent of activation status. A logged-in-but-not-yet-
activated customer is redirected to an onboarding/status screen instead of
the banking dashboard. All banking-feature API routes additionally check
`customer.activated == true` server-side (not just UI redirect) before
allowing access.

## Why

Matches real-world bank app behavior (ICICI/HDFC-style): a customer who
registered yesterday can always return and log back in to see where their
application stands, rather than being locked out entirely. Also avoids the
awkward "temporary session" concept that the alternative (block login
entirely until activation) would require.

## Advantages

- Simple mental model: one login mechanism for the whole customer
  lifecycle, no special pre-activation auth flow to build/maintain.
- Lets customers self-serve "what's my status" without a support call.
- Matches user expectations set by real banking apps.

## Disadvantages

- Every banking-feature endpoint must remember to check `activated`
  server-side — a missed check is a security gap. This must be enforced
  centrally (e.g., a NestJS guard applied at the module/controller level,
  not ad hoc per-route) rather than trusted to be repeated correctly by
  hand everywhere.

## Related

- [[0001-separate-auth-identity-from-customer]]
- [[0002-activation-rule]]
