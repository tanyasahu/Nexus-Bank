# ADR-0002: Activation requires email verified AND mobile verified AND KYC approved

- Status: Accepted
- Date: 2026-11-17
- Module: Customer Identity, Registration & Authentication (Module 01)

## Context

Decision 3 (from the Phase 0 discovery) tracks email verification, mobile
verification, and KYC review as independent statuses. Decision 4 says
activation requires "required checks and approval," but didn't say which
checks are mandatory. This was the single highest-impact open question
in the business requirements draft (§9.2).

## Decision

```
customer.activated == true  iff
  emailVerified == true
  AND mobileVerified == true
  AND kycStatus == 'APPROVED'
```

All three are mandatory. There is no partial-activation tier in Phase 1.

## Why

Strictest option, matching standard retail banking onboarding practice
(you need a verified contact channel on both email and phone, plus an
approved identity check, before any account is usable). Simpler to reason
about and test than a partial-credit model, and avoids an entire class of
"what can a half-activated customer do" questions.

## Advantages

- One boolean gate, computed from three independent, individually-useful
  statuses — easy to query, easy to test, easy to explain to support staff.
- No ambiguous intermediate access tiers to design UI or permissions for.

## Disadvantages

- A customer who nails KYC but fumbles mobile OTP (e.g., SIM issues) is
  fully blocked from banking features even though their identity is
  verified — this is a product UX cost that may warrant a support-assisted
  override path later (not built in Phase 1).

## Related

- [[0001-separate-auth-identity-from-customer]]
- [[0003-login-allowed-before-activation]]
