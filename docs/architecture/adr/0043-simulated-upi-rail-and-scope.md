# ADR-0043: Simulated UPI rail, one UPI path for web and mobile, Module 08 scope

- Status: Accepted, owner-chosen (extends ADR-0016 §4)
- Date: 2026-12-02
- Module: 08 UPI transactions

## Context
The owner asked for a UPI module where "the UPI flow works completely as it
should" and both accounts update on success. SOW §7 excludes live UPI
integration. Module 02 already has a basic UPI payment (UPI ID, OTP,
ledger) per ADR-0016 §4. The design shows more: UPI PIN, pay by mobile
number, QR, several UPI IDs per customer, recent payees and a "Reversed"
status.

## Decision
1. **Simulated rail.** The UPI "network" is our backend. No NPCI, PSP,
   bank switch or real money; nothing in the module calls an external
   payment API. `@nxbk` handles resolve to NEXUS accounts; other handles
   are simulated external payees.
2. **Scope (owner's choice):** pay to UPI ID or mobile number, UPI PIN
   (set/reset/lock), QR scan and pay plus My QR, collect requests, and
   simulated pending/failure/reversal outcomes.
3. **One UPI path.** A new backend module `upi` owns UPI. The Module 02
   OTP-based UPI path is retired; the web UPI tab moves to the PIN flow
   shown in the design. UPI payments stay `Payment` rows (`kind = UPI`)
   so history, statements, admin transactions and the ledger keep working.
4. **Both sides in one entry.** A NEXUS ↔ NEXUS UPI payment posts one
   balanced journal entry (debit payer, credit payee) inside the same
   database transaction as the status change and the audit row
   (ADR-0037).

## Why
Owner's choices on rail, features and unhappy paths. One path avoids two
sets of UPI rules drifting apart, and reusing `Payment` keeps every
existing screen that lists money movement correct.

## Advantages
- Realistic UPI behaviour without regulatory or real-money exposure.
- Web and mobile share one API and one set of rules.
- No new money table; the double-entry ledger stays the single source.

## Disadvantages
- Retiring the OTP-based UPI changes existing web behaviour and its tests.
- `Payment` gains UPI-only columns and statuses used by no other kind.
- Simulated externals never "receive" anything visible.

## Related
[ADR-0015](0015-transfer-rules.md), [ADR-0016](0016-banking-interest-tier-accounts-payments.md),
[ADR-0037](0037-audit-written-in-the-money-transaction.md),
[ADR-0042](0042-native-android-app-react-native-cli.md),
[ADR-0044](0044-upi-rules-pin-limits-collect-simulation.md)
