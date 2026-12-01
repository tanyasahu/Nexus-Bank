import { randomUUID } from "crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

export const API_URL = process.env.API_URL ?? "http://localhost:3001";

/**
 * Admin calls must name a seeded admin holding the route's permission
 * (ADR-0026): unknown names get 403 ADMIN_UNKNOWN. Neha Kulkarni is the
 * seeded Compliance Officer (kyc.review + sandbox.control); use
 * CREDIT_ADMIN for application review (loans.approve, cards.approve).
 */
export const KYC_ADMIN = "Neha Kulkarni";
export const CREDIT_ADMIN = "Karan Malhotra";

/** Full-stack specs call this in beforeAll so they skip, not fail, when no backend is running. */
export async function skipIfBackendDown(request: APIRequestContext) {
  const res = await request
    .get(`${API_URL}/admin/kyc/queue`, { headers: { "x-admin-id": KYC_ADMIN }, failOnStatusCode: false })
    .catch(() => null);
  test.skip(!res || !res.ok(), `Backend not reachable at ${API_URL} — skipping full-stack test.`);
}

/**
 * A customer whose email and mobile are random per call, so parallel workers
 * don't clash. (A timestamp-based scheme collided under 7 workers and exposed
 * a real registration takeover bug, now fixed.) The email is effectively
 * unique; the mobile has ~4·10⁹ values, so a rare clash yields a clean
 * "already in use" error rather than a hijacked account.
 */
export function uniqueCustomer() {
  const tag = randomUUID().replace(/-/g, "");
  const mobileTail = String(parseInt(tag.slice(1, 13), 16) % 1_000_000_000).padStart(9, "0");
  return {
    firstName: "Test",
    lastName: "Customer",
    email: `playwright.${tag.slice(0, 20)}@example.com`,
    // 10 digits starting with 6–9 (Indian mobile format).
    mobile: `${6 + (parseInt(tag[0], 16) % 4)}${mobileTail}`,
    password: "Str0ng!Passw0rd",
  };
}

async function readDevCode(page: Page, testId: string): Promise<string> {
  const el = page.getByTestId(testId);
  await expect(el).not.toHaveText("", { timeout: 10_000 });
  return (await el.textContent())!.trim();
}

/** Registers through the UI and completes email + mobile verification; ends on /onboarding/status. */
export async function registerAndVerify(page: Page, customer = uniqueCustomer()) {
  await page.goto("/register");
  await page.getByLabel("First name").fill(customer.firstName);
  await page.getByLabel("Last name").fill(customer.lastName);
  await page.getByLabel("Email address").fill(customer.email);
  await page.getByLabel("Mobile number").fill(customer.mobile);
  await page.getByLabel("Create password").fill(customer.password);
  await page.getByLabel(/I agree to the Terms/).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/onboarding\/status/);

  await page.getByRole("link", { name: "Verify now" }).first().click();
  await expect(page).toHaveURL(/\/onboarding\/verify-email/);
  await page.getByLabel("Verification code").fill(await readDevCode(page, "dev-email-token"));
  await page.getByRole("button", { name: "Verify email" }).click();
  await expect(page).toHaveURL(/\/onboarding\/status/);

  await page.getByRole("link", { name: "Verify now" }).click();
  await expect(page).toHaveURL(/\/onboarding\/verify-mobile/);
  await page.getByLabel("Digit 1").fill(await readDevCode(page, "dev-mobile-otp"));
  await page.getByRole("button", { name: "Verify mobile" }).click();
  await expect(page).toHaveURL(/\/onboarding\/status/);

  return customer;
}

/**
 * A fully activated customer: registers and verifies through the UI, then
 * submits KYC and has it approved via the API (the KYC/admin UIs have their
 * own specs). `page.request` shares the browser's session cookie.
 * Activation opens a savings account with ₹1,00,000 (ADR-0011).
 */
export async function activatedCustomer(page: Page, customer = uniqueCustomer()) {
  await registerAndVerify(page, customer);
  const draft = await page.request.post(`${API_URL}/kyc/draft`, {
    data: {
      step: "3",
      personalInfo: { panName: `${customer.firstName} ${customer.lastName}`, aadhaarName: `${customer.firstName} ${customer.lastName}`, dob: "1990-01-01" },
      address: { line1: "1 Test Street", city: "Pune", pincode: "411001" },
      documents: { panNumber: "ABCPE1234F", aadhaarNumber: "123456789012" },
    },
  });
  expect(draft.ok()).toBe(true);
  const submitted = await page.request.post(`${API_URL}/kyc/submit`);
  expect(submitted.ok()).toBe(true);
  const { id } = await submitted.json();
  const approved = await page.request.post(`${API_URL}/admin/kyc/${id}/approve`, {
    headers: { "x-admin-id": KYC_ADMIN },
    data: { note: "e2e" },
  });
  expect(approved.ok()).toBe(true);
  return customer;
}

/** Full account number of the customer's primary account (for adding them as a payee). */
export async function primaryAccountNumber(page: Page): Promise<string> {
  const accounts = await (await page.request.get(`${API_URL}/banking/accounts`)).json();
  const details = await (await page.request.get(`${API_URL}/banking/accounts/${accounts[0].id}`)).json();
  return details.accountNumber as string;
}

/** Seeded admins (ADR-0026 / TD module 06 §4.1). */
export const OPS_ADMIN = "Priya Menon";
export const IAM_ADMIN = "Vivek Rao";
export const PRODUCT_ADMIN = "Rhea Kapadia";

/**
 * Module 06 full-stack specs call this in beforeAll: they skip, not fail, when the running
 * backend predates the Module 06 admin routes (restart needed).
 */
export async function skipIfAdminApiMissing(request: APIRequestContext) {
  const res = await request
    .get(`${API_URL}/admin/nav-counts`, { headers: { "x-admin-id": OPS_ADMIN }, failOnStatusCode: false })
    .catch(() => null);
  test.skip(!res || !res.ok(), `Backend at ${API_URL} has no Module 06 admin routes (restart needed) — skipping.`);
}

export async function adminSignIn(page: Page, name: string) {
  await page.goto("/admin/login");
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL(/\/admin(\/dashboard|\/customers|\/kyc|\/loans|\/cards)?(\?.*)?$/);
}

/** Authenticated admin GET returning parsed JSON (asserts a 2xx). */
export async function adminGetJson<T = any>(request: APIRequestContext, name: string, path: string): Promise<T> {
  const res = await request.get(`${API_URL}${path}`, { headers: { "x-admin-id": name } });
  expect(res.ok(), `${path} should be 2xx, was ${res.status()}`).toBe(true);
  return (await res.json()) as T;
}

/** A customer whose last name is distinct per call (Playwright specs must not share names). */
export function namedCustomer(prefix: string) {
  const c = uniqueCustomer();
  return { ...c, firstName: prefix, lastName: `Spec${c.email.slice(11, 19)}` };
}

/**
 * Finds a customer KYC submission through the Module 06 queue contract (TD section 5.8):
 * paged { items, total, ... } with submissionId; q matches the customer email.
 */
export async function findKycSubmission(request: APIRequestContext, email: string): Promise<string> {
  const res = await request.get(`${API_URL}/admin/kyc/queue?q=${encodeURIComponent(email)}&pageSize=100`, { headers: { "x-admin-id": KYC_ADMIN } });
  expect(res.ok(), "KYC queue should load").toBe(true);
  const queue = (await res.json()) as { items: { submissionId: string; customer: { email: string } }[] };
  const found = queue.items.find((item) => item.customer.email === email);
  expect(found, "submitted KYC should appear in the admin queue").toBeTruthy();
  return found!.submissionId;
}
