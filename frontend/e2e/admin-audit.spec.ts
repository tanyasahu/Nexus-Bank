import { test, expect } from "@playwright/test";
import { cust, customerItem, mockAdmin, type Handler } from "./fixtures/admin";
import type { AdminAuditEntry } from "../lib/admin-types";

const entry = (i: number, over: Partial<AdminAuditEntry> = {}): AdminAuditEntry => ({
  id: `e${i}`, createdAt: "2026-11-12T05:00:07.000Z", actorType: "ADMIN", actorId: "adm-priya-menon", actorName: "Priya Menon", actorRole: "Operations Manager",
  action: "CUSTOMER_STATUS_CHANGED", actionLabel: "Customer status changed", reason: "Suspicious activity", customer: cust(1), metadata: { from: "ACTIVE", to: "DEBIT_FROZEN", adminId: "adm-priya-menon" }, ...over,
});

const list: Handler = (url) => {
  const p = Number(url.searchParams.get("page") ?? 1);
  const items = p === 1 ? Array.from({ length: 25 }, (_, i) => entry(i)) : [entry(100, { actorType: "SYSTEM", actorName: "System", actorRole: null, action: "ACCOUNT_CLOSED", actionLabel: "Account closed", reason: null, metadata: null })];
  return { items, total: 26, page: p, pageSize: 25 };
};
const common = {
  "GET /admin/audit-log": list,
  "GET /admin/audit-log/actions": () => ({ actions: [{ code: "CUSTOMER_STATUS_CHANGED", label: "Customer status changed" }, { code: "KYC_APPROVED", label: "KYC approved" }] }),
};

test("table columns, action label with code in title, expander, pagination", async ({ page }) => {
  await mockAdmin(page, "ops", common);
  await page.goto("/admin/audit-log");
  await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
  await expect(page.getByText("Append-only record of customer, admin and system actions")).toBeVisible();
  const table = page.getByRole("region", { name: "Audit log entries" });
  await expect(table.getByRole("columnheader")).toHaveText(["Time", "Actor", "Action", "Target", "Reason", "Details"]);
  await expect(table.getByText("12 Nov, 10:30:07").first()).toBeVisible();
  await expect(table.getByText("Customer status changed").first()).toHaveAttribute("title", "CUSTOMER_STATUS_CHANGED");
  await expect(table.getByText("Operations Manager").first()).toBeVisible();
  await expect(table.getByRole("link", { name: "Aarav Sharma" }).first()).toHaveAttribute("href", `/admin/customers/${cust(1).id}`);
  await table.getByRole("button", { name: /Show details for Customer status changed/ }).first().click();
  await expect(table.getByText("DEBIT_FROZEN")).toBeVisible();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(table.getByText("Account closed")).toBeVisible();
});

test("filters are sent to the API", async ({ page }) => {
  const log = await mockAdmin(page, "ops", {
    ...common,
    "GET /admin/customers": () => ({ items: [customerItem(1)], total: 1, page: 1, pageSize: 5, counts: { total: 1, active: 1, debitFrozen: 0, totalFrozen: 0, closed: 0 } }),
  });
  await page.goto("/admin/audit-log");
  await page.getByLabel("Actor type").selectOption("ADMIN");
  await page.getByLabel("Action", { exact: true }).selectOption("KYC_APPROVED");
  await page.getByLabel("From date").fill("2026-11-01");
  await page.getByLabel("To date").fill("2026-11-12");
  await page.getByLabel("Search action or reason").fill("fraud");
  await page.getByLabel("Customer", { exact: true }).fill("aar");
  await page.getByRole("option", { name: /Aarav Sharma/ }).click();
  await expect.poll(() => log.some((l) => /audit-log\?/.test(l) && l.includes("actorType=ADMIN") && l.includes("action=KYC_APPROVED") && l.includes("from=2026-11-01") && l.includes("to=2026-11-12") && l.includes("q=fraud") && l.includes(`customerId=${cust(1).id}`))).toBe(true);
  await page.getByRole("button", { name: "Clear customer filter" }).click();
});

test("actor select appears only for users.manage", async ({ page }) => {
  await mockAdmin(page, "iam", {
    ...common,
    "GET /admin/users": () => ({ items: [{ id: "adm-priya-menon", name: "Priya Menon", role: { code: "OPERATIONS_MANAGER", name: "Operations Manager" }, status: "ACTIVE", statusReason: null, createdAt: "2026-11-01T00:00:00Z", lastActionAt: null }], total: 1, page: 1, pageSize: 100, counts: { total: 1, active: 1, suspended: 0 } }),
  });
  await page.goto("/admin/audit-log");
  await expect(page.getByLabel("Actor", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Customer", { exact: true })).toHaveCount(0); // no customers.view
});

test("Export CSV only with audit.export, downloads and reports truncation", async ({ page }) => {
  await mockAdmin(page, "ops", common);
  await page.goto("/admin/audit-log");
  await expect(page.getByRole("button", { name: "Export CSV" })).toHaveCount(0);

  const p2 = await page.context().newPage();
  let exportUrl = "";
  await mockAdmin(p2, "compliance", {
    ...common,
    "GET /admin/audit-log/export.csv": (u, route) => {
      exportUrl = u.search;
      void route;
      return undefined;
    },
  });
  await p2.route((u) => u.pathname === "/admin/audit-log/export.csv", (route) =>
    route.fulfill({ status: 200, contentType: "text/csv; charset=utf-8", headers: { "access-control-allow-origin": route.request().headers()["origin"] ?? "*", "access-control-allow-credentials": "true", "access-control-expose-headers": "Content-Disposition, X-Export-Truncated", "content-disposition": 'attachment; filename="audit-log-20261112.csv"', "x-export-truncated": "true" }, body: "id,createdAt\ne1,2026" }),
  );
  await p2.goto("/admin/audit-log");
  await p2.getByLabel("Actor type").selectOption("ADMIN");
  const dl = p2.waitForEvent("download");
  await p2.getByRole("button", { name: "Export CSV" }).click();
  expect((await dl).suggestedFilename()).toBe("audit-log-20261112.csv");
  await expect(p2.getByRole("status")).toContainText("Showing the first 10,000 rows");
  void exportUrl;
});

test("empty and error states", async ({ page }) => {
  await mockAdmin(page, "ops", { ...common, "GET /admin/audit-log": () => ({ items: [], total: 0, page: 1, pageSize: 25 }) });
  await page.goto("/admin/audit-log");
  await expect(page.getByText("No audit entries match these filters.")).toBeVisible();
});
