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

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function request<TResponse>(
  path: string,
  options: RequestInit = {}
): Promise<TResponse> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...options,
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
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
    const message =
      (body && typeof body === "object" && "message" in body && String((body as any).message)) ||
      `Request failed (${res.status})`;
    throw new ApiError(res.status, message, body);
  }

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

export interface EmailConfirmPayload {
  token: string;
}

export interface MobileOtpConfirmPayload {
  otp: string;
}

export interface KycStatusResponse {
  emailVerified: boolean;
  mobileVerified: boolean;
  kycStatus: KycStatus;
  activated: boolean;
  registrationStep?: string | null;
  rejectionReason?: string | null;
}

export interface KycDraftPayload {
  step: string;
  personalInfo?: Record<string, unknown>;
  address?: Record<string, unknown>;
  documents?: Record<string, unknown>;
  nominee?: Record<string, unknown>;
}

export interface KycSubmitResponse {
  status: KycStatus;
}

export const api = {
  auth: {
    login: (payload: LoginPayload) => post<{ customerId: string }>("/auth/login", payload),
    logout: () => post<void>("/auth/logout"),
    forgotPassword: (payload: ForgotPasswordPayload) =>
      post<void>("/auth/forgot-password", payload),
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
    sendEmail: () => post<void>("/verification/email/send"),
    confirmEmail: (payload: EmailConfirmPayload) =>
      post<void>("/verification/email/confirm", payload),
    sendMobileOtp: () => post<void>("/verification/mobile/send-otp"),
    confirmMobileOtp: (payload: MobileOtpConfirmPayload) =>
      post<void>("/verification/mobile/confirm-otp", payload),
  },
  kyc: {
    status: () => get<KycStatusResponse>("/kyc/status"),
    saveDraft: (payload: KycDraftPayload) => post<{ step: string }>("/kyc/draft", payload),
    submit: () => post<KycSubmitResponse>("/kyc/submit"),
  },
};
