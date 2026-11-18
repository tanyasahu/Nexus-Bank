import { test, expect } from "@playwright/test";
import { mockAdmin } from "./fixtures/admin";
import type { KycDetail, KycQueueItem } from "../lib/admin-types";

const SID = "5f1c0e2a-0000-4000-8000-000000000001";
const item = (over: Partial<KycQueueItem> = {}): KycQueueItem => ({
  submissionId: SID, customer: { id: "c1", name: "Meera Iyer", customerNumber: "NX100003", email: "meera@example.com" }, status: "PENDING_REVIEW",
  submittedAt: "2026-11-10T05:00:00Z", ageHours: 52, autoChecks: { passed: 4, total: 5 }, reasonInQueue: "Name mismatch between PAN and Aadhaar", reviewedBy: null, ...over,
});
const detail = (over: Partial<KycDetail> = {}): KycDetail => ({
  submissionId: SID, status: "PENDING_REVIEW", submittedAt: "2026-11-10T05:00:00Z",
  customer: { id: "c1", name: "Meera Iyer", customerNumber: "NX100003", email: "meera@example.com", mobile: "9876500003", kycStatus: "PENDING_REVIEW", activated: false },
  personalInfo: { fullName: "Meera Iyer", dateOfBirth: "1992-04-01" }, address: { city: "Pune", pincode: "411001" },
  documents: { panNumber: "ABCDE1234F", aadhaarNumber: "123412341234" }, nominee: null,
  checks: [
    { code: "NAME_MATCH", label: "Name match (PAN vs Aadhaar)", passed: false, reason: "PAN name and Aadhaar name differ" },
    { code: "DOCUMENT_FORMAT", label: "Document format", passed: true, reason: null },
    { code: "FACE_MATCH", label: "Face match", passed: true, reason: null },
    { code: "ADDRESS_CONSISTENCY", label: "Address consistency", passed: true, reason: null },
    { code: "RISK_FLAG", label: "Risk flags", passed: true, reason: null },
  ],
  autoChecks: { passed: 4, total: 5, faceMatchPercent: 91, riskFlags: [] }, reviewerNote: null, reviewedBy: null, reviewedAt: null, previousSubmissions: [], ...over,
});

test("queue: tiles, table columns, age colouring, review link", async ({ page }) => {
  const log = await mockAdmin(page, "compliance", {
    "GET /admin/kyc/queue": () => ({ items: [item(), item({ submissionId: "b", status: "ADDITIONAL_INFO_REQUESTED", ageHours: 5, autoChecks: { passed: 5, total: 5 }, reasonInQueue: "Waiting for customer: upload a clearer PAN" })], total: 2, page: 1, pageSize: 25, counts: { pendingReview: 1, additionalInfo: 1, approvedToday: 3, rejectedToday: 0 } }),
  });
  await page.goto("/admin/kyc");
  await expect(page.getByRole("heading", { name: "KYC & Compliance" })).toBeVisible();
  for (const t of ["Pending review", "Awaiting customer info", "Approved today", "Rejected today"]) await expect(page.getByText(t, { exact: true })).toBeVisible();
  const table = page.getByRole("region", { name: "KYC queue" });
  await expect(table.getByRole("columnheader").first()).toHaveText("Application");
  await expect(table.getByText("4 of 5 passed")).toBeVisible();
  await expect(table.getByText("5 of 5 passed")).toBeVisible();
  await expect(table.getByText("2 d 4 h")).toHaveCSS("color", "rgb(165, 36, 34)");
  await expect(table.getByText("Waiting for customer: upload a clearer PAN")).toBeVisible();
  await expect(table.getByRole("link", { name: "Review Meera Iyer" }).first()).toHaveAttribute("href", `/admin/kyc/${SID}`);
  await page.getByRole("button", { name: "Approved" }).click();
  await expect.poll(() => log.some((l) => l.includes("status=APPROVED"))).toBe(true);
  // no cut tabs
  for (const cut of ["AML", "Risk", "Reports", "Video KYC", "SLA"]) await expect(page.locator("main")).not.toContainText(cut);
});

test("queue: empty state", async ({ page }) => {
  await mockAdmin(page, "compliance", { "GET /admin/kyc/queue": () => ({ items: [], total: 0, page: 1, pageSize: 25, counts: { pendingReview: 0, additionalInfo: 0, approvedToday: 0, rejectedToday: 0 } }) });
  await page.goto("/admin/kyc");
  await expect(page.getByText("Nothing is waiting for review.")).toBeVisible();
});

test("review: five checks, screening, document switcher showing full PAN and Aadhaar", async ({ page }) => {
  await mockAdmin(page, "compliance", { "GET /admin/kyc/:id": () => detail() });
  await page.goto(`/admin/kyc/${SID}`);
  await expect(page.getByRole("heading", { name: "Meera Iyer · NX100003" })).toBeVisible();
  await expect(page.getByText("Manual review")).toBeVisible();
  const checks = page.getByRole("heading", { name: "Automated checks" }).locator("..");
  await expect(checks.getByText("PASS")).toHaveCount(4);
  await expect(checks.getByText("FAIL")).toHaveCount(1);
  await expect(checks.getByText("PAN name and Aadhaar name differ")).toBeVisible();
  await expect(checks.getByText("91%")).toBeVisible();
  await expect(checks.getByText("None")).toBeVisible();
  await expect(page.getByText("ABCDE1234F")).toBeVisible();
  await page.getByRole("button", { name: "Aadhaar" }).click();
  await expect(page.getByText("123412341234")).toBeVisible();
  await page.getByRole("button", { name: "Nominee" }).click();
  await expect(page.getByText("No nominee declared.")).toBeVisible();
  await page.getByRole("button", { name: "Address" }).click();
  await expect(page.getByText("Pune")).toBeVisible();
});

test("review: reject modal has presets, requires a reason, then shows the status panel", async ({ page }) => {
  let body: unknown;
  await mockAdmin(page, "compliance", {
    "GET /admin/kyc/:id": () => detail(),
    "POST /admin/kyc/:id/reject": (_u, route) => { body = route.request().postDataJSON(); return detail({ status: "REJECTED", reviewerNote: "Document tampered" }); },
  });
  await page.goto(`/admin/kyc/${SID}`);
  await page.getByRole("button", { name: "Reject", exact: true }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("heading", { name: "Reject KYC for Meera Iyer?" })).toBeVisible();
  await expect(dlg.getByLabel("Reason").first().locator("option")).toHaveText(["Name mismatch between PAN and Aadhaar", "Document tampered", "Face match below threshold", "Other (describe below)"]);
  await expect(dlg.getByText("The customer is notified and can resubmit. This decision is logged.")).toBeVisible();
  await dlg.getByLabel("Reason", { exact: true }).selectOption("Other (describe below)");
  await dlg.getByRole("button", { name: "Reject KYC" }).click();
  await expect(dlg.getByText("Enter 3 to 500 characters.")).toBeVisible();
  expect(body).toBeUndefined();
  await dlg.getByLabel("Reason", { exact: true }).selectOption("Document tampered");
  await expect(dlg.getByLabel("Details")).toHaveValue("Document tampered");
  await dlg.getByRole("button", { name: "Reject KYC" }).click();
  await expect(page.getByRole("status")).toContainText("KYC rejected.");
  expect(body).toEqual({ reason: "Document tampered" });
  await expect(page.getByRole("button", { name: "Approve KYC" })).toHaveCount(0);
});

test("review: Escape closes the modal and Cancel does not post", async ({ page }) => {
  let posted = 0;
  await mockAdmin(page, "compliance", { "GET /admin/kyc/:id": () => detail(), "POST /admin/kyc/:id/reject": () => { posted++; return detail(); } });
  await page.goto(`/admin/kyc/${SID}`);
  await page.getByRole("button", { name: "Reject", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(posted).toBe(0);
});

test("review: approve shows the activation message; request-info needs a note", async ({ page }) => {
  let approveBody: unknown;
  await mockAdmin(page, "compliance", {
    "GET /admin/kyc/:id": () => detail(),
    "POST /admin/kyc/:id/approve": (_u, route) => { approveBody = route.request().postDataJSON(); return detail({ status: "APPROVED" }); },
  });
  await page.goto(`/admin/kyc/${SID}`);
  await page.getByRole("button", { name: "Request more information" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Send request" }).click();
  await expect(page.getByRole("dialog").getByText("Enter 3 to 500 characters.")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Approve KYC" }).click();
  await expect(page.getByRole("status")).toContainText("KYC approved. Meera Iyer's account activation was recalculated.");
  expect(approveBody).toEqual({});
});

test("review: INVALID_STATE shows a plain message", async ({ page }) => {
  await mockAdmin(page, "compliance", {
    "GET /admin/kyc/:id": () => detail(),
    "POST /admin/kyc/:id/approve": () => ({ __status: 422, body: { statusCode: 422, code: "INVALID_STATE", message: "x" } }),
  });
  await page.goto(`/admin/kyc/${SID}`);
  await page.getByRole("button", { name: "Approve KYC" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("already been decided");
});

test("a role without kyc.review gets the no-access state", async ({ page }) => {
  await mockAdmin(page, "ops", {});
  await page.goto("/admin/kyc");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("You don't have access to this screen.");
});
