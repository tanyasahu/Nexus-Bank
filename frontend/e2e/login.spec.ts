import { test, expect } from "@playwright/test";

// UI-only checks that don't require a live backend: copy, fields, and
// client-side validation exactly as specified in ui-reference.txt p.3
// and technical-design.md §7. Flows that need a real API response
// (successful login, error messages from the backend) live in
// login-api.spec.ts and are skipped unless TEST_API_URL is reachable.

test.describe("Login page — static UI", () => {
  test("renders the sign-in form matching the design reference", async ({ page }) => {
    await page.goto("/login");

    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await expect(page.getByText("New to NEXUS?")).toBeVisible();
    await expect(page.getByRole("link", { name: "Open an account" })).toHaveAttribute(
      "href",
      "/register"
    );

    await expect(page.getByLabel("Customer ID or mobile number")).toBeVisible();
    await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Forgot password?" })).toHaveAttribute(
      "href",
      "/forgot-password"
    );
    await expect(page.getByLabel("Remember my Customer ID")).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();
  });

  test("password field is masked by default and toggles with Show/Hide", async ({ page }) => {
    await page.goto("/login");
    const password = page.getByLabel("Password", { exact: true });
    await expect(password).toHaveAttribute("type", "password");

    await page.getByRole("button", { name: "Show" }).click();
    await expect(password).toHaveAttribute("type", "text");

    await page.getByRole("button", { name: "Hide" }).click();
    await expect(password).toHaveAttribute("type", "password");
  });

  test("requires both fields before submit (HTML5 validation)", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: "Continue" }).click();
    // Native required-field validation blocks submission; the API client
    // must never be called with empty credentials.
    const idField = page.getByLabel("Customer ID or mobile number");
    await expect(idField).toHaveJSProperty("validity.valid", false);
  });
});
