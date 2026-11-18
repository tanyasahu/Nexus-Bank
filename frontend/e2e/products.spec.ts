import { test, expect, type Page, type Route } from "@playwright/test";

/**
 * Module 03 UI-only checks (TD §13 "Playwright UI-only"): the API is mocked
 * with fixed responses shaped exactly like TD §5, so no backend is needed.
 * Full-stack behaviour lives in cards-api / loans-api / deposits-api specs.
 */

const API = process.env.API_URL ?? "http://localhost:3001";

const ACCOUNT = {
  id: "acc-1",
  accountNumberMasked: "XXXX XXXX 4821",
  type: "SAVINGS",
  status: "ACTIVE",
  isPrimary: true,
  balancePaise: 86_241_518,
  availablePaise: 86_241_518,
  overdraftLimitPaise: 0,
  holdPaise: 0,
  interestRateBps: 350,
  ifsc: "NXBK0000123",
};

function overview(comfort: boolean) {
  return {
    customer: {
      firstName: "Aarav",
      lastName: "Kapoor",
      customerNumber: "NX 8842 1937",
      upiId: null,
      tier: "PRIVILEGE",
      comfortMode: comfort,
      comfortPrompted: true,
      age: 35,
      rm: null,
    },
    totals: { totalBalancePaise: 86_241_518, changeThisMonthPaise: 0, depositsPaise: 50_000_000, relationshipValuePaise: 136_241_518 },
    accounts: [ACCOUNT],
    recent: [],
    comingUp: [
      { kind: "EMI", title: "Personal Loan EMI", amountPaise: 1_949_900, date: "2026-11-25", autoPay: true },
      { kind: "CARD_BILL", title: "Credit card bill", amountPaise: 3_842_000, date: "2026-11-20", autoPay: false },
    ],
    unreadAlerts: 0,
  };
}

const CONTROLS = {
  onlineEnabled: true,
  internationalEnabled: false,
  contactlessEnabled: true,
  limits: { atmPaise: 5_000_000, posPaise: 10_000_000, onlinePaise: 10_000_000, contactlessPaise: 1_000_000 },
  maxLimits: { atmPaise: 10_000_000, posPaise: 50_000_000, onlinePaise: 50_000_000, contactlessPaise: 5_000_000 },
  contactlessPerTxnCapPaise: 500_000,
};

const DEBIT = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "DEBIT",
  product: "PLATINUM_DEBIT",
  productName: "Platinum Debit Card",
  status: "ACTIVE",
  panLast4: "4417",
  holderName: "AARAV KAPOOR",
  expiry: "11/29",
  network: "SANDBOX",
  linkedAccount: { id: "acc-1", type: "SAVINGS", accountNumberMasked: "XXXX XXXX 4821" },
  credit: null,
};

const CREDIT = {
  id: "22222222-2222-4222-8222-222222222222",
  kind: "CREDIT",
  product: "SIGNATURE_CREDIT",
  productName: "Signature Credit Card",
  status: "ACTIVE",
  panLast4: "5521",
  holderName: "AARAV KAPOOR",
  expiry: "08/30",
  network: "SANDBOX",
  linkedAccount: null,
  credit: {
    limitPaise: 30_000_000,
    availablePaise: 26_158_000,
    outstandingPaise: 3_842_000,
    toPayPaise: 3_842_000,
    minimumDuePaise: 192_100,
    dueDate: "2026-11-20",
    overdue: false,
  },
};

const detail = (c: typeof DEBIT | typeof CREDIT, over: Record<string, unknown> = {}) => ({
  ...c,
  issuedAt: "2026-11-01T10:00:00.000Z",
  pinSetAt: null,
  replacesCardId: null,
  controls: c.kind === "CREDIT" ? { ...CONTROLS, limits: { ...CONTROLS.limits, atmPaise: 0 }, maxLimits: { ...CONTROLS.maxLimits, atmPaise: 0 } } : CONTROLS,
  usageToday: { atmPaise: 0, posPaise: 120_000, onlinePaise: 0, contactlessPaise: 0 },
  ...over,
});

const LOAN_PRODUCTS = [
  { code: "PL", name: "Personal Loan", tagline: "For weddings, travel, renovation or emergencies", rateFromBps: 1049, maxAmountPaise: 400_000_000, minAmountPaise: 5_000_000, minTenureMonths: 12, maxTenureMonths: 72, processingFee: { kind: "PERCENT", bps: 100, amountPaise: null }, feeText: "Up to 1%", tenureText: "12–72 months" },
  { code: "HL", name: "Home Loan", tagline: "Buy, build or renovate. Balance transfer available", rateFromBps: 835, maxAmountPaise: 10_000_000_000, minAmountPaise: 50_000_000, minTenureMonths: 12, maxTenureMonths: 360, processingFee: { kind: "PERCENT", bps: 35, amountPaise: null }, feeText: "0.35%", tenureText: "Up to 30 years" },
  { code: "VL", name: "Vehicle Loan", tagline: "New or used cars and two-wheelers, up to 100% on-road", rateFromBps: 890, maxAmountPaise: 1_000_000_000, minAmountPaise: 10_000_000, minTenureMonths: 12, maxTenureMonths: 84, processingFee: { kind: "FLAT", bps: null, amountPaise: 499_900 }, feeText: "₹4,999", tenureText: "Up to 7 years" },
  { code: "ED", name: "Education Loan", tagline: "India and abroad. Moratorium during course + 1 year", rateFromBps: 925, maxAmountPaise: 1_500_000_000, minAmountPaise: 5_000_000, minTenureMonths: 12, maxTenureMonths: 180, processingFee: { kind: "NIL", bps: null, amountPaise: null }, feeText: "Nil", tenureText: "Up to 15 years" },
];

const DEPOSIT_PRODUCTS = [
  { code: "REGULAR_FD", name: "Regular FD", payoutOptions: ["CUMULATIVE", "QUARTERLY"], minAmountPaise: 1_000_000, maxAmountPaise: null, tenureText: "7 d–10 yr", rateText: "6.25–7.25%", prematureAllowed: true, available: true, unavailableReason: null },
  { code: "TAX_SAVER_FD", name: "Tax Saver FD", payoutOptions: ["CUMULATIVE", "QUARTERLY"], minAmountPaise: 1_000_000, maxAmountPaise: 15_000_000, tenureText: "5 yr lock-in", rateText: "7.00%", prematureAllowed: false, available: true, unavailableReason: null },
  { code: "RECURRING", name: "Recurring Deposit", payoutOptions: ["CUMULATIVE"], minAmountPaise: 50_000, maxAmountPaise: 10_000_000, tenureText: "6–120 months", rateText: "6.75–7.25%", prematureAllowed: true, available: true, unavailableReason: null },
  { code: "SWEEP_FD", name: "Sweep FD", payoutOptions: [], minAmountPaise: 0, maxAmountPaise: null, tenureText: "12 months", rateText: "6.80%", prematureAllowed: false, available: false, unavailableReason: "Not available in this sandbox" },
];

const TAX_SAVER = {
  id: "33333333-3333-4333-8333-333333333333",
  depositNumber: "0042187733",
  product: "TAX_SAVER_FD",
  productName: "Tax Saver FD",
  payout: "QUARTERLY",
  rateBps: 700,
  principalPaise: 15_000_000,
  paidInPaise: 15_000_000,
  instalmentPaise: null,
  progress: { done: 33, total: 60, unit: "months" },
  openedOn: "2024-02-08",
  maturityDate: "2029-02-08",
  projectedMaturityPaise: 15_000_000,
  status: "ACTIVE",
};

type Handler = (route: Route, url: URL, method: string) => unknown;

/** Routes every API call to a fixed JSON response; unknown routes 404 so a missing mock shows up as an error. */
async function mockApi(page: Page, { comfort = false, extra = {} as Record<string, Handler> } = {}) {
  const calls: string[] = [];
  await page.route(`${API}/**`, async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const key = `${method} ${url.pathname}`;
    calls.push(key);
    const body = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    for (const [pattern, handler] of Object.entries(extra)) {
      if (new RegExp(`^${pattern}$`).test(key)) {
        const r = handler(route, url, method);
        return body(200, r);
      }
    }
    const fixed: Record<string, unknown> = {
      "GET /banking/overview": overview(comfort),
      "GET /banking/insights": { monthly: [], categories: [], savedPaise: 0, savedPercent: 0, note: null },
      "GET /banking/notifications": { items: [], unread: 0 },
      "GET /banking/limits": { dailyLimitPaise: 100_000_000, usedTodayPaise: 0, impsMaxPaise: 50_000_000, impsFeePaise: 590, rtgsMinPaise: 20_000_000, newBeneficiaryCapPaise: 5_000_000, upiMaxPaise: 10_000_000 },
      "GET /products/summary": {
        cards: { debitCount: 1, creditCount: 1 },
        creditCard: { cardId: CREDIT.id, panLast4: "5521", holderName: "AARAV KAPOOR", expiry: "08/30", toPayPaise: 3_842_000, payByDate: "2026-11-20", overdue: false },
        loans: [],
        deposits: { fixedCount: 1, recurringCount: 0, principalInvestedPaise: 15_000_000, interestEarnedPaise: 0, maturityValuePaise: 15_000_000, averageRateBps: 700, nextMaturityDate: "2029-02-08" },
        comingUp: [],
      },
      "GET /products/sandbox-score": { score: 784, label: "Sandbox score", note: "A simulated credit score for this demo. No credit bureau was contacted." },
      "GET /cards": [DEBIT, CREDIT],
      [`GET /cards/${DEBIT.id}`]: detail(DEBIT),
      [`GET /cards/${CREDIT.id}`]: detail(CREDIT),
      [`GET /cards/${DEBIT.id}/activity`]: { items: [], total: 0 },
      [`GET /cards/${CREDIT.id}/activity`]: { items: [], total: 0 },
      [`GET /cards/${CREDIT.id}/statements`]: [],
      "GET /loans/products": LOAN_PRODUCTS,
      "GET /loans/pre-approved": { eligible: true, maxAmountPaise: 120_000_000, minAmountPaise: 5_000_000, rateBps: 1049, minTenureMonths: 12, maxTenureMonths: 72, feeBps: 100 },
      "GET /loans": [],
      "GET /applications": [],
      "GET /deposits": {
        summary: { fixedCount: 1, recurringCount: 0, principalInvestedPaise: 15_000_000, maturityValuePaise: 15_000_000, averageRateBps: 700, nextMaturityDate: "2029-02-08", interestEarnedPaise: 0 },
        items: [TAX_SAVER],
      },
      "GET /deposits/products": DEPOSIT_PRODUCTS,
      "GET /deposits/rates": [
        { product: "REGULAR_FD", fromDays: 7, toDays: 45, rateBps: 625 },
        { product: "RECURRING", fromMonths: 6, toMonths: 11, rateBps: 675 },
      ],
      [`GET /deposits/${TAX_SAVER.id}`]: {
        ...TAX_SAVER,
        linkedAccount: { id: "acc-1", accountNumberMasked: "XXXX XXXX 4821" },
        accruedInterestPaise: 0,
        interestCreditedPaise: 0,
        interestPaidOutPaise: 0,
        prematureAllowed: false,
        lockedUntil: "2029-02-08",
        closedOn: null,
        closingPayoutPaise: null,
        instalments: null,
        transactions: [],
      },
    };
    if (key in fixed) return body(200, fixed[key]);
    return body(404, { statusCode: 404, message: `No mock for ${key}` });
  });
  return calls;
}

async function noSixteenDigitNumber(page: Page) {
  const text = await page.locator("body").innerText();
  expect(text).not.toMatch(/\d{16}|\d{4}[ -]\d{4}[ -]\d{4}[ -]\d{4}/);
}

test.describe("Cards (mocked API)", () => {
  test("My cards shows masked tiles, linked account and the amount due; no full card number anywhere", async ({ page }) => {
    await mockApi(page);
    await page.goto("/cards");
    await expect(page.getByText("1 debit card · 1 credit card")).toBeVisible();
    const tiles = page.getByTestId("card-tile");
    await expect(tiles).toHaveCount(2);
    await expect(page.getByTestId("card-number").first()).toHaveText("•••• •••• •••• 4417");
    await expect(page.getByText("Linked to Savings 4821")).toBeVisible();
    await expect(tiles.nth(1)).toContainText("₹38,420 due 20 Nov");
    for (const tab of ["My cards", "Card details", "Controls & limits", "Block / replace", "Change PIN", "Apply for a card"]) {
      await expect(page.getByRole("navigation", { name: "Cards sections" }).getByText(tab, { exact: true })).toBeVisible();
    }
    await noSixteenDigitNumber(page);
  });

  test("lock toggles to 'Locked by you' and limit validation catches bad steps and maximums", async ({ page }) => {
    let locked = false;
    await mockApi(page, {
      extra: {
        [`POST /cards/${DEBIT.id}/lock`]: () => ((locked = true), detail(DEBIT, { status: "LOCKED" })),
        [`GET /cards/${DEBIT.id}`]: () => detail(DEBIT, { status: locked ? "LOCKED" : "ACTIVE" }),
      },
    });
    await page.goto(`/cards/${DEBIT.id}/controls`);
    await page.getByRole("button", { name: "Lock card" }).click();
    await expect(page.getByText("Locked by you")).toBeVisible();
    await expect(page.getByRole("button", { name: "Unlock card" })).toBeVisible();

    await page.getByLabel("ATM withdrawals (₹)").fill("1500");
    await page.getByRole("button", { name: "Save limits" }).click();
    await expect(page.getByText("Use steps of ₹1,000.")).toBeVisible();
    await page.getByLabel("ATM withdrawals (₹)").fill("200000");
    await page.getByRole("button", { name: "Save limits" }).click();
    await expect(page.getByText("The most you can set is ₹1,00,000.")).toBeVisible();
  });

  test("block needs a reason and a second confirmation, then shows the replacement", async ({ page }) => {
    let blockCalls = 0;
    await mockApi(page, {
      extra: {
        [`POST /cards/${DEBIT.id}/block`]: () => {
          blockCalls++;
          return { blockedCardId: DEBIT.id, replacement: detail(DEBIT, { id: "44444444-4444-4444-8444-444444444444", panLast4: "8820", replacesCardId: DEBIT.id }) };
        },
      },
    });
    await page.goto(`/cards/${DEBIT.id}/block`);
    await expect(page.getByRole("button", { name: "Block card" })).toBeDisabled();
    await page.getByLabel("Lost").check();
    await page.getByRole("button", { name: "Block card" }).click();
    await expect(page.getByText("Block card ••4417 now? This can’t be undone.")).toBeVisible();
    expect(blockCalls).toBe(0);
    await page.getByRole("button", { name: "Yes, block and replace" }).click();
    await expect(page.getByTestId("block-done")).toContainText("Your new card ••8820 is ready");
    expect(blockCalls).toBe(1);
  });

  test("Change PIN rejects a straight run before sending anything", async ({ page }) => {
    let confirms = 0;
    await mockApi(page, {
      extra: {
        [`POST /cards/${DEBIT.id}/pin/request`]: () => ({ actionId: "act-1", status: "AWAITING_OTP", otpExpiresAt: new Date(Date.now() + 300_000).toISOString(), devOtp: "123456" }),
        "POST /product-actions/act-1/confirm": () => ((confirms += 1), { actionId: "act-1", kind: "CARD_PIN_CHANGE", status: "DONE", failureCode: null, result: { pinSetAt: new Date().toISOString() } }),
      },
    });
    await page.goto(`/cards/${DEBIT.id}/pin`);
    await page.getByRole("button", { name: "Send me a code" }).click();
    await page.getByLabel("One-time password").fill("123456");
    await page.getByLabel("New PIN", { exact: true }).fill("1234");
    await page.getByLabel("Confirm new PIN").fill("1234");
    await page.getByRole("button", { name: "Change PIN" }).click();
    await expect(page.getByText("Don’t use a straight run like 1234 or 4321.")).toBeVisible();
    expect(confirms).toBe(0);
    await page.getByLabel("New PIN", { exact: true }).fill("4829");
    await page.getByLabel("Confirm new PIN").fill("4829");
    await page.getByRole("button", { name: "Change PIN" }).click();
    await expect(page.getByTestId("pin-done")).toContainText("PIN changed");
    // PINs must not linger in state: going back to the form shows empty inputs.
    await page.reload();
    await page.getByRole("button", { name: "Send me a code" }).click();
    await expect(page.getByLabel("New PIN", { exact: true })).toHaveValue("");
    await expect(page.getByLabel("Confirm new PIN")).toHaveValue("");
  });
});

test.describe("Loans (mocked API)", () => {
  test("marketplace shows the design's product texts and the pre-approved banner, labelled as a sandbox score", async ({ page }) => {
    await mockApi(page);
    await page.goto("/loans");
    await expect(page.getByText("0 active loans · ₹0 outstanding")).toBeVisible();
    await expect(page.getByTestId("sandbox-score")).toHaveText("Sandbox score 784");
    await expect(page.getByTestId("preapproved-banner")).toContainText("Pre-approved personal loan up to ₹12,00,000");
    await expect(page.getByTestId("preapproved-banner")).toContainText("From 10.49% p.a. · money in your account in 10 seconds · no documents");
    const tiles = page.getByTestId("loan-product");
    await expect(tiles).toHaveCount(4);
    const expected = [
      ["Personal Loan", "For weddings, travel, renovation or emergencies", "10.49%", "₹40 L", "12–72 months", "Up to 1%"],
      ["Home Loan", "Buy, build or renovate. Balance transfer available", "8.35%", "₹10 Cr", "Up to 30 years", "0.35%"],
      ["Vehicle Loan", "New or used cars and two-wheelers, up to 100% on-road", "8.90%", "₹1 Cr", "Up to 7 years", "₹4,999"],
      ["Education Loan", "India and abroad. Moratorium during course + 1 year", "9.25%", "₹1.5 Cr", "Up to 15 years", "Nil"],
    ];
    for (const [i, texts] of expected.entries()) for (const t of texts) await expect(tiles.nth(i)).toContainText(t);
    await expect(page.locator("body")).not.toContainText("CIBIL");
  });

  test("EMI calculator updates when the amount changes", async ({ page }) => {
    await mockApi(page, {
      extra: {
        "GET /loans/emi": (_r, url) => {
          const p = Number(url.searchParams.get("amountPaise"));
          return { emiPaise: Math.ceil(p / 36 / 100) * 100, totalInterestPaise: 0, totalPayablePaise: p, schedulePreview: [] };
        },
      },
    });
    await page.goto("/loans/emi?product=PL");
    await page.getByLabel("Loan amount (₹)").fill("360000");
    await page.getByLabel("Tenure (months)").first().fill("36");
    await expect(page.getByTestId("emi-value")).toHaveText("₹10,000");
    await page.getByLabel("Loan amount (₹)").fill("720000");
    await expect(page.getByTestId("emi-value")).toHaveText("₹20,000");
  });

  test("apply wizard rejects an amount outside the product range", async ({ page }) => {
    await mockApi(page, { extra: { "GET /loans/emi": () => ({ emiPaise: 100_000, totalInterestPaise: 0, totalPayablePaise: 0, schedulePreview: [] }) } });
    await page.goto("/loans/apply?product=PL");
    await page.getByLabel("Loan amount (₹)").fill("10000");
    await page.getByLabel("Tenure (months)").fill("36");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText("Choose an amount from ₹50,000 to ₹40,00,000.")).toBeVisible();
    await page.getByLabel("Loan amount (₹)").fill("500000");
    await page.getByLabel("Tenure (months)").fill("100");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText("Choose a tenure from 12 to 72 months.")).toBeVisible();
  });
});

test.describe("Deposits (mocked API)", () => {
  test("list shows the summary header and tiles; Sweep FD is shown as unavailable", async ({ page }) => {
    await mockApi(page);
    await page.goto("/deposits");
    await expect(page.getByText("1 fixed · 0 recurring · ₹1,50,000 invested · ₹0 interest earned")).toBeVisible();
    await expect(page.getByTestId("principal-invested")).toContainText("₹1,50,000");
    await page.goto("/deposits/new");
    const sweep = page.getByTestId("deposit-type-SWEEP_FD");
    await expect(sweep).toBeDisabled();
    await expect(sweep).toContainText("Not available in this sandbox");
  });

  test("create shows a live quote and, in comfort mode, asks to confirm twice above ₹50,000", async ({ page }) => {
    await mockApi(page, {
      comfort: true,
      extra: {
        "GET /deposits/quote": (_r, url) => ({
          rateBps: 700,
          openedOn: "2026-11-18",
          maturityDate: "2027-11-18",
          projectedMaturityPaise: Math.round(Number(url.searchParams.get("amountPaise")) * 1.0719),
          projectedInterestPaise: 0,
          quarterlyPayoutEstimatePaise: null,
          taxSaverRemainingThisFyPaise: null,
        }),
      },
    });
    await page.goto("/deposits/new");
    await page.getByLabel("Amount (₹)").fill("100000");
    await expect(page.getByTestId("quote-rate")).toHaveText("7.00% p.a.");
    await expect(page.getByTestId("quote-maturity")).toHaveText("₹1,07,190.00");
    await page.getByRole("button", { name: "Review" }).click();
    const open = page.getByRole("button", { name: /Open deposit/ });
    await expect(open).toBeDisabled();
    await page.getByLabel(/Yes, I want to send ₹1,00,000.00/).check();
    await expect(open).toBeEnabled();
  });

  test("Tax Saver FD can't be withdrawn early and says until when", async ({ page }) => {
    await mockApi(page);
    await page.goto(`/deposits/${TAX_SAVER.id}/withdraw`);
    await expect(page.getByTestId("withdraw-unavailable")).toContainText("Tax Saver FDs can’t be withdrawn early. Locked until 08 Feb 2029.");
    await page.goto(`/deposits/${TAX_SAVER.id}`);
    await expect(page.getByTestId("withdraw-locked")).toContainText("locked until 08 Feb 2029");
  });
});

test.describe("Dashboard and accounts (mocked API)", () => {
  test("comfort home: the card bill says 'Please pay … by', an EMI says 'will be paid automatically'", async ({ page }) => {
    await mockApi(page, { comfort: true });
    await page.goto("/dashboard");
    const items = page.getByTestId("coming-up-item");
    await expect(items.filter({ hasText: "Credit card bill" })).toHaveText(/^Please pay Credit card bill ₹38,420 by Friday,? 20 November\.$/);
    await expect(items.filter({ hasText: "Personal Loan EMI" })).toHaveText(/will be paid automatically\.$/);
  });

  test("coming-up items without autoPay, or a card bill with autoPay false, never say 'automatically'", async ({ page }) => {
    for (const comfort of [true, false]) {
      const ov = overview(comfort);
      ov.comingUp = [
        { kind: "EMI", title: "Mystery EMI", amountPaise: 100_000, date: "2026-11-25" } as never,
        { kind: "CARD_BILL", title: "Credit card bill", amountPaise: 3_842_000, date: "2026-11-20", autoPay: false },
      ];
      await mockApi(page, { comfort, extra: { "GET /banking/overview": () => ov } });
      await page.goto("/dashboard");
      const items = page.getByTestId("coming-up-item");
      await expect(items).toHaveCount(2);
      await expect(items.filter({ hasText: "Mystery EMI" })).toBeVisible();
      await expect(page.getByText(/automatically/i)).toHaveCount(0);
      await page.unroute(`${API}/**`);
    }
  });

  test("standard dashboard shows the credit card widget and empty loan/deposit states link to the right place", async ({ page }) => {
    await mockApi(page);
    await page.goto("/dashboard");
    const cc = page.getByTestId("credit-card-widget");
    await expect(cc).toContainText("•••• •••• •••• 5521");
    await expect(cc.getByRole("link", { name: "Pay card bill" })).toHaveAttribute("href", `/cards/${CREDIT.id}/pay`);
    await expect(page.getByTestId("loans-widget").getByRole("link", { name: "Apply for a loan" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Quick actions" }).getByRole("link", { name: "Open a deposit" })).toHaveAttribute("href", "/deposits/new");
  });

  test("My Accounts shows relationship value, deposits, investments placeholder and tier", async ({ page }) => {
    await mockApi(page);
    await page.goto("/accounts");
    await expect(page.getByTestId("relationship-value")).toHaveText("₹13,62,415");
    await expect(page.getByTestId("deposits-total")).toHaveText("₹5,00,000");
    await expect(page.getByText("Coming in a later module")).toBeVisible();
  });

  test("not-activated customer opening /loans is sent to onboarding (backend 403 decides)", async ({ page }) => {
    await page.route(`${API}/**`, (route) =>
      route.fulfill(
        route.request().url().includes("/kyc/")
          ? { status: 200, contentType: "application/json", body: "{}" }
          : { status: 403, contentType: "application/json", body: JSON.stringify({ message: "denied" }) },
      ),
    );
    await page.goto("/loans");
    await expect(page).toHaveURL(/\/onboarding\/status/);
  });
});

test.describe("Phone width (mocked API)", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  for (const path of ["/cards", `/cards/${CREDIT.id}`, "/loans", "/deposits", "/deposits/new"]) {
    test(`no horizontal overflow on ${path}`, async ({ page }) => {
      await mockApi(page);
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const { scroll, vw } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth }));
      expect(scroll).toBeLessThanOrEqual(vw);
    });
  }
});
