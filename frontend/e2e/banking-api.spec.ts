import { test, expect, type Page } from "@playwright/test";
import { API_URL, activatedCustomer as activate, primaryAccountNumber, skipIfBackendDown, uniqueCustomer } from "./helpers";

// Distinct first names: same-name customers activating concurrently used to
// collide on the generated UPI id (fixed in AccountsService.openInitial).
let seq = 0;
const activatedCustomer = (page: Page) =>
  activate(page, { ...uniqueCustomer(), firstName: `Bank${String.fromCharCode(65 + (seq++ % 26))}${Date.now() % 1_000_000}` });

/**
 * Module 02 banking, full stack: dashboard, internal transfer with OTP,
 * over-balance rejection, statements. Requires a running backend + DB.
 */

test.beforeAll(async ({ request }) => skipIfBackendDown(request));
test.describe.configure({ timeout: 120_000 });

async function primaryBalancePaise(page: Page): Promise<number> {
  const accounts = await (await page.request.get(`${API_URL}/banking/accounts`)).json();
  const primary = accounts.find((a: { isPrimary: boolean }) => a.isPrimary) ?? accounts[0];
  return primary.balancePaise as number;
}

async function addInternalBeneficiary(page: Page, accountNumber: string) {
  await page.goto("/beneficiaries");
  await page.getByRole("button", { name: "Add a new person" }).click();
  await page.getByRole("radio", { name: "NEXUS account" }).click();
  await page.getByLabel("Account number").fill(accountNumber);
  await page.getByRole("button", { name: "Check name" }).click();
  await expect(page.getByText(/Account holder:/)).toBeVisible();
  await page.getByRole("button", { name: "Save beneficiary" }).click();
  await expect(page.getByRole("status").filter({ hasText: "added" })).toBeVisible();
}

async function startTransfer(page: Page, amount: string) {
  await page.goto("/payments/transfer");
  await page.getByRole("button", { name: /Choose/ }).first().click();
  await page.getByLabel("Amount (₹)").fill(amount);
  await page.getByRole("button", { name: "Continue" }).click();
}

test("activated customer lands on a dashboard with ₹1,00,000 and quick actions", async ({ page }) => {
  await activatedCustomer(page);
  await page.goto("/dashboard");
  const hero = page.locator("section[aria-labelledby='total-bal']");
  await expect(hero.getByText("Total balance · 1 account")).toBeVisible();
  await expect(hero.getByText("₹1,00,000.00").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: /Savings Account/ })).toBeVisible();
  const quick = page.getByRole("navigation", { name: "Quick actions" });
  for (const name of ["Send money", "Pay bills", "Add a person", "Get statement"]) {
    await expect(quick.getByRole("link", { name })).toBeVisible();
  }
});

test("internal transfer through the wizard moves exactly ₹1,250 between two customers", async ({ browser }) => {
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  try {
    await activatedCustomer(a);
    await activatedCustomer(b);
    const bAccount = await primaryAccountNumber(b);
    const aBefore = await primaryBalancePaise(a);
    const bBefore = await primaryBalancePaise(b);

    await addInternalBeneficiary(a, bAccount);
    await startTransfer(a, "1250");
    await expect(a.getByRole("heading", { name: "Add a note (optional)" })).toBeVisible();
    await a.getByLabel("Remarks").fill("Playwright dinner");
    await a.getByRole("button", { name: "Review" }).click();
    await expect(a.getByRole("heading", { name: "Check before you send" })).toBeVisible();
    await a.getByRole("button", { name: "Send ₹1,250.00" }).click();

    const otpEl = a.getByTestId("dev-payment-otp");
    await expect(otpEl).not.toHaveText("", { timeout: 10_000 });
    await a.getByLabel("One-time password").fill((await otpEl.textContent())!.trim());
    await a.getByRole("button", { name: "Confirm and pay" }).click();

    await expect(a.getByTestId("receipt-headline")).toHaveText("₹1,250.00 sent");
    const reference = (await a.getByTestId("receipt-reference").textContent())!.trim();
    expect(reference).not.toBe("");

    expect(await primaryBalancePaise(a)).toBe(aBefore - 1_250_00);
    expect(await primaryBalancePaise(b)).toBe(bBefore + 1_250_00);

    await a.goto("/transactions");
    await expect(a.getByText(reference).first()).toBeVisible();
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

test("a transfer above the available balance is rejected and nothing moves", async ({ browser }) => {
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  try {
    await activatedCustomer(a);
    await activatedCustomer(b);
    const bAccount = await primaryAccountNumber(b);
    const aBefore = await primaryBalancePaise(a);
    const bBefore = await primaryBalancePaise(b);

    await addInternalBeneficiary(a, bAccount);
    await startTransfer(a, "150000");
    await expect(a.getByRole("alert")).toBeVisible();
    await expect(a.getByRole("heading", { name: "Add a note (optional)" })).toHaveCount(0);

    expect(await primaryBalancePaise(a)).toBe(aBefore);
    expect(await primaryBalancePaise(b)).toBe(bBefore);
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

test("statements page renders for the customer's account", async ({ page }) => {
  await activatedCustomer(page);
  await page.goto("/statements");
  await expect(page.getByRole("heading", { name: "Statements" })).toBeVisible();
  await expect(page.getByLabel("Account", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Last month" })).toBeVisible();
  await expect(page.getByRole("button", { name: "PDF" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download" })).toBeEnabled();
});
