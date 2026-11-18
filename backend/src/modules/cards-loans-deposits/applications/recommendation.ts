/**
 * Deterministic sandbox checks shared by loan and card applications.
 * No credit bureau is contacted (SOW §7, ADR-0022).
 */
import { createHash } from 'crypto';

/** ADR-0022: 650 + (uint32_be(first 4 bytes of SHA-256("nexus-sandbox-score:" + id)) mod 201). */
export function sandboxScore(customerId: string): number {
  const n = createHash('sha256').update(`nexus-sandbox-score:${customerId}`).digest().readUInt32BE(0);
  return 650 + (n % 201);
}

export const SANDBOX_SCORE_NOTE = 'A simulated credit score for this demo. No credit bureau was contacted.';

/** Whole years between DOB and today (both "YYYY-MM-DD"); no DOB → 0 (TD §7 → DECLINE). */
export function ageYears(dob: string | undefined | null, today: string): number {
  if (!dob || !/^\d{4}-\d{2}-\d{2}/.test(dob)) return 0;
  const [by, bm, bd] = dob.slice(0, 10).split('-').map(Number);
  const [ty, tm, td] = today.slice(0, 10).split('-').map(Number);
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return Math.max(0, age);
}

/** FOIR in bps, half-up: (existing + proposed) × 10000 / income. */
export function foirBps(existingEmiPaise: bigint, proposedEmiPaise: bigint, monthlyIncomePaise: bigint): number {
  const num = (existingEmiPaise + proposedEmiPaise) * 10_000n;
  return Number((2n * num + monthlyIncomePaise) / (2n * monthlyIncomePaise));
}

export type RecommendationT = 'APPROVE' | 'REFER' | 'DECLINE';

/**
 * ADR-0021 §2 loan rules: DECLINE if age < 21, score < 680 or FOIR > 65%;
 * APPROVE if score ≥ 750 and FOIR ≤ 50%; else REFER. FOIR thresholds are
 * compared exactly (not on the rounded bps).
 */
export function loanRecommendation(i: {
  ageYears: number;
  score: number;
  existingEmiPaise: bigint;
  proposedEmiPaise: bigint;
  monthlyIncomePaise: bigint;
}): { recommendation: RecommendationT; reasons: string[] } {
  const emi100 = (i.existingEmiPaise + i.proposedEmiPaise) * 100n;
  const foirGt65 = emi100 > 65n * i.monthlyIncomePaise;
  const foirLe50 = emi100 <= 50n * i.monthlyIncomePaise;
  const decline: string[] = [];
  if (i.ageYears < 21) decline.push('AGE_LT_21');
  if (i.score < 680) decline.push('SCORE_LT_680');
  if (foirGt65) decline.push('FOIR_GT_65');
  if (decline.length) return { recommendation: 'DECLINE', reasons: decline };
  if (i.score >= 750 && foirLe50) return { recommendation: 'APPROVE', reasons: ['SCORE_GE_750', 'FOIR_LE_50'] };
  return {
    recommendation: 'REFER',
    reasons: [i.score >= 750 ? 'SCORE_GE_750' : 'SCORE_680_749', foirLe50 ? 'FOIR_LE_50' : 'FOIR_50_65'],
  };
}
