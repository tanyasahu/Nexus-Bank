import { test, expect, type Page } from "@playwright/test";
import { skipIfBackendDown } from "./helpers";
import { advanceDays, enterOtp, getJson, m03Customer, openDepositViaApi, primaryAccount } from "./products-helpers";

/**
 * Module 03 deposits, full stack (TD §13 deposits-api). Needs a running
 * backend + DB. Tests tagged @clock advance the shared sandbox clock; run them
 * with --workers=1 so a clock jump can't expire another test's OTP.
 */

test.beforeAll(async ({ request }) => skipIfBackendDown(request));
test.describe.configure({ timeout: 180_000 });

/** Opens a deposit through the Create deposit screen; returns its id. */
async function openViaUi(page: Page, opts: { type?: "REGULAR_FD" | "RECURRING"; rupees: string; months: string; days?: string }) {
  await page.goto("/deposits/new");
  if (opts.type === "RECURRING") {
    await page.getByTestId("deposit-type-RECURRING").click();
    await page.getByLabel("Monthly instalment (₹)").fill(opts.rupees);
    await page.getByLabel("Instalments (months)").fill(opts.months);
  } else {
    await page.getByLabel("Cumulative").check();
    await page.getByLabel("Amount (₹)").fill(opts.rupees);
    await page.getByRole("textbox", { name: "Months", exact: true }).fill(opts.months);
    await page.getByRole("textbox", { name: "Days", exact: true }).fill(opts.days ?? "0");
  }
  await expect(page.getByTestId("deposit-quote")).toBeVisible();
  const quotedMaturity = (await page.getByTestId("quote-maturity").textContent())!.trim();
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("button", { name: /^Open deposit/ }).click();
  await enterOtp(page, "Confirm and open deposit");
  await expect(page.getByTestId("deposit-done")).toBeVisible();
  const number = (await page.getByTestId("deposit-number").textContent())!.trim();
  const list = await getJson(page, "/deposits");
  const dep = list.items.find((d: { depositNumber: string }) => d.depositNumber === number);
  expect(dep).toBeTruthy();
  return { id: dep.id as string, quotedMaturity };
}

test("cumulative FD @clock: savings debited on opening; at maturity the linked account gets exactly the quoted value", async ({ page, request }) => {
  await m03Customer(page, "Fd");
  const before = await primaryAccount(page);
  const { id, quotedMaturity } = await openViaUi(page, { rupees: "20000", months: "0", days: "7" });
  expect((await primaryAccount(page)).balancePaise).toBe(before.balancePaise - 20_000_00);

  const opened = await getJson(page, `/deposits/${id}`);
  expect(opened.status).toBe("ACTIVE");
  await page.goto("/deposits");
  await expect(page.getByTestId("principal-invested")).toContainText("₹20,000");

  await advanceDays(request, 7);
  const matured = await getJson(page, `/deposits/${id}`);
  expect(matured.status).toBe("MATURED");
  expect(matured.closingPayoutPaise).toBe(opened.projectedMaturityPaise);
  // The maturity credit on the linked account is the quoted amount, to the paisa.
  const activity = await getJson(page, `/banking/accounts/${before.id}/activity?pageSize=50`);
  expect(activity.items.some((t: { amountPaise: number }) => t.amountPaise === opened.projectedMaturityPaise)).toBe(true);
  // What the live quote showed before opening is what was stored and paid.
  const inr = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  expect(quotedMaturity).toBe(inr(opened.projectedMaturityPaise));
  await page.goto(`/deposits/${id}`);
  await expect(page.getByTestId("deposit-status")).toHaveText("Matured");
});

test("recurring deposit @clock: first instalment taken on opening, the next one collected a month later", async ({ page, request }) => {
  await m03Customer(page, "Rd");
  const before = (await primaryAccount(page)).balancePaise;
  const { id } = await openViaUi(page, { type: "RECURRING", rupees: "1000", months: "12" });
  expect((await primaryAccount(page)).balancePaise).toBe(before - 1_000_00);

  await advanceDays(request, 31);
  const rd = await getJson(page, `/deposits/${id}`);
  const paid = rd.instalments.filter((i: { status: string }) => i.status === "PAID");
  expect(paid.length).toBe(2);
  expect(rd.paidInPaise).toBe(2_000_00);
  await page.goto(`/deposits/${id}`);
  await expect(page.getByTestId("rd-instalments")).toContainText("Paid");
});

test("premature withdrawal of a Regular FD credits exactly the quoted amount", async ({ page }) => {
  await m03Customer(page, "Early");
  const acct = await primaryAccount(page);
  const fd = await openDepositViaApi(page, { product: "REGULAR_FD", payout: "CUMULATIVE", amountPaise: 30_000_00, tenureMonths: 12, tenureDays: 0, fundingAccountId: acct.id });

  await page.goto(`/deposits/${fd.id}/withdraw`);
  const payout = (await page.getByTestId("withdraw-payout").textContent())!.trim();
  const quote = await getJson(page, `/deposits/${fd.id}/premature-quote`);
  const beforeClose = (await primaryAccount(page)).balancePaise;
  await page.getByRole("button", { name: /^Close deposit and get/ }).click();
  await enterOtp(page, "Confirm and close deposit");
  await expect(page.getByTestId("withdraw-done")).toBeVisible();
  await expect(page.getByTestId("withdraw-credited")).toContainText(payout);

  expect((await primaryAccount(page)).balancePaise).toBe(beforeClose + quote.payoutPaise);
  expect((await getJson(page, `/deposits/${fd.id}`)).status).toBe("CLOSED_PREMATURE");
});
