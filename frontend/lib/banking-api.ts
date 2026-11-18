/**
 * Typed client for the Module 02 banking API. Mirrors
 * docs/modules/banking/technical-design.md §4 exactly — change the contract
 * there first. All money is integer paise (`...Paise`); format with lib/money.
 */
import { API_URL, ApiError, request } from "./api";
import { newIdempotencyKey } from "./money";

export type Tier = "CLASSIC" | "PRIVILEGE" | "WEALTH";
export type AccountType = "SAVINGS" | "CURRENT" | "SALARY";
export type ActivityStatus = "SUCCESS" | "PROCESSING" | "FAILED" | "REVERSED";
export type PaymentMode = "INTERNAL" | "NEFT" | "IMPS" | "RTGS" | "UPI" | "BILLPAY";
export type PaymentStatus = "AWAITING_OTP" | "PROCESSING" | "SUCCESS" | "FAILED";

export interface AccountSummary {
  id: string;
  accountNumberMasked: string;
  type: AccountType;
  status: "ACTIVE" | "CLOSED";
  isPrimary: boolean;
  balancePaise: number;
  availablePaise: number;
  overdraftLimitPaise: number;
  holdPaise: number;
  interestRateBps: number;
  ifsc: string;
  nickname?: string | null;
}

export interface AccountDetails extends AccountSummary {
  accountNumber: string;
  branch: string;
  openedAt: string;
  interestEarnedFyPaise: number;
  nextInterestCreditOn: string | null;
  nominee: string | null;
}

export interface ActivityItem {
  id: string;
  date: string;
  description: string;
  narration: string;
  reference: string;
  status: ActivityStatus;
  amountPaise: number;
  balanceAfterPaise: number | null;
  category: string | null;
  accountId: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Overview {
  customer: {
    firstName: string;
    lastName: string;
    customerNumber: string | null;
    upiId: string | null;
    tier: Tier;
    comfortMode: boolean;
    comfortPrompted: boolean;
    age: number | null;
    rm: { name: string; phone: string; initials: string } | null;
    /** Admin TD §6.4: null when ACTIVE. */
    restriction?: "DEBIT_FROZEN" | "TOTAL_FROZEN" | null;
  };
  /**
   * Module 03 (TD §9.2 item 8): totalBalance/changeThisMonth are bank accounts
   * only; depositsPaise = ACTIVE FD/RD balances; relationshipValuePaise =
   * bank + deposits. Credit-card balances are never counted.
   */
  totals: { totalBalancePaise: number; changeThisMonthPaise: number; depositsPaise: number; relationshipValuePaise: number };
  accounts: AccountSummary[];
  recent: ActivityItem[];
  /** Merged 30-day list: Module 02 schedules + Module 03 EMIs, RD instalments and card bill (TD §5.1, §9.2 item 9). */
  comingUp: ComingUpItem[];
  unreadAlerts: number;
}

export interface ComingUpItem {
  kind: "SCHEDULED" | "EMI" | "CARD_BILL" | "RD_INSTALMENT";
  title: string;
  amountPaise: number;
  date: string;
  /** true: taken automatically (scheduled transfers, EMIs, RD instalments). false: the customer must pay (card bill). */
  autoPay: boolean;
}

export interface Insights {
  monthly: { month: string; inPaise: number; outPaise: number }[];
  categories: { category: string; amountPaise: number }[];
  savedPaise: number;
  savedPercent: number;
  note: string | null;
}

export interface Beneficiary {
  id: string;
  name: string;
  nickname: string | null;
  accountNumberMasked: string;
  ifsc: string;
  bankName: string;
  kind: "INTERNAL" | "EXTERNAL";
  createdAt: string;
  coolingUntil: string | null;
  remainingCoolingLimitPaise: number | null;
}

export interface Limits {
  dailyLimitPaise: number;
  usedTodayPaise: number;
  impsMaxPaise: number;
  impsFeePaise: number;
  rtgsMinPaise: number;
  newBeneficiaryCapPaise: number;
  upiMaxPaise: number;
}

export type PaymentRequest =
  | { kind: "TRANSFER"; fromAccountId: string; beneficiaryId: string; mode: "INTERNAL" | "NEFT" | "IMPS" | "RTGS"; amountPaise: number; remarks?: string }
  | { kind: "TRANSFER"; fromAccountId: string; toOwnAccountId: string; amountPaise: number; remarks?: string }
  | { kind: "UPI"; fromAccountId: string; upiId: string; amountPaise: number; remarks?: string }
  | { kind: "BILL"; fromAccountId: string; billerId: string; consumerNumber: string; amountPaise: number }
  /** Module 03 card bill (TD §5.2, §9.3): own credit card only; not counted in the daily limit. */
  | { kind: "CARD_BILL"; fromAccountId: string; cardId: string; amountPaise: number };

export interface Quote {
  mode: PaymentMode;
  amountPaise: number;
  feePaise: number;
  totalPaise: number;
  payeeName: string;
  warnings: string[];
}

export interface OtpChallenge {
  otpExpiresAt: string | null;
  /** Sandbox only — no SMS provider exists (SOW §7). Show it labelled as sandbox. */
  devOtp: string | null;
}

export interface PaymentCreated extends OtpChallenge {
  paymentId: string;
  status: PaymentStatus;
}

export interface Receipt {
  paymentId: string;
  kind: "TRANSFER" | "UPI" | "BILL" | "CARD_BILL";
  status: PaymentStatus;
  reference: string;
  utr: string | null;
  amountPaise: number;
  feePaise: number;
  payeeName: string;
  mode: PaymentMode;
  remarks: string | null;
  createdAt: string;
  completedAt: string | null;
  failureCode: string | null;
}

export interface Biller {
  id: string;
  name: string;
  category: string;
  consumerLabel: string;
}

export interface Bill {
  billerId: string;
  billerName: string;
  consumerNumber: string;
  customerName: string;
  amountPaise: number;
  dueDate: string;
}

export interface Schedule {
  id: string;
  beneficiaryName: string;
  fromAccountMasked: string;
  amountPaise: number;
  mode: PaymentMode;
  frequency: "ONCE" | "MONTHLY" | "QUARTERLY";
  dayOfMonth: number;
  nextRunAt: string;
  runsTotal: number | null;
  runsDone: number;
  status: "AWAITING_OTP" | "ACTIVE" | "PAUSED" | "CANCELLED" | "COMPLETED";
  remarks: string | null;
  /** Set when setup failed, e.g. "AUTHENTICATION_FAILED" after the 3rd wrong OTP. */
  failureReason?: string | null;
}

export interface Notification {
  id: string;
  title: string;
  body: string;
  kind: string;
  createdAt: string;
  read: boolean;
}

const json = (method: string, body?: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method,
  body: body === undefined ? undefined : JSON.stringify(body),
  headers,
});

const qs = (params: Record<string, string | number | undefined>) => {
  const p = Object.entries(params).filter(([, v]) => v !== undefined && v !== "");
  return p.length ? `?${new URLSearchParams(p.map(([k, v]) => [k, String(v)])).toString()}` : "";
};

/** Downloads a file response (statement, receipt) via a temporary link. */
export async function download(path: string, fallbackName: string) {
  const res = await fetch(`${API_URL}${path}`, { credentials: "include" });
  if (!res.ok) {
    const body = await res.json().catch(() => undefined);
    throw new ApiError(res.status, (body as { message?: string })?.message ?? "Download failed.", body);
  }
  const disposition = res.headers.get("content-disposition") ?? "";
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const banking = {
  overview: () => request<Overview>("/banking/overview"),
  insights: (months = 6) => request<Insights>(`/banking/insights${qs({ months })}`),
  setPreferences: (p: { comfortMode?: boolean; comfortPrompted?: boolean }) =>
    request<{ comfortMode: boolean; comfortPrompted: boolean }>("/banking/preferences", json("PATCH", p)),

  accounts: () => request<AccountSummary[]>("/banking/accounts"),
  /** Pass the same key on retries of one user action so a double click opens one account. */
  openAccount: (type: AccountType, idempotencyKey = newIdempotencyKey()) =>
    request<AccountSummary>("/banking/accounts", json("POST", { type }, { "Idempotency-Key": idempotencyKey })),
  account: (id: string) => request<AccountDetails>(`/banking/accounts/${id}`),
  activity: (id: string, f: { from?: string; to?: string; type?: string; page?: number; pageSize?: number } = {}) =>
    request<Page<ActivityItem>>(`/banking/accounts/${id}/activity${qs(f)}`),
  balanceHistory: (id: string, months: 3 | 6 | 12) =>
    request<{ points: { date: string; balancePaise: number }[] }>(`/banking/accounts/${id}/balance-history${qs({ months })}`),
  downloadStatement: (id: string, f: { from?: string; to?: string; format: "pdf" | "csv" }) =>
    download(`/banking/accounts/${id}/statement${qs(f)}`, `statement.${f.format}`),
  transactions: (f: { accountId?: string; from?: string; to?: string; type?: string; q?: string; page?: number; pageSize?: number } = {}) =>
    request<Page<ActivityItem>>(`/banking/transactions${qs(f)}`),

  beneficiaries: () => request<Beneficiary[]>("/banking/beneficiaries"),
  lookupAccount: (accountNumber: string) =>
    request<{ name: string; bankName: string }>(`/banking/beneficiaries/lookup${qs({ accountNumber })}`),
  addBeneficiary: (b: { kind: "INTERNAL" | "EXTERNAL"; name?: string; nickname?: string; accountNumber: string; ifsc?: string }) =>
    request<Beneficiary>("/banking/beneficiaries", json("POST", b)),
  removeBeneficiary: (id: string) => request<void>(`/banking/beneficiaries/${id}`, json("DELETE")),

  limits: () => request<Limits>("/banking/limits"),
  quote: (p: PaymentRequest) => request<Quote>("/banking/payments/quote", json("POST", p)),
  /** Generate the key once per user action and reuse it on retry. */
  createPayment: (p: PaymentRequest, idempotencyKey: string) =>
    request<PaymentCreated>("/banking/payments", json("POST", p, { "Idempotency-Key": idempotencyKey })),
  /** One key per confirm attempt (the backend requires it). */
  confirmPayment: (id: string, otp: string, idempotencyKey = newIdempotencyKey()) =>
    request<Receipt>(`/banking/payments/${id}/confirm`, json("POST", { otp }, { "Idempotency-Key": idempotencyKey })),
  resendPaymentOtp: (id: string) => request<OtpChallenge>(`/banking/payments/${id}/resend-otp`, json("POST")),
  payment: (id: string) => request<Receipt>(`/banking/payments/${id}`),
  payments: (page = 1, pageSize = 20) => request<Page<Receipt>>(`/banking/payments${qs({ page, pageSize })}`),
  downloadReceipt: (id: string) => download(`/banking/payments/${id}/receipt.pdf`, "receipt.pdf"),

  resolveUpi: (upiId: string) =>
    request<{ upiId: string; payeeName: string; internal: boolean }>(`/banking/upi/resolve${qs({ upiId })}`),
  billers: () => request<Biller[]>("/banking/billers"),
  bill: (billerId: string, consumerNumber: string) =>
    request<Bill>(`/banking/billers/${billerId}/bill${qs({ consumerNumber })}`),

  schedules: () => request<Schedule[]>("/banking/schedules"),
  createSchedule: (
    s: { fromAccountId: string; beneficiaryId: string; mode: "INTERNAL" | "NEFT" | "IMPS" | "RTGS"; amountPaise: number; frequency: Schedule["frequency"]; startDate: string; runsTotal?: number; remarks?: string },
    idempotencyKey: string,
  ) => request<OtpChallenge & { scheduleId: string; status: Schedule["status"] }>("/banking/schedules", json("POST", s, { "Idempotency-Key": idempotencyKey })),
  /** One key per confirm attempt (the backend requires it). 200 with status CANCELLED after the 3rd wrong OTP. */
  confirmSchedule: (id: string, otp: string, idempotencyKey = newIdempotencyKey()) =>
    request<Schedule>(`/banking/schedules/${id}/confirm`, json("POST", { otp }, { "Idempotency-Key": idempotencyKey })),
  /** Same shape as payment resend. Capped at 3 resends; the 4th is a 422 with a message. */
  resendScheduleOtp: (id: string) => request<OtpChallenge>(`/banking/schedules/${id}/otp/resend`, json("POST")),
  updateSchedule: (id: string, patch: { amountPaise?: number; status?: "PAUSED" | "ACTIVE" | "CANCELLED" }) =>
    request<Schedule>(`/banking/schedules/${id}`, json("PATCH", patch)),

  notifications: () => request<{ items: Notification[]; unread: number }>("/banking/notifications"),
  readAllNotifications: () => request<void>("/banking/notifications/read-all", json("POST")),
};

/**
 * Payment status labels. Standard: "Success" / "Processing" / "Failed".
 * Comfort mode uses plain phrases (design system v2: "Money sent", not "IMPS successful").
 */
export function statusText(
  status: ActivityStatus | PaymentStatus,
  comfort = false,
): { label: string; tone: "success" | "pending" | "failed" | "neutral" } {
  switch (status) {
    case "SUCCESS":
      return { label: comfort ? "Money sent" : "Success", tone: "success" };
    case "PROCESSING":
      return { label: comfort ? "On its way" : "Processing", tone: "pending" };
    case "FAILED":
      return { label: comfort ? "Didn’t go — not taken" : "Failed", tone: "failed" };
    case "REVERSED":
      return { label: "Reversed", tone: "neutral" };
    default:
      return { label: "Waiting for code", tone: "pending" };
  }
}

/** Customer-facing reason for a failed payment or schedule ("authentication failed" for OTP failures). */
export function failureText(code: string | null | undefined): string {
  if (!code) return "";
  if (/AUTH|OTP/.test(code)) return "authentication failed";
  return code.replace(/_/g, " ").toLowerCase();
}
