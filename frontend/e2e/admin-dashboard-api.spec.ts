import { test, expect } from "@playwright/test";
import { OPS_ADMIN, KYC_ADMIN, adminGetJson, adminSignIn, skipIfAdminApiMissing } from "./helpers";

/**
 * Full-stack (TD module 06 §9.5): the dashboard tiles match the values read through the same
 * endpoints the other screens use.
 */
test.beforeAll(async ({ request }) => skipIfAdminApiMissing(request));

test("total customers equals the customers list total", async ({ page, request }) => {
  await adminSignIn(page, OPS_ADMIN);
  await page.goto("/admin/dashboard");
  const tile = page.getByText("Total customers", { exact: true }).locator("..");
  await expect(tile).toBeVisible();
  // the shared DB gains customers while other specs run: compare against a fresh read until they agree
  await expect
    .poll(async () => {
      await page.reload();
      await expect(tile).toBeVisible();
      const customers = await adminGetJson<{ total: number }>(request, OPS_ADMIN, "/admin/customers?pageSize=1");
      const shown = (await tile.innerText()).match(/Total customers\s*([\d,]+)/)?.[1] ?? "";
      return shown === customers.total.toLocaleString("en-IN");
    }, { timeout: 15_000 })
    .toBe(true);
});

test("pending KYC equals the KYC queue count", async ({ page, request }) => {
  const queue = await adminGetJson<{ counts: { pendingReview: number } }>(request, KYC_ADMIN, "/admin/kyc/queue?pageSize=1");
  await adminSignIn(page, KYC_ADMIN);
  await page.goto("/admin/dashboard");
  const tile = page.getByText("Pending KYC", { exact: true }).locator("..");
  await expect(tile).toContainText(queue.counts.pendingReview.toLocaleString("en-IN"));
  await expect(page.getByRole("navigation", { name: "Admin" }).getByRole("link", { name: /KYC & Compliance/ })).toContainText(queue.counts.pendingReview > 0 ? String(queue.counts.pendingReview) : "KYC");
});
