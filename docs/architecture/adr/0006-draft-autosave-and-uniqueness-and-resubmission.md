# ADR-0006: Draft autosave, email/mobile uniqueness, and unlimited KYC resubmission

- Status: Accepted
- Date: 2026-11-17
- Module: Customer Identity, Registration & Authentication (Module 01)

Three smaller, lower-architectural-impact open questions resolved together.

## 1. Draft autosave

**Decision:** Registration and KYC multi-step forms persist progress after
each completed step (not every keystroke) so a customer can resume later.
Matches the UI reference's "Saved automatically" label on the registration
screen.

**Why:** It's explicitly shown in the design, so building it is following
the spec, not inventing scope.

**Advantage:** No lost progress on a multi-minute, multi-step form (SOW
says registration "takes about 8 minutes") — directly reduces abandonment.

**Disadvantage:** Partial, unverified PII sits in the database before the
person is confirmed as real (email/mobile not yet verified) — needs a
retention/cleanup policy for abandoned drafts eventually (not built in
Phase 1; flagged as a follow-up, not blocking).

## 2. Email/mobile uniqueness

**Decision:** Enforced at registration — a duplicate email or mobile
number is rejected with a clear error before a new registration record is
created.

**Why:** Standard practice for any identity system; prevents the same
person (or an attacker) from creating multiple registration records tied
to one contact channel.

**Advantage:** Prevents duplicate-identity confusion downstream in KYC
review and activation.

**Disadvantage:** Needs a clear, non-leaky error message (must not reveal
"this email is already registered to someone else" in a way that enables
account enumeration — mitigated by generic wording, e.g. "this email or
mobile number is already in use").

## 3. KYC resubmission limit

**Decision:** No limit on resubmission attempts after rejection in Phase 1.

**Why:** Phase 1 is a sandbox with simulated/sample KYC data — there's no
real fraud-cost pressure that would justify a hard resubmission cap, and
adding one would require inventing an unspecified threshold.

**Advantage:** Simpler state machine (no resubmission-count field, no
"locked out, contact support" terminal state to build).

**Disadvantage:** A real production system would almost certainly want a
cap to prevent abuse — flagged for revisit before any production
(non-sandbox) rollout.
