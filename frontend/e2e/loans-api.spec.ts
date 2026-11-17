import { test, expect, type Browser, type Page } from "@playwright/test";
import { skipIfBackendDown } from "./helpers";
import { adminApprove, advanceDays, enterOtp, getJson, m03Customer, openDepositViaApi, primaryAccount } from "./products-helpers";

/**
 * Module 03 loans, full stack (TD §13 loans-api). Needs a running backend +
 * DB. Tests tagged @clock advance the shared sandbox clock; run them with
 * --workers=1 so a clock jump can't expire another test's OTP.
 */

test.beforeAll(async ({ request }) => skipIfBackendDown(request));
test.describe.configure({ timeout: 240_000 });

/** Personal loan application through the UI wizard; returns the application id. */
async function applyPersonalLoan(page: Page, rupees: string, months: string) {
  await page.goto("/loans/apply?product=PL");
  await page.getByLabel("Loan amount (₹)").fill(rupees);
  await page.getByLabel("Tenure (months)").fill(months);
  await expect(page.getByTestId("live-emi")).not.toHaveText("—");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("What is the loan for?").fill("Playwright home renovation");
  await page.getByLabel("Salaried").check();
  await page.getByLabel("Monthly income (₹)").fill("150000");
  await page.getByLabel("I agree this is a sandbox application").check();
  await page.getByRole("button", { name: "Review" }).click();
  await expect(page.getByRole("heading", { name: "Check your application" })).toBeVisible();
  await page.getByRole("button", { name: "Submit application" }).click();
  await expect(page.getByTestId("application-reference")).toHaveText(/^NXL-PL-\d{4}-\d{5}$/);
  const apps = await getJson(page, "/applications");
  const app = apps.find((a: { type: string; status: string }) => a.type === "LOAN" && a.status === "SUBMITTED");
  expect(app).toBeTruthy();
  return app.id as string;
}

test("personal loan @clock: apply → approve → credited minus fee → schedule → EMI paid next month → foreclose → closed", async ({ page, request }) => {
  await m03Customer(page, "Loan");
  const before = (await primaryAccount(page)).balancePaise;
  const appId = await applyPersonalLoan(page, "100000", "12");

  await adminApprove(request, appId);
  const app = await getJson(page, `/applications/${appId}`);
  expect(app.status).toBe("DISBURSED");
  expect(app.timeline.map((t: { status: string }) => t.status)).toEqual(["SUBMITTED", "UNDER_REVIEW", "APPROVED", "DISBURSED"]);

  // Principal ₹1,00,000 minus the 1% processing fee (ADR-0023 §1, §4).
  expect((await primaryAccount(page)).balancePaise).toBe(before + 1_00_000_00 - 1_000_00);

  await page.goto(`/loans/applications/${appId}`);
  for (const step of ["Submitted", "Under review", "Approved", "Disbursed"]) {
    await expect(page.getByTestId("application-timeline")).toContainText(step);
  }

  const loanId = app.loanId as string;
  await page.goto(`/loans/${loanId}`);
  await expect(page.getByTestId("loan-status")).toHaveText("Active");
  await expect(page.getByTestId("loan-schedule").locator("tbody tr")).toHaveCount(12);

  // One month on, the first EMI is collected automatically.
  await advanceDays(request, 31);
  await page.goto(`/loans/${loanId}/payments`);
  await expect(page.getByTestId("loan-payments")).toBeVisible();
  await expect(page.getByTestId("repayment-status").first()).toHaveText("Paid");

  // Foreclose with OTP.
  await page.goto(`/loans/${loanId}/foreclose`);
  const total = (await page.getByTestId("foreclose-total").textContent())!.trim();
  await page.getByRole("button", { name: /and close loan$/ }).click();
  await enterOtp(page, "Confirm and close loan");
  await expect(page.getByTestId("foreclose-done")).toContainText("Your loan is closed");
  await expect(page.getByTestId("foreclose-done")).toContainText(total);
  const loan = await getJson(page, `/loans/${loanId}`);
  expect(loan.status).toBe("CLOSED");
  expect(loan.closeReason).toBe("FORECLOSED");
});

/** A fresh customer in a new context until one has a sandbox score ≥ 700 (pre-approved band, ADR-0023 §3). */
async function highScoreCustomer(browser: Browser) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await m03Customer(page, "PreApp");
    const { score } = await getJson(page, "/products/sandbox-score");
    if (score >= 700) return { ctx, page };
    await ctx.close();
  }
  throw new Error("No customer with a sandbox score ≥ 700 after 8 tries");
}

test("pre-approved loan: Get it now → OTP → money in the account; timeline is Approved → Disbursed", async ({ browser }) => {
  const { ctx, page } = await highScoreCustomer(browser);
  try {
    const before = (await primaryAccount(page)).balancePaise;
    await page.goto("/loans");
    await expect(page.getByTestId("preapproved-banner")).toBeVisible();
    await page.getByRole("link", { name: "Get it now" }).click();
    await page.getByLabel("Amount (₹)").fill("50000");
    await page.getByLabel("Tenure (months)").fill("12");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Get ₹50,000 now" }).click();
    await enterOtp(page, "Confirm and get the money");
    await expect(page.getByTestId("preapproved-done")).toContainText("Money is in your account");
    // ₹50,000 minus the 1% fee.
    expect((await primaryAccount(page)).balancePaise).toBe(before + 50_000_00 - 500_00);

    const [app] = await getJson(page, "/applications");
    expect(app.channel).toBe("PRE_APPROVED");
    expect(app.timeline.map((t: { status: string }) => t.status)).toEqual(["APPROVED", "DISBURSED"]);
    await page.goto(`/loans/applications/${app.id}`);
    const timeline = page.getByTestId("application-timeline");
    await expect(timeline.locator("li")).toHaveCount(2);
    await expect(timeline).toContainText("Approved");
    await expect(timeline).toContainText("Disbursed");
    await expect(timeline).not.toContainText("Submitted");
  } finally {
    await ctx.close();
  }
});

test("EMI failure @clock: on a drained account the EMI shows 'Didn't go — not taken' and the loan is overdue", async ({ page, request }) => {
  await m03Customer(page, "Drain");
  const appId = await applyPersonalLoan(page, "100000", "12");
  await adminApprove(request, appId);
  const { loanId } = await getJson(page, `/applications/${appId}`);

  // Move almost everything into an FD so the EMI can't be taken.
  const acct = await primaryAccount(page);
  const keep = 1_000_00;
  const amount = Math.floor((acct.availablePaise - keep) / 100) * 100;
  await openDepositViaApi(page, { product: "REGULAR_FD", payout: "CUMULATIVE", amountPaise: amount, tenureMonths: 24, tenureDays: 0, fundingAccountId: acct.id });

  await advanceDays(request, 31);
  await page.goto(`/loans/${loanId}/payments`);
  await expect(page.getByTestId("repayment-status").first()).toHaveText("Didn’t go — not taken");
  const loan = await getJson(page, `/loans/${loanId}`);
  expect(loan.overdue).toBe(true);
  await page.goto(`/loans/${loanId}`);
  await expect(page.getByText("Overdue").first()).toBeVisible();
});
