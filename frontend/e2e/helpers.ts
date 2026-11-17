import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

export const API_URL = process.env.API_URL ?? "http://localhost:3001";

/** Full-stack specs call this in beforeAll so they skip, not fail, when no backend is running. */
export async function skipIfBackendDown(request: APIRequestContext) {
  const res = await request
    .get(`${API_URL}/admin/kyc/queue`, { headers: { "x-admin-id": "health-check" }, failOnStatusCode: false })
    .catch(() => null);
  test.skip(!res || !res.ok(), `Backend not reachable at ${API_URL} — skipping full-stack test.`);
}

export function uniqueCustomer() {
  const stamp = Date.now() + Math.floor(Math.random() * 1000);
  return {
    firstName: "Test",
    lastName: "Customer",
    email: `playwright.${stamp}@example.com`,
    mobile: `98${String(stamp).slice(-8)}`,
    password: "Str0ng!Passw0rd",
  };
}

async function readDevCode(page: Page, testId: string): Promise<string> {
  const el = page.getByTestId(testId);
  await expect(el).not.toHaveText("", { timeout: 10_000 });
  return (await el.textContent())!.trim();
}

/** Registers through the UI and completes email + mobile verification; ends on /onboarding/status. */
export async function registerAndVerify(page: Page, customer = uniqueCustomer()) {
  await page.goto("/register");
  await page.getByLabel("First name").fill(customer.firstName);
  await page.getByLabel("Last name").fill(customer.lastName);
  await page.getByLabel("Email address").fill(customer.email);
  await page.getByLabel("Mobile number").fill(customer.mobile);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Create password").fill(customer.password);
  await page.getByLabel(/I agree to the Terms/).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/onboarding\/status/);

  await page.getByRole("link", { name: "Verify now" }).first().click();
  await expect(page).toHaveURL(/\/onboarding\/verify-email/);
  await page.getByLabel("Verification code").fill(await readDevCode(page, "dev-email-token"));
  await page.getByRole("button", { name: "Verify email" }).click();
  await expect(page).toHaveURL(/\/onboarding\/status/);

  await page.getByRole("link", { name: "Verify now" }).click();
  await expect(page).toHaveURL(/\/onboarding\/verify-mobile/);
  await page.getByLabel("One-time password").fill(await readDevCode(page, "dev-mobile-otp"));
  await page.getByRole("button", { name: "Verify mobile number" }).click();
  await expect(page).toHaveURL(/\/onboarding\/status/);

  return customer;
}
