# ADR-0001: Authentication identity is separate from the Customer business entity

- Status: Accepted
- Date: 2026-11-17
- Module: Customer Identity, Registration & Authentication (Module 01)

## Context

Registration creates a person who can eventually become an active bank
customer, but onboarding (email/mobile verification, KYC, admin approval)
takes time. We needed to decide whether "being able to log in" and "being
a recognized bank customer" are the same concept, or two concepts linked
over time.

## Decision

They are two separate entities, linked by a stable reference:

- **AuthIdentity** (owned by Keycloak/OIDC) — created at registration time.
  Represents "this person can authenticate."
- **Customer** (owned by the NestJS business layer) — created at
  registration time too, but starts in `NOT_ACTIVATED` status. Represents
  "this person's bank-customer record and its onboarding progress."

A Customer always has exactly one linked AuthIdentity (1:1), created in the
same transaction as registration. Login succeeds as soon as the AuthIdentity
exists — it does not wait for activation (see ADR-0003).

## Why

- Keycloak/OIDC (mandated by the SOW) is an identity provider, not a
  business-rules engine. It should never be asked "is this person
  activated?" — that is domain logic, not identity-protocol logic.
- Keeping them separate means KYC/activation rules can change freely
  without touching how login/password/session machinery works, and
  vice versa.

## Advantages

- Clean separation of concerns: identity provider owns credentials/sessions,
  backend owns business status.
- Easier to swap or upgrade the identity provider later without
  re-modeling customer data.
- Matches how most real banking platforms are built (IAM layer + core
  banking/customer layer as distinct systems).

## Disadvantages

- Two systems of record for "one person" means every registration must
  create both records transactionally — a partial failure (e.g., Keycloak
  user created but Customer row insert fails) needs explicit compensation
  logic (saga/outbox pattern), adding implementation complexity.
- Slightly more complex onboarding code path than "just insert a user row."

## Related

- [[0003-login-allowed-before-activation]]
- [[0002-activation-requires-email-mobile-kyc]]
