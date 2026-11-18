import { test, expect } from "@playwright/test";
import { cust, mockAdmin } from "./fixtures/admin";
import type { AdminApplication, LoanListResponse } from "../lib/admin-types";

const loanApp = (over: Partial<AdminApplication> = {}): AdminApplication => ({
  id: "app-loan-1", reference: "LA-2026-0001", type: "LOAN", channel: "STANDARD", productCode: "PL", productName: "Personal loan", amountPaise: 60000000, tenureMonths: 36,
  rateBps: 1049, emiPaise: 1950000, status: "UNDER_REVIEW", submittedAt: "2026-11-12T05:12:00.000Z",
  timeline: [{ status: "SUBMITTED", at: "2026-11-12T05:12:00.000Z" }, { status: "UNDER_REVIEW", at: "2026-11-12T06:00:00.000Z" }],
  customerMessage: null, loanId: null, cardId: null, approvedLimitPaise: null, customer: cust(1), employmentType: "SALARIED", monthlyIncomePaise: 12000000,
  sandboxScore: 640, ageYears: 34, existingEmiPaise: 500000, foirBps: 4200, recommendation: "DECLINE", recommendationReasons: ["Sandbox score below 680"],
  recommendedLimitPaise: null, decidedBy: null, decisionNote: null, overridden: null, disbursalAccountMasked: "XXXX 4821", ...over,
});
const cardApp = (over: Partial<AdminApplication> = {}) =>
  loanApp({ id: "app-card-1", reference: "CA-2026-0001", type: "CREDIT_CARD", productCode: "CC_SIGNATURE", productName: "Signature credit card", amountPaise: null, tenureMonths: null, rateBps: null, emiPaise: null, status: "SUBMITTED", sandboxScore: 780, foirBps: null, recommendation: "APPROVE", recommendationReasons: ["All checks passed"], recommendedLimitPaise: 20000000, disbursalAccountMasked: null, ...over });

test("loans: tabs follow permission, applications table, stat tiles", async ({ page }) => {
  await mockAdmin(page, "credit", {
    "GET /admin/applications": () => ({ items: [loanApp(), loanApp({ id: "app-2", reference: "LA-2026-0002", sandboxScore: 720, recommendation: "REFER", status: "SUBMITTED", foirBps: null })], total: 2, counts: { submitted: 1, underReview: 1, approvedToday: 0, declinedToday: 2 } }),
  });
  await page.goto("/admin/loans");
  await expect(page.getByRole("heading", { name: "Loan operations" })).toBeVisible();
  await expect(page.getByRole("tablist", { name: "Loan sections" }).getByRole("tab")).toHaveText(["Applications", "Loans", "Overdue EMIs"]);
  await expect(page.getByText("Declined today")).toBeVisible();
  const table = page.getByRole("region", { name: "Applications" });
  await expect(table.getByRole("columnheader")).toHaveText(["Application", "Applicant", "Product", "Amount", "Sandbox score", "FOIR", "Recommendation", "Status"]);
  await expect(table.getByText("₹6,00,000").first()).toBeVisible();
  await expect(table.getByText("42%")).toBeVisible();
  await expect(table.getByRole("link", { name: "LA-2026-0001" })).toHaveAttribute("href", "/admin/applications/app-loan-1");
});

test("loans: operations manager has no Applications tab", async ({ page }) => {
  await mockAdmin(page, "ops", {});
  await page.goto("/admin/loans");
  await expect(page.getByRole("tablist", { name: "Loan sections" }).getByRole("tab")).toHaveText(["Loans", "Overdue EMIs"]);
});

test("review: override warning needs a second press, decision posts note with an idempotency key", async ({ page }) => {
  let app = loanApp();
  const posts: { path: string; body: unknown; key?: string }[] = [];
  await mockAdmin(page, "credit", {
    "GET /admin/applications/:id": () => app,
    "POST /admin/applications/:id/approve": (u, route) => {
      posts.push({ path: u.pathname, body: route.request().postDataJSON(), key: route.request().headers()["idempotency-key"] });
      app = loanApp({ status: "DISBURSED", decidedBy: { id: "adm-karan-malhotra", name: "Karan Malhotra", role: "Credit Manager" }, decisionNote: "Strong repayment history", overridden: true });
      return app;
    },
  });
  await page.goto("/admin/applications/app-loan-1");
  await expect(page.getByRole("heading", { name: "LA-2026-0001 · Aarav Sharma" })).toBeVisible();
  await expect(page.getByText(/Personal loan ₹6,00,000 · 36 months · 10\.49% · submitted 12 Nov 2026, 10:42/)).toBeVisible();
  await expect(page.getByText("Auto-recommendation: Decline")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Eligibility assessment" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Applicant" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Decision" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start review" })).toHaveCount(0); // already under review
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText("Enter a credit note of 3 to 500 characters.")).toBeVisible();
  await page.getByLabel("Credit note").fill("Strong repayment history");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("This goes against the auto-recommendation. It will be recorded as an override.");
  expect(posts).toHaveLength(0);
  await page.getByRole("button", { name: "Confirm approve" }).click();
  await expect(page.getByRole("status")).toContainText("Approved. The loan was disbursed to XXXX 4821.");
  await expect(page.getByRole("status")).toContainText("Karan Malhotra");
  await expect(page.getByRole("status")).toContainText("override");
  expect(posts).toHaveLength(1);
  expect(posts[0].body).toEqual({ note: "Strong repayment history" });
  expect(posts[0].key).toMatch(/^[0-9a-f-]{36}$/);
  await expect(page.getByRole("button", { name: "Decline" })).toHaveCount(0);
});

test("review: a CUSTOMER_RESTRICTED approval shows the plain message", async ({ page }) => {
  await mockAdmin(page, "credit", {
    "GET /admin/applications/:id": () => loanApp({ recommendation: "APPROVE", recommendationReasons: ["All checks passed"] }),
    "POST /admin/applications/:id/approve": () => ({ __status: 422, body: { statusCode: 422, code: "CUSTOMER_RESTRICTED", message: "x" } }),
  });
  await page.goto("/admin/applications/app-loan-1");
  await page.getByLabel("Credit note").fill("Fine to proceed");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("restriction on their account");
});

test("review: card limit stepper starts at the recommendation and respects the range", async ({ page }) => {
  const posts: unknown[] = [];
  await mockAdmin(page, "credit", {
    "GET /admin/applications/:id": () => cardApp({ status: "UNDER_REVIEW" }),
    "POST /admin/applications/:id/approve": (_u, route) => {
      posts.push(route.request().postDataJSON());
      return cardApp({ status: "APPROVED", approvedLimitPaise: 21000000, decidedBy: { id: "x", name: "Karan Malhotra", role: "Credit Manager" } });
    },
  });
  await page.goto("/admin/applications/app-card-1");
  const limit = page.locator("output#credit-limit");
  await expect(limit).toHaveText("₹2,00,000");
  await page.getByRole("button", { name: "Increase credit limit" }).click();
  await expect(limit).toHaveText("₹2,10,000");
  await page.getByLabel("Credit note").fill("Good profile");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Approved. The card was issued.");
  expect(posts[0]).toEqual({ note: "Good profile", creditLimitPaise: 21000000 });
});

test("review: submitted application offers Start review", async ({ page }) => {
  let started = 0;
  await mockAdmin(page, "credit", {
    "GET /admin/applications/:id": () => loanApp({ status: "SUBMITTED" }),
    "POST /admin/applications/:id/start-review": () => { started++; return loanApp({ status: "UNDER_REVIEW" }); },
  });
  await page.goto("/admin/applications/app-loan-1");
  await page.getByRole("button", { name: "Start review" }).click();
  await expect(page.getByRole("button", { name: "Start review" })).toHaveCount(0);
  expect(started).toBe(1);
});

test("cards: tabs and card applications queue", async ({ page }) => {
  await mockAdmin(page, "credit", {
    "GET /admin/cards": () => ({ items: [{ id: "k1", customer: cust(1), kind: "CREDIT", product: "Signature", status: "LOCKED", panLast4: "4417", expiry: "08/30", accountNumber: "CC0001", issuedAt: "2026-10-01T00:00:00Z", blockedAt: null, blockReason: null, creditLimitPaise: 20000000, outstandingPaise: 11400000 }], total: 1, page: 1, pageSize: 25, counts: { total: 1, active: 0, locked: 1, blocked: 0, debit: 0, credit: 1 } }),
    "GET /admin/applications": (u) => ({ items: u.searchParams.get("type") === "CREDIT_CARD" ? [cardApp()] : [], total: 1, counts: { submitted: 1, underReview: 0, approvedToday: 0, declinedToday: 0 } }),
  });
  await page.goto("/admin/cards");
  await expect(page.getByRole("tablist", { name: "Card sections" }).getByRole("tab")).toHaveText(["Cards", "Applications"]);
  await expect(page.getByText("•••• 4417")).toBeVisible();
  await expect(page.getByRole("region", { name: "Cards" }).getByText("Locked")).toBeVisible();
  await page.getByRole("tab", { name: "Applications" }).click();
  await expect(page).toHaveURL(/tab=applications/);
  await expect(page.getByRole("link", { name: "CA-2026-0001" })).toBeVisible();
});

test("overdue tab: aging tiles and the instalments table", async ({ page }) => {
  const row = { id: "l1", loanNumber: "LN-0001", customer: cust(1), productCode: "PL", productName: "Personal loan", principalPaise: 100000000, outstandingPrincipalPaise: 82400000, rateBps: 1049, tenureMonths: 36, emiPaise: 3250000, status: "ACTIVE" as const, closeReason: null, disbursedOn: "2026-10-05", nextDueDate: "2026-12-05", overdue: true, daysPastDue: 40, overdueAmountPaise: 6500000 } as const;
  await mockAdmin(page, "ops", {
    "GET /admin/loans/aging": () => ({ asOf: "2026-11-12", buckets: [{ key: "1-30", label: "1–30 days", loans: 0, overduePaise: 0 }, { key: "31-60", label: "31–60 days", loans: 1, overduePaise: 6500000 }, { key: "61-90", label: "61–90 days", loans: 0, overduePaise: 0 }, { key: "90+", label: "Over 90 days", loans: 0, overduePaise: 0 }] }),
    "GET /admin/loans": () => ({ items: [row], total: 1, page: 1, pageSize: 10, counts: { total: 1, active: 1, closed: 0, overdue: 1 }, outstandingPrincipalPaise: 82400000 } satisfies LoanListResponse),
    "GET /admin/loans/:id": () => ({ ...row, applicationId: "a", applicationReference: "LA-1", processingFeePaise: 0, emiDay: 5, repaymentAccountNumber: "NX1", instalments: [], repayments: [{ id: "r1", attemptedOn: "2026-11-05", kind: "EMI", amountPaise: 3250000, status: "FAILED", failureCode: "ACCOUNT_RESTRICTED", failureText: "Account restricted" }] }),
    "GET /admin/customers/:id": () => ({ ...{ id: cust(1).id }, status: "DEBIT_FROZEN", name: "Aarav Sharma" }),
  });
  await page.goto("/admin/loans?tab=overdue");
  await expect(page.getByText("31–60 days")).toBeVisible();
  await expect(page.getByText("1 loans")).toBeVisible();
  await expect(page.getByText("Account restricted")).toBeVisible();
  await expect(page.getByRole("region", { name: "Overdue instalments" }).getByText("Debit freeze")).toBeVisible();
  await expect(page.getByRole("region", { name: "Overdue instalments" }).getByRole("columnheader")).toHaveText(["Loan", "Borrower", "Days past due", "Last failure reason", "Overdue amount", "Customer status"]);
});
