/**
 * Typed fixtures and a route-mocking helper for the admin console UI specs
 * (TD module 06 §9.5). No live backend: every /admin call is answered here, with
 * shapes taken from technical-design.md §5.
 */
import type { Page, Route } from "@playwright/test";
import type * as T from "../../lib/admin-types";

export const API = process.env.API_URL ?? "http://localhost:3001";

const OPS = ["dashboard.view", "customers.view", "customers.status", "customers.close", "accounts.view", "transactions.view", "cards.view", "loans.view", "deposits.view", "audit.view", "sandbox.control"];
const COMPLIANCE = ["dashboard.view", "customers.view", "customers.status", "accounts.view", "transactions.view", "kyc.review", "audit.view", "audit.export", "sandbox.control"];
const CREDIT = ["dashboard.view", "customers.view", "cards.view", "loans.view", "deposits.view", "loans.approve", "cards.approve", "sandbox.control"];
const PRODUCT = ["products.publish", "sandbox.control"];
const IAM = ["dashboard.view", "audit.view", "users.manage", "sandbox.control"];

export const PERSONAS: Record<string, T.AdminMe> = {
  ops: { id: "adm-priya-menon", name: "Priya Menon", role: { code: "OPERATIONS_MANAGER", name: "Operations Manager" }, permissions: OPS },
  compliance: { id: "adm-neha-kulkarni", name: "Neha Kulkarni", role: { code: "COMPLIANCE_OFFICER", name: "Compliance Officer" }, permissions: COMPLIANCE },
  credit: { id: "adm-karan-malhotra", name: "Karan Malhotra", role: { code: "CREDIT_MANAGER", name: "Credit Manager" }, permissions: CREDIT },
  product: { id: "adm-rhea-kapadia", name: "Rhea Kapadia", role: { code: "PRODUCT_MANAGER", name: "Product Manager" }, permissions: PRODUCT },
  iam: { id: "adm-vivek-rao", name: "Vivek Rao", role: { code: "IAM_ADMINISTRATOR", name: "IAM Administrator" }, permissions: IAM },
};

export const cust = (n = 1): T.CustomerRef => ({ id: `00000000-0000-4000-8000-00000000000${n}`, name: ["Aarav Sharma", "Priya Nair", "Meera Iyer"][n - 1] ?? "Aarav Sharma", customerNumber: `NX10000${n}` });

export const customerItem = (n = 1, over: Partial<T.AdminCustomerListItem> = {}): T.AdminCustomerListItem => ({
  id: cust(n).id, customerNumber: cust(n).customerNumber, name: cust(n).name, email: `c${n}@example.com`, mobileMasked: "XXXXXX4187",
  tier: "PRIVILEGE", relationshipValuePaise: 41230000, status: "ACTIVE", kycStatus: "APPROVED", activated: true,
  createdAt: "2026-10-01T05:00:00.000Z", lastLoginAt: null, ...over,
});

export const customerDetail = (over: Partial<T.AdminCustomer> = {}): T.AdminCustomer => ({
  ...customerItem(1), firstName: "Aarav", lastName: "Sharma", mobile: "9876544187", upiId: "aarav@nexus", emailVerified: true, mobileVerified: true,
  statusReason: null, statusChangedAt: null, statusChangedBy: null, rm: null,
  summary: { accounts: 1, activeCards: 1, activeLoans: 0, activeDeposits: 0 },
  allowedTransitions: ["DEBIT_FROZEN", "TOTAL_FROZEN", "CLOSED"], closeBlockers: [], ...over,
});

export const payment = (n = 1, over: Partial<T.AdminPayment> = {}): T.AdminPayment => ({
  id: `10000000-0000-4000-8000-00000000000${n}`, reference: `PAY-2026-00${n}`, utr: null, createdAt: "2026-11-12T05:12:00.000Z", completedAt: null,
  customer: cust(1), fromAccountNumber: "NX000000001", kind: "TRANSFER", mode: "IMPS", payeeName: "Ravi Kumar", status: "SUCCESS",
  failureCode: null, failureReason: null, amountPaise: 1250000, feePaise: 0, remarks: null, ...over,
});

export const emptyPage = <R>(items: R[] = []): T.Page<R> => ({ items, total: items.length, page: 1, pageSize: 25 });

export const dashboardFull = (over: Partial<T.AdminDashboard> = {}): T.AdminDashboard => ({
  generatedAt: "2026-11-12T05:00:00.000Z", businessDate: "2026-11-12",
  customers: { total: 12, activated: 9, newLast7Days: 3, debitFrozen: 1, totalFrozen: 0, closed: 0 },
  deposits: { activeBankAccounts: 11, totalDepositsPaise: 412300000, termDepositsPaise: 100000000 },
  loans: { activeLoans: 3, outstandingPrincipalPaise: 82400000, overdueLoans: 1 },
  payments: { todayCount: 20, todayValuePaise: 5500000, succeededToday: 17, failedToday: 2, successRatePct: 89.47 },
  kyc: { pendingReview: 4, additionalInfo: 1, oldestPendingHours: 52 },
  applications: { loans: { open: 2, submitted: 1, underReview: 1, requestedPaise: 120000000 }, cards: { open: 1, submitted: 1, underReview: 0 } },
  admins: { active: 5, suspended: 0 },
  charts: {
    paymentVolume: { days: ["2026-11-06", "2026-11-07", "2026-11-08", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12"], series: (["UPI", "IMPS", "NEFT", "RTGS", "OTHER"] as const).map((m, i) => ({ method: m, valuePaise: [1, 2, 3, 4, 5, 6, 7].map((v) => v * (5 - i) * 100000) })) },
    successByMethod: [{ method: "UPI", successRatePct: 99.5, count: 40, valuePaise: 100000 }, { method: "IMPS", successRatePct: 92, count: 25, valuePaise: 200000 }, { method: "NEFT", successRatePct: null, count: 0, valuePaise: 0 }, { method: "RTGS", successRatePct: 100, count: 2, valuePaise: 500000 }, { method: "OTHER", successRatePct: 100, count: 5, valuePaise: 10000 }],
    newCustomers: { months: ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"].map((m, i) => ({ month: m, count: [1, 2, 0, 3, 4, 2][i], partial: i === 5 })) },
    income: { month: "2026-11", feesPaise: 150000, loanInterestPaise: 350000, totalPaise: 500000 },
    failedByReason: [{ label: "Insufficient balance", count: 3 }, { label: "Account restricted", count: 1 }],
    recentFailed: [{ id: payment(2).id, reference: "PAY-2026-002", createdAt: "2026-11-12T04:00:00.000Z", customer: cust(1), method: "IMPS", failureCode: "INSUFFICIENT_FUNDS", reason: "Insufficient balance", amountPaise: 900000 }],
  },
  workQueues: [
    { key: "KYC", name: "KYC verification", count: 4, subline: "oldest waiting 52 h", href: "/admin/kyc" },
    { key: "LOAN_APPLICATIONS", name: "Loan applications", count: 2, subline: "1 under review", href: "/admin/loans?tab=applications" },
    { key: "CARD_APPLICATIONS", name: "Card applications", count: 1, subline: "0 under review", href: "/admin/cards?tab=applications" },
    { key: "OVERDUE_EMIS", name: "Overdue EMIs", count: 1, subline: "oldest 12 days past due", href: "/admin/loans?tab=overdue" },
  ],
  ...over,
});

export type Handler = (url: URL, route: Route) => unknown | { __status: number; body?: unknown } | Promise<unknown>;
export const status = (code: number, body: unknown = { statusCode: code, message: "error" }) => ({ __status: code, body });

function cors(route: Route) {
  const origin = route.request().headers()["origin"] ?? "*";
  return { "access-control-allow-origin": origin, "access-control-allow-credentials": "true", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,OPTIONS" };
}

/**
 * Signs in as a persona and answers /admin calls. `routes` keys are "METHOD /admin/path"
 * and may contain `:id` segments; the first match wins, then the defaults.
 */
export async function mockAdmin(page: Page, who: keyof typeof PERSONAS, routes: Record<string, Handler> = {}, counts?: Partial<T.NavCounts>) {
  const me = PERSONAS[who];
  await page.addInitScript((id) => window.localStorage.setItem("nexus_admin_id", id), me.id);
  const defaults: Record<string, Handler> = {
    "GET /admin/me": () => me,
    "GET /admin/nav-counts": () => ({
      kycPending: me.permissions.includes("kyc.review") ? 4 : null,
      loanApplications: me.permissions.includes("loans.approve") ? 2 : null,
      cardApplications: me.permissions.includes("cards.approve") ? 0 : null,
      ...counts,
    }),
  };
  const table = [...Object.entries(routes), ...Object.entries(defaults)].map(([k, h]) => {
    const [method, path] = k.split(" ");
    return { method, re: new RegExp(`^${path.replace(/:[a-zA-Z]+/g, "[^/]+")}$`), h };
  });
  const log: string[] = [];
  await page.route(
    (u) => u.origin === new URL(API).origin && (u.pathname.startsWith("/admin") || u.pathname.startsWith("/sandbox")),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors(route) });
      log.push(`${req.method()} ${url.pathname}${url.search}`);
      const hit = table.find((t) => t.method === req.method() && t.re.test(url.pathname));
      if (!hit) return route.fulfill({ status: 404, headers: cors(route), contentType: "application/json", body: JSON.stringify({ statusCode: 404, message: `no mock for ${req.method()} ${url.pathname}` }) });
      const out = (await hit.h(url, route)) as { __status?: number; body?: unknown } | undefined;
      if (out && typeof out === "object" && "__status" in out) {
        return route.fulfill({ status: out.__status!, headers: cors(route), contentType: "application/json", body: JSON.stringify(out.body ?? {}) });
      }
      return route.fulfill({ status: 200, headers: cors(route), contentType: "application/json", body: JSON.stringify(out ?? {}) });
    },
  );
  return log;
}

/** Visible text of the nav, by group. */
export async function navLabels(page: Page): Promise<string[]> {
  return page.getByRole("navigation", { name: "Admin" }).getByRole("link").allInnerTexts();
}
