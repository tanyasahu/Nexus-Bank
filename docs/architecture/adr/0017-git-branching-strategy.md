# ADR-0017: Git branching — green `main`, one branch per unit of work

- Status: Accepted
- Date: 2026-11-18
- Module: Cross-cutting (process)

## Context

The owner asked to "maintain proper branching." Until now the repo had a
single local `master` branch, no remote, and every commit (ADRs, specs,
features, fixes) landed on it directly. That leaves no way to tell
finished, checked-in work from work in progress, and no clean point to
roll back to per module.

## Decision

1. **`main` is the only long-lived branch** (renamed from `master`). It is
   always green: frontend build, backend Jest, and Playwright pass.
2. **One branch per unit of work**, cut from up-to-date `main`:
   - `module/<nn>-<slug>` — a whole module, including its business
     requirements, ADRs, technical design, code and tests
     (e.g. `module/03-cards-loans-deposits`).
   - `fix/<slug>` — a bug fix outside an active module branch.
   - `docs/<slug>` — documentation/ADR-only changes.
   - `chore/<slug>` — tooling, config, dependencies.
   A bug found while working on a module branch is fixed on that branch, in its
   own commit.
3. **Merge to `main` with `--no-ff`** so each unit stays one visible merge.
   A module branch merges only after its done-criteria (tests plus a live
   end-to-end smoke test, ADR-0008) **and** the owner check-in (ADR-0013).
   Small `fix/`, `docs/`, `chore/` branches merge once tests pass.
4. **Tag each completed module** on `main`: `module-01`, `module-02`, …
5. **Delete merged branches.** Never rewrite `main`'s history (no rebase or
   force-push on `main`). Rebasing your own unmerged branch is fine.
6. **Existing history is left as-is.** No retroactive restructuring.
   `module-01` is tagged at `1773475` (last Module 01 commit). `module-02` is
   tagged once the owner signs off on Module 02.

## Why

The owner asked for it. Per-module branches match the module workflow
(CLAUDE.md) and the check-in cadence (ADR-0013): the merge *is* the
sign-off. A green `main` means any checkout is a working demo.

## Advantages

- `main` only ever holds checked-in, tested work, so any checkout runs as a demo.
- Each module is reviewable and revertible as a single merge.
- Tags give named rollback points per module.

## Disadvantages

- Small extra ceremony per change (branch, merge, delete).
- Module branches are long-lived. If two run in parallel they can
  conflict on shared files (the shell, `helpers.ts`, the Prisma schema).
  Mitigation: build modules one at a time in SOW order (ADR-0013).
- History before this ADR doesn't follow the convention.

## Related

- [ADR-0008](0008-testing-strategy.md) — done-criteria gating merges
- [ADR-0013](0013-comfort-mode-responsive-build-order.md) — build order, check-in per module
