import { test, expect, type Page } from "@playwright/test";
import { skipIfBackendDown } from "./helpers";
import { adminApprove, advanceDays, daysToNextFirstIst, devOtp, enterOtp, getJson, m03Customer, primaryAccount, sandboxNow } from "./products-helpers";

/**
 * Module 03 cards, full stack (TD §13 cards-api + credit-card-api). Needs a
 * running backend + DB. Tests tagged @clock advance the shared sandbox clock;
 * run them with --workers=1 (see the Module 03 frontend notes) so a clock jump
 * can't expire another test's OTP.
 */

test.beforeAll(async ({ request }) => skipIfBackendDown(request));
test.describe.configure({ timeout: 180_000 });

async function noFullCardNumber(page: Page) {
  const text = await page.locator("body").innerText();
  expect(text).not.toMatch(/\d{16}|\d{4}[ -]\d{4}[ -]\d{4}[ -]\d{4}/);
}

async function simulate(page: Page, cardId: string, merchant: string, rupees: string) {
  await page.goto(`/cards/${cardId}/simulate`);
  await page.getByLabel("Merchant").fill(merchant);
  await page.getByLabel("Amount (₹)").fill(rupees);
  await page.getByLabel("In-store (POS)").check();
  await page.getByRole("button", { name: "Simulate purchase" }).click();
  await expect(page.getByTestId("purchase-result")).toBeVisible();
  return (await page.getByTestId("purchase-status").textContent())!.trim();
}

test("debit card: lock → declined → unlock → approved (balance drops) → change PIN → block and replace", async ({ page }) => {
  await m03Customer(page, "Cards");
  const cards = await getJson(page, "/cards");
  expect(cards).toHaveLength(1);
  const card = cards[0];
  expect(card.kind).toBe("DEBIT");

  await page.goto("/cards");
  await expect(page.getByText("1 debit card · 0 credit cards")).toBeVisible();
  await expect(page.getByTestId("card-number").first()).toHaveText(`•••• •••• •••• ${card.panLast4}`);
  await expect(page.getByText(/Linked to Savings \d{4}/)).toBeVisible();
  await noFullCardNumber(page);

  // Lock: purchases are declined and nothing moves.
  await page.goto(`/cards/${card.id}/controls`);
  await page.getByRole("button", { name: "Lock card" }).click();
  await expect(page.getByText("Locked by you")).toBeVisible();
  const before = (await primaryAccount(page)).balancePaise;
  expect(await simulate(page, card.id, "Sandbox Grocers", "500")).toBe("Declined");
  await expect(page.getByTestId("decline-text")).toBeVisible();
  expect((await primaryAccount(page)).balancePaise).toBe(before);

  // Unlock: the same purchase is approved and the linked account pays.
  await page.goto(`/cards/${card.id}/controls`);
  await page.getByRole("button", { name: "Unlock card" }).click();
  await expect(page.getByRole("button", { name: "Lock card" })).toBeVisible();
  expect(await simulate(page, card.id, "Sandbox Grocers", "500")).toBe("Approved");
  expect((await primaryAccount(page)).balancePaise).toBe(before - 500_00);

  // Card activity shows the approved and the declined attempt.
  await page.goto(`/cards/${card.id}`);
  await expect(page.getByTestId("card-activity")).toContainText("Sandbox Grocers");

  // Change PIN with the sandbox OTP.
  await page.goto(`/cards/${card.id}/pin`);
  await page.getByRole("button", { name: "Send me a code" }).click();
  await page.getByLabel("One-time password").fill(await devOtp(page));
  await page.getByLabel("New PIN", { exact: true }).fill("4829");
  await page.getByLabel("Confirm new PIN").fill("4829");
  await page.getByRole("button", { name: "Change PIN" }).click();
  await expect(page.getByTestId("pin-done")).toContainText("PIN changed");
  expect((await getJson(page, `/cards/${card.id}`)).pinSetAt).not.toBeNull();

  // Block and replace: new last four shown; the old card is gone from My cards.
  await page.goto(`/cards/${card.id}/block`);
  await page.getByLabel("Lost").check();
  await page.getByRole("button", { name: "Block card" }).click();
  await page.getByRole("button", { name: "Yes, block and replace" }).click();
  const done = page.getByTestId("block-done");
  await expect(done).toContainText(`Card ••${card.panLast4} blocked.`);
  const after = await getJson(page, "/cards");
  expect(after).toHaveLength(1);
  expect(after[0].id).not.toBe(card.id);
  expect(after[0].panLast4).not.toBe(card.panLast4);
  await expect(done).toContainText(`Your new card ••${after[0].panLast4} is ready`);
  await noFullCardNumber(page);
});

test("credit card @clock: apply → Credit Manager approves → ₹2,500 fee → purchase → statement on the 1st → pay bill with OTP → nothing to pay", async ({ page, request }) => {
  await m03Customer(page, "Credit");

  // Apply through the UI.
  await page.goto("/cards/apply");
  await page.getByLabel("Salaried").check();
  await page.getByLabel("Monthly income (₹)").fill("60000");
  await page.getByLabel("I agree this is a sandbox application").check();
  await page.getByRole("button", { name: "Submit application" }).click();
  await expect(page.getByTestId("application-reference")).toHaveText(/^NXC-CC-\d{4}-\d{5}$/);
  const [app] = await getJson(page, "/applications");
  expect(app.type).toBe("CREDIT_CARD");
  expect(app.status).toBe("SUBMITTED");

  // Admin decision through the API (no admin UI until Module 06).
  await adminApprove(request, app.id, { note: "Approved by Playwright e2e", creditLimitPaise: 1_00_000_00 });
  await page.goto(`/loans/applications/${app.id}`);
  await expect(page.getByTestId("application-timeline")).toContainText("Approved");

  const credit = (await getJson(page, "/cards")).find((c: { kind: string }) => c.kind === "CREDIT");
  expect(credit).toBeTruthy();
  await page.goto(`/cards/${credit.id}`);
  await expect(page.getByTestId("outstanding")).toContainText("₹2,500.00");
  await expect(page.getByText("₹1,00,000").first()).toBeVisible();

  expect(await simulate(page, credit.id, "Demo Electronics", "1000")).toBe("Approved");
  expect((await getJson(page, `/cards/${credit.id}`)).credit.outstandingPaise).toBe(3_500_00);

  // Statement on the 1st (IST) of next month.
  await advanceDays(request, daysToNextFirstIst(await sandboxNow(request)));
  const statements = await getJson(page, `/cards/${credit.id}/statements`);
  expect(statements.length).toBeGreaterThanOrEqual(1);
  expect(statements[0].statementBalancePaise).toBe(3_500_00);
  const detail = await getJson(page, `/cards/${credit.id}`);
  expect(detail.credit.toPayPaise).toBe(3_500_00);

  // Pay the bill: Module 02 payment of kind CARD_BILL, with OTP.
  const before = (await primaryAccount(page)).balancePaise;
  await page.goto(`/cards/${credit.id}/pay`);
  await page.getByLabel("Total due").check();
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("button", { name: "Pay ₹3,500.00" }).click();
  await enterOtp(page, "Confirm and pay");
  await expect(page.getByTestId("receipt-headline")).toHaveText("₹3,500.00 sent");
  expect((await primaryAccount(page)).balancePaise).toBe(before - 3_500_00);

  const paid = await getJson(page, `/cards/${credit.id}`);
  expect(paid.credit.toPayPaise).toBe(0);
  expect(paid.credit.outstandingPaise).toBe(0);
  await page.goto(`/cards/${credit.id}`);
  await expect(page.getByTestId("to-pay")).toContainText("₹0.00");
});
