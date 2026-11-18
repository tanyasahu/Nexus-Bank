/** Pure mapping from stored auto-check results to the KYC review shapes (TD §5.8). */

export interface StoredAutoChecks {
  passed: number;
  total: number;
  failures: Array<{ check: string; reason: string }>;
  faceMatchPercent: number;
  riskFlags: string[];
}

export const CHECK_DEFS = [
  { code: 'NAME_MATCH', label: 'Name match (PAN vs Aadhaar)' },
  { code: 'DOCUMENT_FORMAT', label: 'Document format' },
  { code: 'FACE_MATCH', label: 'Face match' },
  { code: 'ADDRESS_CONSISTENCY', label: 'Address consistency' },
  { code: 'RISK_FLAG', label: 'Risk flags' },
] as const;

export interface KycCheckView {
  code: (typeof CHECK_DEFS)[number]['code'];
  label: string;
  passed: boolean;
  reason: string | null;
}

/** The stored JSON column as a typed value, or null when absent or not an object. */
export function readAutoChecks(raw: unknown): StoredAutoChecks | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Partial<StoredAutoChecks>;
  return {
    passed: Number(r.passed ?? 0),
    total: Number(r.total ?? 0),
    failures: Array.isArray(r.failures) ? r.failures : [],
    faceMatchPercent: Number(r.faceMatchPercent ?? 0),
    riskFlags: Array.isArray(r.riskFlags) ? r.riskFlags : [],
  };
}

/** Always the five checks, in order. `passed` means "no failure entry for that code". */
export function buildChecks(ac: StoredAutoChecks | null): KycCheckView[] {
  return CHECK_DEFS.map((d) => {
    const failure = ac?.failures.find((f) => f.check === d.code);
    return { code: d.code, label: d.label, passed: !failure, reason: failure?.reason ?? null };
  });
}

export const summariseChecks = (ac: StoredAutoChecks | null) => (ac ? { passed: ac.passed, total: ac.total } : null);

export function queueReason(status: string, reviewerNote: string | null, ac: StoredAutoChecks | null): string {
  if (status === 'ADDITIONAL_INFO_REQUESTED') return `Waiting for customer: ${reviewerNote ?? ''}`.trimEnd();
  return ac?.failures[0]?.reason ?? 'Routine manual review';
}

/**
 * "Submitted" time of a submission row. The row's updatedAt is the submission
 * time while it waits for review; once info is requested the wait restarts at
 * the request; a decided row has no better answer than its creation.
 */
export function submittedAtOf(s: { status: string; createdAt: Date; updatedAt: Date; reviewedAt: Date | null }): Date {
  if (s.status === 'PENDING_REVIEW') return s.updatedAt;
  if (s.status === 'ADDITIONAL_INFO_REQUESTED') return s.reviewedAt ?? s.updatedAt;
  return s.createdAt;
}
