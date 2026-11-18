# ADR-0021: Loan and credit-card applications — admin review with a sandbox auto-recommendation

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18
- Module: Cards, Loans, Deposits (Module 03); admin screens in Module 06

## Context

- **SOW §4:** customers "submit loan, card … applications" and "view
  application status". Admins "review loan, card … applications".
- **SOW §7:** real loan approval and credit-bureau checks are excluded.
- **Loan operations console (design):** lists applications with references such
  as `NXL-PL-2611-04417`, a CIBIL score, FOIR, a stage, and "Auto-checks
  running".
- **Customer Loans screen (design):** has "Apply" and "Track application" tabs,
  plus "Pre-approved personal loan up to ₹12,00,000 … money in your account in
  10 seconds · no documents".

## Decision

1. **States.**
   - The flow is `SUBMITTED` → `UNDER_REVIEW` → `APPROVED` | `DECLINED`.
   - Loans have one more step, `APPROVED` → `DISBURSED`. Disbursal runs in the
     same database transaction as approval, so a loan is never left "approved
     but not disbursed".
   - `UNDER_REVIEW` starts when a reviewer opens the application with
     `POST /admin/applications/:id/start-review`.
   - Approve or decline is allowed from SUBMITTED as well as UNDER_REVIEW. If a
     reviewer decides straight from SUBMITTED, the UNDER_REVIEW step is recorded
     at the same moment, so the timeline is always complete.
   - In Phase 1, customers cannot withdraw an application.
2. **Auto-recommendation.** At submission, a deterministic sandbox check runs
   synchronously. It stores a `recommendation` (APPROVE, REFER or DECLINE) and
   the inputs it used. Only the reviewer sees it, never the customer.
   - **Inputs:**
     - the sandbox score (ADR-0022)
     - the customer's declared monthly income
     - age, from the KYC date of birth
     - FOIR = (EMIs on the customer's active NEXUS loans + proposed EMI) ÷
       declared monthly income
   - **Loan rules:**
     - DECLINE if age < 21, score < 680, or FOIR > 65%.
     - APPROVE if score ≥ 750 and FOIR ≤ 50%.
     - REFER otherwise.
   - **Credit card rules:**
     - DECLINE if age < 21, score < 680, or income < ₹25,000/month.
     - APPROVE if score ≥ 750 and income ≥ ₹50,000/month.
     - REFER otherwise.
     - Recommended limit = 3 × monthly income, capped at ₹5,00,000 and rounded
       down to the nearest ₹10,000, with a floor of ₹30,000.
     - The floor was ₹25,000 in the first draft. That isn't a multiple of the
       ₹10,000 step, so it was raised to ₹30,000 to keep every limit on the
       step.
   - There is no document check. The sandbox collects no documents (the design
     says "no documents").
3. **Admin decisions.**
   - **Note.** Approving or declining requires a note of 3–500 characters. The
     note is internal: it is stored on the application and in the audit log,
     and the customer never sees it.
   - **Overrides.** A reviewer may decide against the recommendation. The audit
     entry records the `recommendation` and `overridden: true|false`.
   - **Card limit.** For cards, the reviewer may set `creditLimitPaise`
     between ₹30,000 and ₹10,00,000 in steps of ₹10,000 (`LIMIT_OUT_OF_RANGE`,
     `LIMIT_STEP`). It defaults to the recommended limit.
   - **No counter-offers.** A reviewer cannot change a loan's amount, tenure or
     rate.
   - **Permissions (ADR-0012, built per ADR-0026).** Loan applications need
     `loans.approve`; card applications need `cards.approve`. The Credit
     Manager role has both. The design's per-manager approval limit
     ("approval limit 25 L", "Above limit → CRO") is not enforced in Phase 1.
   - **Reads are scoped too.** The queue, its counts and single-application
     reads include only the types the admin may act on (ADR-0026 §9).
   - **Concurrency and retries.**
     - A decision locks the application row, so a second reviewer acting at
       the same time gets `INVALID_STATE`.
     - Approve and decline take an idempotency key scoped to the admin
       (`admin:<AdminUser.id>`): the same admin's retry returns the stored
       result, and anyone else gets `INVALID_STATE`.
   - **Audit.** Every decision records the admin's id and role.
   - **Build split.** The admin endpoints are built in Module 03; the admin
     screens come in Module 06.
4. **The pre-approved personal loan is instant.**
   - There is no admin step. The customer confirms with an OTP.
   - Confirming creates an application that is already `DISBURSED`, with
     actor SYSTEM, so it still appears under Track application. Its timeline
     shows **Approved → Disbursed**, with no Submitted or Under review steps,
     because neither happened.
   - The application row is filled in as follows, so every required field
     has a defined value:
     - `channel PRE_APPROVED`
     - `recommendation APPROVE`, `recommendationReasons ["PRE_APPROVED"]`
     - `sandboxScore`, `ageYears` and `existingEmiPaise` computed as for a
       standard application
     - `employmentType`, `monthlyIncomePaise` and `foirBps` are null (not
       collected; these columns are nullable)
     - `reviewStartedAt` and `decidedByAdminId` are null
   - Who is eligible, and for how much, comes from the sandbox score
     (ADR-0023).
5. **Reference numbers.**
   - Loans: `NXL-<PL|HL|VL|ED>-<YYMM>-<5-digit sequence>`, for example
     `NXL-PL-2611-04417` (format taken from the design).
   - Cards: `NXC-CC-<YYMM>-<5-digit sequence>`.
   - YYMM is the SandboxClock date (IST) at submission.
6. **One application at a time.**
   - A customer can have only one open application (SUBMITTED or UNDER_REVIEW)
     per product.
   - A customer who already has an active credit card cannot apply for
     another.
   - These checks, and the 30-day reapply rule in §7, are check-then-insert.
     They run under a per-customer advisory lock (ADR-0025 §7), so two
     simultaneous submissions can't both pass.
   - Unknown or not-owned ids, such as a disbursal account, get 404. An own
     account that isn't a bank account gets 422 `ACCOUNT_NOT_ELIGIBLE`.
7. **What a declined customer sees.** The message is standard: "We couldn't
   approve this application right now. You can apply again after 30 days." The
   system enforces this: a new application for the same product within 30 days
   of the decline is rejected with `REAPPLY_TOO_SOON`.

## Why

A review queue that shows a recommendation matches the design's operations
console and SOW §4, while remaining a deterministic simulation (SOW §7).
Disbursing in the same transaction as approval removes a whole class of
stuck-state bugs.

## Advantages

- Reviewers see the same reasoning every time, so tests and demos are stable.
- Every decision is audited: who decided, in which role, the note, and whether
  the recommendation was overridden.

## Disadvantages

- Until Module 06, decisions can only be made through the API (tests and
  scripts).
- Declared income is not verified. That is acceptable only because this is a
  sandbox.
