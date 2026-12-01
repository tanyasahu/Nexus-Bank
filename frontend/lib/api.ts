/**
 * Typed API client for the Customer Identity backend
 * (docs/modules/customer-identity/technical-design.md §6).
 *
 * No client-side success faking: every call hits the real backend and
 * surfaces its actual status/error. Routes must never gate on activation
 * status locally — a 401/403 from the API is the source of truth
 * (ADR-0003). This client just forwards whatever the API returns; pages
 * decide what to do with 401/403.
 */

import { restrictionText } from "./restriction";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }

  /** Business-rule code from a 422 (e.g. LIMIT_DAILY_EXCEEDED), if any. */
  get code(): string | undefined {
    const b = this.body as { code?: unknown } | undefined;
    return typeof b?.code === "string" ? b.code : undefined;
  }
}

const ADMIN_ID_STORAGE_KEY = "nexus_admin_id";

/**
 * Phase 1 admin identity (ADR-0026): the stored value is a seeded admin id
 * resolved by GET /admin/me; the backend maps it to a role + permissions.
 * Name-based with no password in the sandbox: there is no credential check
 * yet; this is a placeholder identity, not authentication, and must not
 * be treated as a security boundary (see
 * docs/architecture/pre-production-security-checklist.md §1).
 */
export function getStoredAdminId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(ADMIN_ID_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredAdminId(adminId: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ADMIN_ID_STORAGE_KEY, adminId);
  } catch {
    // ignore — localStorage unavailable (private browsing, etc.)
  }
}

export function clearStoredAdminId() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(ADMIN_ID_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export async function request<TResponse>(
  path: string,
  options: RequestInit = {}
): Promise<TResponse> {
  let res: Response;
  try {
    const adminId = getStoredAdminId();
    res = await fetch(`${API_URL}${path}`, {
      ...options,
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(adminId && (path.startsWith("/admin") || path.startsWith("/sandbox")) ? { "x-admin-id": adminId } : {}),
        ...(options.headers ?? {}),
      },
    });
  } catch (err) {
    throw new ApiError(0, "Could not reach the server. Check your connection and try again.");
  }

  const contentType = res.headers.get("content-type") ?? "";
  const body = contentType.includes("application/json")
    ? await res.json().catch(() => undefined)
    : undefined;

  if (!res.ok) {
    const raw = body && typeof body === "object" && "message" in body ? (body as { message: unknown }).message : undefined;
    const message = Array.isArray(raw) ? raw.join(" ") : raw ? String(raw) : `Request failed (${res.status})`;
    const code = body && typeof body === "object" ? (body as { code?: unknown }).code : undefined;
    // Customer-side restriction codes become plain words (Admin TD §6.4); admin screens keep the server text.
    const plain = path.startsWith("/admin") || typeof code !== "string" ? undefined : restrictionText(code);
    throw new ApiError(res.status, plain ?? message, body);
  }

  if (res.status === 204) return undefined as TResponse;
  return body as TResponse;
}

function post<TResponse, TBody = unknown>(path: string, data?: TBody) {
  return request<TResponse>(path, {
    method: "POST",
    body: data !== undefined ? JSON.stringify(data) : undefined,
  });
}

function get<TResponse>(path: string) {
  return request<TResponse>(path, { method: "GET" });
}

// ---- Types (conceptual, mirroring technical-design.md §1/§6) ----

export type KycStatus =
  | "NOT_STARTED"
  | "IN_PROGRESS"
  | "PENDING_REVIEW"
  | "ADDITIONAL_INFO_REQUESTED"
  | "APPROVED"
  | "REJECTED";

export interface LoginPayload {
  customerIdOrMobile: string;
  password: string;
}

export interface ForgotPasswordPayload {
  email?: string;
  mobile?: string;
}

export interface ResetPasswordPayload {
  token: string;
  newPassword: string;
}

export interface RegistrationDraftPayload {
  step: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  mobile?: string;
  password?: string;
  consentAccepted?: boolean;
}

export interface RegistrationSubmitPayload {
  firstName: string;
  lastName: string;
  email: string;
  mobile: string;
  password: string;
  consentAccepted: boolean;
}

/** `token` is required in sandbox mode; keycloak mode sends `{}` (Real identity TD §4.4). */
export interface EmailConfirmPayload {
  token?: string;
}

/** GET /auth/config (Real identity TD §7). Public; on any failure assume sandbox. */
export interface AuthConfig {
  identityProvider: "sandbox" | "keycloak";
  smsOtpProvider: "sandbox" | "twilio";
}

export const SANDBOX_AUTH_CONFIG: AuthConfig = { identityProvider: "sandbox", smsOtpProvider: "sandbox" };

export async function getAuthConfig(): Promise<AuthConfig> {
  try {
    const c = await get<Partial<AuthConfig> | undefined>("/auth/config");
    return {
      identityProvider: c?.identityProvider === "keycloak" ? "keycloak" : "sandbox",
      smsOtpProvider: c?.smsOtpProvider === "twilio" ? "twilio" : "sandbox",
    };
  } catch {
    return SANDBOX_AUTH_CONFIG;
  }
}

/** Sandbox mode returns devToken; keycloak mode emails a real link and omits it (TD §4.5). */
export interface ForgotPasswordResponse {
  message?: string;
  devToken?: string;
}

/** Same body as GET /admin/me (TD §7). */
export interface AdminSignInResponse {
  id: string;
  name: string;
}

const SIGNUP_CONTACT_KEY = "nexus_signup_contact";

/**
 * The verify screens have no endpoint that returns the customer's own email /
 * mobile, so registration keeps them for this browser session to fill in
 * "We've emailed ... to <email>" / "+91 ••••••<last 4>". Absent → generic copy.
 */
export function rememberSignupContact(email: string, mobile: string) {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(SIGNUP_CONTACT_KEY, JSON.stringify({ email, mobile }));
  } catch {
    // ignore
  }
}

export function getSignupContact(): { email?: string; mobile?: string } {
  if (typeof window === "undefined") return {};
  try {
    const v = JSON.parse(window.sessionStorage.getItem(SIGNUP_CONTACT_KEY) ?? "{}");
    return {
      email: typeof v?.email === "string" && v.email ? v.email : undefined,
      mobile: typeof v?.mobile === "string" && v.mobile ? v.mobile : undefined,
    };
  } catch {
    return {};
  }
}

/**
 * Phase 1 has no real email/SMS provider (SOW §7) — the backend returns
 * the token/OTP directly in the response instead of dispatching it, so
 * the sandbox UI can display it for the tester to copy, clearly labeled
 * as simulated (never present this as if it were a real delivered code).
 */
export interface SendVerificationResponse {
  state: string;
  devToken?: string;
  devOtp?: string;
  expiresInSeconds: number;
}

export interface MobileOtpConfirmPayload {
  otp: string;
}

export interface KycStatusResponse {
  emailVerified: boolean;
  mobileVerified: boolean;
  kycStatus: KycStatus;
  activated: boolean;
  latestKycSubmission: {
    id: string;
    status: KycStatus;
    /** Last KYC form step the customer saved ("1".."5"). */
    step: string;
    reviewerNote: string | null;
    reviewedAt: string | null;
  } | null;
}

export interface KycDraftPayload {
  step: string;
  personalInfo?: Record<string, unknown>;
  address?: Record<string, unknown>;
  documents?: Record<string, unknown>;
  nominee?: Record<string, unknown>;
}

export interface KycDraft {
  step: string;
  personalInfo: Record<string, string>;
  address: Record<string, string>;
  documents: Record<string, string>;
  nominee: Record<string, string> | null;
}

export interface KycSubmitResponse {
  status: KycStatus;
}

export const api = {
  auth: {
    login: (payload: LoginPayload) => post<{ customerId: string; activated: boolean }>("/auth/login", payload),
    logout: () => post<void>("/auth/logout"),
    forgotPassword: (payload: ForgotPasswordPayload) =>
      post<ForgotPasswordResponse | undefined>("/auth/forgot-password", payload),
    config: () => getAuthConfig(),
    resetPassword: (payload: ResetPasswordPayload) =>
      post<void>("/auth/reset-password", payload),
  },
  registration: {
    saveDraft: (payload: RegistrationDraftPayload) =>
      post<{ step: string }>("/registration", payload),
    submit: (payload: RegistrationSubmitPayload) =>
      post<{ customerId: string }>("/registration/submit", payload),
  },
  verification: {
    sendEmail: () => post<SendVerificationResponse>("/verification/email/send"),
    confirmEmail: (payload: EmailConfirmPayload) =>
      post<{ state: string }>("/verification/email/confirm", payload),
    sendMobileOtp: () => post<SendVerificationResponse>("/verification/mobile/send-otp"),
    confirmMobileOtp: (payload: MobileOtpConfirmPayload) =>
      post<{ state: string }>("/verification/mobile/confirm-otp", payload),
  },
  adminAuth: {
    /** Keycloak mode only; the backend sets the admin session cookies (TD §6.3, §7). */
    login: (username: string, password: string) =>
      post<AdminSignInResponse>("/admin/auth/login", { username, password }),
    logout: () => post<void>("/admin/auth/logout"),
  },
  kyc: {
    status: () => get<KycStatusResponse>("/kyc/status"),
    getDraft: () => get<{ draft: KycDraft | null }>("/kyc/draft"),
    saveDraft: (payload: KycDraftPayload) => post<{ step: string }>("/kyc/draft", payload),
    submit: () => post<KycSubmitResponse>("/kyc/submit"),
  },
};

