# ADR-0013: Comfort mode, responsive web, build order and check-ins

- Status: Accepted, amended by ADR-0042 (native Android app for UPI)
- Date: 2026-11-17
- Module: project-wide

## Decisions (owner's choices)

1. **Comfort mode** (design system v2) is built: a Standard/Comfort toggle in
   the header and profile; text +20%, 64px buttons, +50% spacing; a simpler home
   with 4 large actions; calmer OTPs (10-minute validity, "Need more time?").
   Offered automatically at login to customers aged 60+. Stored per customer.
2. **Mobile = responsive web.** The same Next.js app adapts to phone width with
   the designed bottom tab bar (Home, Accounts, Pay, Cards, More). No native app.
3. **Build order follows the SOW:** (1) Banking — dashboard, accounts,
   transactions, beneficiaries, transfers; (2) cards, loans, deposits,
   insurance, investments; (3) product catalog + applications; (4) offers,
   marketing, CRM; (5) admin console screens + roles; (6) merchandise cart.
4. **Check in after each module**: build, test, commit, report, continue. Ask in
   between only when a feature is genuinely unclear.

## Why

Owner's direct choices. The design explicitly includes comfort mode and a mobile
layout, and SOW order delivers the core banking demo first.

## Advantages

- Accessibility for older customers is part of the product, not an add-on.
- One codebase for desktop and mobile.

## Disadvantages

- Every screen needs checking in two densities and two widths — roughly double
  the UI verification effort.
- The admin console arrives at step 5, so admin actions for steps 1–4 are
  exercised via API in tests until then.
