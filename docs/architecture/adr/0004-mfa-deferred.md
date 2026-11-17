# ADR-0004: MFA / device step-up login is deferred past Phase 1

- Status: Accepted
- Date: 2026-11-17
- Module: Customer Identity, Registration & Authentication (Module 01)

## Context

Open question #3: the UI reference's marketing copy mentions "a code on
your phone for new devices," but no screen, API, or SOW line item commits
to it. MFA scope was undefined.

## Decision

Phase 1 login is password + Customer ID/mobile only. Email/mobile OTP is
used solely during registration verification (§ADR not needed — see
business-requirements.md §3.2–3.3), never as a login step-up. The
Settings → "Security & MFA" tab is rendered but shows a "Coming soon" state
with no working toggle.

## Why

No source document actually specifies device-fingerprinting, step-up
trigger conditions, or OTP delivery SLAs for login — building it now would
mean inventing requirements rather than implementing confirmed ones.
Deferring keeps Phase 1 scope matched to what's actually specified.

## Advantages

- Avoids building and maintaining an entire device-trust subsystem against
  invented rules that may be redone later.
- Keeps Module 01 scope tight and shippable.

## Disadvantages

- Phase 1 login is weaker than the marketing copy implies; if a stakeholder
  expects device-based step-up to demo, this will need fast follow-up.
- The disabled "Coming soon" MFA UI needs a visible placeholder so it
  doesn't look broken/unfinished.

## Related

- [[0003-login-allowed-before-activation]]
