import { test, expect, type Page } from "@playwright/test";

/**
 * Full-stack regression test for Module 01 (ADR-0008): drives the real
 * customer journey through the UI against a live backend + database —
 * register -> verify email -> verify mobile -> KYC (3 steps) -> submit
 * -> admin approve -> activated. This is the automated version of the
 * manual curl/browser smoke test from this module's build session,
 * which caught six real backend/frontend contract bugs that type-
 * checking and unit tests alone missed (see
 * docs/architecture/adr/0008-testing-strategy.md).
 *
 * Requires a live backend (see backend/README or technical-design.md)
 * reachable at process.env.API_URL (default http://localhost:3001) with
 * a real database migrated. Skips entirely if the backend isn't
 * reachable, rather than failing — this suite is not meant to run
 * against the UI-only CI lane described in ADR-0008.
 */

const API_URL = process.env.API_URL ?? "http://localhost:3001";

test.beforeAll(async ({ request }) => {
  const res = await request
    .get(`${API_URL}/admin/kyc/queue`, { headers: { "x-admin-id": "health-check" }, failOnStatusCode: false })
    .catch(() => null);
  test.skip(!res || !res.ok(), `Backend not reachable at ${API_URL} — skipping full-stack flow test.`);
});

function uniqueCustomer() {
  const stamp = Date.now();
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
  const text = await el.textContent();
  if (!text) throw new Error(`No dev code found for ${testId}`);
  return text.trim();
}

test("register -> verify email -> verify mobile -> KYC -> admin approve -> activated", async ({ page, request }) => {
  const customer = uniqueCustomer();

  // --- Registration ---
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
  await expect(page.getByText("Not activated")).toBeVisible();

  // --- Email verification ---
  await page.getByRole("link", { name: "Verify now" }).first().click();
  await expect(page).toHaveURL(/\/onboarding\/verify-email/);
  const emailToken = await readDevCode(page, "dev-email-token");
  await page.getByLabel("Verification code").fill(emailToken);
  await page.getByRole("button", { name: "Verify email" }).click();
  await expect(page).toHaveURL(/\/onboarding\/status/);

  // --- Mobile verification ---
  await page.getByRole("link", { name: "Verify now" }).click();
  await expect(page).toHaveURL(/\/onboarding\/verify-mobile/);
  const otp = await readDevCode(page, "dev-mobile-otp");
  await page.getByLabel("One-time password").fill(otp);
  await page.getByRole("button", { name: "Verify mobile number" }).click();
  await expect(page).toHaveURL(/\/onboarding\/status/);

  // Both verifications done; KYC not started yet.
  await expect(page.locator("text=Verified").first()).toBeVisible();

  // --- KYC: steps 1-3, then submit on step 5 ---
  await page.goto("/onboarding/kyc/1");
  await page.getByLabel("Name as per PAN").fill("Test Customer");
  await page.getByLabel("Name as per Aadhaar").fill("Test Customer");
  await page.getByLabel("Date of birth").fill("1990-01-01");
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page).toHaveURL(/\/onboarding\/kyc\/2/);
  await page.getByLabel("Address line 1").fill("1 Playwright Lane");
  await page.getByLabel("City").fill("Bengaluru");
  await page.getByLabel("PIN code").fill("560001");
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page).toHaveURL(/\/onboarding\/kyc\/3/);
  await page.getByLabel("PAN number").fill("ABCPE1234F");
  await page.getByLabel("Aadhaar number").fill("123456789012");
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page).toHaveURL(/\/onboarding\/kyc\/4/);
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page).toHaveURL(/\/onboarding\/kyc\/5/);
  await page.getByRole("button", { name: "Submit for review" }).click();

  await expect(page).toHaveURL(/\/onboarding\/kyc\/6/);
  await expect(page.getByText("Submission received")).toBeVisible();

  // --- Admin approves (via API — no admin UI dependency in this spec,
  // keeping the customer-journey and admin-journey assertions separable) ---
  const queueRes = await request.get(`${API_URL}/admin/kyc/queue`, {
    headers: { "x-admin-id": "Playwright Admin" },
  });
  const queue = await queueRes.json();
  const submission = queue.find((item: { customer: { email: string } }) => item.customer.email === customer.email);
  expect(submission, "submitted KYC should appear in the admin queue").toBeTruthy();

  const approveRes = await request.post(`${API_URL}/admin/kyc/${submission.id}/approve`, {
    headers: { "x-admin-id": "Playwright Admin" },
    data: { note: "Automated test approval" },
  });
  expect(approveRes.ok()).toBe(true);

  // --- Back in the UI: status should now show Activated ---
  await page.goto("/onboarding/status");
  await expect(page.getByText("Active", { exact: true })).toBeVisible();
});
