export type CheckResult = 'PASS' | 'REVIEW' | 'FAIL';
export interface EligibilityCheck {
  label: string;
  result: CheckResult;
  detail: string;
}

const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

/**
 * Structured view of the recommendation reasons for the reviewer (Module 06 TD §5.9).
 * Derived only from the stored reason codes and the stored auto-check snapshot,
 * nothing is recomputed. The score is the simulated sandbox score (ADR-0022).
 */
export function eligibilityChecks(a: {
  ageYears: number;
  sandboxScore: number;
  foirBps: number | null;
  monthlyIncomePaise: number | null;
  recommendationReasons: string[];
}): EligibilityCheck[] {
  const r = new Set(a.recommendationReasons);
  if (r.has('PRE_APPROVED')) return [{ label: 'Pre-approved offer', result: 'PASS', detail: 'Pre-approved sandbox offer; no applicant checks were run.' }];

  const out: EligibilityCheck[] = [];
  out.push(
    r.has('AGE_LT_21')
      ? { label: 'Age', result: 'FAIL', detail: `Age ${a.ageYears} is below the minimum of 21.` }
      : { label: 'Age', result: 'PASS', detail: `Age ${a.ageYears} meets the minimum of 21.` },
  );
  const score = `Simulated sandbox score ${a.sandboxScore}`;
  if (r.has('SCORE_LT_680')) out.push({ label: 'Credit score', result: 'FAIL', detail: `${score} is below 680.` });
  else if (r.has('SCORE_680_749')) out.push({ label: 'Credit score', result: 'REVIEW', detail: `${score} is in the 680 to 749 band.` });
  else if (r.has('SCORE_GE_750')) out.push({ label: 'Credit score', result: 'PASS', detail: `${score} is 750 or above.` });

  const foir = a.foirBps === null ? '' : `${(a.foirBps / 100).toFixed(1)}% of income goes to EMIs`;
  if (r.has('FOIR_GT_65')) out.push({ label: 'Repayment burden (FOIR)', result: 'FAIL', detail: `${foir}; the limit is 65%.` });
  else if (r.has('FOIR_50_65')) out.push({ label: 'Repayment burden (FOIR)', result: 'REVIEW', detail: `${foir}; between 50% and 65%.` });
  else if (r.has('FOIR_LE_50')) out.push({ label: 'Repayment burden (FOIR)', result: 'PASS', detail: `${foir}; within 50%.` });

  const income = a.monthlyIncomePaise === null ? '' : `${rupees(a.monthlyIncomePaise)} a month`;
  if (r.has('INCOME_LT_25000')) out.push({ label: 'Monthly income', result: 'FAIL', detail: `${income} is below ₹25,000.` });
  else if (r.has('INCOME_25000_49999')) out.push({ label: 'Monthly income', result: 'REVIEW', detail: `${income} is between ₹25,000 and ₹49,999.` });
  else if (r.has('INCOME_GE_50000')) out.push({ label: 'Monthly income', result: 'PASS', detail: `${income} is ₹50,000 or more.` });

  const known = new Set([
    'AGE_LT_21', 'SCORE_LT_680', 'SCORE_680_749', 'SCORE_GE_750', 'FOIR_GT_65', 'FOIR_50_65', 'FOIR_LE_50',
    'INCOME_LT_25000', 'INCOME_25000_49999', 'INCOME_GE_50000',
  ]);
  for (const code of a.recommendationReasons) {
    if (known.has(code)) continue;
    const s = code.replace(/_/g, ' ').toLowerCase();
    out.push({ label: s.charAt(0).toUpperCase() + s.slice(1), result: 'REVIEW', detail: code });
  }
  return out;
}
