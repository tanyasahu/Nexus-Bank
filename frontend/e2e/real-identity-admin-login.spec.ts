import { test, expect, type Page } from "@playwright/test";

/**
 * UI-only (API mocked): admin sign-in by mode (Real identity TD §7, §9).
 * keycloak → "Username" / "Password" / "Sign in", POST /admin/auth/login, store the
 * returned id as nexus_admin_id. sandbox → the existing name picker.
 * Every API call is answered here; anything unmocked gets a 404, never the live backend.
 */
const API = process.env.API_URL ?? "http://localhost:3001";

const ME = { id: "adm-ops-1", name: "Neha Kulkarni", role: { code: "OPS", name: "Operations" }, permissions: [] as string[] };
type Hit = { status: number; body: unknown };

async function mock(page: Page, provider: "sandbox" | "keycloak", extra: Record<string, Hit> = {}) {
  const calls: { key: string; body: string | null }[] = [];
  await page.route(`${API}/**`, (route) => {
    const url = new URL(route.request().url());
    const key = `${route.request().method()} ${url.pathname}`;
    calls.push({ key, body: route.request().postData() });
    const fixed: Record<string, Hit> = {
      "GET /auth/config": { status: 200, body: { identityProvider: provider, smsOtpProvider: "sandbox" } },
      "GET /admin/me": { status: 200, body: ME },
      "GET /admin/nav-counts": { status: 200, body: {} },
      ...extra,
    };
    const hit = fixed[key] ?? { status: 404, body: { statusCode: 404, message: `No mock for ${key}` } };
    return route.fulfill({ status: hit.status, contentType: "application/json", body: JSON.stringify(hit.body) });
  });
  return calls;
}

test.describe("Admin login, keycloak mode", () => {
  test("username + password signs in, stores the returned id and leaves the login page", async ({ page }) => {
    const calls = await mock(page, "keycloak", { "POST /admin/auth/login": { status: 200, body: ME } });
    await page.goto("/admin/login");
    await expect(page.getByLabel("Your name")).toHaveCount(0);
    await page.getByLabel("Username").fill("neha.kulkarni");
    await page.getByLabel("Password").fill("correct-horse");
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page).not.toHaveURL(/\/admin\/login/);
    expect(await page.evaluate(() => window.localStorage.getItem("nexus_admin_id"))).toBe("adm-ops-1");
    const login = calls.find((c) => c.key === "POST /admin/auth/login");
    expect(JSON.parse(login?.body ?? "null")).toEqual({ username: "neha.kulkarni", password: "correct-horse" });
  });

  test("401 shows the API message and stays on the login page", async ({ page }) => {
    await mock(page, "keycloak", {
      "POST /admin/auth/login": { status: 401, body: { statusCode: 401, code: "ADMIN_SIGNIN_FAILED", message: "Wrong username or password." } },
    });
    await page.goto("/admin/login");
    await page.getByLabel("Username").fill("neha.kulkarni");
    await page.getByLabel("Password").fill("wrong-password");
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page.getByRole("alert").filter({ hasText: "Wrong username or password." })).toBeVisible();
    await expect(page).toHaveURL(/\/admin\/login/);
    expect(await page.evaluate(() => window.localStorage.getItem("nexus_admin_id"))).toBeNull();
  });
});

test.describe("Admin login, sandbox mode", () => {
  test("sandbox /auth/config keeps the name picker", async ({ page }) => {
    await mock(page, "sandbox");
    await page.goto("/admin/login");
    await expect(page.getByLabel("Your name")).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();
    await expect(page.getByLabel("Username")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Sign in" })).toHaveCount(0);
  });

  test("a failing /auth/config falls back to the name picker", async ({ page }) => {
    await mock(page, "sandbox", { "GET /auth/config": { status: 500, body: { statusCode: 500, message: "boom" } } });
    await page.goto("/admin/login");
    await expect(page.getByLabel("Your name")).toBeVisible();
  });
});
