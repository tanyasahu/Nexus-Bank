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

Module 01 — Customer Identity, Registration & Authentication: requirements
and technical design complete, implementation starting. See
[`docs/modules/customer-identity/`](docs/modules/customer-identity/).
