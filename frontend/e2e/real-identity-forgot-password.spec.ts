import { test, expect } from "@playwright/test";

/**
 * UI-only (API mocked): forgot password in keycloak mode (Real identity TD §4.5, §9).
 * No devToken in the response: the screen adds "Check your inbox for a reset link."
 * and never routes to /reset-password. Unmocked calls get a 404, never the live backend.
 */
const API = process.env.API_URL ?? "http://localhost:3001";

test("no devToken: generic message plus 'check your inbox', no navigation to reset", async ({ page }) => {
  let body: string | null = null;
  await page.route(`${API}/**`, (route) => {
    const url = new URL(route.request().url());
    const key = `${route.request().method()} ${url.pathname}`;
    if (key === "POST /auth/forgot-password") {
      body = route.request().postData();
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ message: "If that email or mobile number is registered, a reset link has been sent." }),
      });
    }
    if (key === "GET /auth/config") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ identityProvider: "keycloak", smsOtpProvider: "twilio" }) });
    }
    return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ statusCode: 404, message: `No mock for ${key}` }) });
  });

  await page.goto("/forgot-password");
  await page.getByLabel("Email or mobile number").fill("asha.rao@example.com");
  await page.getByRole("button", { name: "Send reset link" }).click();

  await expect(page.getByText("If an account matches asha.rao@example.com, we've sent reset instructions.")).toBeVisible();
  await expect(page.getByText("Check your inbox for a reset link.")).toBeVisible();
  expect(JSON.parse(body ?? "null")).toEqual({ email: "asha.rao@example.com" });
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/forgot-password$/);
});
