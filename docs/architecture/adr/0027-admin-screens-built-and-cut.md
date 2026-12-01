# ADR-0027: Admin console — which screens are built, and what is cut from each design artboard

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18
- Module: Admin (Module 06)
- Implements: [ADR-0018](0018-reduced-phase1-scope.md) §1.3, [ADR-0012](0012-admin-role-based-access.md)

## Context

ADR-0018 limits Module 06 to admin screens for what customers have in Modules
01–03: customers and KYC, accounts and payments, cards/loans/deposits, roles
and permissions, the audit log and a dashboard.

The design has nine admin artboards (`docs/source-design/project/Admin*.dc.html`).
Most of them were drawn for a full bank: AML monitoring, fraud rule scoring,
Kanban cases, settlement reconciliation, CKYC/FIU filing, campaign management,
NPA analytics and so on. None of that has data behind it in this codebase
("Simulated is absolute", CLAUDE.md; SOW §7), and showing it would mean
inventing numbers.

CLAUDE.md says the UI reference is a primary source. So the rule used here is:
**keep every part of an artboard that can be driven by real data from Modules
01–03; cut the rest completely.** A cut part leaves no placeholder tab, no
disabled button and no nav item.

## Decision

1. **Screens built** (each is detailed in the technical design §8):
   Dashboard, Customers (list + profile), Accounts, Transactions, Cards,
   Loans (including application review), Deposits, KYC & Compliance,
   Audit Logs, User & Role Management.
2. **Cut list, per artboard.** "Cut" means not built, with no UI trace.

   | Artboard | Kept | Cut | Reason |
   |---|---|---|---|
   | **AdminNav** | Sidebar structure, group titles, count badges (real counts, ADR-0034) | Items: Payments (merged into Transactions), Insurance, Investments, Support Operations, Fraud Monitoring, Products & Services, Marketing & Campaigns, Reports & Analytics, System Settings. Group "Risk & Service" is renamed "Compliance"; "Growth & Admin" is renamed "Admin". | ADR-0018 §2 skips insurance, investments, catalog, marketing; nothing exists for the others (ADR-0028 for fraud). |
   | **AdminDashboard** | KPI tile row, volume-by-channel chart, success rate by channel, work queues, customer acquisition chart, failed-transactions panel | Region and Period selects, Export button, "All systems operational" pill, "Session expires in" text, "Mumbai HO" location, fraud-alerts table and its "23 open" badge, "Revenue · MTD" panel as drawn (net interest, interchange, insurance & wealth), GNPA, month-on-month deltas, SLA breach counts, the "partner banks timing out" banner, auto-reversal pending line | No regions, sessions, partner banks, fraud engine, insurance or SLA data. See ADR-0033 for what replaces them with real numbers. |
   | **AdminCustomers** | List (search, status and KYC filters, pagination), profile header, Accounts tab (accounts, cards, loans, deposits), KYC tab, Transactions tab, Activity timeline tab, Status management tab | Segment/Risk/Branch filters, Risk column, Columns menu, bulk selection bar (Assign RM, re-KYC reminder, Export selected), Export, "Onboard customer", "Add note", Risk profile tab, Maker-checker banner and approval queue (ADR-0029), "dormant / limited / under review" statuses, document image previews | No risk scoring, branches, notes, re-KYC, admin onboarding or dormancy rule exists. Sample KYC documents are metadata only (SOW §7). |
   | **AdminTransactions** | Table with search and filters, detail drawer with postings and audit history | Tabs Suspicious, Refunds, Reconciliation; "Bulk reverse"; drawer buttons Release, Open fraud case, Reverse; NPCI RRN and device rows; Export; amount "Above ₹2,00,000" preset; channel "Card" | No fraud engine, no reconciliation file or suspense account, no manual reversal in Phase 1 (ADR-0032). |
   | **AdminLoans** | Applications table, Application review (recommendation, decision with note), a repayment-monitoring view from real overdue instalments, a loan book list | Disbursement tab, Portfolio analytics tab, stage tiles "Document check / Legal & technical / Above limit · CRO", SLA column, document verification list, "Send back" button, approval-workflow chain (Maker → Credit Manager → Customer acceptance → Disbursal), GNPA/NNPA, SMA buckets by name, next-action column | Disbursal happens in the approval transaction (ADR-0021 §1), so there is no queue. No documents, SLAs, counter-offers or approval limits (ADR-0021 §3). |
   | **AdminKYC** | KYC queue, Verification & documents (review) | AML monitoring tab, Risk assessment tab, Compliance reports tab, document image viewer (Zoom, Rotate, Compare with selfie), OCR "extracted vs declared" columns, "Sanctions / PEP", "Negative news" lines, "Video KYC scheduled" and "Auto-approved today" tiles, "uploaded to CKYCR" text | No AML/fraud engine or regulatory filing (SOW §7). ADR-0007's checks are five simulated checks; the review screen shows those. |
   | **AdminFraud** | Nothing as a screen (see ADR-0028) | Whole artboard: Alerts & anomalies, High-risk customers, Case management (Kanban), Investigation | ADR-0028. |
   | **AdminProducts** | Nothing | Whole artboard: rate cards, product catalog and campaign builder | ADR-0018 §2 skips Module 04 and Module 05. |
   | **AdminRoles** | Users list (as "Admin users"), Roles list, read-only Permission matrix, Activity logs (as the Audit Logs screen, ADR-0031) | Employee details tab (Reports to, Location, Joined, MFA, Access review), Reset MFA, Departments tab, Access requests tab, temporary roles, "Edit permissions" and matrix editing, V/C/A/X bits, SoD warning and "Submit for CISO approval", roles Super Admin / Fraud Analyst / Loan Officer / Relationship Manager, IP·Device and Result columns, "tamper-evident" label | ADR-0012 fixes five roles and ADR-0026 makes their permissions code-owned. No MFA, departments or access-request workflow in Phase 1 (ADR-0004). IP and device are not captured. See ADR-0030. |

3. **Added to the design** (needed for the scope, not drawn): Cards and Deposits
   admin screens (the design nav lists them but has no artboard), an Accounts
   list/detail screen (the design maps "Accounts" to the customer artboard),
   and a Cards/Loans "Applications" queue for card applications. These follow
   the existing admin visual language and are listed as derived screens in the
   technical design §12.
4. **No dead UI.** Any control that has no backing endpoint is not rendered.
   A cut item leaves no `#anchor` link, no disabled button, no "Coming soon"
   tab. A QA check enforces this (technical design §9.6).
5. **Admin copy stays English, desktop-first.** Comfort mode and the phone
   layout are customer features (ADR-0013) and do not apply. The page must
   still not scroll horizontally at phone width; tables scroll inside their
   own container.

## Why

The design is the owner's primary source, so everything real is kept and built
to the design. Everything that would need invented data is cut, because a
convincing-looking screen over fake numbers is worse than no screen.

## Advantages

- The console demonstrates every action a customer can trigger in Modules 01–03,
  from the operator's side.
- Every number on screen is computed from the database.
- No placeholder or dead UI to maintain or explain.

## Disadvantages

- The admin console looks sparser than the design canvas.
- Owner may want a cut item back (for example a simple "Reconciliation" view).
  Each cut is independent, so it can be added later with its own ADR.

## Related

- [ADR-0018](0018-reduced-phase1-scope.md), [ADR-0010](0010-design-defines-product-scope.md), [ADR-0028](0028-no-fraud-monitoring-screen.md), [ADR-0033](0033-admin-dashboard-kpis.md), [ADR-0034](0034-admin-navigation.md)
