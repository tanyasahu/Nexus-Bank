# NEXUS BANK

Phase 1 sandbox digital banking platform — sample data, simulated
transactions and KYC, no real money movement or external verification
integrations. Built with AI-assisted, spec-driven development.

- Architecture & conventions: [`docs/architecture/00-overview.md`](docs/architecture/00-overview.md)
- Decision log: [`docs/architecture/adr/`](docs/architecture/adr/)
- Module docs: [`docs/modules/`](docs/modules/)
- Claude Code project instructions: [`CLAUDE.md`](CLAUDE.md)

## Stack

Next.js/React/TypeScript/Tailwind/shadcn-ui (frontend) · NestJS/REST
(backend) · PostgreSQL/Prisma (database) · Keycloak/OIDC (auth) ·
Docker/Redis (infra).

## Status

Scope per ADR-0018:
- Module 01 (Customer & Login): done.
- Module 02 (Banking): completing.
- Next: Module 03 (Cards, Loans, Deposits), then Module 06 (Admin, for
  Modules 01–03).

See the module table in
[`docs/architecture/00-overview.md`](docs/architecture/00-overview.md).
How it's built: [`docs/ai-assisted-development.md`](docs/ai-assisted-development.md).
Changes: [`CHANGELOG.md`](CHANGELOG.md).

## Running locally

```powershell
# backend (needs PostgreSQL per backend/.env)
cd backend; npx prisma migrate deploy; npm run build; npm run start:prod   # :3001
# frontend
cd frontend; npm run build; npm run start                                  # :3000
```

Sandbox codes (email/mobile verification and payment OTPs) are shown on
screen. Admin sign-in is at `/admin/login` (name only in Phase 1).
