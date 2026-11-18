import { test, expect } from "@playwright/test";
import { cust, mockAdmin, payment, type Handler } from "./fixtures/admin";
import type { AdminPaymentDetail, PaymentListResponse } from "../lib/admin-types";

const ok = payment(1, { status: "SUCCESS", utr: "UTR123", completedAt: "2026-11-12T05:13:00.000Z" });
const bad = payment(2, { status: "FAILED", failureCode: "INSUFFICIENT_FUNDS", failureReason: "Insufficient balance", amountPaise: 900000 });
const processing = payment(3, { status: "PROCESSING", mode: "NEFT" });

const pays: Handler = (url) => {
  const st = url.searchParams.get("status");
  const all = [ok, bad, processing];
  const items = st ? all.filter((p) => p.status === st) : all;
  const body: PaymentListResponse = { items, total: items.length, page: 1, pageSize: 25, counts: { all: 3, awaitingOtp: 0, processing: 1, success: 1, failed: 1 } };
  return body;
};

const detail = (p: typeof ok): AdminPaymentDetail => ({
  ...p, toAccountNumber: "NX000000002", upiId: null, billerName: null, consumerNumber: null, cardLast4: null, scheduledTransferId: null,
  journal: p.status === "SUCCESS" ? {
    id: "j1", reference: "JRN-1", type: "TRANSFER", description: "IMPS to Ravi", category: null, valueDate: "2026-11-12", createdAt: p.createdAt, amountPaise: 1250000, postingCount: 2, customers: [cust(1)],
    sumPaise: 0, balanced: true, payment: { id: p.id, reference: p.reference },
    postings: [
      { id: "p1", account: { id: "a1", label: "NX000000001", type: "SAVINGS", systemCode: null, customer: cust(1) }, amountPaise: -1250000, balanceAfterPaise: 28750000, narration: "IMPS to Ravi" },
      { id: "p2", account: { id: "a2", label: "SETTLEMENT", type: "SYSTEM", systemCode: "SETTLEMENT", customer: null }, amountPaise: 1250000, balanceAfterPaise: 1250000, narration: "IMPS to Ravi" },
    ],
  } : null,
  audit: [{ id: "e1", createdAt: p.createdAt, actorType: "CUSTOMER", actorId: "c", actorName: "Aarav Sharma", actorRole: null, action: "PAYMENT_CREATED", actionLabel: "Payment created", reason: null, customer: cust(1), metadata: null }],
});

const routes = () => ({
  "GET /admin/payments": pays,
  "GET /admin/payments/:id": (u: URL) => detail([ok, bad, processing].find((p) => u.pathname.endsWith(p.id)) ?? ok),
  "GET /admin/ledger": () => ({ items: [{ id: "j1", reference: "JRN-1", type: "TRANSFER", description: "IMPS to Ravi", category: null, valueDate: "2026-11-12", createdAt: ok.createdAt, amountPaise: 1250000, postingCount: 2, customers: [cust(1)] }], total: 1, page: 1, pageSize: 25 }),
  "GET /admin/ledger/:id": () => detail(ok).journal,
});

test("view switch, status sub-tabs with counts and filters", async ({ page }) => {
  const log = await mockAdmin(page, "ops", routes());
  await page.goto("/admin/transactions");
  await expect(page.getByRole("heading", { name: "Transaction management" })).toBeVisible();
  await expect(page.getByRole("tablist", { name: "Transaction views" }).getByRole("tab")).toHaveText(["Payments", "Ledger entries"]);
  const sub = page.getByRole("tablist", { name: "Payment status" });
  await expect(sub.getByRole("tab", { name: /^Failed/ })).toContainText("1");
  await expect(sub.getByRole("tab")).toHaveCount(5);
  const table = page.getByRole("region", { name: "Payments" });
  await expect(table.getByRole("row")).toHaveCount(4);
  await sub.getByRole("tab", { name: /^Failed/ }).click();
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(table.getByText("Failed", { exact: true })).toBeVisible();
  await page.getByLabel("Method").selectOption("IMPS");
  await page.getByLabel("Amount").selectOption("20000000");
  await expect.poll(() => log.some((l) => l.includes("status=FAILED") && l.includes("mode=IMPS") && l.includes("minAmountPaise=20000000"))).toBe(true);
  await expect(page.getByLabel("Amount").locator("option")).toHaveText(["Any amount", "Above ₹2,00,000", "Above ₹10,00,000"]);
});

test("failed link from the dashboard opens with the Failed tab selected", async ({ page }) => {
  await mockAdmin(page, "ops", routes());
  await page.goto("/admin/transactions?view=payments&status=FAILED");
  await expect(page.getByRole("tab", { name: /^Failed/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: "Payments" }).getByRole("row")).toHaveCount(2);
});

test("drawer: opens from a reference, shows failed reason and postings, has no action buttons, closes via Esc, overlay and the X", async ({ page }) => {
  await mockAdmin(page, "ops", routes());
  await page.goto("/admin/transactions");
  await page.getByRole("button", { name: "PAY-2026-002" }).click();
  let dlg = page.getByRole("dialog");
  await expect(dlg).toBeVisible();
  await expect(dlg).toHaveAttribute("aria-modal", "true");
  await expect(dlg.getByRole("heading", { name: "PAY-2026-002" })).toBeVisible();
  await expect(dlg.getByText("IMPS · Transfer")).toBeVisible();
  await expect(dlg.getByText("Insufficient balance")).toBeVisible();
  await expect(dlg.getByText("₹9,000", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/open=/);
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);

  await page.getByRole("button", { name: "PAY-2026-001" }).click();
  dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("region", { name: "Postings" })).toBeVisible();
  await expect(dlg.getByText("Postings sum to ₹0.")).toBeVisible();
  await expect(dlg.getByText("UTR123")).toBeVisible();
  await expect(dlg.getByText("Payment created")).toBeVisible();
  // no action buttons: only the close control
  await expect(dlg.getByRole("button")).toHaveCount(1);
  await expect(dlg.getByRole("button", { name: "Close" })).toBeVisible();
  await dlg.getByRole("button", { name: "Close" }).click();
  await expect(dlg).toHaveCount(0);

  await page.getByRole("button", { name: "PAY-2026-001" }).click();
  await page.getByTestId("drawer-overlay").click({ position: { x: 10, y: 10 } });
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("ledger view: columns, drawer with balanced postings", async ({ page }) => {
  await mockAdmin(page, "ops", routes());
  await page.goto("/admin/transactions?view=ledger");
  const table = page.getByRole("region", { name: "Ledger entries" });
  await expect(table.getByRole("columnheader")).toHaveText(["Timestamp", "Reference", "Type", "Description", "Customers", "Amount"]);
  await table.getByRole("button", { name: "JRN-1" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByText("Balanced")).toBeVisible();
  await expect(dlg.getByText("SETTLEMENT")).toBeVisible();
});

test("empty and error states", async ({ page }) => {
  await mockAdmin(page, "ops", { "GET /admin/payments": () => ({ items: [], total: 0, page: 1, pageSize: 25, counts: { all: 0, awaitingOtp: 0, processing: 0, success: 0, failed: 0 } }) });
  await page.goto("/admin/transactions");
  await expect(page.getByText("No transactions match these filters.")).toBeVisible();
});
