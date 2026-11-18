import { test, expect } from "@playwright/test";
import { API_URL, KYC_ADMIN, registerAndVerify, skipIfAdminApiMissing, findKycSubmission } from "./helpers";

/**
 * Full-stack regression test for Module 01 (ADR-0008): register -> verify
 * email -> verify mobile -> KYC -> submit through the real UI against a
 * live backend, admin approve via API, then confirm "Active" in the UI.
 * Requires a running backend + migrated database; skips otherwise.
 */

test.beforeAll(async ({ request }) => skipIfAdminApiMissing(request));

test("register -> verify email -> verify mobile -> KYC -> admin approve -> activated", async ({ page, request }) => {
  const customer = await registerAndVerify(page);
  await expect(page.getByText("Not activated")).toBeVisible();

  await page.goto("/onboarding/kyc/1");
  await page.getByLabel("Name as per PAN").fill("Test Customer");
  await page.getByLabel("Name as per Aadhaar").fill("Test Customer");
  await page.getByLabel("Date of birth").fill("1990-01-01");
  await page.getByLabel("PAN number").fill("ABCPE1234F");
  await page.getByLabel("Father's or spouse's name").fill("Parent Name");
  await page.getByRole("button", { name: "Save and continue" }).click();

  await expect(page).toHaveURL(/\/onboarding\/kyc\/2/);
  await page.getByLabel("Address line 1").fill("1 Playwright Lane");
  await page.getByLabel("City").fill("Bengaluru");
  await page.getByLabel("PIN code").fill("560001");
  await page.getByRole("button", { name: "Save and continue" }).click();

  await expect(page).toHaveURL(/\/onboarding\/kyc\/3/);
  await page.getByLabel("Aadhaar number").fill("123456789012");
  await page.getByRole("button", { name: "Save and continue" }).click();

  await expect(page).toHaveURL(/\/onboarding\/kyc\/4/);
  await page.getByRole("button", { name: "Review application" }).click();

  await expect(page).toHaveURL(/\/onboarding\/kyc\/5/);
  await page.getByLabel(/I declare that the information provided is true/).check();
  await page.getByRole("button", { name: /Submit and e-sign/ }).click();

  await expect(page).toHaveURL(/\/onboarding\/kyc\/6/);
  await expect(page.getByText("Submission received")).toBeVisible();

  // Admin approves via API, keeping this spec independent of the admin UI.
  const submissionId = await findKycSubmission(request, customer.email);

  const approveRes = await request.post(`${API_URL}/admin/kyc/${submissionId}/approve`, {
    headers: { "x-admin-id": KYC_ADMIN },
    data: { note: "Automated test approval" },
  });
  expect(approveRes.ok()).toBe(true);

  await page.goto("/onboarding/status");
  await expect(page.getByText("Active", { exact: true })).toBeVisible();
});
