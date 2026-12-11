# ADR-0044: UPI rules — handles, PIN policy, limits, collect expiry, simulated outcomes

- Status: Accepted, architect's default (owner to review)
- Date: 2026-12-02
- Module: 08 UPI transactions

## Context
ADR-0043 sets the scope. Its rules need concrete values the SOW and design
don't fully give. These defaults follow common Indian UPI practice and are
in one config file so they can change without code changes.

## Decision
1. **Handles.** Every activated customer has two handles on their primary
   savings account: the existing `<name><n>@nxbk` (primary) and
   `<mobile>@nxbk`. The customer can point a handle at another own active
   account. Existing customers get both by migration. No custom handles.
2. **UPI PIN.** Per account. Set/reset needs: an active debit card on that
   account (last 4 digits + expiry — the only card data stored,
   ADR-0019), then a simulated OTP (existing `OtpService`, purpose
   `UPI_PIN`). PIN is 6 digits; all-same and straight sequences
   (`123456`, `654321`) are refused. Stored only as a salted SHA-256 hash, the
   project's Phase 1 approach (stronger hashing is on the pre-production
   checklist). 3 wrong PINs → locked 24 hours; reset unlocks.
3. **Limits.** ₹1,00,000 per payment and ₹1,00,000 UPI per day (design),
   which also counts toward the ₹10,00,000 overall daily limit (ADR-0015).
   For 24 hours after a PIN is set or reset: ₹5,000 total from that
   account. No fee.
4. **Expiries.** PIN prompt (`AWAITING_PIN`) expires after 5 minutes.
   Collect requests expire after 24 hours. Payee must be `@nxbk`.
5. **Simulated outcomes** (sandbox only, `UPI_SIMULATION=on`, shown as a
   hint in the app). By the paise part of the amount:
   - `.11` → `PROCESSING`, then `SUCCESS` after 1 minute
   - `.12` → `PROCESSING`, then `REVERSED` after 1 minute (a reversing
     ledger entry restores both sides)
   - `.13` → `FAILED` with "Declined by the payee's bank" (nothing posted)

   Every other amount behaves normally. Settlement runs on the existing
   30-second scheduler tick.
6. **Merchants.** A seeded directory of simulated merchants (e.g.
   `bigbasket@nxbk`, `chaico@nxbk`) with name and category; paying one
   credits the EXTERNAL system account and shows "Merchant".
7. **UPI reference.** 12-digit numeric reference per payment (as in the
   design's history), unique.

## Why
These are the usual UPI values (₹1 lakh cap, 6-digit PIN, 3 tries, 24 h
lock, ₹5,000 cooling after PIN change). Magic amounts let tests and demos
trigger each outcome without a hidden admin switch.

## Advantages
- Every unhappy path is testable end to end, deterministically.
- Values are central and easy to change.

## Disadvantages
- Magic amounts could surprise a demo user; the app must label them.
- Merchants don't have visible balances.
- Per-account PINs mean a customer with two accounts sets two PINs.

## Related
[ADR-0015](0015-transfer-rules.md), [ADR-0019](0019-debit-cards-and-card-controls.md),
[ADR-0043](0043-simulated-upi-rail-and-scope.md)
