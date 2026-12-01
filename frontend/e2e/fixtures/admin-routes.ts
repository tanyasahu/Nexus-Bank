import { cust, customerDetail, customerItem, dashboardFull, payment, type Handler } from "./admin";

/** Shared mock data for the admin route table (used by the no-dead-UI spec and screenshot capture). */
export const C = cust(1);
const page1 = <R,>(items: R[], extra: object = {}) => ({ items, total: items.length, page: 1, pageSize: 25, ...extra });
const account = { id: "a1", accountNumber: "NX000000001", customer: C, type: "SAVINGS", status: "ACTIVE", isPrimary: true, balancePaise: 30211800, availablePaise: 30211800, holdPaise: 0, overdraftLimitPaise: 0, openedAt: "2026-10-01T00:00:00Z" };
const loan = { id: "l1", loanNumber: "LN-0001", customer: C, productCode: "PL", productName: "Personal loan", principalPaise: 100000000, outstandingPrincipalPaise: 82400000, rateBps: 1049, tenureMonths: 36, emiPaise: 3250000, status: "ACTIVE", closeReason: null, disbursedOn: "2026-10-05", nextDueDate: "2026-12-05", overdue: false, daysPastDue: 0, overdueAmountPaise: 0 };
const card = { id: "k1", customer: C, kind: "CREDIT", product: "Signature", status: "ACTIVE", panLast4: "4417", expiry: "08/30", accountNumber: "CC0001", issuedAt: "2026-10-01T00:00:00Z", blockedAt: null, blockReason: null, creditLimitPaise: 20000000, outstandingPaise: 0 };
const deposit = { id: "d1", depositNumber: "FD-0001", customer: C, product: "REGULAR_FD", payout: "CUMULATIVE", principalPaise: 5000000, paidInPaise: 5000000, rateBps: 700, openedOn: "2026-10-01", maturityDate: "2027-10-01", projectedMaturityPaise: 5350000, status: "ACTIVE", linkedAccountNumber: "NX000000001" };
const app = { id: "app1", reference: "LA-1", type: "LOAN", channel: "STANDARD", productCode: "PL", productName: "Personal loan", amountPaise: 60000000, tenureMonths: 36, rateBps: 1049, emiPaise: 1950000, status: "SUBMITTED", submittedAt: "2026-11-12T05:12:00Z", timeline: [{ status: "SUBMITTED", at: "2026-11-12T05:12:00Z" }], customerMessage: null, loanId: null, cardId: null, approvedLimitPaise: null, customer: C, employmentType: "SALARIED", monthlyIncomePaise: 12000000, sandboxScore: 760, ageYears: 30, existingEmiPaise: 0, foirBps: 3000, recommendation: "APPROVE", recommendationReasons: ["All checks passed"], recommendedLimitPaise: null, decidedBy: null, decisionNote: null, overridden: null, disbursalAccountMasked: "XXXX 4821" };
const kycItem = { submissionId: "s1", customer: { id: C.id, name: C.name, customerNumber: C.customerNumber, email: "a@example.com" }, status: "PENDING_REVIEW", submittedAt: "2026-11-10T05:00:00Z", ageHours: 10, autoChecks: { passed: 5, total: 5 }, reasonInQueue: "Routine manual review", reviewedBy: null };
const kycDetail = { submissionId: "s1", status: "PENDING_REVIEW", submittedAt: "2026-11-10T05:00:00Z", customer: { id: C.id, name: C.name, customerNumber: C.customerNumber, email: "a@example.com", mobile: "9876544187", kycStatus: "PENDING_REVIEW", activated: false }, personalInfo: {}, address: {}, documents: {}, nominee: null, checks: [], autoChecks: { passed: 5, total: 5, faceMatchPercent: 95, riskFlags: [] }, reviewerNote: null, reviewedBy: null, reviewedAt: null, previousSubmissions: [] };

export const routes: Record<string, Handler> = {
  "GET /admin/dashboard": () => dashboardFull(),
  "GET /admin/customers": () => page1([customerItem(1)], { counts: { total: 1, active: 1, debitFrozen: 0, totalFrozen: 0, closed: 0 } }),
  [`GET /admin/customers/${C.id}`]: () => customerDetail(),
  [`GET /admin/customers/${C.id}/holdings`]: () => ({ accounts: [account], cards: [card], loans: [loan], deposits: [deposit] }),
  [`GET /admin/customers/${C.id}/kyc`]: () => ({ kycStatus: "APPROVED", submissions: [] }),
  "GET /admin/accounts": () => page1([account], { counts: { total: 1, active: 1, closed: 0, totalBalancePaise: 30211800 } }),
  "GET /admin/accounts/:id": () => ({ ...account, ifsc: "NEXU0000001", branch: "Mumbai HO", interestRateBps: 350, customerStatus: "ACTIVE" }),
  "GET /admin/accounts/:id/postings": () => page1([]),
  "GET /admin/payments": () => page1([payment(1)], { counts: { all: 1, awaitingOtp: 0, processing: 0, success: 1, failed: 0 } }),
  "GET /admin/ledger": () => page1([]),
  "GET /admin/cards": () => page1([card], { counts: { total: 1, active: 1, locked: 0, blocked: 0, debit: 0, credit: 1 } }),
  "GET /admin/cards/:id": () => ({ ...card, holderName: "Aarav Sharma", controls: { onlineEnabled: true, internationalEnabled: false, contactlessEnabled: true, atmLimitPaise: 1, posLimitPaise: 1, onlineLimitPaise: 1, contactlessLimitPaise: 1 }, pinSet: true, replacesCardId: null, applicationReference: null, recentTransactions: [], statements: [] }),
  "GET /admin/applications": () => ({ items: [app], total: 1, counts: { submitted: 1, underReview: 0, approvedToday: 0, declinedToday: 0 } }),
  "GET /admin/applications/:id": () => app,
  "GET /admin/loans/aging": () => ({ asOf: "2026-11-12", buckets: [] }),
  "GET /admin/loans": () => page1([loan], { counts: { total: 1, active: 1, closed: 0, overdue: 0 }, outstandingPrincipalPaise: 82400000 }),
  "GET /admin/loans/:id": () => ({ ...loan, applicationId: "a", applicationReference: "LA-1", processingFeePaise: 0, emiDay: 5, repaymentAccountNumber: "NX1", instalments: [], repayments: [] }),
  "GET /admin/deposits": () => page1([deposit], { counts: { total: 1, active: 1, matured: 0, closedPremature: 0, activePrincipalPaise: 5000000 } }),
  "GET /admin/deposits/:id": () => ({ ...deposit, tenureMonths: 12, tenureExtraDays: 0, instalmentPaise: null, accruedInterestPaise: 100, interestCreditedPaise: 0, interestPaidOutPaise: 0, closedOn: null, closingPayoutPaise: null, instalments: [] }),
  "GET /admin/kyc/queue": () => page1([kycItem], { counts: { pendingReview: 1, additionalInfo: 0, approvedToday: 0, rejectedToday: 0 } }),
  "GET /admin/kyc/:id": () => kycDetail,
  "GET /admin/audit-log": () => page1([]),
  "GET /admin/audit-log/actions": () => ({ actions: [] }),
  "GET /admin/roles": () => ({ roles: [], permissions: [] }),
  "GET /admin/users": () => page1([], { counts: { total: 0, active: 0, suspended: 0 } }),
};

