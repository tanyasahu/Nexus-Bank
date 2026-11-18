import { test, expect } from "@playwright/test";
import { mockAdmin, PERSONAS } from "./fixtures/admin";
import type { AdminUserView, RoleView } from "../lib/admin-types";

const user = (id: string, name: string, role: [string, string], over: Partial<AdminUserView> = {}): AdminUserView => ({
  id, name, role: { code: role[0], name: role[1] }, status: "ACTIVE", statusReason: null, createdAt: "2026-11-01T00:00:00Z", lastActionAt: null, ...over,
});
const USERS = [
  user("adm-vivek-rao", "Vivek Rao", ["IAM_ADMINISTRATOR", "IAM Administrator"]),
  user("adm-priya-menon", "Priya Menon", ["OPERATIONS_MANAGER", "Operations Manager"]),
  user("adm-rhea-kapadia", "Rhea Kapadia", ["PRODUCT_MANAGER", "Product Manager"], { status: "SUSPENDED", statusReason: "On leave" }),
];
const roles: RoleView[] = [
  { code: "OPERATIONS_MANAGER", name: "Operations Manager", description: "Day-to-day view of customers.", permissions: ["dashboard.view", "customers.view"], userCount: 1, activeUserCount: 1 },
  { code: "PRODUCT_MANAGER", name: "Product Manager", description: "Owns the product catalog. No admin screens in this phase.", permissions: ["products.publish"], userCount: 1, activeUserCount: 0 },
  { code: "IAM_ADMINISTRATOR", name: "IAM Administrator", description: "Manages admin users.", permissions: ["dashboard.view", "users.manage"], userCount: 1, activeUserCount: 1 },
];
const permissions = [
  { code: "dashboard.view", module: "Dashboard", label: "View dashboard", description: "" },
  { code: "customers.view", module: "Customers", label: "View customers", description: "" },
  { code: "users.manage", module: "Users & roles", label: "Manage admin users", description: "" },
  { code: "products.publish", module: "Products", label: "Publish products", description: "" },
];

const base = () => ({
  "GET /admin/roles": () => ({ roles, permissions }),
  "GET /admin/users": () => ({ items: USERS, total: 3, page: 1, pageSize: 20, counts: { total: 3, active: 2, suspended: 1 } }),
});

test("users table: columns, chips, own row has no actions", async ({ page }) => {
  await mockAdmin(page, "iam", base());
  await page.goto("/admin/users");
  await expect(page.getByRole("heading", { name: "Users, roles & permissions" })).toBeVisible();
  await expect(page.getByRole("tablist").getByRole("tab")).toHaveText(["Admin users", "Roles", "Permission matrix"]);
  const table = page.getByRole("region", { name: "Admin users" });
  await expect(table.getByRole("columnheader").first()).toHaveText("Admin");
  const own = table.getByRole("row", { name: /Vivek Rao/ });
  expect(PERSONAS.iam.name).toBe("Vivek Rao");
  await expect(own.getByRole("button")).toHaveCount(0);
  const other = table.getByRole("row", { name: /Priya Menon/ });
  await expect(other.getByRole("button", { name: "Change role for Priya Menon" })).toBeVisible();
  await expect(other.getByRole("button", { name: "Suspend Priya Menon" })).toBeVisible();
  const suspended = table.getByRole("row", { name: /Rhea Kapadia/ });
  await expect(suspended.getByText("Suspended")).toBeVisible();
  await expect(suspended.getByRole("button", { name: "Reactivate Rhea Kapadia" })).toBeVisible();
  await expect(suspended.getByRole("button", { name: /Suspend/ })).toHaveCount(0);
});

test("add admin: ADMIN_EXISTS and NAME_INVALID show plain messages, success closes the modal", async ({ page }) => {
  let n = 0;
  const bodies: unknown[] = [];
  await mockAdmin(page, "iam", {
    ...base(),
    "POST /admin/users": (_u, route) => {
      bodies.push(route.request().postDataJSON());
      n++;
      if (n === 1) return { __status: 422, body: { statusCode: 422, code: "ADMIN_EXISTS", message: "exists" } };
      if (n === 2) return { __status: 422, body: { statusCode: 422, code: "NAME_INVALID", message: "bad" } };
      return { __status: 201, body: user("adm-new-person", "New Person", ["OPERATIONS_MANAGER", "Operations Manager"]) };
    },
  });
  await page.goto("/admin/users");
  await page.getByRole("button", { name: "Add admin user" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Name").fill("Priya Menon");
  await dlg.getByRole("button", { name: "Add admin user" }).click();
  await expect(dlg.getByRole("alert")).toHaveText("An admin with that name already exists.");
  await dlg.getByLabel("Name").fill("Bad_Name!");
  await dlg.getByRole("button", { name: "Add admin user" }).click();
  await expect(dlg.getByRole("alert")).toContainText("letters, spaces");
  await dlg.getByLabel("Name").fill("New Person");
  await dlg.getByLabel("Role").selectOption("OPERATIONS_MANAGER");
  await dlg.getByRole("button", { name: "Add admin user" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(bodies[2]).toEqual({ name: "New Person", roleCode: "OPERATIONS_MANAGER" });
});

test("suspend needs a reason; LAST_IAM_ADMIN and SELF_CHANGE_FORBIDDEN show guard messages", async ({ page }) => {
  let n = 0;
  const bodies: unknown[] = [];
  await mockAdmin(page, "iam", {
    ...base(),
    "POST /admin/users/:id/suspend": (_u, route) => {
      bodies.push(route.request().postDataJSON());
      n++;
      return { __status: 422, body: { statusCode: 422, code: n === 1 ? "LAST_IAM_ADMIN" : "SELF_CHANGE_FORBIDDEN", message: "x" } };
    },
  });
  await page.goto("/admin/users");
  await page.getByRole("button", { name: "Suspend Priya Menon" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("heading", { name: "Suspend Priya Menon?" })).toBeVisible();
  await dlg.getByRole("button", { name: "Suspend", exact: true }).click();
  await expect(dlg.getByText("Enter a reason of 3 to 500 characters.")).toBeVisible();
  expect(bodies).toHaveLength(0);
  await dlg.getByLabel("Reason (visible in audit log)").fill("Left the team");
  await dlg.getByRole("button", { name: "Suspend", exact: true }).click();
  await expect(dlg.getByRole("alert")).toHaveText("At least one active IAM Administrator is required.");
  await dlg.getByRole("button", { name: "Suspend", exact: true }).click();
  await expect(dlg.getByRole("alert")).toHaveText("You can't change your own access.");
  expect(bodies[0]).toEqual({ reason: "Left the team" });
});

test("change role modal posts role and reason; reactivate posts a reason", async ({ page }) => {
  const posted: Record<string, unknown> = {};
  await mockAdmin(page, "iam", {
    ...base(),
    "POST /admin/users/:id/role": (_u, route) => { posted.role = route.request().postDataJSON(); return USERS[1]; },
    "POST /admin/users/:id/reactivate": (_u, route) => { posted.re = route.request().postDataJSON(); return USERS[2]; },
  });
  await page.goto("/admin/users");
  await page.getByRole("button", { name: "Change role for Priya Menon" }).click();
  let dlg = page.getByRole("dialog");
  await dlg.getByLabel("New role").selectOption("PRODUCT_MANAGER");
  await dlg.getByLabel("Reason (visible in audit log)").fill("Moving to products");
  await dlg.getByRole("button", { name: "Change role", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(posted.role).toEqual({ roleCode: "PRODUCT_MANAGER", reason: "Moving to products" });
  await page.getByRole("button", { name: "Reactivate Rhea Kapadia" }).click();
  dlg = page.getByRole("dialog");
  await dlg.getByLabel("Reason (visible in audit log)").fill("Back from leave");
  await dlg.getByRole("button", { name: "Reactivate", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(posted.re).toEqual({ reason: "Back from leave" });
});

test("roles tab shows cards with codes and no edit controls", async ({ page }) => {
  await mockAdmin(page, "iam", base());
  await page.goto("/admin/users?tab=roles");
  await expect(page.getByRole("region", { name: "Product Manager" })).toContainText("Owns the product catalog. No admin screens in this phase.");
  await expect(page.getByRole("region", { name: "Operations Manager" })).toContainText("1 users");
  await expect(page.getByRole("region", { name: "Operations Manager" })).toContainText("customers.view");
  await expect(page.locator("main").getByRole("button", { name: /edit/i })).toHaveCount(0);
});

test("permission matrix is read-only with granted marks", async ({ page }) => {
  await mockAdmin(page, "iam", base());
  await page.goto("/admin/users?tab=matrix");
  await expect(page.getByText("Roles and their permissions are defined in code and change with a release.")).toBeVisible();
  const table = page.getByRole("region", { name: "Permission matrix" });
  await expect(table.getByRole("columnheader")).toHaveText(["Permission", "Operations Manager", "Product Manager", "IAM Administrator"]);
  await expect(table.getByRole("row", { name: /Manage admin users/ }).getByRole("img", { name: "Granted" })).toHaveCount(1);
  await expect(table.getByRole("row", { name: /View customers/ }).getByRole("img", { name: "Granted" })).toHaveCount(1);
  await expect(table.locator("input, button")).toHaveCount(0);
});
