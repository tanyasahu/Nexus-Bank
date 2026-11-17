import { test, expect } from "@playwright/test";

test.describe("Registration page — static UI", () => {
  test("step 1 matches the design reference copy and fields", async ({ page }) => {
    await page.goto("/register");

    await expect(page.getByRole("heading", { name: "Create your NEXUS account" })).toBeVisible();
    await expect(page.getByText("Takes about 8 minutes. Keep your PAN and Aadhaar handy.")).toBeVisible();

    await expect(page.getByLabel("First name")).toBeVisible();
    await expect(page.getByLabel("Last name")).toBeVisible();
    await expect(page.getByLabel("Email address")).toBeVisible();
    await expect(page.getByLabel("Mobile number")).toBeVisible();
    await expect(page.getByText("+91")).toBeVisible();
  });

  test("cannot advance to step 2 without filling required step-1 fields", async ({ page }) => {
    await page.goto("/register");
    await page.getByRole("button", { name: "Continue" }).click();
    // Still on step 1 — password field (step 2 only) must not be visible.
    await expect(page.getByLabel("Create password")).toHaveCount(0);
  });

  test("advancing to step 2 shows password + consent + terms copy", async ({ page }) => {
    await page.goto("/register");
    await page.getByLabel("First name").fill("Aarav");
    await page.getByLabel("Last name").fill("Kapoor");
    await page.getByLabel("Email address").fill(`aarav.${Date.now()}@example.com`);
    await page.getByLabel("Mobile number").fill("9820133019");
    await page.getByRole("button", { name: "Continue" }).click();

    await expect(page.getByLabel("Create password")).toBeVisible();
    await expect(page.getByText("Strong · 10+ characters with a number and symbol")).toBeVisible();
    await expect(
      page.getByText(/I agree to the Terms, Privacy Policy and to receive OTPs/)
    ).toBeVisible();

    const createAccount = page.getByRole("button", { name: "Create account" });
    await expect(createAccount).toBeDisabled(); // consent checkbox not yet ticked

    await page.getByLabel(/I agree to the Terms/).check();
    await expect(createAccount).toBeEnabled();
  });

  test("Back button on step 2 returns to step 1 without losing entered data", async ({ page }) => {
    await page.goto("/register");
    await page.getByLabel("First name").fill("Aarav");
    await page.getByLabel("Last name").fill("Kapoor");
    await page.getByLabel("Email address").fill("aarav@example.com");
    await page.getByLabel("Mobile number").fill("9820133019");
    await page.getByRole("button", { name: "Continue" }).click();

    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByLabel("First name")).toHaveValue("Aarav");
    await expect(page.getByLabel("Email address")).toHaveValue("aarav@example.com");
  });
});
