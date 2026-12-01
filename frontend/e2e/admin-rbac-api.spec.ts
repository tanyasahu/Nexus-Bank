import { test, expect } from "@playwright/test";
import { API_URL, CREDIT_ADMIN, IAM_ADMIN, KYC_ADMIN, OPS_ADMIN, PRODUCT_ADMIN, adminSignIn, skipIfAdminApiMissing } from "./helpers";

/** Full-stack (TD module 06 §9.5): each seeded admin sees exactly its menus; a forbidden URL shows no-access and the API says 403. */
test.beforeAll(async ({ request }) => skipIfAdminApiMissing(request));

const MENUS: Record<string, string[]> = {
  [OPS_ADMIN]: ["Dashboard", "Customers", "Accounts", "Transactions", "Cards", "Loans", "Deposits", "Audit Logs"],
  [KYC_ADMIN]: ["Dashboard", "Customers", "Accounts", "Transactions", "KYC & Compliance", "Audit Logs"],
  [CREDIT_ADMIN]: ["Dashboard", "Customers", "Cards", "Loans", "Deposits"],
  [IAM_ADMIN]: ["Dashboard", "Audit Logs", "User & Role Management"],
};

for (const [name, menu] of Object.entries(MENUS)) {
  test(`${name} sees exactly their menus`, async ({ page }) => {
    await adminSignIn(page, name);
    const nav = page.getByRole("navigation", { name: "Admin" });
    await expect(nav).toBeVisible();
    const labels = (await nav.getByRole("link").allInnerTexts()).map((t) => t.replace(/\d+$/, "").trim());
    expect(labels).toEqual(menu);
  });
}

test("Product Manager has no screens", async ({ page }) => {
  await adminSignIn(page, PRODUCT_ADMIN);
  await expect(page.getByRole("heading", { name: "Your role has no admin screens in this phase." })).toBeVisible();
});

test("a forbidden URL shows no-access and the API returns 403", async ({ page, request }) => {
  await adminSignIn(page, CREDIT_ADMIN);
  await page.goto("/admin/users");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("You don't have access to this screen.");
  const res = await request.get(`${API_URL}/admin/users`, { headers: { "x-admin-id": "adm-karan-malhotra" } });
  expect(res.status()).toBe(403);
});
