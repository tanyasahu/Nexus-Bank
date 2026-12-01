import { test, expect } from "@playwright/test";
import { cust, customerDetail, customerItem, mockAdmin, status, type Handler } from "./fixtures/admin";
import type { CustomerListResponse } from "../lib/admin-types";

const counts = { total: 30, active: 28, debitFrozen: 1, totalFrozen: 1, closed: 0 };
const ID = cust(1).id;

const list: Handler = (url) => {
  const p = Number(url.searchParams.get("page") ?? 1);
  const size = Number(url.searchParams.get("pageSize") ?? 25);
  const st = url.searchParams.get("status");
  const all = Array.from({ length: 30 }, (_, i) => customerItem(((i % 3) + 1) as 1 | 2 | 3, { id: `c-${i + 1}`, name: `Customer ${i + 1}`, status: i === 0 ? "DEBIT_FROZEN" : "ACTIVE" }));
  const filtered = st ? all.filter((c) => c.status === st) : all;
  const body: CustomerListResponse = { items: filtered.slice((p - 1) * size, p * size), total: filtered.length, page: p, pageSize: size, counts };
  return body;
};

test("list: filters, search, pagination and subtitle", async ({ page }) => {
  const log = await mockAdmin(page, "ops", { "GET /admin/customers": list });
  await page.goto("/admin/customers");
  await expect(page.getByRole("heading", { name: "Customers" })).toBeVisible();
  await expect(page.getByText("30 customers · 2 restricted")).toBeVisible();
  const table = page.getByRole("region", { name: "Customers" });
  await expect(table.getByRole("row")).toHaveCount(26); // header + 25
  await expect(table.getByText("XXXXXX4187").first()).toBeVisible();
  await expect(page.getByText("1–25 of 30")).toBeVisible();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText("26–30 of 30")).toBeVisible();
  await expect(table.getByRole("row")).toHaveCount(6);
  await page.getByLabel("Rows per page").selectOption("10");
  await expect(page.getByText("1–10 of 30")).toBeVisible();
  await page.getByLabel("Status", { exact: true }).selectOption("DEBIT_FROZEN");
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(table.getByText("Debit freeze")).toBeVisible();
  await page.getByLabel("Search customers").last().fill("aarav");
  await expect.poll(() => log.some((l) => l.includes("q=aarav") && l.includes("status=DEBIT_FROZEN"))).toBe(true);
  // the dropdown options per the design
  await expect(page.getByLabel("KYC", { exact: true }).locator("option")).toHaveText(["KYC: any", "Verified", "Pending", "Info requested", "Rejected", "In progress", "Not started"]);
});

test("list: empty state names the filters", async ({ page }) => {
  await mockAdmin(page, "ops", { "GET /admin/customers": () => ({ items: [], total: 0, page: 1, pageSize: 25, counts: { ...counts, total: 0 } }) });
  await page.goto("/admin/customers");
  await expect(page.getByText("No customers match these filters.")).toBeVisible();
});

test("list: error state with retry", async ({ page }) => {
  let n = 0;
  await mockAdmin(page, "ops", { "GET /admin/customers": (u, r) => (n++ === 0 ? status(500) : list(u, r)) });
  await page.goto("/admin/customers");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("We couldn't load this. Try again.");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("30 customers")).toBeVisible();
});

const profileRoutes = (detail = customerDetail()) => ({
  [`GET /admin/customers/${ID}`]: () => detail,
  [`GET /admin/customers/${ID}/holdings`]: () => ({
    accounts: [{ id: "a1", accountNumber: "NX000000001", customer: cust(1), type: "SAVINGS", status: "ACTIVE", isPrimary: true, balancePaise: 30211800, availablePaise: 30211800, holdPaise: 0, overdraftLimitPaise: 0, openedAt: "2026-10-01T00:00:00Z" }],
    cards: [], loans: [{ id: "l1", loanNumber: "LN-0001", customer: cust(1), productCode: "PL", productName: "Personal loan", principalPaise: 100000000, outstandingPrincipalPaise: 82400000, rateBps: 1049, tenureMonths: 36, emiPaise: 3250000, status: "ACTIVE", closeReason: null, disbursedOn: "2026-10-05", nextDueDate: "2026-12-05", overdue: true, daysPastDue: 12, overdueAmountPaise: 3250000 }],
    deposits: [],
  }),
  [`GET /admin/customers/${ID}/kyc`]: () => ({ kycStatus: "APPROVED", submissions: [{ id: "s1", status: "APPROVED", submittedAt: "2026-10-01T05:00:00Z", reviewedAt: "2026-10-01T06:00:00Z", reviewedBy: { id: "adm-neha-kulkarni", name: "Neha Kulkarni" }, reviewerNote: "Looks fine", autoChecks: { passed: 5, total: 5 } }] }),
  [`GET /admin/payments`]: () => ({ items: [], total: 0, page: 1, pageSize: 10, counts: { all: 0, awaitingOtp: 0, processing: 0, success: 0, failed: 0 } }),
  [`GET /admin/audit-log`]: () => ({ items: [{ id: "e1", createdAt: "2026-11-12T05:00:00Z", actorType: "ADMIN", actorId: "adm-priya-menon", actorName: "Priya Menon", actorRole: "Operations Manager", action: "CUSTOMER_STATUS_CHANGED", actionLabel: "Customer status changed", reason: "Suspicious activity", customer: cust(1), metadata: { from: "ACTIVE", to: "DEBIT_FROZEN" } }], total: 1, page: 1, pageSize: 25 }),
});

test("profile: header, tabs via ?tab=, accounts from holdings", async ({ page }) => {
  await mockAdmin(page, "ops", profileRoutes());
  await page.goto(`/admin/customers/${ID}`);
  await expect(page.getByRole("heading", { name: "Aarav Sharma" })).toBeVisible();
  await expect(page.getByText("NX100001 · 9876544187 · c1@example.com · customer since 2026")).toBeVisible();
  const tabs = page.getByRole("tablist", { name: "Customer sections" });
  await expect(tabs.getByRole("tab")).toHaveText(["Accounts", "KYC", "Transactions", "Activity timeline", "Status management"]);
  await expect(page.getByText("₹3,02,118", { exact: true })).toBeVisible();
  await expect(page.getByText("₹8,24,000 o/s")).toBeVisible();
  await expect(page.getByText("EMI ₹32,500 · 12 days past due")).toBeVisible();
  await tabs.getByRole("tab", { name: "KYC" }).click();
  await expect(page).toHaveURL(/tab=kyc/);
  await expect(page.getByText("Looks fine", { exact: false })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open review" })).toHaveCount(0); // ops has no kyc.review
  await page.goto(`/admin/customers/${ID}?tab=timeline`);
  await expect(page.getByText("Customer status changed")).toBeVisible();
  await expect(page.getByText("Priya Menon · Suspicious activity")).toBeVisible();
});

test("profile: tabs follow permissions (credit manager has no status or timeline tab)", async ({ page }) => {
  await mockAdmin(page, "credit", profileRoutes());
  await page.goto(`/admin/customers/${ID}`);
  await expect(page.getByRole("tablist", { name: "Customer sections" }).getByRole("tab")).toHaveText(["Accounts", "KYC"]);
  await expect(page.getByRole("button", { name: "Change status" })).toHaveCount(0);
});

test("status form: disabled options with reasons, close blockers, reason validation, copy", async ({ page }) => {
  const detail = customerDetail({
    status: "DEBIT_FROZEN", allowedTransitions: ["ACTIVE", "TOTAL_FROZEN"],
    closeBlockers: [{ code: "BALANCE_NOT_ZERO", message: "Accounts hold ₹3,02,118; balances must be zero.", amountPaise: 30211800 }, { code: "ACTIVE_LOAN", message: "1 active loan must be closed first.", count: 1 }],
  });
  const calls: unknown[] = [];
  await mockAdmin(page, "ops", {
    ...profileRoutes(detail),
    [`POST /admin/customers/${ID}/status`]: async (_u, route) => {
      calls.push({ body: route.request().postDataJSON(), key: route.request().headers()["idempotency-key"] });
      return { ...detail, status: "TOTAL_FROZEN", allowedTransitions: ["ACTIVE", "DEBIT_FROZEN"] };
    },
  });
  await page.goto(`/admin/customers/${ID}?tab=status`);
  await expect(page.getByRole("heading", { name: "Customer status management" })).toBeVisible();
  await expect(page.getByText("Block all debits; credits allowed")).toBeVisible();
  await expect(page.getByText("Block all debits and credits")).toBeVisible();
  // frozen customer: "Keep active" is shown as "Restore access"
  await expect(page.getByRole("radio", { name: /Restore access/ })).toBeEnabled();
  await expect(page.getByRole("radio", { name: /Debit freeze/ })).toBeDisabled();
  await expect(page.getByText("Current", { exact: true })).toBeVisible();
  // close blocked: disabled, with each blocker listed
  await expect(page.getByRole("radio", { name: /Close customer/ })).toBeDisabled();
  await expect(page.getByText("Accounts hold ₹3,02,118; balances must be zero.")).toBeVisible();
  await expect(page.getByText("1 active loan must be closed first.")).toBeVisible();
  await expect(page.getByText("This takes effect immediately and is recorded in the audit log with your name and role.")).toBeVisible();

  await page.getByRole("radio", { name: /Total freeze/ }).check();
  await page.getByRole("button", { name: "Apply total freeze" }).click();
  await expect(page.getByText("Enter a reason of 3 to 500 characters.")).toBeVisible();
  expect(calls).toHaveLength(0);
  await page.getByLabel("Reason (visible in audit log)").fill("ab");
  await page.getByRole("button", { name: "Apply total freeze" }).click();
  await expect(page.getByText("Enter a reason of 3 to 500 characters.")).toBeVisible();
  await page.getByLabel("Reason (visible in audit log)").fill("Escalating after repeated complaints");
  await page.getByRole("button", { name: "Apply total freeze" }).click();
  await expect(page.getByRole("status")).toContainText("Status changed to Total freeze. It has been recorded in the audit log.");
  expect(calls).toHaveLength(1);
  expect((calls[0] as { body: unknown }).body).toEqual({ toStatus: "TOTAL_FROZEN", reason: "Escalating after repeated complaints" });
  expect((calls[0] as { key: string }).key).toMatch(/^[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Aarav Sharma" }).locator("..").getByText("Total freeze")).toBeVisible();
});

test("status form: closing asks for confirmation, 422 messages show under the button", async ({ page }) => {
  const detail = customerDetail();
  let posted = 0;
  await mockAdmin(page, "ops", {
    ...profileRoutes(detail),
    [`POST /admin/customers/${ID}/status`]: () => {
      posted++;
      return status(422, { statusCode: 422, code: "CLOSE_BLOCKED", message: "blocked", blockers: [{ code: "HOLD_PRESENT", message: "An account has a hold." }] });
    },
  });
  await page.goto(`/admin/customers/${ID}?tab=status`);
  await page.getByRole("radio", { name: /Close customer/ }).check();
  await page.getByLabel("Reason (visible in audit log)").fill("Customer request, zero balance");
  await page.getByRole("button", { name: "Close customer" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Close Aarav Sharma? This cannot be undone.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(posted).toBe(0);
  await page.getByRole("button", { name: "Close customer" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Close customer" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("This customer can't be closed yet.");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("An account has a hold.");
  expect(posted).toBe(1);
});

test("status form: Compliance cannot see the close option as selectable", async ({ page }) => {
  await mockAdmin(page, "compliance", { ...profileRoutes(customerDetail({ allowedTransitions: ["DEBIT_FROZEN", "TOTAL_FROZEN"] })) });
  await page.goto(`/admin/customers/${ID}?tab=status`);
  await expect(page.getByRole("radio", { name: /Close customer/ })).toBeDisabled();
  await expect(page.getByText("Your role can't close customers.")).toBeVisible();
});

test("not-activated customer: every change is disabled with the reason", async ({ page }) => {
  await mockAdmin(page, "ops", { ...profileRoutes(customerDetail({ activated: false, allowedTransitions: [] })) });
  await page.goto(`/admin/customers/${ID}?tab=status`);
  await expect(page.getByText("This customer isn't activated yet.").first()).toBeVisible();
  await expect(page.getByRole("radio", { name: /Debit freeze/ })).toBeDisabled();
});
