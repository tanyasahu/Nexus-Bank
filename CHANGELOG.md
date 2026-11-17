# Changelog

User-visible changes, grouped by module. Format based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Module
completions are tagged `module-NN` (ADR-0017).

## [Unreleased]

## [module-02] Module 02: Banking: completion (2026-11-18)

### Security
- Fixed: registration could take over a completed account by re-registering
  with its email + mobile (password overwritten, session issued).

### Banking
- Fixed: 3-attempt OTP limit could be bypassed by resending.
- Fixed: a schedule whose OTP failed 3 times was reported as set up.
- Fixed: interest credits and external-transfer settlement were not
  audit-logged.
- Fixed: external transfers did not update from "Processing" to "Success"
  on screen.
- Fixed: status wording now matches the spec in standard mode
  ("Processing"/"Success") and comfort mode ("Money sent").
- Fixed: failed scheduled runs are now recorded in history.
- Fixed: comfort-mode safeguards on scheduled transfers; "Call us" on every
  money screen.
- Fixed: concurrent "open account" requests could exceed the 5-account limit.
- Fixed: horizontal scrolling on the phone dashboard (standard + comfort) and
  phone comfort profile; alert badge no longer overlaps the "Alerts" label.
- Changed: placeholder pages name the correct module or say the feature isn't
  in this phase (ADR-0018).

### Process
- Added: git branching strategy (ADR-0017); `master` renamed to `main`.
- Added: reduced Phase 1 scope (ADR-0018).
- Added: ADR index, this changelog, and `docs/ai-assisted-development.md`.

## Module 02: Banking: initial build (2026-11-17/18)
- Added: double-entry ledger, accounts (savings/current/salary), transfers
  (internal and simulated NEFT/IMPS/RTGS) with OTP, UPI, bill pay,
  scheduled/recurring transfers, interest, statements (PDF/CSV), alerts,
  comfort mode.
- Added: customer banking frontend and full-stack Playwright specs.
- Fixed: same-name customers activating at the same moment could hit a 500
  (UPI id clash) (`40b6950`).

## [module-01] Module 01: Customer & Login
- Added: registration, email/mobile verification, login (email or Customer
  ID), KYC with draft resume, simulated auto-checks, admin KYC review
  (approve/reject/request info), activation.
