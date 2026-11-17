# Module 01: Customer Identity, Registration & Authentication — Technical Design

Status: Implementation spec. Builds on `business-requirements.md` §11
resolved decisions and `docs/architecture/adr/0001`–`0007`.

## 1. Data model (Prisma, conceptual)

```prisma
model Customer {
  id              String   @id @default(uuid())
  authIdentityId  String   @unique      // Keycloak user id (sub claim)
  email           String   @unique
  mobile          String   @unique
  firstName       String
  lastName        String
  emailVerified   Boolean  @default(false)
  mobileVerified  Boolean  @default(false)
  kycStatus       KycStatus @default(NOT_STARTED)
  activated       Boolean  @default(false)   // derived, recomputed on every status change — see §3
  registrationStep String?                   // last completed draft step, null once fully registered
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  kycSubmissions  KycSubmission[]
  auditEntries    AuditLogEntry[]
}

enum KycStatus {
  NOT_STARTED
  IN_PROGRESS
  PENDING_REVIEW
  ADDITIONAL_INFO_REQUESTED
  APPROVED
  REJECTED
}

model KycSubmission {
  id              String   @id @default(uuid())
  customerId      String
  customer        Customer @relation(fields: [customerId], references: [id])
  step            String             // last completed step, for draft resume
  personalInfo    Json
  address         Json
  documents       Json               // sample document refs/metadata, not real files
  nominee         Json?
  status          KycStatus @default(IN_PROGRESS)
  autoChecks      Json?              // simulated auto-check results, see §4
  reviewerNote    String?
  reviewedBy      String?            // admin user id
  reviewedAt      DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
}

model AuditLogEntry {
  id          String   @id @default(uuid())
  customerId  String?
  customer    Customer? @relation(fields: [customerId], references: [id])
  actorType   ActorType          // CUSTOMER | ADMIN | SYSTEM
  actorId     String?            // customer id or admin user id; null for SYSTEM
  action      String             // e.g. "EMAIL_VERIFIED", "KYC_APPROVED"
  reason      String?
  metadata    Json?
  createdAt   DateTime @default(now())
}

enum ActorType {
  CUSTOMER
  ADMIN
  SYSTEM
}
```

Notes:
- `activated` is a stored, denormalized boolean (not computed on every
  read) so banking-feature guards are a single indexed column check — it's
  recomputed and persisted every time `emailVerified`, `mobileVerified`, or
  `kycStatus` changes (ADR-0002).
- `AuditLogEntry` has no update/delete endpoint anywhere in the API —
  append-only at the application layer (ADR-0005).
- Sandbox defaults for the "still genuinely open" items in
  business-requirements.md §11: email link expiry 24h, OTP expiry 10 min
  (matches UI reference's OTP resend timer), OTP resend cooldown 30s,
  max 5 OTP attempts before requiring resend.

## 2. Module structure (NestJS)

```
backend/src/modules/customer-identity/
├── auth/                  login, logout, forgot/reset password — delegates
│                          credential checks to Keycloak via OIDC
├── registration/          draft create/update, submit, uniqueness check
├── verification/          email + mobile OTP, independent of each other
├── kyc/                   customer-facing: submit steps, resume draft, view status
├── kyc-admin/             admin-facing: queue, review, approve/reject/request-info
├── activation/            recomputes + persists `activated` on every status change
├── audit/                 shared AuditLogEntry writer, used by all of the above
└── common/
    ├── guards/activated.guard.ts   — blocks banking-feature routes (ADR-0003)
    └── guards/admin-role.guard.ts  — Keycloak role claim check
```

`activation` is a shared service injected by `verification` and
`kyc-admin` — it is the *only* place that writes `Customer.activated`,
so the "every status change must recompute activation" invariant from
ADR-0002 lives in one function, not scattered across call sites.

## 3. Activation recompute (ADR-0002, ADR-0003)

```
function recomputeActivation(customer):
  wasActivated = customer.activated
  customer.activated =
    customer.emailVerified AND customer.mobileVerified
    AND customer.kycStatus == APPROVED
  if customer.activated != wasActivated:
    audit.write(SYSTEM, customer.id, "ACTIVATION_CHANGED", { to: customer.activated })
  save(customer)
```

Called after: email verified, mobile verified, KYC approved/rejected.
`ActivatedGuard` reads the persisted `activated` column — never
recomputes inline — so a guard check is O(1) and can't drift from the
stored value between write and read.

## 4. Simulated KYC auto-checks (ADR-0007)

Phase 1 "auto-checks" are deterministic, sample-data-driven, **not** a real
verification API call (SOW §7):

| Check | Simulated rule |
|---|---|
| Name match (PAN vs. Aadhaar, sample fields) | String-similarity on `personalInfo.panName` vs `personalInfo.aadhaarName`; mismatch if similarity < threshold |
| Document format | Phase 1 never collects real files — regex sanity check on the submitted PAN/Aadhaar **numbers** (`documents.panNumber`/`documents.aadhaarNumber`) instead |
| Face match % | A fixed/seeded pseudo-random value in a plausible range, stored per submission for demo realism — never a real biometric comparison |
| Address consistency | Completeness check on the single address collected (`address.line1`/`city`/`pincode`) — Phase 1 collects one address, not a current-vs-permanent pair |
| Risk flag (e.g. "senior customer") | Simple rule derived from `personalInfo.dob`; the loan-amount risk flag shown in the UI reference's admin queue applies to loan-application KYC, not new-account KYC, and isn't produced by this module |

Field names above are the actual shapes `frontend/app/onboarding/kyc/[step]/page.tsx` sends — kept in sync here deliberately after a real end-to-end smoke test caught a mismatch between an earlier draft of this spec and what was actually built (see `.claude/memory/session-log.md`, 2026-11-17 Playwright/TDD entry).

Results are stored on `KycSubmission.autoChecks` as
`{ passed: number, total: number, failures: [{ check, reason }] }` and
rendered in the admin queue exactly as the UI reference depicts
("4 of 5 passed", "Face match 71% (below 80%)"). The admin's
approve/reject/request-info action is what actually changes `kycStatus` —
auto-checks are advisory input, never a gate.

## 5. State machines

### 5.1 Email verification
`PENDING → VERIFIED` (customer confirms link) · `PENDING → EXPIRED → PENDING` (resend)

### 5.2 Mobile verification
`PENDING → VERIFIED` (correct OTP) · `PENDING → LOCKED` (5 failed attempts) → `PENDING` (after cooldown)

### 5.3 KYC submission (`KycStatus`)
```
NOT_STARTED → IN_PROGRESS → PENDING_REVIEW
PENDING_REVIEW → APPROVED            (admin approves) → triggers recomputeActivation
PENDING_REVIEW → REJECTED            (admin rejects, unlimited resubmit — ADR-0006)
PENDING_REVIEW → ADDITIONAL_INFO_REQUESTED → PENDING_REVIEW (customer responds)
REJECTED → IN_PROGRESS                (customer resubmits, no limit)
```

## 6. API surface (REST, NestJS controllers)

```
POST   /auth/login                      { customerIdOrMobile, password } -> session
POST   /auth/logout
POST   /auth/forgot-password            { email|mobile }
POST   /auth/reset-password             { token, newPassword }

POST   /registration                    draft create/update (idempotent per draft)
POST   /registration/submit             finalize -> creates AuthIdentity + Customer

POST   /verification/email/send
POST   /verification/email/confirm      { token }
POST   /verification/mobile/send-otp
POST   /verification/mobile/confirm-otp { otp }

GET    /kyc/status                      customer's own multi-status view (§3.12 business reqs)
GET    /kyc/draft                       saved answers + last saved step of the resumable draft, or { draft: null }
POST   /kyc/draft                       save/resume step
POST   /kyc/submit                      finalize submission -> PENDING_REVIEW + runs auto-checks

GET    /admin/kyc/queue                 ?filter=... (SLA breached, type, etc.)
GET    /admin/kyc/:submissionId
POST   /admin/kyc/:submissionId/approve { note? }
POST   /admin/kyc/:submissionId/reject  { reason }
POST   /admin/kyc/:submissionId/request-info { note }
```

All `/admin/*` routes require the `AdminRoleGuard`. All non-auth,
non-registration, non-verification, non-kyc routes elsewhere in the
eventual app (banking features, Module 02+) require `ActivatedGuard`.

## 7. Frontend routes (Next.js)

```
/register                 multi-step form, autosave per step (ADR-0006)
/login
/forgot-password
/reset-password
/onboarding/status        multi-status view: email / mobile / KYC / activation
/onboarding/verify-email  enter email verification code (Phase 1: code shown on screen, no real email)
/onboarding/verify-mobile enter mobile OTP, resend cooldown (Phase 1: OTP shown on screen, no real SMS)
/onboarding/kyc/[step]    1 Personal info … 5 Review & submit … 6 Account created
/profile#kyc-status       KYC status tab, reuses the same multi-status view
/admin/kyc                queue list (filters: In queue / SLA breached / Auto-approved)
/admin/kyc/[submissionId] review detail: auto-checks + approve/reject/request-info
```
