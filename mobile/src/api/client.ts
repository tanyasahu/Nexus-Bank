/**
 * Fetch wrapper for the NEXUS backend (TD §6, ADR-0042 §4).
 *
 * Auth is the existing cookie session: `credentials: 'include'` and Android's
 * native cookie store keep and send the httpOnly session cookies. The app
 * never reads, stores or logs tokens, passwords, PINs or OTPs.
 */
import { API_URL } from '../config';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string | undefined,
    message: string,
    /** Extra fields of a 422 rule error, e.g. { attemptsLeft } or { lockedUntil }. */
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** 403 from ActivatedGuard for a customer who hasn't finished onboarding (ADR-0003). */
  get notActivated(): boolean {
    return this.status === 403 && /not activated/i.test(this.message);
  }

  /** No valid session: 401, or ActivatedGuard's 403 with no customer on the request. */
  get signedOut(): boolean {
    return this.status === 401 || (this.status === 403 && /no authenticated customer/i.test(this.message));
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Required by the backend on money-moving calls; one per attempt, reused on retry. */
  idempotencyKey?: string;
}

const KNOWN = new Set(['statusCode', 'error', 'code', 'message']);

function toApiError(status: number, body: any): ApiError {
  const raw = body?.message;
  const message = Array.isArray(raw) ? raw.join(' ') : typeof raw === 'string' ? raw : `Request failed (${status}).`;
  const details: Record<string, unknown> = {};
  if (body && typeof body === 'object') {
    for (const [k, v] of Object.entries(body)) if (!KNOWN.has(k)) details[k] = v;
  }
  return new ApiError(status, typeof body?.code === 'string' ? body.code : undefined, message, details);
}

export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;

  let res: { ok: boolean; status: number; text: () => Promise<string> };
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: 'include',
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'We couldn’t reach NEXUS BANK. Check your connection and try again.');
  }

  const text = await res.text();
  let body: any;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  if (!res.ok) throw toApiError(res.status, body);
  return body as T;
}
