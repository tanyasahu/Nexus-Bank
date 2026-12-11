# NEXUS BANK — Architecture Overview

Living document. Updated as modules are built. Last updated: 2026-11-18
(scope narrowed by ADR-0018; Module 02 completion).

## 1. What this is

A Phase 1 sandbox digital banking demo (per
`docs/source-pdfs/sow.txt` extracted from the Phase 0/1 SOW v1.2):
sample data, simulated transactions/KYC, no real money movement, no real
regulatory compliance. See SOW §7 for the full exclusion list.

## 2. Tech stack (mandated by SOW §8)

| Layer | Technology |
|---|---|
| Frontend | Next.js, React, TypeScript, Tailwind CSS, shadcn/ui |
| Backend | NestJS, REST APIs |
| Database | PostgreSQL + Prisma |
| Auth | Keycloak / OIDC, role-based access |
| Infra | Docker, CI/CD, Redis, logging/monitoring |

## 3. Repo layout

```
Nexus-Spec-based development/
├── backend/              NestJS API
├── frontend/             Next.js app (customer + admin portals)
├── docs/
│   ├── architecture/      this overview + ADRs (tracked in git)
│   ├── modules/<name>/    per-module business reqs + technical design (tracked in git)
│   └── source-pdfs/       raw extracted source text (gitignored — derived, re-extractable)
└── .claude/
    ├── agents/            specialized subagents for this repo
    ├── skills/            /new-adr, /new-module
    ├── commands/
    ├── settings.json      hooks (e.g. session-start memory reminder)
    └── memory/            session continuity notes (gitignored — not a reviewed artifact)

Top level also has `CHANGELOG.md` (user-visible changes per module) and
`docs/ai-assisted-development.md` (the AI development process).
```

## 4. Module map

Modules are built end-to-end (requirements → ADRs → data model → API →
UI) one at a time, in SOW §2 order:

Order and scope set by ADR-0013, then narrowed by ADR-0018 (2026-11-18):

| # | Module | Status | Docs |
|---|---|---|---|
| 01 | Customer & Login: registration, verification, KYC, admin KYC review, activation | ✅ Done (`module-01`) | `docs/modules/customer-identity/` |
| 02 | Banking: ledger, accounts, transfers, UPI, bills, schedules, interest, statements, alerts, comfort mode | ✅ Done (`module-02`) | `docs/modules/banking/` |
| 03 | Cards, Loans, Deposits (insurance + investments skipped) | ✅ Done (`module-03`) | `docs/modules/cards-loans-deposits/` |
| 04 | Product catalog & applications | ⏸ Skipped (ADR-0018) | |
| 05 | Offers, marketing, CRM | ⏸ Skipped (ADR-0018) | |
| 06 | Admin console + RBAC, only for Modules 01–03 | 📝 Specs written (`docs/modules/admin/`), building | |
| 07 | Real identity: Keycloak sign-in/sessions/reset/email verification, Twilio Verify onboarding OTP, admin sign-in (ADR-0038–0041); `sandbox` switch for tests | 🔨 Building (`module/07-real-identity`) | `docs/modules/real-identity/` |
| 07 | Merchandise cart | ⏸ Skipped (ADR-0018) | |
| 08 | UPI transactions: simulated UPI rail (pay to UPI ID/mobile, UPI PIN, QR, collect requests, pending/reversal), backend `upi` module + bare React Native Android app in `mobile/` (ADR-0042–0044) | 📝 Specs written (`module/08-upi`) | `docs/modules/upi/` |

How the work is done (roles, guardrails, verification gate) is in
[`docs/ai-assisted-development.md`](../ai-assisted-development.md).
Decision index: [`adr/README.md`](adr/README.md).

## 5. Module 01 identity model (see ADRs 0001–0007)

Two linked entities, not one:

```
AuthIdentity (Keycloak)  ──1:1──  Customer (NestJS/Postgres)
  - credentials                     - status fields:
  - sessions                          emailVerified, mobileVerified,
  - OIDC tokens                       kycStatus, activated
                                     - profile data
                                     - KYCSubmission (0..N, latest matters)
                                     - AuditLogEntry (N, append-only)
```

Activation = `emailVerified AND mobileVerified AND kycStatus == APPROVED`
(ADR-0002). Login works before activation; feature access is gated
separately (ADR-0003).

## 6. Cross-module conventions (apply to every future module)

- **ADR per non-obvious decision.** If a decision isn't directly derivable
  from the SOW or UI reference, write an ADR in `docs/architecture/adr/`
  before implementing it, not after.
- **Audit log is mandatory** for any state-changing admin action, from
  Module 01 onward (ADR-0005) — not something to "add later."
- **"Simulated" is a hard boundary, not a UI skin.** Anything the SOW
  excludes (§7) must be simulated/sample data all the way down — no module
  should accidentally call out to a real verification/payment provider.
- **UI reference is a primary source**, equal footing with the SOW — when
  it unambiguously depicts behavior the SOW is silent on, that resolves
  the question (see ADR-0007 for the precedent).

## 7. Open items carried forward (non-blocking for Module 01, revisit later)

- Draft/abandoned-registration retention & cleanup policy (ADR-0006 §1).
- KYC resubmission cap before any production rollout (ADR-0006 §3).
- Device-based MFA step-up (deferred, ADR-0004) — likely Module 01.5 or
  a dedicated security module.
- How SOW's broader "Application Status" (loans/cards/insurance) relates
  to this module's onboarding status view — revisit once the applications
  module is scoped.
