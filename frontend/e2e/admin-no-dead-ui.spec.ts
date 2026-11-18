import { test, expect, type Page } from "@playwright/test";
import { mockAdmin } from "./fixtures/admin";
import { C, routes } from "./fixtures/admin-routes";

/**
 * TD module 06 §9.6: on every admin route there are no `#` links, no disabled
 * controls without an explanation, no cut-feature wording, and internal links resolve.
 */

const BANNED = ["Fraud", "AML", "Campaign", "Insurance", "Investments", "Reconciliation", "Refund", "Reverse", "Maker", "CISO", "CIBIL", "Coming soon"];

type Visit = { path: string; as: "ops" | "credit" | "compliance" | "iam"; allowExport?: boolean };
const VISITS: Visit[] = [
  { path: "/admin/dashboard", as: "ops" },
  { path: "/admin/customers", as: "ops" },
  { path: `/admin/customers/${C.id}`, as: "ops" },
  { path: `/admin/customers/${C.id}?tab=kyc`, as: "compliance" },
  { path: `/admin/customers/${C.id}?tab=transactions`, as: "ops" },
  { path: `/admin/customers/${C.id}?tab=status`, as: "ops" },
  { path: "/admin/accounts", as: "ops" },
  { path: "/admin/accounts/a1", as: "ops" },
  { path: "/admin/transactions?view=payments", as: "ops" },
  { path: "/admin/transactions?view=ledger", as: "ops" },
  { path: "/admin/cards", as: "credit" },
  { path: "/admin/cards?tab=applications", as: "credit" },
  { path: "/admin/cards/k1", as: "credit" },
  { path: "/admin/loans?tab=applications", as: "credit" },
  { path: "/admin/loans?tab=loans", as: "credit" },
  { path: "/admin/loans?tab=overdue", as: "credit" },
  { path: "/admin/loans/l1", as: "credit" },
  { path: "/admin/applications/app1", as: "credit" },
  { path: "/admin/deposits", as: "ops" },
  { path: "/admin/deposits/d1", as: "ops" },
  { path: "/admin/kyc", as: "compliance" },
  { path: "/admin/kyc/s1", as: "compliance" },
  { path: "/admin/audit-log", as: "compliance", allowExport: true },
  { path: "/admin/users", as: "iam" },
  { path: "/admin/users?tab=roles", as: "iam" },
  { path: "/admin/users?tab=matrix", as: "iam" },
];

async function waitSettled(page: Page) {
  await expect(page.getByRole("heading").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
}

for (const v of VISITS) {
  test(`no dead UI on ${v.path} as ${v.as}`, async ({ page }) => {
    await mockAdmin(page, v.as, routes);
    await page.goto(v.path);
    await waitSettled(page);

    // no placeholder links
    expect(await page.locator('a[href="#"], a[href^="#"], a:not([href])').count()).toBe(0);

    // banned wording (Export only on the audit screen with audit.export)
    const text = await page.locator("body").innerText();
    for (const w of BANNED) expect(text, `"${w}" found on ${v.path}`).not.toContain(w);
    if (!v.allowExport) expect(text).not.toContain("Export");

    // every disabled control is either pagination/stepper chrome or sits next to explanatory text
    const unexplained = await page.evaluate(() => {
      const out: string[] = [];
      document.querySelectorAll<HTMLElement>("button:disabled, input:disabled, select:disabled").forEach((el) => {
        const label = el.getAttribute("aria-label") ?? "";
        if (/^(Previous|Next) page$|credit limit$/.test(label)) return;
        const scope = el.closest("label, fieldset, div") as HTMLElement | null;
        const txt = (scope?.innerText ?? "").trim();
        if (txt.length < 12) out.push(label || el.tagName);
      });
      return out;
    });
    expect(unexplained).toEqual([]);

    // internal links resolve (no 404 on click-through) for the first link of each distinct route shape
    const hrefs = await page.locator("main a[href^='/']").evaluateAll((els) => els.map((e) => (e as HTMLAnchorElement).getAttribute("href")!));
    const seen = new Set<string>();
    for (const h of hrefs) {
      const shape = h.split("?")[0].replace(/[0-9a-f-]{8,}/g, ":id");
      if (seen.has(shape)) continue;
      seen.add(shape);
      const res = await page.request.get(h);
      expect(res.status(), `${h} should not 404`).toBeLessThan(400);
    }
  });
}
