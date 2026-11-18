import { test, expect } from "@playwright/test";

test.describe("Registration page — static UI", () => {
  test("matches the design reference copy and fields", async ({ page }) => {
    await page.goto("/register");

    await expect(page.getByRole("heading", { name: "Create your NEXUS account" })).toBeVisible();
    await expect(page.getByText("Takes about 8 minutes. Keep your PAN and Aadhaar handy.")).toBeVisible();

    await expect(page.getByLabel("First name")).toBeVisible();
    await expect(page.getByLabel("Last name")).toBeVisible();
    await expect(page.getByLabel("Email address")).toBeVisible();
    await expect(page.getByLabel("Mobile number")).toBeVisible();
    await expect(page.getByText("+91")).toBeVisible();
    await expect(page.getByLabel("Create password")).toBeVisible();
    await expect(page.getByText(/I agree to the Terms, Privacy Policy and to receive OTPs/)).toBeVisible();
  });

  test("Create account stays disabled until consent is given", async ({ page }) => {
    await page.goto("/register");
    const createAccount = page.getByRole("button", { name: "Create account" });
    await expect(createAccount).toBeDisabled();
    await page.getByLabel(/I agree to the Terms/).check();
    await expect(createAccount).toBeEnabled();
  });

  test("required fields block submission", async ({ page }) => {
    await page.goto("/register");
    await page.getByLabel(/I agree to the Terms/).check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/register/);
    await expect(page.getByLabel("First name")).toHaveJSProperty("validity.valid", false);
  });

  test("password strength hint follows the design copy", async ({ page }) => {
    await page.goto("/register");
    await page.getByLabel("Create password").fill("short");
    await expect(page.getByText("Weak · 10+ characters with a number and symbol")).toBeVisible();
    await page.getByLabel("Create password").fill("Nexus@20261");
    await expect(page.getByText("Strong · 10+ characters with a number and symbol")).toBeVisible();
  });
});
