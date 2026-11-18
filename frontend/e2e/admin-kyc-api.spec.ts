import { test, expect } from "@playwright/test";
import { API_URL, KYC_ADMIN, adminGetJson, adminSignIn, findKycSubmission, namedCustomer, registerAndVerify, skipIfAdminApiMissing } from "./helpers";

/** Full-stack (TD module 06 §9.5): the Compliance Officer approves from the console and the customer becomes activated. */
test.beforeAll(async ({ request }) => skipIfAdminApiMissing(request));

test("submit KYC, approve in the console, customer is activated, audit shows it", async ({ page, request, browser }) => {
  const customer = namedCustomer("Kyc");
  await registerAndVerify(page, customer);
  const name = `${customer.firstName} ${customer.lastName}`;
  const draft = await page.request.post(`${API_URL}/kyc/draft`, {
    data: {
      step: "3",
      personalInfo: { panName: name, aadhaarName: name, dob: "1990-01-01" },
      address: { line1: "1 Test Street", city: "Pune", pincode: "411001" },
      documents: { panNumber: "ABCPE1234F", aadhaarNumber: "123456789012" },
    },
  });
  expect(draft.ok()).toBe(true);
  expect((await page.request.post(`${API_URL}/kyc/submit`)).ok()).toBe(true);
  const submissionId = await findKycSubmission(request, customer.email);

  const admin = await (await browser.newContext()).newPage();
  await adminSignIn(admin, KYC_ADMIN);
  await admin.goto(`/admin/kyc/${submissionId}`);
  await expect(admin.getByRole("heading", { name: "Automated checks" })).toBeVisible();
  await admin.getByRole("button", { name: "Approve KYC" }).click();
  await expect(admin.getByRole("status")).toContainText("KYC approved.");

  await page.goto("/onboarding/status");
  await expect(page.getByText("Active", { exact: true })).toBeVisible();

  const audit = await adminGetJson<{ items: { action: string }[] }>(request, KYC_ADMIN, "/admin/audit-log?action=KYC_APPROVED&pageSize=5");
  expect(audit.items.length).toBeGreaterThan(0);
});
