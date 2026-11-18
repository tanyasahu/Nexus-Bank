import { test, expect } from "@playwright/test";
import { dashboardFull, emptyPage, mockAdmin, navLabels, status } from "./fixtures/admin";

/** UI-only: the admin API is mocked (TD module 06 §9.5). */

test("operations manager sees only the permitted items, grouped, with no cut items", async ({ page }) => {
  await mockAdmin(page, "ops", { "GET /admin/dashboard": () => dashboardFull() });
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/dashboard/);
  const nav = page.getByRole("navigation", { name: "Admin" });
  expect((await navLabels(page)).map((t) => t.replace(/\d+$/, "").trim())).toEqual([
    "Dashboard", "Customers", "Accounts", "Transactions", "Cards", "Loans", "Deposits", "Audit Logs",
  ]);
  await expect(nav.getByText("Operations", { exact: true })).toBeVisible();
  await expect(nav.getByText("Admin", { exact: true })).toBeVisible();
  await expect(nav.getByText("Compliance", { exact: true })).toHaveCount(0);
  for (const cut of ["Fraud", "Insurance", "Marketing", "Reports", "Settings", "Payments", "Investments", "Support"]) {
    await expect(nav.getByText(cut)).toHaveCount(0);
  }
});

test("compliance officer sees the KYC item with a real badge; badges show only above zero", async ({ page }) => {
  await mockAdmin(page, "compliance", { "GET /admin/dashboard": () => dashboardFull() });
  await page.goto("/admin/dashboard");
  const kyc = page.getByRole("navigation", { name: "Admin" }).getByRole("link", { name: /KYC & Compliance/ });
  await expect(kyc).toContainText("4");
  await expect(page.getByRole("navigation", { name: "Admin" }).getByRole("link", { name: /User & Role/ })).toHaveCount(0);
});

test("credit manager: Loans badge from nav-counts, Cards badge hidden at zero", async ({ page }) => {
  await mockAdmin(page, "credit", { "GET /admin/dashboard": () => dashboardFull() });
  await page.goto("/admin/dashboard");
  const nav = page.getByRole("navigation", { name: "Admin" });
  await expect(nav.getByRole("link", { name: /^Loans/ })).toContainText("2");
  await expect(nav.getByRole("link", { name: /^Cards/ })).not.toContainText("0");
  await expect(nav.getByRole("link", { name: /^Cards/ })).toHaveText("Cards");
});

test("a role with no screens gets the no-screens page", async ({ page }) => {
  await mockAdmin(page, "product");
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Your role has no admin screens in this phase." })).toBeVisible();
  await expect(page.getByText("Rhea Kapadia (Product Manager)")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Admin" }).getByRole("link")).toHaveCount(0);
});

test("direct URL to a screen the role lacks shows the no-access state, not a blank page", async ({ page }) => {
  await mockAdmin(page, "credit");
  await page.goto("/admin/users");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("You don't have access to this screen.");
});

test("a 403 from the API shows the no-access state even when the menu allowed the screen", async ({ page }) => {
  await mockAdmin(page, "ops", { "GET /admin/accounts": () => status(403, { statusCode: 403, message: "PERMISSION_DENIED" }) });
  await page.goto("/admin/accounts");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("You don't have access to this screen.");
});

test("ADMIN_UNKNOWN on a call returns the admin to sign-in", async ({ page }) => {
  await mockAdmin(page, "ops", { "GET /admin/accounts": () => status(403, { statusCode: 403, message: "ADMIN_UNKNOWN", code: "ADMIN_UNKNOWN" }) });
  await page.goto("/admin/accounts");
  await expect(page).toHaveURL(/\/admin\/login/);
});

test("header shows name and role, and the search opens the customer list with q", async ({ page }) => {
  await mockAdmin(page, "ops", {
    "GET /admin/dashboard": () => dashboardFull(),
    "GET /admin/customers": () => ({ ...emptyPage(), counts: { total: 0, active: 0, debitFrozen: 0, totalFrozen: 0, closed: 0 } }),
  });
  await page.goto("/admin/dashboard");
  const header = page.getByRole("banner");
  await expect(header).toContainText("Priya Menon");
  await expect(header).toContainText("Operations Manager");
  await expect(header.getByRole("button", { name: "Sign out" })).toBeVisible();
  await header.getByLabel("Search customers").fill("aarav");
  await header.getByLabel("Search customers").press("Enter");
  await expect(page).toHaveURL(/\/admin\/customers\?q=aarav/);
  await expect(page.getByLabel("Search customers").last()).toHaveValue("aarav");
});

test("search box is absent without customers.view", async ({ page }) => {
  await mockAdmin(page, "iam", { "GET /admin/dashboard": () => dashboardFull({ customers: null }) });
  await page.goto("/admin/dashboard");
  await expect(page.getByRole("banner").getByLabel("Search customers")).toHaveCount(0);
});

for (const width of [1440, 1024, 390]) {
  test(`no horizontal page scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockAdmin(page, "ops", { "GET /admin/dashboard": () => dashboardFull() });
    await page.goto("/admin/dashboard");
    await expect(page.getByRole("heading", { name: "Operations overview" })).toBeVisible();
    await expect(page.getByText("Failed payments by reason")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
