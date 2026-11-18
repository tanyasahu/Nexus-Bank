import { test, expect } from "@playwright/test";
import { CREDIT_ADMIN, KYC_ADMIN, skipIfBackendDown } from "./helpers";

/** Admin sign-in resolves a seeded admin via GET /admin/me (ADR-0026). Needs the backend. */
test.beforeAll(async ({ request }) => skipIfBackendDown(request));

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

test("KYC reviewer lands on the KYC queue", async ({ page }) => {
  await signIn(page, KYC_ADMIN);
  await expect(page).toHaveURL(/\/admin\/kyc/);
});

test("admin without KYC permission sees a no-access state, not a 403 page", async ({ page }) => {
  await signIn(page, CREDIT_ADMIN);
  await expect(page.getByRole("main").getByRole("status")).toContainText("Credit Manager");
  await expect(page).toHaveURL(/\/admin\/login/);
});
