import { test, expect } from "@playwright/test";
import { CREDIT_ADMIN, KYC_ADMIN, skipIfAdminApiMissing } from "./helpers";

/**
 * Admin sign-in resolves a seeded admin via GET /admin/me (ADR-0026) and /admin routes by
 * permission (TD module 06 §8.3). Needs the backend with the Module 06 endpoints.
 */
test.beforeAll(async ({ request }) => skipIfAdminApiMissing(request));

async function signIn(page: import("@playwright/test").Page, name: string) {
  await page.goto("/admin/login");
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Continue" }).click();
}

test("unknown admin name is refused with a clear message", async ({ page }) => {
  await signIn(page, "Playwright Admin");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("We don’t recognise that name");
  await expect(page).toHaveURL(/\/admin\/login/);
});

test("KYC reviewer lands on the dashboard and reaches the KYC queue from the menu", async ({ page }) => {
  await signIn(page, KYC_ADMIN);
  await expect(page).toHaveURL(/\/admin\/dashboard/);
  const nav = page.getByRole("navigation", { name: "Admin" });
  await expect(page.getByRole("banner")).toContainText("Compliance Officer");
  await nav.getByRole("link", { name: /KYC & Compliance/ }).click();
  await expect(page).toHaveURL(/\/admin\/kyc/);
  await expect(page.getByRole("heading", { name: "KYC & Compliance" })).toBeVisible();
});

test("credit manager has no KYC menu item and gets the no-access state on the URL", async ({ page }) => {
  await signIn(page, CREDIT_ADMIN);
  await expect(page).toHaveURL(/\/admin\/dashboard/);
  await expect(page.getByRole("navigation", { name: "Admin" }).getByRole("link", { name: /KYC & Compliance/ })).toHaveCount(0);
  await page.goto("/admin/kyc");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("You don't have access to this screen.");
});

test("product manager has no screens in this phase", async ({ page }) => {
  await signIn(page, "Rhea Kapadia");
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole("heading", { name: "Your role has no admin screens in this phase." })).toBeVisible();
});
