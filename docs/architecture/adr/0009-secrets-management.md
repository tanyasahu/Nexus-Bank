# ADR-0009: Secrets management policy (Phase 1 sandbox)

- Status: Accepted
- Date: 2026-11-17
- Module: project-wide

## Context

The project has `.env.example` files and `.gitignore` entries for `.env*`,
but no written policy on what counts as a secret, where real values live,
or what happens before any production (non-sandbox) rollout. This gap was
flagged explicitly rather than left implicit.

## Decision

**Never commit:** `.env`, `.env.local`, `.env.*.local`, or any file
containing a real password, API key, or token. Only `.env.example` (with
placeholder values, never real ones) is tracked in git.

**Phase 1 sandbox secrets** (local dev, this machine):
- Local Postgres superuser credentials are a local dev convenience,
  scoped to this machine — never shared in chat logs, docs, or commits.
  This session's local `postgres`/`postgres` credential reset is
  acceptable *only* because it's a disposable local sandbox database with
  no real customer data — it would never be acceptable practice against
  a shared or production instance.
- `KEYCLOAK_CLIENT_SECRET`, Redis URLs, etc. in `.env.example` are
  explicitly placeholder (`changeme-not-a-real-secret`) — anyone copying
  `.env.example` to `.env` for local dev generates/obtains their own real
  values, never reuses a value that appeared in a doc or chat.
- The session cookie mechanism (see ADR-0001 related code,
  `common/middleware/session.middleware.ts`) is an unsigned, unverified
  customer-id-as-cookie-value scheme — acceptable *only* under Phase 1's
  "no real funds, no real PII, sandbox only" scope (SOW §7). This is
  flagged in code comments, not just here.

**Before any production (non-sandbox) rollout**, all of the following
must happen — none are optional, none are "nice to have later":
1. Real Keycloak/OIDC session tokens (signed, verified, expiring) replace
   the current cookie-as-customer-id stub.
2. A secrets manager (e.g. AWS Secrets Manager, HashiCorp Vault, or the
   hosting platform's equivalent) replaces plaintext `.env` files for
   anything beyond local dev.
3. Database credentials are rotated and scoped per-environment (dev/
   staging/prod never share a password).
4. A dependency/secret-scanning check runs in CI (e.g. `git-secrets`,
   `trufflehog`, or the platform's built-in scanner) to catch an
   accidentally-committed secret before merge.

## Why

A sandbox demo with fabricated data has real but bounded risk — the
actual harm of a locally-leaked dev credential is low. Writing this down
now, rather than waiting until it's urgent, means the "before production"
checklist above is already agreed rather than invented under pressure
later.

## Advantages

- Clear, written line between "fine for a disposable local sandbox" and
  "never acceptable" — avoids ad hoc judgment calls per-session.
- A concrete, non-optional checklist exists for whoever eventually takes
  this past Phase 1.

## Disadvantages

- A written policy doesn't enforce itself — nothing currently scans for
  accidentally-committed secrets in CI (flagged above as a prod
  prerequisite, not yet built, since there's no CI pipeline at all yet in
  Phase 1).

## Related

- `docs/architecture/pre-production-security-checklist.md` — the fuller
  pre-production gate this ADR's checklist items are also tracked in,
  alongside session/auth/infra/observability/compliance gaps beyond just
  secrets.
