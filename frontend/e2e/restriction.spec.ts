import { test, expect, type Page } from "@playwright/test";

/**
 * UI-only (API mocked): customer-side freeze experience (Admin TD §6.4, ADR-0029).
 * The banner follows overview.customer.restriction; error codes become plain
 * words; a closed account is told so at login and in the shell.
 */
const API = process.env.API_URL ?? "http://localhost:3001";

const ACCOUNT = {
  id: "acc-1", accountNumberMasked: "XXXX XXXX 4821", type: "SAVINGS", status: "ACTIVE", isPrimary: true,
  balancePaise: 86_241_518, availablePaise: 86_241_518, overdraftLimitPaise: 0, holdPaise: 0, interestRateBps: 350, ifsc: "NXBK0000123",
};

function overview(restriction: string | null, comfort = false) {
  return {
    customer: {
      firstName: "Aarav", lastName: "Kapoor", customerNumber: "NX 8842 1937", upiId: null, tier: "PRIVILEGE",
      comfortMode: comfort, comfortPrompted: true, age: 35, rm: null, restriction,
    },
    totals: { totalBalancePaise: 86_241_518, changeThisMonthPaise: 0, depositsPaise: 0, relationshipValuePaise: 86_241_518 },
    accounts: [ACCOUNT], recent: [], comingUp: [], unreadAlerts: 0,
  };
}

async function mock(page: Page, restriction: string | null, extra: Record<string, { status: number; body: unknown }> = {}, comfort = false) {
  await page.route(`${API}/**`, (route) => {
    const url = new URL(route.request().url());
    const key = `${route.request().method()} ${url.pathname}`;
    const fixed: Record<string, { status: number; body: unknown }> = {
      "GET /banking/overview": { status: 200, body: overview(restriction, comfort) },
      "GET /banking/insights": { status: 200, body: { monthly: [], categories: [], savedPaise: 0, savedPercent: 0, note: null } },
      "GET /banking/notifications": {
        status: 200,
        body: {
          unread: 2,
          items: [
            { id: "n1", kind: "ACCOUNT_RESTRICTED", title: "raw restricted title", body: "Some actions are on hold.", createdAt: "2026-11-18T05:00:00Z", read: false },
            { id: "n2", kind: "ACCOUNT_RESTORED", title: "raw restored title", body: "Everything is back to normal.", createdAt: "2026-11-18T06:00:00Z", read: false },
          ],
        },
      },
      ...extra,
    };
    const hit = fixed[key] ?? { status: 404, body: { statusCode: 404, message: `No mock for ${key}` } };
    return route.fulfill({ status: hit.status, contentType: "application/json", body: JSON.stringify(hit.body) });
  });
}

test.describe("Restriction banner", () => {
  test("DEBIT_FROZEN shows the payments-on-hold banner", async ({ page }) => {
    await mock(page, "DEBIT_FROZEN");
    await page.goto("/dashboard");
    await expect(page.getByTestId("restriction-banner")).toHaveText("Some payments from your account are on hold. Please contact NEXUS support.");
  });

  test("TOTAL_FROZEN shows the frozen banner, larger in comfort mode", async ({ page }) => {
    await mock(page, "TOTAL_FROZEN", {}, true);
    await page.goto("/dashboard");
    const banner = page.getByTestId("restriction-banner");
    await expect(banner).toHaveText("Your account is frozen. Please contact NEXUS support.");
    expect(await banner.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(20);
  });

  test("ACTIVE shows no banner", async ({ page }) => {
    await mock(page, null);
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expect(page.getByTestId("restriction-banner")).toHaveCount(0);
  });

  test("alerts list gives restriction notifications friendly titles", async ({ page }) => {
    await mock(page, null);
    await page.goto("/alerts");
    await expect(page.getByText("Your account has a restriction")).toBeVisible();
    await expect(page.getByText("Your account restriction was lifted")).toBeVisible();
    await expect(page.getByText("raw restricted title")).toHaveCount(0);
  });
});

test.describe("Restriction error codes read as plain words", () => {
  const cases: [string, string][] = [
    ["DEBIT_FROZEN", "Payments from your account are on hold. Please contact NEXUS support."],
    ["ACCOUNT_FROZEN", "Your account is frozen. Please contact NEXUS support."],
    ["CUSTOMER_RESTRICTED", "This isn't available while your account has a restriction. Please contact NEXUS support."],
  ];
  for (const [code, text] of cases) {
    test(`${code} on opening an account`, async ({ page }) => {
      await mock(page, "DEBIT_FROZEN", {
        "POST /banking/accounts": { status: 422, body: { statusCode: 422, code, message: code } },
      });
      await page.goto("/accounts");
      await page.getByRole("button", { name: "Open new account" }).click();
      await page.getByRole("button", { name: /^Open .* account$/ }).click();
      await expect(page.getByRole("alert").filter({ hasText: text })).toBeVisible();
      await expect(page.getByText(code)).toHaveCount(0);
    });
  }

  test("a declined card purchase says account restricted", async ({ page }) => {
    const { cardDeclineText } = await import("../lib/restriction");
    expect(cardDeclineText("ACCOUNT_RESTRICTED", "ACCOUNT_RESTRICTED")).toBe("Card declined: account restricted");
  });
});

test.describe("Closed account", () => {
  test("login says the account is closed and gives the number", async ({ page }) => {
    await page.route(`${API}/**`, (route) =>
      route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ statusCode: 403, code: "ACCOUNT_CLOSED", message: "This account is closed." }) }),
    );
    await page.goto("/login");
    await page.getByLabel("Customer ID or mobile number").fill("NX 8842 1937");
    await page.getByLabel("Password", { exact: true }).fill("Passw0rd!x");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText("This account is closed. Please call us on 1800 266 0055.")).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test("the banking shell shows the closed message instead of redirecting", async ({ page }) => {
    await page.route(`${API}/**`, (route) =>
      route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ statusCode: 403, code: "ACCOUNT_CLOSED", message: "This account is closed." }) }),
    );
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { name: "This account is closed." })).toBeVisible();
    await expect(page.getByRole("link", { name: "1800 266 0055" })).toBeVisible();
    await expect(page).toHaveURL(/\/dashboard/);
  });
});
