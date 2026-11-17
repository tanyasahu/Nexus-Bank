# ADR-0018: Reduced Phase 1 scope — banking, cards/loans/deposits, matching admin

- Status: Accepted
- Date: 2026-11-18
- Module: project-wide
- Amends: [ADR-0010](0010-design-defines-product-scope.md), [ADR-0013](0013-comfort-mode-responsive-build-order.md) §3–4

## Context

ADR-0010 committed to building every designed screen, and ADR-0013 set a
seven-step build order. On 2026-11-18 the owner narrowed the scope.

## Decision (owner's choice)

1. **Build, in this order:**
   1. Finish **Module 02 (Banking)**: QA against requirements, close test
      gaps, fix, tag.
   2. **Module 03: cards, loans and deposits only.**
   3. **Module 06: Admin**, covering **only what customers have**: Modules
      01–03 (customers/KYC, accounts/payments, cards/loans/deposits).
2. **Skipped:** insurance and investments (from Module 03), Module 04
   (product catalog), Module 05 (offers, marketing, CRM), Module 07
   (merchandise cart), and any admin screens for those.
   - Skipped areas keep their "coming in a later module" placeholder in nav
     and dashboard. Nothing is removed.
   - ADR-0010 still applies *within* the remaining scope.
3. **Check-ins:** the owner asked for the whole sequence end to end, with one
   ping at the end. This replaces ADR-0013's per-module check-in for this run.
   Module branches still merge to `main` only when green (ADR-0017). The
   owner's end-of-run review is the sign-off.

## Why

The owner's call, made to get a coherent, complete core demo sooner.

## Advantages

- Smaller, finishable scope. Admin matches exactly what customers can do.
- Placeholders keep the door open to resume skipped areas later.

## Disadvantages

- The demo no longer matches the full design (insurance, investments,
  catalog, offers and cart remain placeholders).
- No owner checkpoints between modules. Decisions made along the way are
  recorded as ADRs flagged "architect's default — review", so the owner can
  review them at the end.
- SOW deliverables for catalog, marketing, CRM and merchandise are deferred.
  That's a scope change the owner owns.

## Related

- [ADR-0010](0010-design-defines-product-scope.md), [ADR-0013](0013-comfort-mode-responsive-build-order.md), [ADR-0017](0017-git-branching-strategy.md)
