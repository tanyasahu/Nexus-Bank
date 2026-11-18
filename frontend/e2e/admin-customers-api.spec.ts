import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { API_URL, OPS_ADMIN, activatedCustomer, adminGetJson, adminSignIn, namedCustomer, skipIfAdminApiMissing } from "./helpers";

/**
 * Full-stack (TD module 06 §9.5): freeze, restore and close from the console. The customer-side
 * effect is read through the customer API; the restriction banner itself is the customer-app change (F11).
 */
test.beforeAll(async ({ request }) => skipIfAdminApiMissing(request));

async function customerId(request: APIRequestContext, email: string) {
  const list = await adminGetJson<{ items: { id: string; email: string }[] }>(request, OPS_ADMIN, `/admin/customers?q=${encodeURIComponent(email)}`);
  const hit = list.items.find((c) => c.email === email);
  expect(hit, "customer should be in the admin list").toBeTruthy();
  return hit!.id;
}

async function applyStatus(page: Page, id: string, option: RegExp, button: string, reason: string) {
  await page.goto(`/admin/customers/${id}?tab=status`);
  await page.getByRole("radio", { name: option }).check();
  await page.getByLabel("Reason (visible in audit log)").fill(reason);
  await page.getByRole("button", { name: button }).click();
}

test("debit freeze refuses the customer payment with the plain code, restore lifts it; audit shows reason and role", async ({ page, request, browser }) => {
  const customer = namedCustomer("Freeze");
  await activatedCustomer(page, customer);
  const id = await customerId(request, customer.email);

  const admin = await (await browser.newContext()).newPage();
  await adminSignIn(admin, OPS_ADMIN);
  await applyStatus(admin, id, /Debit freeze/, "Apply freeze", "Playwright freeze check");
  await expect(admin.getByRole("status")).toContainText("Status changed to Debit freeze. It has been recorded in the audit log.");

  // the customer session cookie lives on `page`
  const accounts = await (await page.request.get(`${API_URL}/banking/accounts`)).json();
  const fromAccountId = (Array.isArray(accounts) ? accounts : accounts.items)[0].id;
  const quote = await page.request.post(`${API_URL}/banking/payments/quote`, { data: { kind: "UPI", fromAccountId, upiId: "someone@nexus", amountPaise: 100 } });
  expect(quote.status()).toBe(422);
  expect((await quote.json()).code).toBe("DEBIT_FROZEN");
  const overview = await (await page.request.get(`${API_URL}/banking/overview`)).json();
  expect(overview.customer.restriction).toBe("DEBIT_FROZEN");

  await applyStatus(admin, id, /Restore access/, "Restore access", "Playwright restore check");
  await expect(admin.getByRole("status")).toContainText("Status changed to Active.");
  const overview2 = await (await page.request.get(`${API_URL}/banking/overview`)).json();
  expect(overview2.customer.restriction).toBeNull();

  await admin.goto("/admin/audit-log");
  await admin.getByLabel("Search action or reason").fill("Playwright freeze check");
  const row = admin.getByRole("row", { name: /Customer status changed/ }).first();
  await expect(row).toContainText("Playwright freeze check");
  await expect(row).toContainText("Operations Manager");
});

test("close is blocked while a balance remains and the form lists why", async ({ page, request, browser }) => {
  const customer = namedCustomer("Close");
  await activatedCustomer(page, customer);
  const id = await customerId(request, customer.email);
  const admin = await (await browser.newContext()).newPage();
  await adminSignIn(admin, OPS_ADMIN);
  await admin.goto(`/admin/customers/${id}?tab=status`);
  await expect(admin.getByRole("radio", { name: /Close customer/ })).toBeDisabled();
  await expect(admin.getByLabel("Why this customer can't be closed")).toContainText(/balance/i);
});
