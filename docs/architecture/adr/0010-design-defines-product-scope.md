# ADR-0010: The UI design defines product scope; gaps are filled in the design system

- Status: Accepted
- Date: 2026-11-17
- Module: project-wide

## Context

The UI reference (30-page design PDF) and the SOW disagree in both directions:

- **Designed but outside the SOW** (or excluded by SOW §7): fraud monitoring /
  AML alerts, video KYC, investment trading (stocks, SIP execution), insurance
  claims, card PIN change and controls.
- **In the SOW but not designed**: product catalog search/compare/wishlist,
  merchandise cart and checkout, customer offers/coupons, admin CRM leads and
  follow-ups, admin reports.

## Decision (owner's choice)

1. **Every designed screen is built**, fully interactive, backed by sandbox data
   and simulated actions. Nothing touches a real payment rail, card network,
   exchange, insurer or verification service (SOW §7 still holds).
2. **SOW features without a design are designed by us** in the same design
   system (tokens, components, layout patterns). Each such screen is listed in
   its module's technical design under "Derived screens (not from design)" so
   the owner can review them specifically.

## Why

The owner wants the finished product to match the design they provided. SOW §7
excludes *real* integrations, not screens — a simulated fraud console or trading
screen doesn't violate it.

## Advantages

- The demo matches the design end to end; no "coming soon" holes.
- Derived screens are clearly flagged, so design review is targeted.

## Disadvantages

- Considerably more scope than the SOW's Phase 1 list.
- Simulated trading/fraud/claims screens can be mistaken for working features —
  every simulated action must say "sandbox" where the user acts.
- Derived screens may need rework once real designs arrive.
