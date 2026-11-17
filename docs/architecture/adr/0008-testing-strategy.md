# ADR-0008: Testing strategy — TDD for business logic, Playwright for UI contracts

- Status: Accepted
- Date: 2026-11-17
- Module: Customer Identity, Registration & Authentication (Module 01), applies project-wide

## Context

Module 01's backend and frontend were scaffolded independently (by separate
agents working from the same technical-design.md) and, when first wired
together and smoke-tested end-to-end, turned up six real contract bugs:
missing session cookies, a `consent` vs `consentAccepted` field-name
mismatch, client-supplied vs session-derived `customerId`, a draft-step
enum mismatch, a port mismatch, and a KYC auto-checks field-shape mismatch
(personalInfo/address/documents field names didn't match what the actual
KYC form collects). None of these were caught by type-checking or unit
tests in isolation — only a live request through the real stack surfaced
them. This is the concrete argument for writing the test first and
end-to-end, not just unit-testing each side in isolation.

## Decision

1. **Backend business logic is written test-first (TDD).** For anything
   with a rule to get right — state machines (verification, KycStatus),
   activation recompute, the simulated auto-checks, uniqueness
   enforcement — write the failing Jest spec before the implementation,
   not after. `activation.service.spec.ts` and
   `verification.service.spec.ts` are the reference examples.
2. **Every REST endpoint gets at least one integration test** (NestJS
   `supertest`-based, hitting the real controller + a test database) in
   addition to any unit tests on its service — unit tests alone would
   have missed every one of the six bugs above, since each bug was in the
   *wiring* (DTO shape, session, routing), not in isolated service logic.
3. **Playwright covers the customer-facing UI contract**: that the right
   fields/copy/labels render (matching the UI reference), that client-side
   validation behaves, and — for flows that don't need a live backend —
   that navigation/state transitions work. UI-only specs (`e2e/*.spec.ts`
   without a `-api` suffix) must not require the backend to be running.
4. **A smaller number of full-stack Playwright specs** (`e2e/*-api.spec.ts`,
   to be added incrementally) exercise register → verify → KYC → status
   against a real running backend + test database, as a regression guard
   against the exact class of bug this ADR exists because of.
5. **Before marking any module "done," run a real end-to-end smoke test**
   against a live database — not just type-checking, not just unit tests.
   `npx tsc --noEmit` and `npm run build` passing does not mean the system
   works; this session's bugs all type-checked fine.

## Why

Two independently-built halves of a system can each be internally
consistent and still disagree with each other at the boundary. Unit tests
and type-checking verify internal consistency; only an integration/e2e
test verifies the boundary itself. Given this project is explicitly
AI-assisted development with multiple agents building different layers in
parallel, the boundary-mismatch failure mode is structural, not
incidental — so testing the boundary isn't optional polish, it's the
primary defense.

## Advantages

- Catches cross-layer contract drift immediately, before it reaches a
  later module that depends on it, or (in a real build) before it reaches
  production.
- TDD on state machines/business rules keeps the ADRs honest — a test
  written from the ADR's stated rule either passes or the rule wasn't
  actually implemented as decided.

## Disadvantages

- More upfront test-writing time per module, especially integration/
  Playwright specs that need a running backend + database, which is
  slower to set up and run than pure unit tests.
- Full-stack Playwright specs are inherently more brittle to unrelated UI
  changes than unit tests — need periodic maintenance, not just
  write-once.

## Related

- `.claude/memory/session-log.md`, 2026-11-17 entry — the smoke test and
  bugs that motivated this ADR.
- [[0005-audit-log-required]] — the audit trail was itself verified by
  this same smoke test (confirmed correct, no bug found there).
