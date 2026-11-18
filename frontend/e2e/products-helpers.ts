import { randomUUID } from "crypto";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { API_URL, CREDIT_ADMIN, activatedCustomer, uniqueCustomer } from "./helpers";

/**
 * Shared steps for the Module 03 full-stack specs (cards-api, loans-api,
 * deposits-api). Admin calls use the seeded Credit Manager (ADR-0026 §4,
 * TD §9.1 item 8); every seeded admin holds sandbox.control.
 */

let seq = 0;
/** Activated customer with a distinct first name per call (parallel workers must not share names). */
export async function m03Customer(page: Page, prefix: string) {
  const letter = String.fromCharCode(65 + (seq++ % 26));
  return activatedCustomer(page, { ...uniqueCustomer(), firstName: `${prefix}${letter}${Date.now() % 1_000_000}` });
}

const admin = (extra: Record<string, string> = {}) => ({ "x-admin-id": CREDIT_ADMIN, ...extra });

export async function getJson<T = any>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`${API_URL}${path}`);
  expect(res.ok(), `GET ${path} → ${res.status()} ${await res.text()}`).toBe(true);
  return res.json();
}

export async function postJson<T = any>(page: Page, path: string, data?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await page.request.post(`${API_URL}${path}`, { data, headers });
  expect(res.ok(), `POST ${path} → ${res.status()} ${await res.text()}`).toBe(true);
  return res.json();
}

export async function primaryAccount(page: Page): Promise<{ id: string; balancePaise: number; availablePaise: number }> {
  const accounts = await getJson(page, "/banking/accounts");
  return accounts.find((a: { isPrimary: boolean }) => a.isPrimary) ?? accounts[0];
}

/** Admin (Credit Manager) approves an application through the API — no admin UI until Module 06. */
export async function adminApprove(request: APIRequestContext, applicationId: string, body: { note: string; creditLimitPaise?: number } = { note: "Approved by Playwright e2e" }) {
  const res = await request.post(`${API_URL}/admin/applications/${applicationId}/approve`, {
    headers: admin({ "Idempotency-Key": randomUUID() }),
    data: body,
  });
  expect(res.ok(), `approve → ${res.status()} ${await res.text()}`).toBe(true);
  return res.json();
}

/** The sandbox clock "now" (IST business date is derived from it). */
export async function sandboxNow(request: APIRequestContext): Promise<Date> {
  const res = await request.post(`${API_URL}/sandbox/run-jobs`, { headers: admin() });
  expect(res.ok(), `run-jobs → ${res.status()}`).toBe(true);
  return new Date((await res.json()).ranAt);
}

/** Advances the shared sandbox clock and runs every scheduler job once. */
export async function advanceDays(request: APIRequestContext, days: number) {
  const res = await request.post(`${API_URL}/sandbox/clock/advance`, { headers: admin(), data: { days } });
  expect(res.ok(), `clock/advance → ${res.status()} ${await res.text()}`).toBe(true);
  return new Date((await res.json()).now);
}

/** Days from the sandbox "now" to the next 1st of the month, in IST. */
export function daysToNextFirstIst(now: Date): number {
  const [y, m, d] = now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return daysInMonth - d + 1;
}

/** Reads the sandbox OTP shown on screen (no SMS exists — SOW §7). */
export async function devOtp(page: Page): Promise<string> {
  const el = page.getByTestId("dev-payment-otp");
  await expect(el).not.toHaveText("", { timeout: 10_000 });
  return (await el.textContent())!.trim();
}

/** Enters the on-screen sandbox OTP in the standard OTP step and submits. */
export async function enterOtp(page: Page, submitLabel: string | RegExp) {
  const otp = await devOtp(page);
  await page.getByLabel("One-time password").fill(otp);
  await page.getByRole("button", { name: submitLabel }).click();
}

/** Opens a deposit through the API (create + confirm with devOtp) — for specs that only need one to exist. */
export async function openDepositViaApi(page: Page, body: Record<string, unknown>) {
  const created = await postJson(page, "/deposits", body, { "Idempotency-Key": randomUUID() });
  const done = await postJson(page, `/product-actions/${created.actionId}/confirm`, { otp: created.devOtp }, { "Idempotency-Key": randomUUID() });
  expect(done.status, JSON.stringify(done)).toBe("DONE");
  return done.result as { id: string; projectedMaturityPaise: number; depositNumber: string };
}
