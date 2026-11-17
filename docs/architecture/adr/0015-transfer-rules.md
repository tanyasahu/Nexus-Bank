# ADR-0015: Transfer rules — internal + simulated external, enforced limits, OTP, scheduling

- Status: Accepted
- Date: 2026-11-17
- Module: Banking (Module 02)

## Decisions (owner's choices)

1. **Beneficiaries:** NEXUS-to-NEXUS transfers really move sandbox balances
   between customers. Other-bank beneficiaries (with IFSC) are allowed; money
   leaves the customer's account into a simulated external-bank ledger account
   and is never delivered anywhere. NEFT/IMPS/RTGS/UPI select the displayed
   mode, fee and limits only — no real rail (SOW §7).
2. **Limits enforced as designed**, configured in one place:
   - IMPS: max ₹5,00,000 per transfer, fee ₹5.90
   - RTGS: minimum ₹2,00,000
   - NEFT: no upper limit
   - Daily limit: ₹10,00,000 per customer
   - New beneficiary: max ₹50,000 total in its first 24 hours
3. **Transaction OTP:** the wizard's "Authenticate" step requires an OTP before
   money moves. Sandbox shows it on screen (same pattern as signup
   verification). This is transaction authentication, separate from login MFA,
   which stays deferred (ADR-0004).
4. **Scheduled and recurring transfers** (monthly or quarterly, optional end
   count) are run by a simulated scheduler using the same transfer path, limits
   and idempotency (ADR-0014). A run that fails a limit or balance check is
   recorded as failed and the customer is notified.

## Why

Matches the design's transfer screens while keeping SOW §7's no-real-rails
boundary.

## Advantages

- The demo behaves like a real bank (limits, fees, cooling period, OTP).
- One transfer code path for one-off, scheduled and recurring transfers.

## Disadvantages

- Limits and the cooling period add rules and test cases.
- The scheduler is in-process; a real deployment needs a durable job queue
  (Redis-backed, per SOW infra) — added to the pre-production checklist.
