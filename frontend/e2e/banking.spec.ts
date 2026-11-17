import { test, expect } from "@playwright/test";
import { API_URL } from "./helpers";

/**
 * UI-only (API mocked): banking routes follow the backend's ActivatedGuard
 * answer (ADR-0003), not client-side state.
 */
const json = (status: number) => ({ status, contentType: "application/json", body: JSON.stringify({ message: "denied" }) });

test("signed-out visitor opening /dashboard is sent to /login", async ({ page }) => {
  await page.route(`${API_URL}/**`, (route) => route.fulfill(json(401)));
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);
});

test("signed-in but not-activated customer opening /accounts is sent to onboarding", async ({ page }) => {
  await page.route(`${API_URL}/**`, (route) =>
    route.fulfill(route.request().url().includes("/banking/") ? json(403) : { status: 200, contentType: "application/json", body: "{}" }),
  );
  await page.goto("/accounts");
  await expect(page).toHaveURL(/\/onboarding\/status/);
});
