/** ADR-0022 sandbox score and ADR-0021 §2 loan auto-recommendation (TD §13 "Unit"). */
import { createHash } from 'crypto';
import { ageYears, foirBps, loanRecommendation, sandboxScore } from './recommendation';

describe('sandboxScore (ADR-0022)', () => {
  it('= 650 + (uint32_be(sha256("nexus-sandbox-score:" + id)[0..4]) mod 201)', () => {
    for (const id of ['a', 'customer-1', '6f1c9a52-0000-4000-8000-000000000000']) {
      const n = createHash('sha256').update(`nexus-sandbox-score:${id}`).digest().readUInt32BE(0);
      expect(sandboxScore(id)).toBe(650 + (n % 201));
    }
  });
  it('is deterministic and in 650..850 for many ids', () => {
    for (let i = 0; i < 2000; i++) {
      const s = sandboxScore(`id-${i}`);
      expect(s).toBeGreaterThanOrEqual(650);
      expect(s).toBeLessThanOrEqual(850);
      expect(sandboxScore(`id-${i}`)).toBe(s);
    }
  });
});

describe('ageYears (whole years, IST today)', () => {
  it('birthday today counts; the day before does not', () => {
    expect(ageYears('2005-11-18', '2026-11-18')).toBe(21);
    expect(ageYears('2005-11-19', '2026-11-18')).toBe(20);
    expect(ageYears(undefined, '2026-11-18')).toBe(0);
  });
});

describe('foirBps', () => {
  it('(existing + proposed) / income, half-up to the bp', () => {
    expect(foirBps(1_000_000n, 1_000_000n, 4_000_000n)).toBe(5000);
    expect(foirBps(0n, 1n, 30_000n)).toBe(0);
    expect(foirBps(0n, 2n, 30_000n)).toBe(1); // 0.667 bp → 1
  });
});

describe('loanRecommendation (ADR-0021 §2)', () => {
  const base = { ageYears: 30, score: 760, existingEmiPaise: 0n, proposedEmiPaise: 0n, monthlyIncomePaise: 10_000_000n };
  const rec = (o: Partial<typeof base>) => loanRecommendation({ ...base, ...o });
  it('age 21 is allowed; 20 declines', () => {
    expect(rec({ ageYears: 21 }).recommendation).toBe('APPROVE');
    expect(rec({ ageYears: 20 })).toEqual(expect.objectContaining({ recommendation: 'DECLINE', reasons: expect.arrayContaining(['AGE_LT_21']) }));
  });
  it('score 680 refers, 679 declines; 750 approves, 749 refers', () => {
    expect(rec({ score: 679 }).recommendation).toBe('DECLINE');
    expect(rec({ score: 680 }).recommendation).toBe('REFER');
    expect(rec({ score: 749 }).recommendation).toBe('REFER');
    expect(rec({ score: 750 })).toEqual({ recommendation: 'APPROVE', reasons: ['SCORE_GE_750', 'FOIR_LE_50'] });
  });
  it('FOIR exactly 50% approves; just over refers; exactly 65% refers; just over declines', () => {
    expect(rec({ proposedEmiPaise: 5_000_000n }).recommendation).toBe('APPROVE');
    expect(rec({ proposedEmiPaise: 5_000_001n }).recommendation).toBe('REFER');
    expect(rec({ proposedEmiPaise: 6_500_000n }).recommendation).toBe('REFER');
    expect(rec({ proposedEmiPaise: 6_500_001n })).toEqual(expect.objectContaining({ recommendation: 'DECLINE', reasons: ['FOIR_GT_65'] }));
  });
  it('counts existing EMIs in FOIR', () => {
    expect(rec({ existingEmiPaise: 3_000_000n, proposedEmiPaise: 2_000_001n }).recommendation).toBe('REFER');
  });
});
