# AI-Assisted Development: How This Project Is Built

NEXUS BANK is built spec-first with Claude Code as the primary
implementer, and a human owner who sets scope and approves decisions.
This document is the tracked record of how that process works: who decides
what, which guardrails apply, and how AI-produced work is verified and
attributed. Keep it current when the process changes.

## 1. Roles

| Role | Who | Responsibilities |
|---|---|---|
| **Owner** | Human | Sets scope (SOW, ADR-0018), makes product decisions, reviews "architect's default" ADRs, does final sign-off and manual testing. |
| **Lead agent** | Claude Code main session | Plans, writes ADRs, briefs subagents, reviews their output, integrates, runs tests, commits and merges, and reports to the owner. |
| **Subagents** | `.claude/agents/*.md` | `backend-dev`, `frontend-dev` and `mobile-dev` (React Native app in `mobile/`, ADR-0042) implement against written specs only. `qa-reviewer` is read-only spec-compliance review. General-purpose agents draft specs. |

The lead agent never treats subagent output as verified. Claims are
checked: tests are re-run, diffs are read, and fixes are confirmed live.

## 2. Spec-first workflow (per module)

1. **Business requirements:** `docs/modules/<module>/business-requirements.md`.
2. **ADRs for open questions:** `docs/architecture/adr/` (see the
   [index](architecture/adr/README.md)). Decisions are recorded *before* the
   code that depends on them.
3. **Technical design:** `technical-design.md` covers the data model, state
   machines, the API contract, routes and the test plan. The API contract is
   the source of truth. If code and contract drift, fix one of them in the
   same change.
4. **Implementation,** on a `module/<nn>-<slug>` branch (ADR-0017).
5. **Verification gate** (§4), then a `--no-ff` merge to `main` and a
   `module-NN` tag.

## 3. Guardrails (non-negotiable, enforced in review)

- **Simulated is absolute:** no real payment, KYC, bureau, card-network or
  insurance calls (SOW §7). Reviews check for outbound HTTP.
- **Audit log** for every admin action, customer status transition and
  money movement. Append-only.
- **Money** moves only through the double-entry ledger, in integer paise
  (ADR-0014).
- **Secrets:** only `.env.example` is committed (ADR-0009).
- **Production boundary:** no speculative real-money hardening (see
  `architecture/pre-production-security-checklist.md`).
- **Destructive operations** (killing processes by name, deleting outside
  build output, rewriting `main`) are blocked by the agent harness and need
  explicit owner approval.

## 4. Verification gate ("done" means all of these)

1. Backend business logic is test-first: a new test is seen failing before
   the fix or feature (ADR-0008).
2. Every REST endpoint has an integration test.
3. Playwright `*-api` specs pass against the real backend and database.
4. A live end-to-end smoke test runs against a running stack.
5. A screenshot review covers standard mode, comfort mode and phone width:
   `VISUAL_REVIEW=1 npx playwright test visual-review` (frontend/) captures
   every screen to `frontend/visual-review/` and fails on console errors or
   horizontal overflow.
6. A `qa-reviewer` pass against requirements, with every finding fixed or
   recorded as an ADR.
7. The frontend build, `tsc` and the backend Jest suite are green on the merge
   commit.
8. Two identity modes (ADR-0038). Jest forces `IDENTITY_PROVIDER=sandbox`
   and `SMS_OTP_PROVIDER=sandbox`. Full-stack Playwright needs the backend
   started in sandbox mode. Real mode is covered by
   `real-identity.int.spec.ts`, which runs against the Keycloak container with
   a fake Twilio, plus a manual smoke test with the owner's Twilio-verified
   phone. No automated test may call Twilio or send real email.

## 5. Human review points

- **Scope changes** are always the owner's. They are recorded as ADRs
  (e.g. 0010, 0013, 0018).
- **Ambiguous product questions** are asked of the owner, unless a run was
  delegated (ADR-0018 §3). In a delegated run they are decided as
  "architect's default" ADRs and listed in the end-of-run report.
- **End-of-module / end-of-run report:** what was built, test evidence,
  bugs found, decisions to review, and known gaps.

## 6. Attribution and traceability

- AI-authored commits carry a `Co-Authored-By: Claude …` trailer.
- Commit messages explain *why*. Bug-fix commits name the root cause and
  how the fix was verified.
- [`CHANGELOG.md`](../CHANGELOG.md) records user-visible changes per module.
- Sequence diagrams (e.g. [`modules/banking/payment-flow.md`](modules/banking/payment-flow.md),
  [`modules/upi/upi-flow.md`](modules/upi/upi-flow.md))
  are updated in the same commit as any change to the flow they draw.
- `.claude/memory/session-log.md` (gitignored) is the agent's local
  continuity notes. Anything durable is promoted into ADRs, module docs or
  this file.

## 7. Agent and tooling configuration

| Path | Purpose |
|---|---|
| `CLAUDE.md` | Project instructions loaded every session |
| `.claude/agents/` | Subagent definitions (role, tools, hard rules) |
| `.claude/skills/` | `/new-adr`, `/new-module` workflows |
| `.claude/commands/` | `/update-memory` |
| `.claude/settings.json` | Hooks (session-start reminder) |

## 8. Environment lessons (operational)

- **Backend:** run with `npm run build` + `node dist/main.js`. Nest watch mode
  has been unreliable here.
- **Frontend:** `next build` stuck right after the version banner, with ~0 CPU,
  means stale `frontend/.next` from an interrupted build. Delete it and rebuild.
- **Stopping background builds** may leave child `node` processes running.
  Stop them by PID, never by image name, since that would kill the backend too.
- **Parallel Playwright workers** each create customers. Give test customers
  distinct names. A same-name activation race was a real bug, fixed in `40b6950`.
