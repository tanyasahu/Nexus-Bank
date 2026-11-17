# Module 01: Customer Identity, Registration & Authentication — Business Requirements

Status: Business requirements confirmed; open questions resolved 2026-11-17 (see §11). Still not an implementation spec — see `technical-design.md` for that.

Source documents consulted:
- `NEXUS BANK(1).pdf` — visual UI design reference (text-layer extracted to `docs/source-pdfs/ui-reference.txt`, gitignored)
- `NEXUS_BANK_Simple_Scope_with_User_Flows_v1.5.pdf` v1.2 — functional Scope of Work (SOW, extracted to `docs/source-pdfs/sow.txt`, gitignored)
- Prior Phase 0 Product Discovery Report (originating conversation)
- Human decisions recorded 2026-11-17 — see §11 and `docs/architecture/adr/`

---

## 1. Purpose and scope

This document defines the business-level requirements and workflows for Module 01, for a sandbox Phase 1 build: sample data, simulated KYC review, no real PAN/Aadhaar verification, no real banking transactions (SOW §1, §7).

It treats the five provisional decisions in the task prompt as **working decisions**, not final architecture:

1. Registration creates a registration record, not an active customer.
2. Admin manually reviews/approves/rejects sample KYC submissions.
3. Email verification, mobile verification, KYC review, and activation are **separate** business statuses (not one combined status).
4. Activation happens only after required checks and approval.
5. Authentication identity and banking-customer identity are **separate concepts** until an architecture investigation says otherwise.

**Implications of these decisions (flagged, not resolved):**

- Decision 1 + 5 together imply a person can exist in the system as an "authentication identity" (e.g., a Keycloak user) before — or even without ever becoming — a "customer" business entity. This raises an open question: can a login identity exist with zero registration record, and if so, what can it do? (See §7, Open Questions.)
- Decision 3 contradicts the earlier Phase 0 discovery's working hypothesis that "Verification Status" and "Application Status" might be the same reusable screen. Under decision 3, they are explicitly **not** one combined status — this is a resolved product direction that supersedes that earlier hypothesis, and the two status concepts in the original 8-item scope list should map to genuinely distinct, separately-tracked business states, not a single enum.
- Decision 2 ("sample KYC … admin manually reviews") appears to resolve the Phase 0 conflict between the SOW's "simulated KYC" language and the visual design's realistic verification telemetry (face-match %, document mismatch): the working model is **manual human review of sample data**, not an automated/real verification API, and not necessarily the granular machine-scored checks shown in the visual admin console. **This is still provisional** — whether the admin UI should show machine-style granular flags (as the visual design depicts) or a simpler manual checklist is unresolved. Marked OPEN QUESTION.
- Decision 1 means the registration-to-activation journey needs at least two distinct identifiers conceptually (a registration reference and, later, a customer reference) — this is a conceptual business statement only; no schema or ID design is implied here.

---

## 2. Actors and responsibilities

| Actor | Can | Cannot |
|---|---|---|
| **Prospective customer** (has started but not completed registration) | Submit registration form; verify email; verify mobile; submit KYC information/documents; view their own registration/application status; resubmit if rejected | Access banking features; be treated as an active customer; assume approval is guaranteed |
| **Registered customer / Active customer** (post-activation) | Log in; use banking features in scope (SOW §4); view account-level status screens; manage password/security settings | Re-run KYC arbitrarily (subject to re-KYC rules, OPEN QUESTION); bypass activation gates retroactively |
| **Admin / Reviewer** | View submitted KYC information/documents for sample review; approve, reject, or request additional information; trigger activation on approval | Approve their own submission (n/a — admins don't submit); alter a customer's submitted data without record (OPEN QUESTION on audit expectations); guarantee real-world identity verification (explicitly out of scope — SOW §7) |
| **Identity provider (Keycloak/OIDC)** | Authenticate credentials; issue tokens; manage password reset/MFA **if** configured to do so (OPEN QUESTION on which flows Keycloak owns vs. custom backend) | Determine banking-customer business status (activation, KYC approval) — that is NestJS/business-layer responsibility, not an identity-provider concern |
| **Backend system (NestJS)** | Orchestrate registration → verification → KYC → review → activation state transitions; enforce business rules; expose status to the customer | Perform real identity/document verification in Phase 1 (explicitly excluded, SOW §7) |

**Terminology:** *OIDC* (OpenID Connect) is the identity/login protocol layer Keycloak implements; it is a different concern from "is this person an approved bank customer," which is a business decision this module must track separately (per Decision 5).

---

## 3. Business workflows

Each workflow below states Trigger, Preconditions, Main success path, Alternative paths, Failure scenarios, and Resulting business state. Any business rule not confirmed by the SOW, visual design, or the provisional decisions is marked **OPEN QUESTION** rather than assumed.

### 3.1 Customer registration

- **Trigger:** Prospective customer submits the registration form (name, email, mobile, password, consent — per visual design p.12).
- **Preconditions:** None required besides reaching the form. OPEN QUESTION: is email/mobile uniqueness checked before or only after submission (see §5)?
- **Main success path:** Form validated → registration record created (status: e.g. "Registration started/submitted" — exact label OPEN QUESTION) → customer proceeds to email/mobile verification.
- **Alternative paths:** Customer abandons mid-form; "Saved automatically" label in the visual design (p.12) implies a draft-save capability, but this is **unconfirmed** — OPEN QUESTION whether partial/unverified PII is persisted, and for how long.
- **Failure scenarios:** Duplicate email/mobile (rule OPEN QUESTION — see §5); weak password rejected by policy (exact policy OPEN QUESTION beyond the visual design's strength-meter hint).
- **Resulting business state:** A registration record exists; no customer/active-customer entity yet (per Decision 1); authentication identity may or may not exist yet at this point (OPEN QUESTION — see §2 implications).

### 3.2 Email verification

- **Trigger:** Registration record created; system sends a verification email (mechanism — link vs. code — OPEN QUESTION, no screen exists for this in either source document).
- **Preconditions:** A pending registration with an email address.
- **Main success path:** Customer confirms email → email-verification status moves to "Verified."
- **Alternative paths:** Customer requests resend.
- **Failure scenarios:** Link/code expired; email never confirmed. Expiry window and retry limits: OPEN QUESTION (not specified anywhere).
- **Resulting business state:** Per Decision 3, email-verification status is tracked independently and does **not** by itself advance mobile verification, KYC, or activation.

### 3.3 Mobile OTP verification

- **Trigger:** Registration record created (sequencing relative to email verification — OPEN QUESTION: parallel or ordered?).
- **Preconditions:** A pending registration with a mobile number.
- **Main success path:** OTP sent → customer enters correct OTP within validity window → mobile-verification status moves to "Verified."
- **Alternative paths:** Resend OTP (cooldown period — OPEN QUESTION).
- **Failure scenarios:** Wrong OTP entered (the visual design names an unrendered "Mobile OTP · error" state, p.12, confirming this failure path exists conceptually but not its exact message/retry limit); OTP expired; max attempts exceeded (limit — OPEN QUESTION).
- **Resulting business state:** Independent mobile-verification status per Decision 3; does not alone trigger KYC or activation.

### 3.4 Login

- **Trigger:** A person with an existing authentication identity attempts to sign in (visual design p.3: Customer ID or mobile number + password).
- **Preconditions:** Authentication identity exists. OPEN QUESTION (critical, flows from Decision 5): can someone log in before their registration is activated as a customer — i.e., does an authentication identity get created at registration time regardless of activation status, or only at activation?
- **Main success path:** Correct credentials → (per visual design marketing copy) possible device-based step-up OTP on new devices → session established.
- **Alternative paths:** "Remember my Customer ID."
- **Failure scenarios:** Invalid credentials; account locked; unverified/non-activated identity attempting login (see §7 edge case).
- **Resulting business state:** Authenticated session; the customer's banking-feature access still depends separately on activation status (Decision 5) — login success does not imply full banking access.

### 3.5 Forgot / reset password

- **Trigger:** Customer requests password reset (no screen rendered; nav label only, visual design p.12).
- **Preconditions:** A recognized email or mobile tied to an authentication identity.
- **Main success path:** Reset link/code sent → customer sets new password → password updated.
- **Alternative paths:** None defined.
- **Failure scenarios:** Unrecognized identifier; expired reset link/code (expiry — OPEN QUESTION); OPEN QUESTION whether this invalidates other active sessions.
- **Resulting business state:** Password updated; does not alter registration/KYC/activation status.

### 3.6 MFA

- **Status:** Not confirmed as agreed Phase 1 scope. The visual design implies device-based OTP step-up via marketing copy only (p.3); the SOW does not mention MFA; no MFA screen exists in either source; Settings' "Security & MFA" tab (visual design p.21) has no rendered content. **MFA is an OPEN QUESTION as to whether it is in Phase 1 scope at all**, not a confirmed workflow. No workflow is defined here pending that decision.

### 3.7 KYC information submission

- **Trigger:** Customer reaches the KYC onboarding steps after registration (exact precondition — is email/mobile verification required first? OPEN QUESTION).
- **Preconditions:** OPEN QUESTION on ordering relative to §3.2/§3.3.
- **Main success path:** Customer submits personal info, address, identity documents (sample data per Decision 2/SOW), nominee details, reviews and submits → KYC submission record created, status "Submitted" / "Pending review."
- **Alternative paths:** Customer saves and resumes partway (OPEN QUESTION, same as §3.1).
- **Failure scenarios:** Incomplete submission; invalid/unsupported document format (no rules defined in either source).
- **Resulting business state:** A KYC submission exists in a pending-review state, tracked independently per Decision 3; customer is not yet activated.

### 3.8 Admin KYC review

- **Trigger:** A KYC submission reaches "Pending review."
- **Preconditions:** Submission is complete per §3.7.
- **Main success path:** Admin reviews sample data/documents → approves → submission status "Approved."
- **Alternative paths:** Admin rejects, or admin requests additional information (see §3.9).
- **Failure scenarios:** Two admins reviewing the same submission concurrently (see §7 edge case — OPEN QUESTION on concurrency control); no SLA/queue-priority rule defined (flagged as a risk in Phase 0 discovery).
- **Resulting business state:** KYC submission status becomes Approved, Rejected, or Additional-Info-Requested.

### 3.9 Additional information required

- **Trigger:** Admin determines the submission is incomplete or unclear.
- **Preconditions:** Submission under review.
- **Main success path:** Admin requests specific additional info → customer is notified → customer provides it → submission returns to "Pending review."
- **Failure scenarios:** Customer does not respond (timeout rule — OPEN QUESTION, not defined anywhere).
- **Resulting business state:** "Additional information requested" — a distinct state from both Pending and Rejected (OPEN QUESTION whether this is a true separate state or a sub-state of Pending; proposed in §4 as its own state pending confirmation).

### 3.10 KYC approval / rejection

- **Trigger:** Admin completes review.
- **Main success path (approval):** Status → "Approved" → triggers customer activation workflow (§3.11).
- **Alternative path (rejection):** Status → "Rejected" → customer is notified with a reason (level of detail shown to customer — OPEN QUESTION; visual design's admin console shows granular internal reasons like "Name mismatch PAN vs Aadhaar," but whether customers see this level of detail is unconfirmed) → customer may resubmit (see §5 resubmission rules, OPEN QUESTION on limits).
- **Resulting business state:** Approved or Rejected, independently tracked per Decision 3.

### 3.11 Customer activation

- **Trigger:** Per Decision 4, activation requires "required onboarding checks and approval" — exact checklist (which combination of email-verified + mobile-verified + KYC-approved is mandatory) is **not yet defined** and is the single most architecture-relevant OPEN QUESTION in this document.
- **Main success path:** All required checks pass → registration record converts to / links to an active Customer entity → customer gains banking-feature access (SOW §4 customer features).
- **Resulting business state:** Active customer, distinct from "registration record" per Decision 1.

### 3.12 Customer viewing onboarding/application status

- **Trigger:** Customer checks their status (screen is entirely undesigned in both source documents — see Phase 0 discovery).
- **Main success path:** Customer sees status for each independently-tracked dimension (email, mobile, KYC, activation) per Decision 3 — implying the status screen likely needs to show **multiple** statuses, not one combined label. This directly resolves part of the earlier Phase 0 "is Verification Status the same as Application Status" question: under Decision 3, there may legitimately be several status fields visible at once, rather than one of the two being redundant.
- **OPEN QUESTION:** How "Application Status" (SOW's general term, tied to loan/card/insurance/account applications) relates to this onboarding-specific multi-status view — are these the same screen reused, or genuinely different parts of the product? Not resolved by Decision 3, which only addresses the onboarding-internal statuses, not Application Status's broader scope.

---

## 4. Conceptual business entities

(Business meaning only — no schema, no field lists, no technical modeling.)

- **Registration** — Represents an in-progress attempt by a prospective customer to join the bank. Exists before any verification or approval is complete. Per Decision 1, it is explicitly not the same thing as a Customer.
- **Authentication identity** — The "who can log in" concept, owned conceptually by the identity provider layer. Per Decision 5, this is treated as separate from "Customer" until an architecture investigation determines their relationship (e.g., 1:1 link, created-at-registration vs. created-at-activation).
- **Customer** — A bank customer business entity, created only after activation (Decision 1, Decision 4). Represents someone the bank recognizes as fully onboarded.
- **KYC submission** — The set of sample personal/identity/address/nominee information and documents a prospective customer provides for review. Has its own independent lifecycle (Decision 3).
- **Verification** — Used here as a general term for the email and mobile confirmation steps; each is its own independent concept, not a single "verification" status (Decision 3).
- **Document** — An uploaded sample identity/address artifact tied to a KYC submission. Business responsibility: evidence supporting a KYC decision — handling/retention/masking rules are OPEN QUESTIONS.
- **Nominee** — A person designated by the customer (typically a banking/regulatory concept for inheritance/next-of-kin purposes). Whether mandatory or optional at onboarding is OPEN QUESTION (flagged in Phase 0 discovery).
- **Admin review** — The human decision event (approve/reject/request-more-info) applied to a KYC submission. Distinct from the submission itself.
- **Audit record** — Conceptually, a record of who did what and when (e.g., which admin approved/rejected, when a customer resubmitted). **Not confirmed as an agreed requirement** — flagged as OPEN QUESTION since neither source document explicitly commits to an audit trail, though banking context strongly implies one will eventually be needed.

---

## 5. Lifecycle and state transitions

Per the task instruction, these are kept as **separate** lifecycles, not one universal customer status. Each is a proposed model pending confirmation — none of these exact state names are confirmed by either source document.

### 5.1 Registration lifecycle (proposed)

- **Started** — form opened, not yet submitted. Trigger: customer begins filling the form. (Existence of this as a tracked state at all is OPEN QUESTION — depends on whether "Saved automatically" implies persistence this early.)
- **Submitted** — form submitted and validated. Trigger: successful form submission. Allowed transition: → Abandoned (OPEN QUESTION on timeout rule) or → proceeds toward verification/KYC.
- **Abandoned** — no further action within an undefined timeout. Trigger/timeout rule: OPEN QUESTION.

### 5.2 Email verification lifecycle (proposed)

- **Pending** — verification email sent, not yet confirmed. Trigger: registration submitted.
- **Verified** — customer confirmed. Trigger: customer action (link/code confirmation).
- **Expired** — link/code validity window passed without confirmation. Trigger: time-based, system-driven. Allowed transition: → Pending (via resend, OPEN QUESTION on resend limits).

### 5.3 Mobile verification lifecycle (proposed)

- **Pending** — OTP sent, not yet confirmed.
- **Verified** — correct OTP entered in time.
- **Failed/Locked** — max incorrect attempts reached (limit OPEN QUESTION). Allowed transition back to Pending: OPEN QUESTION (cooldown-based resend, or permanent lock requiring support intervention?).

### 5.4 KYC submission/review lifecycle (proposed)

- **Not started** — no submission yet.
- **In progress** — customer has started but not completed the multi-step KYC form. Trigger: entering step 1. (Whether this is tracked as a distinct state or just "no submission yet" is OPEN QUESTION.)
- **Submitted / Pending review** — all steps completed and submitted. Trigger: customer completes "Review & submit."
- **Additional information requested** — admin needs more. Trigger: admin action. Allowed transition: → Pending review (customer resubmits requested info) or possibly → Rejected if customer doesn't respond (timeout rule OPEN QUESTION).
- **Approved** — admin approves. Trigger: admin action. Triggers Customer Activation lifecycle.
- **Rejected** — admin rejects. Trigger: admin action. Allowed transition: → Submitted (resubmission), subject to a resubmission-limit rule that is OPEN QUESTION.

### 5.5 Customer activation lifecycle (proposed)

- **Not activated** — default state after registration, regardless of individual verification/KYC progress (per Decision 1).
- **Pending activation** — all required checks in progress but not all complete. Trigger: at least one of email/mobile verification or KYC is done but not all required ones (exact required set is OPEN QUESTION — see §3.11).
- **Activated** — all required checks pass. Trigger: system-driven, once the (unconfirmed) required combination is satisfied.
- **Suspended** — activated customer later suspended (named explicitly as an edge case in the task prompt, §7 below). Trigger/authority to suspend: OPEN QUESTION (admin action presumed, not confirmed).

---

## 6. Business rules

**Confirmed (directly sourced):**
- KYC review in Phase 1 is based on sample data and manual admin decision, not real external verification (SOW §7, Decision 2).
- Registration does not equal an active customer (Decision 1).
- Email verification, mobile verification, KYC review, and activation are tracked as separate statuses (Decision 3).
- Activation requires onboarding checks and approval to have completed first (Decision 4).

**Proposed / unconfirmed (need explicit sign-off):**
- Email and mobile uniqueness is enforced at registration — **OPEN QUESTION**: not stated in either source; standard banking practice would suggest yes, but this document does not assume it.
- Resubmission limits after KYC rejection — **OPEN QUESTION**: no limit defined anywhere.
- Verification expiry windows and retry/resend limits for email and OTP — **OPEN QUESTION**.
- Whether a customer can access any banking feature before activation — **OPEN QUESTION**: Decision 4 implies "no," but no source explicitly states what a non-activated customer sees in the interim (a status screen only? nothing at all?).
- Repeated/duplicate KYC submissions while one is already pending — **OPEN QUESTION**: no rule preventing or allowing this is defined.

---

## 7. Access and permissions by onboarding stage

| Stage | Customer can access | Admin can do |
|---|---|---|
| Registration submitted, no verification yet | Email/mobile verification screens; resume registration (if draft-save confirmed) | View the registration record exists (visibility into pre-KYC records — OPEN QUESTION) |
| Verification in progress/partial | Continue remaining verification steps; start KYC (if KYC doesn't require full verification first — OPEN QUESTION) | n/a |
| KYC submitted, pending review | View "pending review" status; cannot resubmit while pending (OPEN QUESTION whether this is enforced) | Review, approve, reject, or request more info |
| KYC rejected | View rejection status/reason (detail level OPEN QUESTION); resubmit | n/a beyond above |
| Activated | Full banking features per SOW §4 scope | n/a (reviewer role ends at activation, unless re-KYC applies later — OPEN QUESTION) |
| Suspended (post-activation) | Status unclear — **OPEN QUESTION**: does login still succeed with a "suspended" message, or is login blocked entirely? |

---

## 8. Edge cases

- **Email verified, mobile not (or vice versa):** Per Decision 3 these are independent; business rule for whether KYC/activation can proceed with only one done is **OPEN QUESTION**.
- **Customer closes browser mid-KYC:** Resume behavior depends on the unconfirmed draft-save assumption (§3.1, §3.7) — **OPEN QUESTION**.
- **Customer submits KYC twice:** No rule found preventing concurrent/duplicate submissions — **OPEN QUESTION**.
- **Admin requests additional information:** Workflow proposed in §3.9; timeout-if-no-response is **OPEN QUESTION**.
- **Customer resubmits rejected information:** Resubmission-limit rule is **OPEN QUESTION** (§6).
- **Two admins review the same submission:** No concurrency-control rule defined — **OPEN QUESTION** (e.g., is there a "claim/lock" concept, or can two admins act simultaneously and conflict?).
- **Customer attempts login while onboarding is pending:** Directly tied to the Decision-5 question of whether an authentication identity can exist and log in before activation. If it can, what does a logged-in-but-not-activated customer see? **OPEN QUESTION**, architecturally significant.
- **Customer account suspended after activation:** Authority to suspend, reason categories, and customer-visible messaging are all **OPEN QUESTION**.

---

## 9. Open questions

Grouped by how much they could change the architecture, highest-impact first:

1. **Can an authentication identity exist/log in before a customer is activated, and what does that experience look like?** (Decision 5 fallout — affects whether Keycloak and the "Customer" business entity are provisioned together or separately.)
2. **What exact combination of checks is required for activation** (email + mobile + KYC approval — all mandatory, or some optional)? (Decision 4 fallout.)
3. **Is MFA in Phase 1 scope at all?** No source confirms it.
4. **How does "Application Status" (SOW's general term) relate to the onboarding-specific multi-status view implied by Decision 3?** Same screen reused, or different features entirely?
5. Email/mobile uniqueness enforcement rule.
6. Resubmission limits after KYC rejection; timeout behavior on "additional information requested."
7. Verification expiry/retry windows (email link, mobile OTP).
8. Whether an audit trail is an agreed requirement.
9. Suspension authority, reasons, and customer-visible behavior.
10. Whether KYC review in the actual build will mirror the visual design's granular machine-style flags (face-match %, mismatch detection) or a simpler manual approve/reject/request-info checklist (Decision 2 still leaves this open).
11. Draft-save/resume behavior for incomplete registration and incomplete KYC submissions.
12. Document handling/retention/masking rules for sample KYC documents.
13. Nominee mandatory-or-optional status.

---

## 10. Assumptions and risks

**Assumptions made in this document (none converted to confirmed requirements):**
- That the 8-item screen/feature breakdown from the original scope list remains the agreed scope, even though the SOW only commits to a coarser "registration, login, profile/onboarding" grain.
- That "sample KYC" (Decision 2) means human-reviewed fabricated/test data, not a real document-verification call — consistent with SOW §7 exclusions, but the exact review UI style is still open (§9.10).

**Risks carried forward from Phase 0 discovery, still unresolved:**
- Inconsistent customer status, now partially mitigated by Decision 3's explicit separation of statuses — but only if the activation-trigger rule (§9.2) is defined clearly; otherwise the same inconsistency risk resurfaces at the activation layer.
- Unmanaged admin review queue (no SLA/concurrency rule, §9.6/§9 edge case on two admins).
- Incomplete onboarding / abandonment handling, pending draft-save confirmation.
- Duplicate registrations and duplicate KYC submissions, pending uniqueness/dedupe rules.

---

## 11. Resolved decisions (2026-11-17)

All open questions in §9 that materially affect architecture have been
resolved with the project owner and recorded as ADRs in
`docs/architecture/adr/`. This section supersedes the corresponding OPEN
QUESTION markers above; the body text above is left as-is for historical
traceability of what was uncertain and why.

| § reference | Resolution | ADR |
|---|---|---|
| §9.1 Login before activation | Yes — login always works once an auth identity exists; banking-feature access is gated separately | [0003](../../architecture/adr/0003-login-allowed-before-activation.md) |
| §9.2 Activation required-check combination | Email verified AND mobile verified AND KYC approved — all mandatory | [0002](../../architecture/adr/0002-activation-rule.md) |
| §9.3 MFA in Phase 1 scope | No — deferred; Settings shows a disabled "Coming soon" MFA tab | [0004](../../architecture/adr/0004-mfa-deferred.md) |
| §9.5 Email/mobile uniqueness | Enforced at registration | [0006](../../architecture/adr/0006-draft-autosave-and-uniqueness-and-resubmission.md) |
| §9.6 KYC resubmission limit | Unlimited in Phase 1 (sandbox) | [0006](../../architecture/adr/0006-draft-autosave-and-uniqueness-and-resubmission.md) |
| §9.8 Audit trail required? | Yes — mandatory append-only audit log from Module 01 onward | [0005](../../architecture/adr/0005-audit-log-required.md) |
| §9.10 Granular machine-style KYC flags vs. simple checklist | Granular simulated auto-checks (face-match %, mismatch reasons) feeding a manual admin decision — confirmed directly from the UI reference's KYC & Compliance queue | [0007](../../architecture/adr/0007-kyc-review-model.md) |
| §9.11 Draft-save/resume | Yes — autosave after each completed step, per UI reference's "Saved automatically" label | [0006](../../architecture/adr/0006-draft-autosave-and-uniqueness-and-resubmission.md) |
| (implicit in Decision 5) AuthIdentity vs. Customer relationship | Two separate 1:1-linked entities (Keycloak AuthIdentity + NestJS Customer) | [0001](../../architecture/adr/0001-separate-auth-identity-from-customer.md) |

**Still genuinely open** (low architectural impact, intentionally deferred —
not blocking Module 01 implementation):

- §9.7 Verification expiry/retry windows (email link, mobile OTP) — pick
  reasonable sandbox defaults during technical design (see
  `technical-design.md`); not a product-level decision worth a full ADR.
- §9.9 Suspension authority/reasons/customer-visible behavior — out of
  Module 01's registration/login/KYC scope; revisit when an admin
  "manage customer" action set is built.
- §9.12 Document retention/masking rules for sample KYC documents —
  revisit before any production (non-sandbox) rollout.
- §9.13 Nominee mandatory-or-optional — default to optional in Phase 1
  (matches a lower-risk default); revisit if product disagrees.
- §4 "Application Status" vs. this module's onboarding status — revisit
  once the loans/cards/insurance application modules are scoped.

---

*End of business requirements draft. Open questions resolved 2026-11-17 — see §11 and `docs/architecture/adr/`. No code, schemas, or API contracts were produced in this document; see `technical-design.md` for those.*
