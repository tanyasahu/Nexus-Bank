import { eligibilityChecks } from './eligibility-checks';

const base = { ageYears: 30, sandboxScore: 760, foirBps: 4000 as number | null, monthlyIncomePaise: 80_000_00 as number | null };

describe('eligibilityChecks (derived from recommendation reasons)', () => {
  it('APPROVE loan: age, score and FOIR all PASS, in that order', () => {
    const r = eligibilityChecks({ ...base, recommendationReasons: ['SCORE_GE_750', 'FOIR_LE_50'] });
    expect(r.map((c) => [c.label, c.result])).toEqual([
      ['Age', 'PASS'],
      ['Credit score', 'PASS'],
      ['Repayment burden (FOIR)', 'PASS'],
    ]);
    expect(r[1].detail).toContain('760');
    expect(r[2].detail).toContain('40');
  });
  it('REFER loan: mid score and mid FOIR are REVIEW', () => {
    const r = eligibilityChecks({ ...base, sandboxScore: 700, foirBps: 5500, recommendationReasons: ['SCORE_680_749', 'FOIR_50_65'] });
    expect(r.map((c) => c.result)).toEqual(['PASS', 'REVIEW', 'REVIEW']);
  });
  it('DECLINE loan: each failing reason is a FAIL, age failure replaces the age PASS', () => {
    const r = eligibilityChecks({ ...base, ageYears: 19, sandboxScore: 660, foirBps: 7000, recommendationReasons: ['AGE_LT_21', 'SCORE_LT_680', 'FOIR_GT_65'] });
    expect(r.map((c) => [c.label, c.result])).toEqual([
      ['Age', 'FAIL'],
      ['Credit score', 'FAIL'],
      ['Repayment burden (FOIR)', 'FAIL'],
    ]);
    expect(r[0].detail).toContain('19');
  });
  it('card rules use the income check', () => {
    expect(eligibilityChecks({ ...base, recommendationReasons: ['SCORE_GE_750', 'INCOME_GE_50000'], foirBps: null }).map((c) => [c.label, c.result])).toEqual([
      ['Age', 'PASS'],
      ['Credit score', 'PASS'],
      ['Monthly income', 'PASS'],
    ]);
    expect(eligibilityChecks({ ...base, recommendationReasons: ['SCORE_680_749', 'INCOME_25000_49999'], foirBps: null }).map((c) => c.result)).toEqual(['PASS', 'REVIEW', 'REVIEW']);
    expect(eligibilityChecks({ ...base, recommendationReasons: ['INCOME_LT_25000'], foirBps: null }).find((c) => c.label === 'Monthly income')!.result).toBe('FAIL');
  });
  it('pre-approved offers have one PASS check and no applicant data', () => {
    expect(eligibilityChecks({ ageYears: 0, sandboxScore: 780, foirBps: null, monthlyIncomePaise: null, recommendationReasons: ['PRE_APPROVED'] })).toEqual([
      { label: 'Pre-approved offer', result: 'PASS', detail: expect.any(String) },
    ]);
  });
  it('an unknown reason code is shown as REVIEW with a readable label', () => {
    const r = eligibilityChecks({ ...base, recommendationReasons: ['SOMETHING_NEW'] });
    expect(r.find((c) => c.label === 'Something new')).toMatchObject({ result: 'REVIEW' });
  });
});
