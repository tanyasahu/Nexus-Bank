---
name: new-module
description: Start a new NEXUS BANK module following the project's required workflow (business requirements -> ADRs -> technical design -> implementation). Use when the user wants to begin work on a module not yet started (e.g. "let's do the Banking module next").
---

# Start a new module

Follow `docs/modules/customer-identity/` as the reference example for
every file this produces.

1. Create `docs/modules/<module-slug>/`.
2. Write `business-requirements.md`: actors, workflows (trigger/
   preconditions/main path/alternatives/failures/resulting state),
   conceptual entities, lifecycle/state transitions, business rules,
   access-by-stage, edge cases, open questions. Mark anything not
   directly sourced from the SOW (`docs/source-pdfs/sow.txt`) or UI
   reference (`docs/source-pdfs/ui-reference.txt`) as OPEN QUESTION
   rather than assuming it — re-extract those source files with
   `pdftotext -layout` from their original PDFs if they're missing
   (gitignored, derived).
3. For every open question that's architecturally significant, ask the
   user directly (use AskUserQuestion-style targeted questions, not one
   giant dump) and write an ADR per answer using the `new-adr` skill.
   Low-impact questions can be resolved with a documented sandbox default
   instead of a full ADR — use judgment, matching how Module 01 split
   these (see `business-requirements.md` §11 "still genuinely open").
4. Write `technical-design.md`: data model (Prisma), module structure
   (NestJS), state machines, API surface, frontend routes. Reference the
   ADRs by number for any rule that came from one.
5. Update `docs/architecture/00-overview.md` §4 module map to mark the
   module in-progress, and add it to `docs/architecture/00-overview.md`
   if it introduces a new cross-module convention.
6. Only after 1–5 exist, implement using the `backend-dev` and
   `frontend-dev` agents.
7. Update `.claude/memory/session-log.md` with a dated entry summarizing
   what was decided and built.
