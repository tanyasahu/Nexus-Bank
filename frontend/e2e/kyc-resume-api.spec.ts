import { test, expect } from "@playwright/test";
import { API_URL, KYC_ADMIN, registerAndVerify, skipIfBackendDown } from "./helpers";

/**
 * KYC draft resume (ADR-0006): a customer who leaves mid-KYC must come
 * back to the next unsaved step with earlier answers still filled in, and
 * the review step must show everything saved so far.
 * Requires a running backend + migrated database; skips otherwise.
 */

test.beforeAll(async ({ request }) => skipIfBackendDown(request));

test("Continue KYC resumes at the next unsaved step with saved answers prefilled", async ({ page }) => {
  await registerAndVerify(page);

  // Save steps 1 and 2, then leave.
  await page.goto("/onboarding/kyc/1");
  await page.getByLabel("Name as per PAN").fill("Resume Tester");
  await page.getByLabel("Name as per Aadhaar").fill("Resume Tester");
  await page.getByLabel("Date of birth").fill("1992-07-15");
  await page.getByLabel("PAN number").fill("ABCPE1234F");
  await page.getByLabel("Father's or spouse's name").fill("Parent Name");
  await page.getByRole("button", { name: "Save and continue" }).click();

  await expect(page).toHaveURL(/\/onboarding\/kyc\/2/);
  await page.getByLabel("Address line 1").fill("22 Resume Road");
  await page.getByLabel("City").fill("Pune");
  await page.getByLabel("PIN code").fill("411001");
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page).toHaveURL(/\/onboarding\/kyc\/3/);

  // Come back via the status page.
  await page.goto("/onboarding/status");
  await page.getByRole("link", { name: "Continue KYC" }).click();
  await expect(page).toHaveURL(/\/onboarding\/kyc\/3$/);

  // Earlier steps keep their saved answers.
  await page.goto("/onboarding/kyc/1");
  await expect(page.getByLabel("Name as per PAN")).toHaveValue("Resume Tester");
  await expect(page.getByLabel("Date of birth")).toHaveValue("1992-07-15");
  await page.goto("/onboarding/kyc/2");
  await expect(page.getByLabel("City")).toHaveValue("Pune");

  // Review step shows everything saved, not blanks.
  await page.goto("/onboarding/kyc/5");
  await expect(page.getByText("Resume Tester").first()).toBeVisible();
  await expect(page.getByText("22 Resume Road, Pune 411001")).toBeVisible();
});

test("additional-info request shows the reviewer's note and reopens the prefilled form", async ({ page, request }) => {
  const customer = await registerAndVerify(page);

  await page.goto("/onboarding/kyc/1");
  await page.getByLabel("Name as per PAN").fill("Info Tester");
  await page.getByLabel("Name as per Aadhaar").fill("Info Tester");
  await page.getByLabel("Date of birth").fill("1985-02-02");
  await page.getByLabel("PAN number").fill("ABCPE1234F");
  await page.getByLabel("Father's or spouse's name").fill("Parent Name");
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page).toHaveURL(/\/onboarding\/kyc\/2/);
  await page.goto("/onboarding/kyc/5");
  await page.getByLabel(/I declare that the information provided is true/).check();
  await page.getByRole("button", { name: /Submit and e-sign/ }).click();
  await expect(page).toHaveURL(/\/onboarding\/kyc\/6/);

  const queue = await (
    await request.get(`${API_URL}/admin/kyc/queue`, { headers: { "x-admin-id": KYC_ADMIN } })
  ).json();
  const submission = queue.find((item: { customer: { email: string } }) => item.customer.email === customer.email);
  const res = await request.post(`${API_URL}/admin/kyc/${submission.id}/request-info`, {
    headers: { "x-admin-id": KYC_ADMIN },
    data: { note: "Please add your address." },
  });
  expect(res.ok()).toBe(true);

  await page.goto("/onboarding/status");
  await expect(page.getByText("Please add your address.")).toBeVisible();
  await page.getByRole("link", { name: "Update & resubmit" }).click();
  await expect(page).toHaveURL(/\/onboarding\/kyc\/1$/);
  await expect(page.getByLabel("Name as per PAN")).toHaveValue("Info Tester");
});
