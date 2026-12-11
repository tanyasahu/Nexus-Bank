import { test, expect, type Page, type Route } from "@playwright/test";

/**
 * UI-only (API mocked): web UPI tab on the Module 08 PIN flow (ADR-0043/0044,
 * docs/modules/upi/upi-flow.md). Resolve → review → 6-digit UPI PIN → result;
 * no PIN set → point to the mobile app. Every API call is answered here;
 * anything unmocked gets a 404, never the live backend.
 */
const API = process.env.API_URL ?? "http://localhost:3001";
const ACC = "acc-1";
const PAY_ID = "9b2f4c1e-0a6d-4e7f-8c3b-1d2e3f4a5b6c";

const ACCOUNT = {
  id: ACC, accountNumberMasked: "XXXX XXXX 4821", type: "SAVINGS", nickname: null, status: "ACTIVE", isPrimary: true,
  balancePaise: 86_241_518, availablePaise: 86_241_518, overdraftLimitPaise: 0, holdPaise: 0, interestRateBps: 350, ifsc: "NXBK0000123",
};
const OVERVIEW = {
  customer: {
    firstName: "Aarav", lastName: "Kapoor", customerNumber: "NX 8842 1937", upiId: "aarav.kapoor@nxbk", tier: "PRIVILEGE",
    comfortMode: false, comfortPrompted: true, age: 35, rm: null, restriction: null,
  },
  totals: { totalBalancePaise: 86_241_518, changeThisMonthPaise: 0, depositsPaise: 0, relationshipValuePaise: 86_241_518 },
  accounts: [ACCOUNT], recent: [], comingUp: [], unreadAlerts: 0,
};
const receipt = (status: string, failureCode: string | null = null) => ({
  paymentId: PAY_ID, status, upiRef: "612345678901", amountPaise: 750_00, payeeName: "Riya Sharma",
  payerHandle: "aarav.kapoor@nxbk", payeeHandle: "riya.sharma@nxbk", note: null, source: "MANUAL",
  createdAt: "2026-12-03T05:00:00Z", completedAt: "2026-12-03T05:00:05Z", failureCode,
});

type Hit = { status: number; body: unknown };
type Handler = Hit | ((route: Route) => Hit);

async function mock(page: Page, opts: { pin?: "NOT_SET" | "ACTIVE" | "LOCKED"; extra?: Record<string, Handler> } = {}) {
  const calls: { key: string; body: unknown; headers: Record<string, string> }[] = [];
  await page.route(`${API}/**`, (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const key = `${req.method()} ${url.pathname}`;
    calls.push({ key, body: req.postDataJSON?.() ?? null, headers: req.headers() });
    const fixed: Record<string, Handler> = {
      "GET /banking/overview": { status: 200, body: OVERVIEW },
      "GET /banking/notifications": { status: 200, body: { unread: 0, items: [] } },
      "GET /banking/accounts": { status: 200, body: [ACCOUNT] },
      "GET /banking/limits": {
        status: 200,
        body: { dailyLimitPaise: 100_000_000, usedTodayPaise: 0, impsMaxPaise: 50_000_000, impsFeePaise: 590, rtgsMinPaise: 20_000_000, newBeneficiaryCapPaise: 5_000_000, upiMaxPaise: 10_000_000 },
      },
      "GET /upi/pin/status": { status: 200, body: [{ accountId: ACC, state: opts.pin ?? "ACTIVE" }] },
      "GET /upi/limits": { status: 200, body: { perPaymentPaise: 10_000_000, dailyPaise: 10_000_000, usedTodayPaise: 0 } },
      "GET /upi/resolve": { status: 200, body: { handle: "riya.sharma@nxbk", name: "Riya Sharma", verified: true, flagged: false } },
      "POST /upi/payments": { status: 201, body: { paymentId: PAY_ID, status: "AWAITING_PIN", payeeName: "Riya Sharma", pinExpiresAt: new Date(Date.now() + 300_000).toISOString() } },
      [`POST /upi/payments/${PAY_ID}/authorize`]: { status: 200, body: receipt("SUCCESS") },
      ...opts.extra,
    };
    const h = fixed[key];
    const hit = typeof h === "function" ? h(route) : h ?? { status: 404, body: { statusCode: 404, message: `No mock for ${key}` } };
    return route.fulfill({ status: hit.status, contentType: "application/json", body: JSON.stringify(hit.body) });
  });
  return calls;
}

async function toPinStep(page: Page) {
  await page.goto("/payments/upi");
  await page.getByLabel("UPI ID or mobile number").fill("riya.sharma@nxbk");
  await page.getByRole("button", { name: "Check name" }).click();
  await expect(page.getByText("NEXUS customer", { exact: false })).toBeVisible();
  await page.getByLabel("Amount (₹)").fill("750");
  await page.getByRole("button", { name: "Review" }).click();
  await expect(page.getByRole("heading", { name: "Check before you pay" })).toBeVisible();
  await page.getByRole("button", { name: "Pay ₹750.00" }).click();
  await expect(page.getByLabel("Enter your 6-digit UPI PIN")).toBeVisible();
}

test("pays with the UPI PIN via /upi endpoints and shows success", async ({ page }) => {
  const calls = await mock(page);
  await toPinStep(page);
  await expect(page.getByText(/one-time password/i)).toHaveCount(0);
  await page.getByLabel("Enter your 6-digit UPI PIN").fill("123456");
  await page.getByRole("button", { name: "Confirm and pay" }).click();
  await expect(page.getByTestId("receipt-headline")).toHaveText("₹750.00 sent");
  await expect(page.getByTestId("receipt-reference")).toHaveText("612345678901");

  const create = calls.find((c) => c.key === "POST /upi/payments")!;
  expect(create.body).toMatchObject({ fromAccountId: ACC, payee: "riya.sharma@nxbk", amountPaise: 750_00, source: "MANUAL" });
  expect(create.headers["idempotency-key"]).toBeTruthy();
  const auth = calls.find((c) => c.key.endsWith("/authorize"))!;
  expect(auth.body).toEqual({ pin: "123456" });
  expect(auth.headers["idempotency-key"]).toBeTruthy();
  expect(calls.some((c) => c.key.startsWith("POST /banking/payments") || c.key.includes("/banking/upi"))).toBe(false);
});

test("wrong PIN shows attempts left and stays on the PIN step", async ({ page }) => {
  await mock(page, {
    extra: {
      [`POST /upi/payments/${PAY_ID}/authorize`]: { status: 422, body: { statusCode: 422, code: "UPI_PIN_INVALID", message: "Incorrect UPI PIN. 2 attempt(s) left.", attemptsLeft: 2 } },
    },
  });
  await toPinStep(page);
  await page.getByLabel("Enter your 6-digit UPI PIN").fill("000000");
  await page.getByRole("button", { name: "Confirm and pay" }).click();
  await expect(page.getByRole("alert")).toHaveText("Incorrect UPI PIN. 2 attempt(s) left.");
  await expect(page.getByLabel("Enter your 6-digit UPI PIN")).toBeVisible();
});

for (const [status, failureCode, headline, text] of [
  ["PROCESSING", null, "₹750.00 is on its way", "The payee’s bank is confirming"],
  ["FAILED", "UPI_REMOTE_DECLINED", "₹750.00 didn’t go", "Declined by the payee’s bank. No money was taken."],
  ["REVERSED", null, "₹750.00 returned", "The money is back in your account."],
] as const) {
  test(`shows the ${status} result`, async ({ page }) => {
    await mock(page, {
      extra: {
        [`POST /upi/payments/${PAY_ID}/authorize`]: { status: 200, body: receipt(status, failureCode) },
        [`GET /upi/payments/${PAY_ID}`]: { status: 200, body: receipt(status, failureCode) },
      },
    });
    await toPinStep(page);
    await page.getByLabel("Enter your 6-digit UPI PIN").fill("123456");
    await page.getByRole("button", { name: "Confirm and pay" }).click();
    await expect(page.getByTestId("receipt-headline")).toHaveText(headline);
    await expect(page.getByText(text, { exact: false })).toBeVisible();
  });
}

test("pending result polls until final", async ({ page }) => {
  let polls = 0;
  await mock(page, {
    extra: {
      [`POST /upi/payments/${PAY_ID}/authorize`]: { status: 200, body: receipt("PROCESSING") },
      [`GET /upi/payments/${PAY_ID}`]: () => ({ status: 200, body: receipt(++polls >= 1 ? "SUCCESS" : "PROCESSING") }),
    },
  });
  await toPinStep(page);
  await page.getByLabel("Enter your 6-digit UPI PIN").fill("123456");
  await page.getByRole("button", { name: "Confirm and pay" }).click();
  await expect(page.getByTestId("receipt-headline")).toHaveText("₹750.00 is on its way");
  await expect(page.getByTestId("receipt-headline")).toHaveText("₹750.00 sent", { timeout: 12_000 });
});

test("no UPI PIN: says so, points to the mobile app, and blocks paying", async ({ page }) => {
  await mock(page, { pin: "NOT_SET" });
  await page.goto("/payments/upi");
  await expect(page.getByTestId("upi-pin-not-set")).toContainText("Set it up in the NEXUS mobile app");
  await page.getByLabel("UPI ID or mobile number").fill("riya.sharma@nxbk");
  await page.getByRole("button", { name: "Check name" }).click();
  await page.getByLabel("Amount (₹)").fill("750");
  await expect(page.getByRole("button", { name: "Review" })).toBeDisabled();
});

test("server-side UPI_PIN_NOT_SET on create also points to the mobile app", async ({ page }) => {
  await mock(page, {
    extra: { "POST /upi/payments": { status: 422, body: { statusCode: 422, code: "UPI_PIN_NOT_SET", message: "Set a UPI PIN first." } } },
  });
  await page.goto("/payments/upi");
  await page.getByLabel("UPI ID or mobile number").fill("riya.sharma@nxbk");
  await page.getByRole("button", { name: "Check name" }).click();
  await page.getByLabel("Amount (₹)").fill("750");
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("button", { name: "Pay ₹750.00" }).click();
  await expect(page.getByRole("alert")).toContainText("NEXUS mobile app");
});

test("unknown UPI ID shows the backend's message", async ({ page }) => {
  await mock(page, {
    extra: { "GET /upi/resolve": { status: 422, body: { statusCode: 422, code: "UPI_HANDLE_NOT_FOUND", message: "We couldn’t find this UPI ID." } } },
  });
  await page.goto("/payments/upi");
  await page.getByLabel("UPI ID or mobile number").fill("nobody@nxbk");
  await page.getByRole("button", { name: "Check name" }).click();
  await expect(page.getByRole("alert")).toHaveText("We couldn’t find this UPI ID.");
});
