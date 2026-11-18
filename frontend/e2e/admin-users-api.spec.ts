import { randomUUID } from "crypto";
import { test, expect } from "@playwright/test";
import { API_URL, IAM_ADMIN, adminGetJson, adminSignIn, skipIfAdminApiMissing } from "./helpers";

/**
 * Full-stack (TD module 06 §9.5): the IAM Administrator adds an admin, changes the role and suspends;
 * the suspended admin can no longer sign in; the audit log shows all three.
 */
test.beforeAll(async ({ request }) => skipIfAdminApiMissing(request));

test("add, change role, suspend; suspended admin is refused; audit shows all three", async ({ page, request, browser }) => {
  const name = `Spec Admin ${randomUUID().replace(/[^a-z]/g, "").slice(0, 8)}`;
  await adminSignIn(page, IAM_ADMIN);
  await page.goto("/admin/users");

  await page.getByRole("button", { name: "Add admin user" }).click();
  let dlg = page.getByRole("dialog");
  await dlg.getByLabel("Name").fill(name);
  await dlg.getByLabel("Role").selectOption("OPERATIONS_MANAGER");
  await dlg.getByRole("button", { name: "Add admin user" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByLabel("Search admin users").fill(name);
  const row = page.getByRole("row", { name: new RegExp(name) });
  await expect(row).toContainText("Operations Manager");

  await row.getByRole("button", { name: `Change role for ${name}` }).click();
  dlg = page.getByRole("dialog");
  await dlg.getByLabel("New role").selectOption("CREDIT_MANAGER");
  await dlg.getByLabel("Reason (visible in audit log)").fill("Playwright role change");
  await dlg.getByRole("button", { name: "Change role", exact: true }).click();
  await expect(row).toContainText("Credit Manager");

  await row.getByRole("button", { name: `Suspend ${name}` }).click();
  dlg = page.getByRole("dialog");
  await dlg.getByLabel("Reason (visible in audit log)").fill("Playwright suspend");
  await dlg.getByRole("button", { name: "Suspend", exact: true }).click();
  await expect(row).toContainText("Suspended");

  const ctx = await browser.newContext();
  const other = await ctx.newPage();
  await other.goto("/admin/login");
  await other.getByLabel("Your name").fill(name);
  await other.getByRole("button", { name: "Continue" }).click();
  await expect(other.getByRole("main").getByRole("alert")).toBeVisible();
  const res = await request.get(`${API_URL}/admin/me`, { headers: { "x-admin-id": name } });
  expect(res.status()).toBe(403);

  const audit = await adminGetJson<{ items: { action: string }[] }>(request, IAM_ADMIN, "/admin/audit-log?actorType=ADMIN&q=ADMIN_USER&pageSize=25");
  const actions = audit.items.map((a) => a.action);
  for (const a of ["ADMIN_USER_CREATED", "ADMIN_USER_ROLE_CHANGED", "ADMIN_USER_SUSPENDED"]) expect(actions).toContain(a);
});
