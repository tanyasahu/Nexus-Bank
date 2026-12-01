/**
 * Typed client for the Module 06 admin API (docs/modules/admin/technical-design.md §5).
 * Every call forwards the stored admin id as x-admin-id (see request() in api.ts); the
 * backend's guards are the only gate, nothing here decides access.
 */
import { API_URL, ApiError, getStoredAdminId, request } from "./api";
import type * as T from "./admin-types";

export type Params = Record<string, string | number | boolean | undefined | null>;

export function qs(params?: Params): string {
  if (!params) return "";
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

const get = <R>(path: string, params?: Params) => request<R>(`${path}${qs(params)}`, { method: "GET" });
const post = <R>(path: string, body?: unknown, headers?: Record<string, string>) =>
  request<R>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body), headers });

export const newIdempotencyKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(16)}-0000-4000-8000-${Math.random().toString(16).slice(2, 14).padEnd(12, "0")}`;

export const adminApi = {
  me: () => get<T.AdminMe>("/admin/me"),
  navCounts: () => get<T.NavCounts>("/admin/nav-counts"),
  dashboard: () => get<T.AdminDashboard>("/admin/dashboard"),

  customers: (p?: Params) => get<T.CustomerListResponse>("/admin/customers", p),
  customer: (id: string) => get<T.AdminCustomer>(`/admin/customers/${id}`),
  customerHoldings: (id: string) => get<T.CustomerHoldings>(`/admin/customers/${id}/holdings`),
  customerKyc: (id: string) => get<T.CustomerKyc>(`/admin/customers/${id}/kyc`),
  changeCustomerStatus: (id: string, toStatus: T.CustomerStatus, reason: string, idempotencyKey = newIdempotencyKey()) =>
    post<T.StatusChangeResult>(`/admin/customers/${id}/status`, { toStatus, reason }, { "Idempotency-Key": idempotencyKey }),

  accounts: (p?: Params) => get<T.AccountListResponse>("/admin/accounts", p),
  account: (id: string) => get<T.AdminAccountDetail>(`/admin/accounts/${id}`),
  accountPostings: (id: string, p?: Params) => get<T.Page<T.AdminPosting>>(`/admin/accounts/${id}/postings`, p),

  payments: (p?: Params) => get<T.PaymentListResponse>("/admin/payments", p),
  payment: (id: string) => get<T.AdminPaymentDetail>(`/admin/payments/${id}`),
  ledger: (p?: Params) => get<T.Page<T.AdminJournalRow>>("/admin/ledger", p),
  journal: (id: string) => get<T.AdminJournalDetail>(`/admin/ledger/${id}`),

  cards: (p?: Params) => get<T.CardListResponse>("/admin/cards", p),
  card: (id: string) => get<T.AdminCardDetail>(`/admin/cards/${id}`),

  loans: (p?: Params) => get<T.LoanListResponse>("/admin/loans", p),
  loanAging: () => get<T.LoanAging>("/admin/loans/aging"),
  loan: (id: string) => get<T.AdminLoanDetail>(`/admin/loans/${id}`),

  deposits: (p?: Params) => get<T.DepositListResponse>("/admin/deposits", p),
  deposit: (id: string) => get<T.AdminDepositDetail>(`/admin/deposits/${id}`),

  kycQueue: (p?: Params) => get<T.KycQueueResponse>("/admin/kyc/queue", p),
  kyc: (id: string) => get<T.KycDetail>(`/admin/kyc/${id}`),
  kycApprove: (id: string, note?: string) => post<T.KycDetail>(`/admin/kyc/${id}/approve`, note ? { note } : {}),
  kycReject: (id: string, reason: string) => post<T.KycDetail>(`/admin/kyc/${id}/reject`, { reason }),
  kycRequestInfo: (id: string, note: string) => post<T.KycDetail>(`/admin/kyc/${id}/request-info`, { note }),

  applications: (p?: Params) => get<T.ApplicationListResponse>("/admin/applications", p),
  application: (id: string) => get<T.AdminApplication>(`/admin/applications/${id}`),
  startReview: (id: string) => post<T.AdminApplication>(`/admin/applications/${id}/start-review`),
  approveApplication: (id: string, body: { note: string; creditLimitPaise?: number }, key = newIdempotencyKey()) =>
    post<T.AdminApplication>(`/admin/applications/${id}/approve`, body, { "Idempotency-Key": key }),
  declineApplication: (id: string, note: string, key = newIdempotencyKey()) =>
    post<T.AdminApplication>(`/admin/applications/${id}/decline`, { note }, { "Idempotency-Key": key }),

  roles: () => get<{ roles: T.RoleView[]; permissions: T.PermissionView[] }>("/admin/roles"),
  users: (p?: Params) => get<T.UserListResponse>("/admin/users", p),
  /** initialPassword is required by the backend in keycloak mode only (Real identity TD §7). */
  createUser: (name: string, roleCode: string, initialPassword?: string) =>
    post<T.AdminUserView>("/admin/users", initialPassword === undefined ? { name, roleCode } : { name, roleCode, initialPassword }),
  changeUserRole: (id: string, roleCode: string, reason: string) =>
    post<T.AdminUserView>(`/admin/users/${encodeURIComponent(id)}/role`, { roleCode, reason }),
  suspendUser: (id: string, reason: string) => post<T.AdminUserView>(`/admin/users/${encodeURIComponent(id)}/suspend`, { reason }),
  reactivateUser: (id: string, reason: string) => post<T.AdminUserView>(`/admin/users/${encodeURIComponent(id)}/reactivate`, { reason }),

  audit: (p?: Params) => get<T.Page<T.AdminAuditEntry>>("/admin/audit-log", p),
  auditActions: () => get<{ actions: { code: string; label: string }[] }>("/admin/audit-log/actions"),
  /** Downloads the CSV through fetch (the x-admin-id header can't ride on a plain link). */
  async auditExport(p?: Params): Promise<{ blob: Blob; filename: string; truncated: boolean }> {
    const adminId = getStoredAdminId();
    let res: Response;
    try {
      res = await fetch(`${API_URL}/admin/audit-log/export.csv${qs(p)}`, {
        credentials: "include",
        headers: adminId ? { "x-admin-id": adminId } : {},
      });
    } catch {
      throw new ApiError(0, "Could not reach the server. Check your connection and try again.");
    }
    if (!res.ok) {
      const body = await res.json().catch(() => undefined);
      throw new ApiError(res.status, body?.message ? String(body.message) : `Request failed (${res.status})`, body);
    }
    const dispo = res.headers.get("content-disposition") ?? "";
    const m = /filename="?([^";]+)"?/.exec(dispo);
    return { blob: await res.blob(), filename: m?.[1] ?? "audit-log.csv", truncated: res.headers.get("x-export-truncated") === "true" };
  },
};
