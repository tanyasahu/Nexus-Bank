import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "crypto";
import { API_URL, CREDIT_ADMIN, activatedCustomer, skipIfBackendDown, uniqueCustomer } from "./helpers";

/**
 * Visual review capture (docs/ai-assisted-development.md §4, step 5).
 * Opt-in: `VISUAL_REVIEW=1 npx playwright test visual-review`. Writes full-page
 * screenshots of every customer screen in standard, comfort and phone layouts
 * to `visual-review/` (gitignored), for a person or the lead agent to inspect.
 * It also fails on any page-level error or console error, so it doubles as a
 * smoke check of every route.
 */

test.skip(!process.env.VISUAL_REVIEW, "Set VISUAL_REVIEW=1 to capture review screenshots.");
test.beforeAll(async ({ request }) => skipIfBackendDown(request));

const SCREENS = [
  "/dashboard",
  "/accounts",
  "/transactions",
  "/statements",
  "/payments",
  "/payments/transfer",
  "/payments/upi",
  "/payments/bills",
  "/beneficiaries",
  "/alerts",
  "/profile",
  "/cards",
  "/cards/apply",
  "/loans",
  "/loans/emi",
  "/loans/apply",
  "/loans/apply?product=PL",
  "/loans/pre-approved",
  "/loans/applications",
  "/deposits",
  "/deposits/new",
  "/insurance",
];

/**
 * Module 03 screens that need an id: the customer's debit card, plus a
 * 7-day FD and an approved personal loan created through the API (the loan is
 * approved by the seeded Credit Manager, ADR-0026).
 */
async function productScreens(page: Page): Promise<string[]> {
  const post = async (path: string, data: unknown, headers: Record<string, string> = {}) => {
    const res = await page.request.post(`${API_URL}${path}`, { data, headers: { "Idempotency-Key": randomUUID(), ...headers } });
    expect(res.ok(), `POST ${path} → ${res.status()} ${await res.text()}`).toBe(true);
    return res.json();
  };
  const accounts = await (await page.request.get(`${API_URL}/banking/accounts`)).json();
  const cards = await (await page.request.get(`${API_URL}/cards`)).json();
  const card = cards[0].id as string;

  const action = await post("/deposits", { product: "REGULAR_FD", payout: "CUMULATIVE", amountPaise: 20_000_00, tenureMonths: 12, tenureDays: 0, fundingAccountId: accounts[0].id });
  const fd = (await post(`/product-actions/${action.actionId}/confirm`, { otp: action.devOtp })).result.id as string;

  const app = await post("/loans/applications", {
    productCode: "PL",
    amountPaise: 1_00_000_00,
    tenureMonths: 12,
    purpose: "Visual review",
    employmentType: "SALARIED",
    monthlyIncomePaise: 1_50_000_00,
    disbursalAccountId: accounts[0].id,
    consent: true,
  });
  const approved = await post(`/admin/applications/${app.id}/approve`, { note: "Visual review" }, { "x-admin-id": CREDIT_ADMIN });
  const loan = approved.loanId as string;

  return [
    `/cards/${card}`,
    `/cards/${card}/controls`,
    `/cards/${card}/block`,
    `/cards/${card}/pin`,
    `/cards/${card}/simulate`,
    `/cards/${card}/pay`,
    `/deposits/${fd}`,
    `/deposits/${fd}/withdraw`,
    `/loans/applications/${app.id}`,
    `/loans/${loan}`,
    `/loans/${loan}/payments`,
    `/loans/${loan}/foreclose`,
  ];
}

const LAYOUTS = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, comfort: false },
  { name: "desktop-comfort", viewport: { width: 1440, height: 900 }, comfort: true },
  { name: "phone", viewport: { width: 390, height: 844 }, comfort: false },
  { name: "phone-comfort", viewport: { width: 390, height: 844 }, comfort: true },
];

async function capture(page: Page, dir: string, path: string) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()}`));
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  const file = `visual-review/${dir}/${path.replace(/^\//, "").replace(/[/?=&]/g, "_") || "root"}.png`;
  await page.screenshot({ path: file, fullPage: true });
  // No horizontal page scroll at any width (design system rule).
  const overflow = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const widest = [...document.querySelectorAll<HTMLElement>("body *")]
      .filter((el) => el.getBoundingClientRect().right > vw + 1)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ").slice(0, 3).join(".")} → ${Math.round(el.getBoundingClientRect().right)}px`)
      .slice(0, 3);
    return { scroll: document.documentElement.scrollWidth, vw, widest };
  });
  if (overflow.scroll > overflow.vw) errors.push(`horizontal overflow ${overflow.scroll}px > ${overflow.vw}px: ${overflow.widest.join(" | ")}`);
  expect.soft(errors, `errors on ${path} (${dir})`).toEqual([]);
}

for (const layout of LAYOUTS) {
  test(`capture all screens: ${layout.name}`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize(layout.viewport);
    await activatedCustomer(page, { ...uniqueCustomer(), firstName: `Visual${layout.name.replace(/\W/g, "")}` });
    const prefs = await page.request.patch(`${API_URL}/banking/preferences`, {
      data: { comfortMode: layout.comfort, comfortPrompted: true },
    });
    expect(prefs.ok()).toBe(true);
    // Account detail needs a real id.
    const accounts = await (await page.request.get(`${API_URL}/banking/accounts`)).json();
    for (const path of [...SCREENS, `/accounts/${accounts[0].id}`, ...(await productScreens(page))]) {
      await test.step(path, () => capture(page, layout.name, path));
    }
  });
}

// ---------------------------------------------------------------- admin console (Module 06)
const ADMIN_SCREENS: [string, string[]][] = [
  ["Priya Menon", ["/admin/dashboard", "/admin/customers", "/admin/accounts", "/admin/transactions", "/admin/transactions?view=ledger", "/admin/cards", "/admin/loans?tab=loans", "/admin/loans?tab=overdue", "/admin/deposits", "/admin/audit-log"]],
  ["Neha Kulkarni", ["/admin/kyc", "/admin/audit-log"]],
  [CREDIT_ADMIN, ["/admin/loans?tab=applications", "/admin/cards?tab=applications"]],
  ["Vivek Rao", ["/admin/users", "/admin/users?tab=roles", "/admin/users?tab=matrix"]],
];

for (const width of [1440, 1024, 390]) {
  test(`capture admin screens: ${width}px`, async ({ browser }) => {
    test.setTimeout(240_000);
    for (const [name, paths] of ADMIN_SCREENS) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await ctx.newPage();
      await page.goto("/admin/login");
      await page.getByLabel("Your name").fill(name);
      await page.getByRole("button", { name: "Continue" }).click();
      await page.waitForURL(/\/admin\//);
      for (const path of paths) await test.step(`${name}: ${path}`, () => capture(page, `admin-${width}`, path));
      await ctx.close();
    }
  });
}
