# Pre-Production Security & Reliability Checklist

Status: Living checklist, not yet started (Phase 1 is sandbox-only, SOW §7).
Owner: unassigned — assign before any decision to move past Phase 1.

## Purpose

This project is contractually a Phase 1 sandbox: sample data, simulated
transactions, simulated KYC, no real funds, no real customer PII (SOW
§7; see ADR-0009). Everything in Module 01 was built to that scope
honestly — the gaps below are not oversights, they are the deliberate
boundary of what a sandbox demo needs.

**None of this is optional before any build that will touch real money or
real customer data is allowed to go live.** This document exists so that
boundary is written down once, explicitly, rather than discovered under
pressure during a later "just add payments" conversation. Each item
below cites exactly where in the current codebase it would need to
change.

## How to use this document

When (if) the project moves from Phase 1 sandbox toward a real
production system: every item below becomes a tracked workstream with an
owner and a target date. Until then, this is reference material, not a
sprint backlog — don't build any of it speculatively (YAGNI applies to
security infrastructure too; building bank-grade session management for a
demo that will never hold real funds is its own kind of waste).

---

## 1. Authentication & session security — CRITICAL

| Gap | Current state | Required before production |
|---|---|---|
| Session forgeable | Sandbox mode: `nexus_session` is the raw customer id, unsigned. Keycloak mode (ADR-0040): signed Keycloak JWTs verified per request — but refresh-token rotation/reuse detection is off and the password grant (ROPC) is used (ADR-0039) | Signed, short-lived JWT or server-side session store (Redis), verified signature on every request, rotated on privilege change |
| Password storage | Sandbox mode: raw SHA-256, no salt. Keycloak mode: Keycloak owns passwords; legacy hashes are nulled on first login (ADR-0039 §3) | Run only in Keycloak mode (remove the sandbox identity path); move from the password grant to Authorization Code + PKCE with a themed Keycloak login; enable refresh-token rotation; Keycloak on a real database, not `start-dev` |
| No MFA | Deferred per ADR-0004 | Mandatory for a real bank login — TOTP or SMS/email step-up at minimum |
| No rate limiting | None anywhere — login, OTP send/confirm, forgot-password are all unthrottled | Per-IP and per-account rate limits on every credential/OTP endpoint; account lockout with exponential backoff |
| Cookies not `secure` | `secure: false` hardcoded in `auth.controller.ts`/`registration.controller.ts` (correct for local HTTP dev) | `secure: true`, `sameSite: 'strict'` or equivalent once served over HTTPS |

## 2. Transport & infrastructure — CRITICAL

| Gap | Current state | Required before production |
|---|---|---|
| No TLS | Plain HTTP locally | TLS everywhere, HSTS, certificate management |
| Single DB instance | One local Postgres, no replica | Read replica, automated backups, tested restore procedure, point-in-time recovery |
| No secrets manager | `.env` files (see ADR-0009) | Vault/AWS Secrets Manager/platform equivalent; credential rotation |
| No CI/CD | None exists yet | Build/test/deploy pipeline with mandatory security scanning (dependency CVEs, secret scanning, SAST) gating merge |

## 3. Data integrity & correctness — HIGH

| Gap | Current state | Required before production |
|---|---|---|
| No idempotency keys | `registration.submit`, `kyc.submit` can double-process on client retry | Idempotency-Key header + dedup table on every state-changing endpoint |
| No optimistic concurrency control | Admin KYC review has no "someone else already reviewed this" check (flagged as OPEN QUESTION in business-requirements.md §9 edge cases) | Row version/`updatedAt` check on admin review writes |
| In-memory OTP/token store | `verification.service.ts` uses a `Map`, lost on restart, doesn't work multi-instance | Redis-backed with TTL, matching the SOW's own infra stack (Redis is already in docker-compose.yml, just unused for this) |

## 4. Observability & incident response — HIGH

| Gap | Current state | Required before production |
|---|---|---|
| No structured logging | `console.log` only | Structured JSON logs, correlation IDs, centralized aggregation |
| No alerting | None | Alerting on auth failure spikes, activation-rate anomalies, 5xx rates |
| No runbook | None | Incident response runbook, on-call rotation, defined severity levels |
| No monitoring dashboard | None | Request latency/error-rate dashboards per SOW's "logging and monitoring" infra line |

## 5. Security assurance — HIGH

| Gap | Current state | Required before production |
|---|---|---|
| No threat model | Not done | STRIDE or equivalent pass on Module 01 at minimum, repeated per module |
| No penetration test | Not done | Third-party pentest before handling real funds/PII, and periodically after |
| No dependency scanning | Not done (no CI at all) | Automated SCA (e.g. Dependabot/Snyk) in CI |
| No data classification | Not done | Classify every field (PII, financial, public) and apply handling rules per classification — directly relevant once real PAN/Aadhaar data is involved |

## 6. Compliance — HIGH (jurisdiction-dependent)

Not assessed at all yet — this list is a software-architecture checklist,
not a legal one. Before production, a real banking build in India would
additionally need (non-exhaustive, needs actual legal/compliance review,
not an AI-generated checklist): RBI data localization requirements, KYC
regulations (actual PAN/Aadhaar verification via authorized APIs, not
simulated), PCI-DSS if card data is ever touched, applicable data
protection law (DPDP Act), and a licensed-entity operating structure —
none of which a sandbox demo is required to have, and none of which
should be assumed solved by anything in this repository.

---

## What NOT to do

- Don't build any of the above speculatively while still in Phase 1 scope
  — it's waste against a system that will never hold real funds, and it
  delays the actual Phase 1 deliverable (SOW §4).
- Don't let "we'll harden it later" become implicit permission to connect
  this sandbox to anything real. The gate is explicit: this checklist is
  satisfied, reviewed, and signed off — not "we got pretty far."
- Don't treat ADR-0009's Phase 1 allowances (e.g. the unsigned session
  cookie) as acceptable practice outside this sandbox, even temporarily,
  even for an internal demo to a real stakeholder with real data.
