import { randomUUID } from "crypto";
import { test, expect, type Page } from "@playwright/test";
import { API_URL, CREDIT_ADMIN, OPS_ADMIN, activatedCustomer, adminGetJson, adminSignIn, namedCustomer, skipIfAdminApiMissing } from "./helpers";

/**
 * Full-stack (TD module 06 §9.5): a customer applies for a loan; the Credit Manager reviews and
 * decides it in the console; the approval of a frozen customer is refused. Card applications use
 * the same review page (covered by the mocked admin-loans-cards spec).
 */
test.beforeAll(async ({ request }) => skipIfAdminApiMissing(request));

async function applyForLoan(page: Page) {
  const accounts = await (await page.request.get(`${API_URL}/banking/accounts`)).json();
  const list = Array.isArray(accounts) ? accounts : accounts.items;
  const res = await page.request.post(`${API_URL}/loans/applications`, {
    headers: { "Idempotency-Key": randomUUID() },
    data: { productCode: "PL", amountPaise: 5000000, tenureMonths: 12, purpose: "Playwright review", employmentType: "SALARIED", monthlyIncomePaise: 15000000, disbursalAccountId: list[0].id, consent: true },
  });
  expect(res.ok(), await res.text()).toBe(true);
  return (await res.json()) as { id: string; reference: string };
}

async function decideApprove(admin: Page) {
  await admin.getByLabel("Credit note").fill("Approved in Playwright");
  await admin.getByRole("button", { name: "Approve", exact: true }).click();
  const confirm = admin.getByRole("button", { name: "Confirm approve" });
  if (await confirm.isVisible().catch(() => false)) await confirm.click();
}

test("credit manager approves a loan application from the console", async ({ page, browser }) => {
  await activatedCustomer(page, namedCustomer("Loan"));
  const app = await applyForLoan(page);
  const admin = await (await browser.newContext()).newPage();
  await adminSignIn(admin, CREDIT_ADMIN);
  await admin.goto(`/admin/applications/${app.id}`);
  await expect(admin.getByRole("heading", { name: new RegExp(app.reference) })).toBeVisible();
  await decideApprove(admin);
  await expect(admin.getByRole("status")).toContainText("Approved.");
  const mine = await (await page.request.get(`${API_URL}/applications/${app.id}`)).json();
  expect(["APPROVED", "DISBURSED"]).toContain(mine.status);
});

test("a frozen customer approval is refused with the plain message", async ({ page, request, browser }) => {
  const customer = namedCustomer("Frozen");
  await activatedCustomer(page, customer);
  const app = await applyForLoan(page);
  const list = await adminGetJson<{ items: { id: string; email: string }[] }>(request, OPS_ADMIN, `/admin/customers?q=${encodeURIComponent(customer.email)}`);
  const id = list.items.find((c) => c.email === customer.email)!.id;
  const frozen = await request.post(`${API_URL}/admin/customers/${id}/status`, {
    headers: { "x-admin-id": OPS_ADMIN, "Idempotency-Key": randomUUID() },
    data: { toStatus: "DEBIT_FROZEN", reason: "Playwright application check" },
  });
  expect(frozen.ok()).toBe(true);
  const admin = await (await browser.newContext()).newPage();
  await adminSignIn(admin, CREDIT_ADMIN);
  await admin.goto(`/admin/applications/${app.id}`);
  await decideApprove(admin);
  await expect(admin.getByRole("main").getByRole("alert").filter({ hasText: "restriction on their account" })).toBeVisible();
});
