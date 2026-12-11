# Architecture Decision Records

Every decision that isn't directly derivable from the SOW or the UI
reference is recorded here **before** it's implemented (CLAUDE.md).
Use `/new-adr`. Never delete an ADR: supersede it, and link both ways.

**Status values**
- **Accepted:** decided by the owner, or purely technical with one
  correct answer.
- **Accepted, architect's default:** decided by the AI lead during an
  autonomous run (ADR-0018 §3). The owner reviews these at the end of the run.
- **Superseded by ADR-NNNN.**

| ADR | Decision | Area | Status |
|---|---|---|---|
| [0001](0001-separate-auth-identity-from-customer.md) | Auth identity is separate from the Customer entity | Identity | Accepted |
| [0002](0002-activation-rule.md) | Activation = email + mobile verified + KYC approved | Identity | Accepted |
| [0003](0003-login-allowed-before-activation.md) | Login before activation; access gated downstream | Identity | Accepted |
| [0004](0004-mfa-deferred.md) | MFA / device step-up deferred past Phase 1 | Identity | Accepted |
| [0005](0005-audit-log-required.md) | Append-only audit log is a Phase 1 requirement | Cross-cutting | Accepted |
| [0006](0006-draft-autosave-and-uniqueness-and-resubmission.md) | Draft autosave, uniqueness, unlimited KYC resubmission | Identity | Accepted |
| [0007](0007-kyc-review-model.md) | KYC = simulated auto-checks + manual admin queue | Identity | Accepted |
| [0008](0008-testing-strategy.md) | TDD for business logic, Playwright for UI contracts | Process | Accepted |
| [0009](0009-secrets-management.md) | Secrets management policy | Process | Accepted |
| [0010](0010-design-defines-product-scope.md) | The UI design defines product scope (amended by 0018) | Scope | Accepted |
| [0011](0011-sandbox-account-on-activation.md) | Activation opens a savings account with ₹1,00,000 | Banking | Accepted |
| [0012](0012-admin-role-based-access.md) | Admin console uses real RBAC | Admin | Accepted |
| [0013](0013-comfort-mode-responsive-build-order.md) | Comfort mode, responsive web, build order (amended by 0018) | Scope / UX | Accepted |
| [0014](0014-double-entry-ledger.md) | Double-entry ledger in integer paise | Banking | Accepted |
| [0015](0015-transfer-rules.md) | Transfer rules: limits, OTP, scheduling | Banking | Accepted |
| [0016](0016-banking-interest-tier-accounts-payments.md) | Interest, tiers, RMs, extra accounts, bills, UPI | Banking | Accepted |
| [0017](0017-git-branching-strategy.md) | Green `main`, one branch per unit of work | Process | Accepted |
| [0018](0018-reduced-phase1-scope.md) | Reduced scope: banking, cards/loans/deposits, matching admin | Scope | Accepted |
| [0019](0019-debit-cards-and-card-controls.md) | Debit cards for every account, card controls, block/replace, PIN | Cards/Loans/Deposits | Accepted, architect's default |
| [0020](0020-credit-card-account-model.md) | Credit card account model, statements, bill payment, simulated purchases | Cards/Loans/Deposits | Accepted, architect's default |
| [0021](0021-application-review-and-auto-recommendation.md) | Loan and credit-card applications — admin review with a sandbox auto-recommendation | Cards/Loans/Deposits | Accepted, architect's default |
| [0022](0022-sandbox-credit-score.md) | Deterministic sandbox credit score ("CIBIL" in the design) | Cards/Loans/Deposits | Accepted, architect's default |
| [0023](0023-loans-pricing-emi-and-foreclosure.md) | Loans — products, pricing, disbursal, EMI collection, foreclosure | Cards/Loans/Deposits | Accepted, architect's default |
| [0024](0024-deposits-fd-rd.md) | Fixed and recurring deposits — products, rates, interest, maturity, premature withdrawal | Cards/Loans/Deposits | Accepted, architect's default |
| [0025](0025-module03-ledger-otp-and-starting-state.md) | Module 03 cross-cutting rules — ledger accounts, OTP policy, starting state, concurrency | Cards/Loans/Deposits | Accepted, architect's default |
| [0026](0026-admin-rbac-foundation-in-module-03.md) | Admin RBAC foundation is built in Module 03 (prerequisite); Module 06 adds admin screens and admin-user management | Admin | Accepted, architect's default |
| [0027](0027-admin-screens-built-and-cut.md) | Admin screens built, and what is cut from each design artboard | Admin | Accepted, architect's default |
| [0028](0028-no-fraud-monitoring-screen.md) | No fraud-monitoring screen; failed payments visible in Transactions | Admin | Accepted, architect's default |
| [0029](0029-customer-status-management.md) | Customer status: Active / debit freeze / total freeze / closed; ledger-level enforcement; no maker-checker | Admin / Banking | Accepted, architect's default |
| [0030](0030-admin-user-and-role-management.md) | `users.manage`: read-only roles and matrix; add, re-role, suspend admin users | Admin | Accepted, architect's default |
| [0031](0031-admin-audit-log-screen.md) | Audit log screen: read-only, filters, audited CSV export, append-only guards | Admin | Accepted, architect's default |
| [0032](0032-admin-transactions-view.md) | Transactions view: payments and ledger, postings drill-down, no reverse or release | Admin | Accepted, architect's default |
| [0033](0033-admin-dashboard-kpis.md) | Dashboard: real KPIs only, computed from the database | Admin | Accepted, architect's default |
| [0034](0034-admin-navigation.md) | Admin nav groups, permission per item, real badges | Admin | Accepted, architect's default |
| [0035](0035-admin-permissions-and-role-matrix.md) | New permission codes and the role matrix (amends 0026 §3 table) | Admin | Accepted, architect's default |
| [0036](0036-admin-api-conventions-and-misc.md) | Admin API conventions, masking, KYC API reshape, smaller decisions | Admin | Accepted, architect's default |
| [0037](0037-audit-written-in-the-money-transaction.md) | The primary audit row is written inside the same DB transaction as the change; notifications stay after commit | Cross-cutting | Accepted, architect's default |
| [0038](0038-real-identity-and-contact-verification.md) | Real Keycloak, Twilio Verify (trial) and free-tier SMTP for sign-in and contact verification; `sandbox` switch kept for tests; narrows "simulated is absolute" | Real identity | Accepted, owner-requested |
| [0039](0039-keycloak-integration-shape.md) | Keycloak behind our own screens: Admin API + password grant, setup script, legacy login migration, Keycloak emails for verify/reset, admin sign-in | Real identity | Accepted, owner-chosen |
| [0040](0040-oidc-sessions-in-cookies.md) | Keycloak tokens in httpOnly cookies, JWKS-verified per request with silent refresh; `x-customer-id` fallback removed | Real identity | Accepted, architect's default |
| [0041](0041-twilio-verify-mobile-otp.md) | Twilio Verify for onboarding mobile OTP; daily send cap and stable error codes | Real identity | Accepted, architect's default |
| [0042](0042-native-android-app-react-native-cli.md) | Bare React Native CLI app in `mobile/`, Android first, same cookie session; amends 0013 §2 "no native app" | UPI | Accepted, owner-chosen |
| [0043](0043-simulated-upi-rail-and-scope.md) | Simulated UPI rail; scope (UPI ID/mobile, PIN, QR, collect, reversals); one UPI path replaces Module 02's OTP UPI | UPI | Accepted, owner-chosen |
| [0044](0044-upi-rules-pin-limits-collect-simulation.md) | UPI handles, PIN policy, limits and cooling, expiries, magic-amount outcomes, merchants | UPI | Accepted, architect's default |
