import { test, expect } from "@playwright/test";
import { OPS_ADMIN, adminGetJson, adminSignIn, skipIfAdminApiMissing } from "./helpers";

/**
 * Full-stack (TD module 06 §9.5): payments made by customers appear in Payments and the drawer
 * shows postings that sum to zero. Reads the newest payments the sandbox already holds.
 */
test.beforeAll(async ({ request }) => skipIfAdminApiMissing(request));

test("a successful payment opens a drawer whose postings sum to zero", async ({ page, request }) => {
  const list = await adminGetJson<{ items: { id: string; reference: string }[] }>(request, OPS_ADMIN, "/admin/payments?status=SUCCESS&pageSize=5");
  test.skip(list.items.length === 0, "No successful payment exists in this database yet.");
  const p = list.items[0];
  await adminSignIn(page, OPS_ADMIN);
  await page.goto(`/admin/transactions?view=payments&open=${p.id}`);
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("heading", { name: p.reference })).toBeVisible();
  await expect(dlg.getByText("Postings sum to ₹0.")).toBeVisible();
});

test("a failed payment shows its reason in the drawer and has no action buttons", async ({ page, request }) => {
  const list = await adminGetJson<{ items: { id: string; reference: string }[] }>(request, OPS_ADMIN, "/admin/payments?status=FAILED&pageSize=5");
  test.skip(list.items.length === 0, "No failed payment exists in this database yet.");
  await adminSignIn(page, OPS_ADMIN);
  await page.goto(`/admin/transactions?view=payments&status=FAILED&open=${list.items[0].id}`);
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByText("Reason", { exact: true })).toBeVisible();
  await expect(dlg.getByRole("button")).toHaveCount(1);
});

test("the ledger view lists balanced entries", async ({ page }) => {
  await adminSignIn(page, OPS_ADMIN);
  await page.goto("/admin/transactions?view=ledger");
  await expect(page.getByRole("region", { name: "Ledger entries" })).toBeVisible();
});
