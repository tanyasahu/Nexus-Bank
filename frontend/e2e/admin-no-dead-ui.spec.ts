import { test, expect, type Page } from "@playwright/test";
import { cust, customerDetail, customerItem, dashboardFull, mockAdmin, payment, type Handler } from "./fixtures/admin";

/**
 * TD module 06 §9.6: on every admin route there are no `#` links, no disabled
 * controls without an explanation, no cut-feature wording, and internal links resolve.
 */

const C = cust(1);
const page1 = <R,>(items: R[], extra: object = {}) => ({ items, total: items.length, page: 1, pageSize: 25, ...extra });
const account = { id: "a1", accountNumber: "NX000000001", customer: C, type: "SAVINGS", status: "ACTIVE", isPrimary: true, balancePaise: 30211800, availablePaise: 30211800, holdPaise: 0, overdraftLimitPaise: 0, openedAt: "2026-10-01T00:00:00Z" };
const loan = { id: "l1", loanNumber: "LN-0001", customer: C, productCode: "PL", productName: "Personal loan", principalPaise: 100000000, outstandingPrincipalPaise: 82400000, rateBps: 1049, tenureMonths: 36, emiPaise: 3250000, status: "ACTIVE", closeReason: null, disbursedOn: "2026-10-05", nextDueDate: "2026-12-05", overdue: false, daysPastDue: 0, overdueAmountPaise: 0 };
const card = { id: "k1", customer: C, kind: "CREDIT", product: "Signature", status: "ACTIVE", panLast4: "4417", expiry: "08/30", accountNumber: "CC0001", issuedAt: "2026-10-01T00:00:00Z", blockedAt: null, blockReason: null, creditLimitPaise: 20000000, outstandingPaise: 0 };
const deposit = { id: "d1", depositNumber: "FD-0001", customer: C, product: "REGULAR_FD", payout: "CUMULATIVE", principalPaise: 5000000, paidInPaise: 5000000, rateBps: 700, openedOn: "2026-10-01", maturityDate: "2027-10-01", projectedMaturityPaise: 5350000, status: "ACTIVE", linkedAccountNumber: "NX000000001" };
const app = { id: "app1", reference: "LA-1", type: "LOAN", channel: "STANDARD", productCode: "PL", productName: "Personal loan", amountPaise: 60000000, tenureMonths: 36, rateBps: 1049, emiPaise: 1950000, status: "SUBMITTED", submittedAt: "2026-11-12T05:12:00Z", timeline: [{ status: "SUBMITTED", at: "2026-11-12T05:12:00Z" }], customerMessage: null, loanId: null, cardId: null, approvedLimitPaise: null, customer: C, employmentType: "SALARIED", monthlyIncomePaise: 12000000, sandboxScore: 760, ageYears: 30, existingEmiPaise: 0, foirBps: 3000, recommendation: "APPROVE", recommendationReasons: ["All checks passed"], recommendedLimitPaise: null, decidedBy: null, decisionNote: null, overridden: null, disbursalAccountMasked: "XXXX 4821" };
const kycItem = { submissionId: "s1", customer: { id: C.id, name: C.name, customerNumber: C.customerNumber, email: "a@example.com" }, status: "PENDING_REVIEW", submittedAt: "2026-11-10T05:00:00Z", ageHours: 10, autoChecks: { passed: 5, total: 5 }, reasonInQueue: "Routine manual review", reviewedBy: null };
const kycDetail = { submissionId: "s1", status: "PENDING_REVIEW", submittedAt: "2026-11-10T05:00:00Z", customer: { id: C.id, name: C.name, customerNumber: C.customerNumber, email: "a@example.com", mobile: "9876544187", kycStatus: "PENDING_REVIEW", activated: false }, personalInfo: {}, address: {}, documents: {}, nominee: null, checks: [], autoChecks: { passed: 5, total: 5, faceMatchPercent: 95, riskFlags: [] }, reviewerNote: null, reviewedBy: null, reviewedAt: null, previousSubmissions: [] };

const routes: Record<string, Handler> = {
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

const BANNED = ["Fraud", "AML", "Campaign", "Insurance", "Investments", "Reconciliation", "Refund", "Reverse", "Maker", "CISO", "CIBIL", "Coming soon"];

type Visit = { path: string; as: "ops" | "credit" | "compliance" | "iam"; allowExport?: boolean };
const VISITS: Visit[] = [
  { path: "/admin/dashboard", as: "ops" },
  { path: "/admin/customers", as: "ops" },
  { path: `/admin/customers/${C.id}`, as: "ops" },
  { path: `/admin/customers/${C.id}?tab=kyc`, as: "compliance" },
  { path: `/admin/customers/${C.id}?tab=transactions`, as: "ops" },
  { path: `/admin/customers/${C.id}?tab=status`, as: "ops" },
  { path: "/admin/accounts", as: "ops" },
  { path: "/admin/accounts/a1", as: "ops" },
  { path: "/admin/transactions?view=payments", as: "ops" },
  { path: "/admin/transactions?view=ledger", as: "ops" },
  { path: "/admin/cards", as: "credit" },
  { path: "/admin/cards?tab=applications", as: "credit" },
  { path: "/admin/cards/k1", as: "credit" },
  { path: "/admin/loans?tab=applications", as: "credit" },
  { path: "/admin/loans?tab=loans", as: "credit" },
  { path: "/admin/loans?tab=overdue", as: "credit" },
  { path: "/admin/loans/l1", as: "credit" },
  { path: "/admin/applications/app1", as: "credit" },
  { path: "/admin/deposits", as: "ops" },
  { path: "/admin/deposits/d1", as: "ops" },
  { path: "/admin/kyc", as: "compliance" },
  { path: "/admin/kyc/s1", as: "compliance" },
  { path: "/admin/audit-log", as: "compliance", allowExport: true },
  { path: "/admin/users", as: "iam" },
  { path: "/admin/users?tab=roles", as: "iam" },
  { path: "/admin/users?tab=matrix", as: "iam" },
];

async function waitSettled(page: Page) {
  await expect(page.getByRole("heading").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
}

for (const v of VISITS) {
  test(`no dead UI on ${v.path} as ${v.as}`, async ({ page }) => {
    await mockAdmin(page, v.as, routes);
    await page.goto(v.path);
    await waitSettled(page);

    // no placeholder links
    expect(await page.locator('a[href="#"], a[href^="#"], a:not([href])').count()).toBe(0);

    // banned wording (Export only on the audit screen with audit.export)
    const text = await page.locator("body").innerText();
    for (const w of BANNED) expect(text, `"${w}" found on ${v.path}`).not.toContain(w);
    if (!v.allowExport) expect(text).not.toContain("Export");

    // every disabled control is either pagination/stepper chrome or sits next to explanatory text
    const unexplained = await page.evaluate(() => {
      const out: string[] = [];
      document.querySelectorAll<HTMLElement>("button:disabled, input:disabled, select:disabled").forEach((el) => {
        const label = el.getAttribute("aria-label") ?? "";
        if (/^(Previous|Next) page$|credit limit$/.test(label)) return;
        const scope = el.closest("label, fieldset, div") as HTMLElement | null;
        const txt = (scope?.innerText ?? "").trim();
        if (txt.length < 12) out.push(label || el.tagName);
      });
      return out;
    });
    expect(unexplained).toEqual([]);

    // internal links resolve (no 404 on click-through) for the first link of each distinct route shape
    const hrefs = await page.locator("main a[href^='/']").evaluateAll((els) => els.map((e) => (e as HTMLAnchorElement).getAttribute("href")!));
    const seen = new Set<string>();
    for (const h of hrefs) {
      const shape = h.split("?")[0].replace(/[0-9a-f-]{8,}/g, ":id");
      if (seen.has(shape)) continue;
      seen.add(shape);
      const res = await page.request.get(h);
      expect(res.status(), `${h} should not 404`).toBeLessThan(400);
    }
  });
}
