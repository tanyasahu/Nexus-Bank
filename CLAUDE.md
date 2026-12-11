# NEXUS BANK — Project Instructions for Claude Code

Phase 1 sandbox digital banking demo. Sample data, simulated transactions
and KYC. No real money movement, no real verification integrations. See
`docs/architecture/00-overview.md` for the full picture.

## Before doing anything in a new session

1. Read `docs/architecture/00-overview.md` — current module map and
   conventions.
2. Skim `docs/ai-assisted-development.md` (process, guardrails,
   verification gate) and `docs/architecture/adr/README.md` (decision index).
3. Read `.claude/memory/session-log.md` — what happened in prior sessions,
   what's in progress, what's blocked.
4. For the module you're working on, read its
   `docs/modules/<module>/business-requirements.md` and
   `technical-design.md` before writing code.

## Non-negotiable conventions

- **ADR before implementing**, not after, for any decision not directly
  derivable from the SOW (`docs/source-pdfs/sow.txt`) or UI reference
  (`docs/source-pdfs/ui-reference.txt`). Use `/new-adr`. Check
  `docs/architecture/adr/` first — don't re-decide something already
  decided.
- **Audit log every admin action and every customer status transition.**
  Append-only. No update/delete endpoints on `AuditLogEntry`, ever.
- **"Simulated" is absolute for money and decisions.** Nothing in this
  codebase calls a real payment, KYC document-verification, credit-bureau,
  card-network, or insurance API. If a task seems to need one, stop and
  flag it — it's out of Phase 1 scope (SOW §7). The only real integrations
  allowed are the ones ADR-0038 names: self-hosted Keycloak (sign-in,
  sessions, reset, email verification), Twilio Verify trial (onboarding
  mobile OTP only) and free-tier SMTP — each behind a `sandbox` switch that
  the automated tests force on. Payment/card/product OTPs stay simulated.
- **The design canvas is the UI source of truth** (owner, 2026-11-18):
  https://claude.ai/artifact/C4S9uspahWCh3hDBkziKas. It has 28 artboards: design
  system v1/v2, customer screens, mobile, and admin. A local copy is in
  `docs/source-design/project/*.dc.html` (gitignored; re-download it with the
  Artifact tool, `read` with `paths`). Match its tokens, layout and copy. The
  older `docs/source-pdfs/ui-reference.txt` is only a text extract of it.
- **UI reference is a primary source**, on equal footing with the SOW.
  When it unambiguously depicts behavior the SOW is silent on, that's
  the answer — don't re-litigate (see ADR-0007 for the precedent).
- Tech stack is fixed by the SOW: Next.js/React/TS/Tailwind/shadcn
  frontend, NestJS/REST backend, PostgreSQL/Prisma, Keycloak/OIDC auth,
  Docker/Redis infra, plus a bare React Native CLI app in `mobile/`
  (Android first) for the UPI journey (ADR-0042). Don't introduce
  alternatives without a new ADR.

## Session memory discipline

At the end of any session with meaningful progress, update
`.claude/memory/session-log.md` (gitignored — local continuity only, not
a reviewed artifact) with: what was done, what's in progress, what's
blocked/waiting on the human, and any new decisions made that still need
an ADR written. Keep entries dated and terse — this file is read at the
start of every future session, so it must stay scannable.

## Testing (ADR-0008)

- Write backend business-logic tests (state machines, activation,
  auto-checks, uniqueness) test-first — see
  `docs/architecture/adr/0008-testing-strategy.md`.
- Every REST endpoint needs an integration test, not just a unit test on
  its service — the bugs that actually occur in this project are at the
  layer boundary (DTO shape, session wiring, routing), which isolated
  unit tests cannot catch.
- Playwright (`frontend/e2e/`) covers the customer-facing UI contract.
  UI-only specs must not require a live backend; full-stack specs
  (`*-api.spec.ts`) do, and exist specifically to guard against
  cross-layer contract drift.
- **Before calling any module "done," run a real end-to-end smoke test**
  against a live database. Type-checking and unit tests passing is not
  sufficient evidence the system works end-to-end.

## Docs to keep current

When a module or the process changes, update these in the same branch: the
module table in `docs/architecture/00-overview.md`,
`docs/architecture/adr/README.md` (new ADRs), `CHANGELOG.md` (user-visible
changes), and `docs/ai-assisted-development.md` (process changes).

Sequence diagrams are part of the contract: any change to the payment flow
(transfer wizard, `banking-api.ts` payment calls, the payment endpoints in
`banking.controller.ts`, `PaymentsService`/`OtpService`/idempotency/ledger
posting, statuses, notifications/audit, settlement) updates
`docs/modules/banking/payment-flow.md` in the same commit. The same holds
for the UPI flow (`backend/src/modules/upi/`, `mobile/`, the web UPI tab)
and `docs/modules/upi/upi-flow.md`.

## Branching (ADR-0017)

Never commit directly to `main`; it must stay green. Work on
`module/<nn>-<slug>`, `fix/<slug>`, `docs/<slug>` or `chore/<slug>`
branches cut from `main`, merge with `--no-ff` (module branches only after
done-criteria + owner check-in), tag finished modules `module-NN`, and
delete merged branches.

## Secrets (ADR-0009)

Never commit `.env`/`.env.local`/anything with a real credential — only
`.env.example` with placeholders. See
`docs/architecture/adr/0009-secrets-management.md` for the full policy
and the non-optional checklist before any production rollout.

## Production-readiness boundary

This project is a Phase 1 sandbox (SOW §7): no real funds, no real
verification, simulated everything. Don't build real-money-grade
infrastructure (signed sessions, bcrypt, rate limiting, TLS, etc.)
speculatively — see
`docs/architecture/pre-production-security-checklist.md` for the full
list of what's deliberately deferred and why. That checklist is the gate
before any discussion of handling real funds or real customer data — not
something to start chipping away at inside Phase 1 scope without being
asked.

## Module workflow

Each module goes: business requirements → ADRs for open questions →
technical design (data model, state machines, API) → implementation →
tests. Don't skip straight to code for a new module without the first
three existing in `docs/modules/<module>/`.
