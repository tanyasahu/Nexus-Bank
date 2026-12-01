import { test, expect, type Page } from "@playwright/test";

/**
 * UI-only (API mocked): Module 07 real-identity onboarding (Real identity TD §4.4, §5, §9).
 * In keycloak / twilio mode the send responses carry no devToken / devOtp: the
 * screens must say where the link / code went and never show or prefill a code.
 *
 * Every API call is answered here; anything unmocked gets a 404, never the live backend.
 */
const API = process.env.API_URL ?? "http://localhost:3001";

type Hit = { status: number; body: unknown };
type Mocks = Record<string, Hit | Hit[]>;

const KYC_STATUS = { emailVerified: true, mobileVerified: false, kycStatus: "NOT_STARTED", activated: false, latestKycSubmission: null };
const REAL_CONFIG = { identityProvider: "keycloak", smsOtpProvider: "twilio" };

/** Arrays are answered in order (last one repeats). Returns the recorded requests. */
async function mock(page: Page, extra: Mocks) {
  const calls: { key: string; body: string | null }[] = [];
  const counters: Record<string, number> = {};
  await page.route(`${API}/**`, (route) => {
    const url = new URL(route.request().url());
    const key = `${route.request().method()} ${url.pathname}`;
    calls.push({ key, body: route.request().postData() });
    const fixed: Mocks = {
      "GET /auth/config": { status: 200, body: REAL_CONFIG },
      "GET /kyc/status": { status: 200, body: KYC_STATUS },
      ...extra,
    };
    let hit = fixed[key];
    if (Array.isArray(hit)) {
      const i = counters[key] ?? 0;
      counters[key] = i + 1;
      hit = hit[Math.min(i, hit.length - 1)];
    }
    const res = hit ?? { status: 404, body: { statusCode: 404, message: `No mock for ${key}` } };
    return route.fulfill({ status: res.status, contentType: "application/json", body: JSON.stringify(res.body) });
  });
  return calls;
}

async function rememberContact(page: Page) {
  await page.addInitScript(() => {
    window.sessionStorage.setItem("nexus_signup_contact", JSON.stringify({ email: "asha.rao@example.com", mobile: "9876543210" }));
  });
}

const EMAIL_SENT = { status: 200, body: { state: "PENDING", delivery: "EMAIL", expiresInSeconds: 86400 } };
const NOT_YET = {
  status: 400,
  body: { statusCode: 400, code: "EMAIL_NOT_YET_VERIFIED", message: "We haven't seen the link clicked yet. Open the email we sent, then try again." },
};

test.describe("Verify email without devToken", () => {
  test("says where the link went; the button confirms with an empty body and moves on", async ({ page }) => {
    await rememberContact(page);
    const calls = await mock(page, {
      "POST /verification/email/send": EMAIL_SENT,
      "POST /verification/email/confirm": { status: 200, body: { state: "VERIFIED" } },
    });
    await page.goto("/onboarding/verify-email");
    await expect(page.getByText("We've emailed a verification link to asha.rao@example.com. Open it, then come back here.")).toBeVisible();
    await expect(page.getByLabel("Verification code")).toHaveCount(0);
    await expect(page.getByTestId("dev-email-token")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Resend email" })).toBeVisible();

    await page.getByRole("button", { name: "I've verified my email" }).click();
    await expect(page).toHaveURL(/\/onboarding\/status/);
    const confirm = calls.find((c) => c.key === "POST /verification/email/confirm");
    expect(JSON.parse(confirm?.body ?? "null")).toEqual({});
  });

  test("?returned=1 confirms automatically without sending another email", async ({ page }) => {
    const calls = await mock(page, {
      "POST /verification/email/send": EMAIL_SENT,
      "POST /verification/email/confirm": { status: 200, body: { state: "VERIFIED" } },
    });
    await page.goto("/onboarding/verify-email?returned=1");
    await expect(page).toHaveURL(/\/onboarding\/status/);
    expect(calls.filter((c) => c.key === "POST /verification/email/confirm")).toHaveLength(1);
    expect(calls.filter((c) => c.key === "POST /verification/email/send")).toHaveLength(0);
  });

  test("EMAIL_NOT_YET_VERIFIED shows the API message and stays on the page", async ({ page }) => {
    await mock(page, {
      "POST /verification/email/send": EMAIL_SENT,
      "POST /verification/email/confirm": NOT_YET,
    });
    await page.goto("/onboarding/verify-email");
    await page.getByRole("button", { name: "I've verified my email" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "We haven't seen the link clicked yet. Open the email we sent, then try again." })).toBeVisible();
    await expect(page).toHaveURL(/\/onboarding\/verify-email/);
  });

  test("?returned=1 with EMAIL_NOT_YET_VERIFIED shows the message and the buttons", async ({ page }) => {
    await mock(page, { "POST /verification/email/confirm": NOT_YET });
    await page.goto("/onboarding/verify-email?returned=1");
    await expect(page.getByRole("alert").filter({ hasText: "We haven't seen the link clicked yet. Open the email we sent, then try again." })).toBeVisible();
    await expect(page.getByRole("button", { name: "I've verified my email" })).toBeVisible();
  });
});

test.describe("Verify mobile without devOtp", () => {
  test("shows the masked number and no code", async ({ page }) => {
    await rememberContact(page);
    await mock(page, { "POST /verification/mobile/send-otp": { status: 200, body: { state: "PENDING", expiresInSeconds: 600 } } });
    await page.goto("/onboarding/verify-mobile");
    await expect(page.getByTestId("otp-sent-to")).toHaveText("We've sent a code to +91 ••••••3210");
    await expect(page.getByTestId("dev-mobile-otp")).toHaveCount(0);
    await expect(page.getByText("Sandbox:")).toHaveCount(0);
    await expect(page.getByLabel("Digit 1")).toHaveValue("");
  });

  test("a provider error shows the API message", async ({ page }) => {
    await mock(page, {
      "POST /verification/mobile/send-otp": {
        status: 400,
        body: { statusCode: 400, code: "MOBILE_NOT_ALLOWED_ON_TRIAL", message: "This demo can only text phone numbers verified in the Twilio trial account." },
      },
    });
    await page.goto("/onboarding/verify-mobile");
    await expect(page.getByRole("alert").filter({ hasText: "This demo can only text phone numbers verified in the Twilio trial account." })).toBeVisible();
    await expect(page.getByTestId("dev-mobile-otp")).toHaveCount(0);
  });

  test("a wrong code shows the API message", async ({ page }) => {
    await mock(page, {
      "POST /verification/mobile/send-otp": { status: 200, body: { state: "PENDING", expiresInSeconds: 600 } },
      "POST /verification/mobile/confirm-otp": { status: 400, body: { statusCode: 400, message: "Incorrect OTP." } },
    });
    await page.goto("/onboarding/verify-mobile");
    await expect(page.getByTestId("otp-sent-to")).toBeVisible();
    await page.getByLabel("Digit 1").fill("123456");
    await page.getByRole("button", { name: "Verify mobile" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Incorrect OTP." })).toBeVisible();
  });
});
