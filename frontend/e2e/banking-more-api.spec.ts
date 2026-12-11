import { test, expect, type Page } from "@playwright/test";
import { API_URL, CREDIT_ADMIN, activatedCustomer as activate, primaryAccountNumber, skipIfBackendDown, uniqueCustomer } from "./helpers";

/**
 * Module 02 banking, full stack (part 2): UPI, bill pay, scheduled transfers,
 * failed OTP, alerts, comfort mode, NEFT settlement. Requires a running backend + DB.
 */

// Distinct first names: the generated @nxbk UPI id is derived from the name.
let seq = 0;
const activatedCustomer = (page: Page) =>
  activate(page, { ...uniqueCustomer(), firstName: `More${String.fromCharCode(65 + (seq++ % 26))}${Date.now() % 1_000_000}` });

test.beforeAll(async ({ request }) => skipIfBackendDown(request));
test.describe.configure({ timeout: 180_000 });

type Acct = { id: string; isPrimary: boolean; balancePaise: number; type: string };

async function accounts(page: Page): Promise<Acct[]> {
  return (await page.request.get(`${API_URL}/banking/accounts`)).json();
}

async function primaryBalancePaise(page: Page): Promise<number> {
  const list = await accounts(page);
  return (list.find((a) => a.isPrimary) ?? list[0]).balancePaise;
}

async function addBeneficiary(page: Page, data: Record<string, string>) {
  const res = await page.request.post(`${API_URL}/banking/beneficiaries`, { data });
  expect(res.ok(), await res.text()).toBe(true);
}

/** A date `days` ahead of the backend sandbox clock (other specs advance it, so Date.now() is not enough). */
async function sandboxDateIn(page: Page, days: number): Promise<string> {
  const res = await page.request.post(`${API_URL}/sandbox/run-jobs`, { headers: { "x-admin-id": CREDIT_ADMIN } });
  const now = res.ok() ? new Date((await res.json()).ranAt) : new Date();
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

async function devOtp(page: Page): Promise<string> {
  const el = page.getByTestId("dev-payment-otp");
  await expect(el).not.toHaveText("", { timeout: 10_000 });
  return (await el.textContent())!.trim();
}

async function enterOtp(page: Page, button = "Confirm and pay") {
  await page.getByLabel("One-time password").fill(await devOtp(page));
  await page.getByRole("button", { name: button }).click();
}

async function startTransfer(page: Page, payee: RegExp | string, amount: string) {
  await page.goto("/payments/transfer");
  await page.getByRole("button", { name: payee }).first().click();
  await page.getByLabel("Amount (₹)").fill(amount);
}

async function reviewAndSend(page: Page, amountLabel: string) {
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Add a note (optional)" })).toBeVisible();
  await page.getByRole("button", { name: "Review" }).click();
  await expect(page.getByRole("heading", { name: "Check before you send" })).toBeVisible();
  await page.getByRole("button", { name: `Send ${amountLabel}` }).click();
}

/** Module 08: set a UPI PIN on the primary account via the API (in the product this is mobile-only). */
async function setUpiPin(page: Page, pin = "246813") {
  const list = await accounts(page);
  const acct = list.find((a) => a.isPrimary) ?? list[0];
  const cards = (await (await page.request.get(`${API_URL}/cards`)).json()) as { kind: string; panLast4: string; expiry: string; linkedAccount: { id: string } | null }[];
  const card = cards.find((c) => c.kind === "DEBIT" && c.linkedAccount?.id === acct.id)!;
  const [mm, yy] = card.expiry.split("/").map(Number);
  const start = await page.request.post(`${API_URL}/upi/pin/start`, { data: { accountId: acct.id, cardLast4: card.panLast4, expiryMonth: mm, expiryYear: yy } });
  expect(start.ok(), await start.text()).toBe(true);
  const { challengeId, devOtp: otp } = await start.json();
  const set = await page.request.post(`${API_URL}/upi/pin`, { data: { challengeId, otp, pin } });
  expect(set.ok(), await set.text()).toBe(true);
  return pin;
}

test("UPI (PIN flow) to another customer's @nxbk ID moves exactly ₹750", async ({ browser }) => {
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  try {
    await activatedCustomer(a);
    await activatedCustomer(b);
    const bUpi = (await (await b.request.get(`${API_URL}/banking/overview`)).json()).customer.upiId as string;
    expect(bUpi).toMatch(/@nxbk$/);
    const aBefore = await primaryBalancePaise(a);
    const bBefore = await primaryBalancePaise(b);

    const pin = await setUpiPin(a);

    await a.goto("/payments/upi");
    await a.getByLabel("UPI ID or mobile number").fill(bUpi);
    await a.getByRole("button", { name: "Check name" }).click();
    await expect(a.getByText("NEXUS customer", { exact: false })).toBeVisible();
    await a.getByLabel("Amount (₹)").fill("750");
    await a.getByRole("button", { name: "Review" }).click();
    await a.getByRole("button", { name: "Pay ₹750.00" }).click();
    await a.getByLabel("Enter your 6-digit UPI PIN").fill(pin);
    await a.getByRole("button", { name: "Confirm and pay" }).click();

    await expect(a.getByTestId("receipt-headline")).toHaveText("₹750.00 sent");
    expect(await primaryBalancePaise(a)).toBe(aBefore - 750_00);
    expect(await primaryBalancePaise(b)).toBe(bBefore + 750_00);
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

test("bill pay: fetch a sandbox bill and pay it with OTP; balance drops by the bill amount", async ({ page }) => {
  await activatedCustomer(page);
  const billers = (await (await page.request.get(`${API_URL}/banking/billers`)).json()) as { id: string; name: string }[];
  const biller = billers[0];
  const consumer = "1234567890";
  const bill = await (await page.request.get(`${API_URL}/banking/billers/${biller.id}/bill?consumerNumber=${consumer}`)).json();
  const before = await primaryBalancePaise(page);

  await page.goto("/payments/bills");
  await page.getByRole("button", { name: biller.name, exact: true }).click();
  await page.locator("#consumer-number").fill(consumer);
  await page.getByRole("button", { name: "Fetch bill" }).click();
  await expect(page.getByText("Amount due")).toBeVisible();
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("button", { name: /^Pay ₹/ }).click();
  await enterOtp(page);

  await expect(page.getByTestId("receipt-headline")).toContainText("sent");
  expect(await primaryBalancePaise(page)).toBe(before - (bill.amountPaise as number));
});

test("monthly scheduled transfer: set up with OTP, then pause, resume and cancel", async ({ browser }) => {
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  try {
    await activatedCustomer(a);
    await activatedCustomer(b);
    await addBeneficiary(a, { kind: "INTERNAL", accountNumber: await primaryAccountNumber(b) });

    await a.goto("/payments?tab=scheduled");
    await a.getByRole("button", { name: "Schedule a transfer" }).click();
    await a.getByLabel("Amount (₹)").fill("2000");
    await a.getByLabel("How often").selectOption("MONTHLY");
    // Well ahead: the backend's sandbox clock may have been advanced by other runs.
    const start = await sandboxDateIn(a, 60);
    await a.getByLabel("Schedule date").fill(start);
    await a.getByLabel("Remarks (optional)").fill("Playwright rent");
    await a.getByRole("button", { name: "Continue" }).click();
    await enterOtp(a, "Confirm schedule");

    await expect(a.getByRole("status").filter({ hasText: "Scheduled ₹2,000.00" })).toBeVisible();
    const card = a.getByTestId("schedule-card").filter({ hasText: "Playwright rent" });
    await expect(card).toBeVisible();
    await expect(card).toContainText("Monthly on the");
    await expect(card).toContainText("Active");

    await card.getByRole("button", { name: /^Pause transfer/ }).click();
    await expect(card).toContainText("Paused");
    await card.getByRole("button", { name: /^Resume transfer/ }).click();
    await expect(card).toContainText("Active");
    await card.getByRole("button", { name: /^Cancel transfer/ }).click();
    await card.getByRole("button", { name: "Yes, cancel" }).click();
    await expect(card).toHaveCount(0);
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

test("three wrong OTPs fail the transfer as 'authentication failed' and nothing moves", async ({ browser }) => {
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  try {
    await activatedCustomer(a);
    await activatedCustomer(b);
    await addBeneficiary(a, { kind: "INTERNAL", accountNumber: await primaryAccountNumber(b) });
    const aBefore = await primaryBalancePaise(a);
    const bBefore = await primaryBalancePaise(b);

    await startTransfer(a, /Choose/, "500");
    await reviewAndSend(a, "₹500.00");
    const right = await devOtp(a);
    const wrong = right === "111111" ? "222222" : "111111";
    for (let i = 0; i < 3; i++) {
      await a.getByLabel("One-time password").fill(wrong);
      await a.getByRole("button", { name: "Confirm and pay" }).click();
      if (i < 2) await expect(a.getByRole("alert").filter({ hasText: /isn’t right|attempt/ })).toBeVisible();
    }

    await expect(a.getByTestId("receipt-headline")).toHaveText("₹500.00 didn’t go");
    await expect(a.getByText(/authentication failed/i)).toBeVisible();
    await expect(a.getByTestId("status-pill")).toHaveText("Failed");
    expect(await primaryBalancePaise(a)).toBe(aBefore);
    expect(await primaryBalancePaise(b)).toBe(bBefore);
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

test("after a payment, /alerts lists it and the bell count is above zero", async ({ browser }) => {
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  try {
    await activatedCustomer(a);
    await activatedCustomer(b);
    await addBeneficiary(a, { kind: "INTERNAL", accountNumber: await primaryAccountNumber(b) });

    await startTransfer(a, /Choose/, "300");
    await reviewAndSend(a, "₹300.00");
    await enterOtp(a);
    await expect(a.getByTestId("receipt-headline")).toHaveText("₹300.00 sent");

    // Bell refreshes on the receipt (terminal state) — no navigation needed.
    const bell = a.getByRole("link", { name: /^Alerts, \d+ unread$/ });
    await expect(bell).not.toHaveAttribute("aria-label", "Alerts, 0 unread");

    await a.goto("/alerts");
    await expect(a.getByText(/Money sent to/).first()).toBeVisible();
    await expect(a.getByText("₹300 sent", { exact: false }).first()).toBeVisible();
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

test("comfort mode: simple home with 4 actions; a transfer above ₹50,000 needs a second confirmation", async ({ page }) => {
  await activatedCustomer(page);
  // A second own account, so ₹60,000 can move without the new-payee cap.
  const opened = await page.request.post(`${API_URL}/banking/accounts`, {
    data: { type: "CURRENT" },
    headers: { "Idempotency-Key": `pw-${Date.now()}-${Math.floor(Math.random() * 1e9)}` },
  });
  expect(opened.ok(), await opened.text()).toBe(true);

  await page.goto("/dashboard");
  await page.getByRole("button", { name: "A+", exact: true }).first().click();
  const actions = page.getByRole("navigation", { name: "Main actions" });
  await expect(actions).toBeVisible();
  for (const name of ["Send money", "Pay bills", "Balance", /^Call /]) {
    await expect(actions.getByRole("link", { name })).toBeVisible();
  }
  await expect(actions.getByRole("link")).toHaveCount(4);
  // Comfort: "Call us" in the header at every width.
  await expect(page.getByRole("link", { name: /^Call us/ })).toBeVisible();

  const before = await primaryBalancePaise(page);
  await startTransfer(page, /Own account · Current/, "60000");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Review" }).click();
  const send = page.getByRole("button", { name: "Send ₹60,000.00" });
  await expect(send).toBeDisabled();
  await page.getByLabel(/Yes, I want to send ₹60,000.00/).check();
  await expect(send).toBeEnabled();
  await send.click();
  await enterOtp(page);
  await expect(page.getByTestId("receipt-headline")).toHaveText("₹60,000.00 sent");
  await expect(page.getByTestId("status-pill")).toHaveText("Money sent");
  expect(await primaryBalancePaise(page)).toBe(before - 60_000_00);
});

test("external NEFT shows Processing on the receipt, then Success without navigating", async ({ page }) => {
  test.setTimeout(240_000);
  await activatedCustomer(page);
  await addBeneficiary(page, { kind: "EXTERNAL", name: "Ravi Kumar", accountNumber: "50100012345678", ifsc: "HDFC0001234" });

  await startTransfer(page, /Ravi Kumar/, "1000");
  await page.locator("#mode-NEFT").check();
  await reviewAndSend(page, "₹1,000.00");
  await enterOtp(page);

  const pill = page.getByTestId("status-pill");
  await expect(pill).toHaveText("Processing");
  await expect(page.getByText("usually within a minute (sandbox)")).toBeVisible();
  // Sandbox: 60s settlement delay + up to a 30s scheduler tick + a 5s poll.
  await expect(pill).toHaveText("Success", { timeout: 120_000 });
  await expect(page.getByTestId("receipt-headline")).toHaveText("₹1,000.00 sent");
});

// Depends on the new backend contract: schedule OTP resend (capped at 3) and
// 200 { status: "CANCELLED", failureReason: "AUTHENTICATION_FAILED" } on the 3rd wrong OTP.
test("schedule OTP: resend works, the 4th resend is refused, three wrong codes mean 'not set up'", async ({ browser }) => {
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  try {
    await activatedCustomer(a);
    await activatedCustomer(b);
    await addBeneficiary(a, { kind: "INTERNAL", accountNumber: await primaryAccountNumber(b) });

    await a.goto("/payments?tab=scheduled");
    await a.getByRole("button", { name: "Schedule a transfer" }).click();
    await a.getByLabel("Amount (₹)").fill("1500");
    const start = await sandboxDateIn(a, 60);
    await a.getByLabel("Schedule date").fill(start);
    await a.getByRole("button", { name: "Continue" }).click();
    await devOtp(a);
    await expect(a.getByText(/cancel and set up the schedule again/)).toHaveCount(0);

    // Scope to the OTP form: Next.js's route announcer is also role="alert".
    const otpForm = a.locator("form").filter({ has: a.getByLabel("One-time password") });
    const resend = otpForm.getByRole("button", { name: /Resend code|Send a new code/ });
    for (let i = 0; i < 3; i++) {
      await resend.click();
      await expect(otpForm.getByRole("alert")).toHaveCount(0);
    }
    await resend.click();
    await expect(otpForm.getByRole("alert")).toBeVisible();

    const right = await devOtp(a);
    const wrong = right === "111111" ? "222222" : "111111";
    for (let i = 0; i < 3; i++) {
      await a.getByLabel("One-time password").fill(wrong);
      await a.getByRole("button", { name: "Confirm schedule" }).click();
      if (i < 2) await expect(a.getByRole("alert").filter({ hasText: /isn’t right|attempt/ })).toBeVisible();
    }
    await expect(a.getByTestId("schedule-failed")).toHaveText("Schedule not set up — authentication failed.");
    await expect(a.getByRole("status").filter({ hasText: "Scheduled" })).toHaveCount(0);
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});
