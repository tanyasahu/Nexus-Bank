import { test, expect } from "@playwright/test";
import { dashboardFull, mockAdmin } from "./fixtures/admin";

test("every tile and panel renders from the fixture with en-IN money", async ({ page }) => {
  await mockAdmin(page, "ops", { "GET /admin/dashboard": () => dashboardFull() });
  await page.goto("/admin/dashboard");
  await expect(page.getByRole("heading", { name: "Operations overview" })).toBeVisible();
  await expect(page.getByText("12 Nov 2026 · Data as of 10:30 IST · refreshes every 60 s")).toBeVisible();
  for (const label of ["Total customers", "Activated customers", "Total deposits", "Loan portfolio", "Payments today", "Payment success rate", "Pending KYC", "Pending applications", "Admin users"]) {
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
  }
  await expect(page.getByText("₹41,23,000", { exact: true })).toBeVisible(); // total deposits
  await expect(page.getByText("1 restricted")).toBeVisible();
  await expect(page.getByText("2 failed of 20")).toBeVisible();
  await expect(page.getByText("89.47%")).toBeVisible();
  await expect(page.getByText("of which term deposits ₹10,00,000")).toBeVisible();
  await expect(page.getByText("3 active loans · 1 overdue")).toBeVisible();
  await expect(page.getByText("₹12,00,000 requested")).toBeVisible();
  await expect(page.getByRole("img", { name: /Daily payment volume by method/ })).toBeVisible();
  await expect(page.getByText("IMPS success rate is below 95% over the last 7 days.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Failed payments", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "View all failed payments →" })).toHaveAttribute("href", "/admin/transactions?view=payments&status=FAILED");
  await expect(page.getByRole("link", { name: /KYC verification/ })).toHaveAttribute("href", "/admin/kyc");
  await expect(page.getByRole("heading", { name: "Income · MTD" })).toBeVisible();
  await expect(page.getByText("₹5,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Failed payments by reason" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "New customers per month" })).toBeVisible();
  // no abbreviations
  await expect(page.locator("main")).not.toContainText(/\d\s?(Cr|L)\b/);
});

test("null sections are not rendered", async ({ page }) => {
  await mockAdmin(page, "iam", {
    "GET /admin/dashboard": () =>
      dashboardFull({ customers: null, deposits: null, loans: null, payments: null, kyc: null, applications: null, workQueues: [],
        charts: { paymentVolume: null, successByMethod: null, newCustomers: null, income: null, failedByReason: null, recentFailed: null } }),
  });
  await page.goto("/admin/dashboard");
  await expect(page.getByText("Admin users", { exact: true })).toBeVisible();
  await expect(page.getByText("Total customers")).toHaveCount(0);
  await expect(page.getByText("Work queues")).toHaveCount(0);
  await expect(page.getByText("Payment volume by method")).toHaveCount(0);
});

test("all sections null shows the empty state", async ({ page }) => {
  await mockAdmin(page, "iam", {
    "GET /admin/dashboard": () =>
      dashboardFull({ customers: null, deposits: null, loans: null, payments: null, kyc: null, applications: null, admins: null, workQueues: [],
        charts: { paymentVolume: null, successByMethod: null, newCustomers: null, income: null, failedByReason: null, recentFailed: null } }),
  });
  await page.goto("/admin/dashboard");
  await expect(page.getByText("No metrics are available for your role.")).toBeVisible();
});

test("a failed fetch shows the error state with Retry", async ({ page }) => {
  let n = 0;
  await mockAdmin(page, "ops", { "GET /admin/dashboard": () => (n++ === 0 ? { __status: 500, body: { message: "boom" } } : dashboardFull()) });
  await page.goto("/admin/dashboard");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("We couldn't load this. Try again.");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("Total customers")).toBeVisible();
});
