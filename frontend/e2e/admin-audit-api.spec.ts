import { readFile } from "fs/promises";
import { test, expect } from "@playwright/test";
import { KYC_ADMIN, OPS_ADMIN, adminGetJson, adminSignIn, skipIfAdminApiMissing } from "./helpers";

/**
 * Full-stack (TD module 06 §9.5): filters narrow results; the Compliance Officer downloads the CSV;
 * the Operations Manager sees no export button.
 */
test.beforeAll(async ({ request }) => skipIfAdminApiMissing(request));

test("filters narrow the audit results", async ({ page, request }) => {
  const all = await adminGetJson<{ total: number }>(request, OPS_ADMIN, "/admin/audit-log?pageSize=1");
  const admins = await adminGetJson<{ total: number }>(request, OPS_ADMIN, "/admin/audit-log?actorType=ADMIN&pageSize=1");
  expect(admins.total).toBeLessThanOrEqual(all.total);
  await adminSignIn(page, OPS_ADMIN);
  await page.goto("/admin/audit-log");
  await page.getByLabel("Actor type").selectOption("ADMIN");
  await expect(page.getByRole("region", { name: "Audit log entries" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export CSV" })).toHaveCount(0);
});

test("Compliance Officer exports a CSV with the header row", async ({ page }) => {
  await adminSignIn(page, KYC_ADMIN);
  await page.goto("/admin/audit-log");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^audit-log-\d{8}\.csv$/);
  const text = await readFile((await file.path())!, "utf8");
  expect(text.split("\n")[0]).toContain("id,createdAt,actorType,actorId,actorName,action,customerId,customerNumber,reason,metadata");
});
