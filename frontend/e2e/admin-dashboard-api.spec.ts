import { test, expect } from "@playwright/test";
import { OPS_ADMIN, KYC_ADMIN, adminGetJson, adminSignIn, skipIfAdminApiMissing } from "./helpers";

/**
 * Full-stack (TD module 06 §9.5): the dashboard tiles match the values read through the same
 * endpoints the other screens use.
 */
test.beforeAll(async ({ request }) => skipIfAdminApiMissing(request));

test("total customers equals the customers list total", async ({ page, request }) => {
  const customers = await adminGetJson<{ total: number }>(request, OPS_ADMIN, "/admin/customers?pageSize=1");
  await adminSignIn(page, OPS_ADMIN);
  await page.goto("/admin/dashboard");
  const tile = page.getByText("Total customers", { exact: true }).locator("..");
  await expect(tile).toContainText(String(customers.total));
});

test("pending KYC equals the KYC queue count", async ({ page, request }) => {
  const queue = await adminGetJson<{ counts: { pendingReview: number } }>(request, KYC_ADMIN, "/admin/kyc/queue?pageSize=1");
  await adminSignIn(page, KYC_ADMIN);
  await page.goto("/admin/dashboard");
  const tile = page.getByText("Pending KYC", { exact: true }).locator("..");
  await expect(tile).toContainText(String(queue.counts.pendingReview));
  await expect(page.getByRole("navigation", { name: "Admin" }).getByRole("link", { name: /KYC & Compliance/ })).toContainText(queue.counts.pendingReview > 0 ? String(queue.counts.pendingReview) : "KYC");
});
