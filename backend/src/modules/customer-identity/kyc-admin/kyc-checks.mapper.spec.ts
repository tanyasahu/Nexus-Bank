import { buildChecks, queueReason, submittedAtOf, summariseChecks } from './kyc-checks.mapper';

const ac = (failures: Array<{ check: string; reason: string }> = [], passed = 5 - failures.length) => ({
  passed,
  total: 5,
  failures,
  faceMatchPercent: 91,
  riskFlags: [] as string[],
});

describe('buildChecks (TD §5.8)', () => {
  it('always returns the five checks in order with the contract labels', () => {
    const checks = buildChecks(ac());
    expect(checks.map((c) => c.code)).toEqual(['NAME_MATCH', 'DOCUMENT_FORMAT', 'FACE_MATCH', 'ADDRESS_CONSISTENCY', 'RISK_FLAG']);
    expect(checks.map((c) => c.label)).toEqual(['Name match (PAN vs Aadhaar)', 'Document format', 'Face match', 'Address consistency', 'Risk flags']);
    expect(checks.every((c) => c.passed && c.reason === null)).toBe(true);
  });
  it('passed = no entry for that code in failures; reason is the failure text', () => {
    const checks = buildChecks(ac([{ check: 'FACE_MATCH', reason: 'Face match 62% (below 80%)' }, { check: 'NAME_MATCH', reason: 'Name mismatch PAN vs Aadhaar' }]));
    expect(checks.filter((c) => !c.passed).map((c) => [c.code, c.reason])).toEqual([
      ['NAME_MATCH', 'Name mismatch PAN vs Aadhaar'],
      ['FACE_MATCH', 'Face match 62% (below 80%)'],
    ]);
  });
  it('with no auto-checks stored, all five pass with no reason (nothing failed)', () => {
    expect(buildChecks(null)).toHaveLength(5);
    expect(buildChecks(null).every((c) => c.passed)).toBe(true);
  });
  it('ignores a failure code it does not know', () => {
    expect(buildChecks(ac([{ check: 'SOMETHING_NEW', reason: 'x' }])).every((c) => c.passed)).toBe(true);
  });
});

describe('summariseChecks', () => {
  it('is null without auto-checks and { passed, total } with them', () => {
    expect(summariseChecks(null)).toBeNull();
    expect(summariseChecks(ac([{ check: 'FACE_MATCH', reason: 'r' }]))).toEqual({ passed: 4, total: 5 });
  });
});

describe('queueReason (TD §5.8 reasonInQueue)', () => {
  it('ADDITIONAL_INFO_REQUESTED waits for the customer, quoting the reviewer note', () => {
    expect(queueReason('ADDITIONAL_INFO_REQUESTED', 'Upload address proof', ac())).toBe('Waiting for customer: Upload address proof');
  });
  it('otherwise the first auto-check failure reason', () => {
    expect(queueReason('PENDING_REVIEW', null, ac([{ check: 'FACE_MATCH', reason: 'Face match 62%' }, { check: 'NAME_MATCH', reason: 'Name mismatch' }]))).toBe('Face match 62%');
  });
  it('otherwise "Routine manual review"', () => {
    expect(queueReason('PENDING_REVIEW', null, ac())).toBe('Routine manual review');
    expect(queueReason('PENDING_REVIEW', null, null)).toBe('Routine manual review');
  });
});

describe('submittedAtOf', () => {
  const sub = (status: string) => ({ status, createdAt: new Date('2026-11-01T00:00:00Z'), updatedAt: new Date('2026-11-05T00:00:00Z'), reviewedAt: new Date('2026-11-09T00:00:00Z') });
  it('updatedAt while PENDING_REVIEW, reviewedAt while ADDITIONAL_INFO_REQUESTED, createdAt once decided', () => {
    expect(submittedAtOf(sub('PENDING_REVIEW')).toISOString()).toBe('2026-11-05T00:00:00.000Z');
    expect(submittedAtOf(sub('ADDITIONAL_INFO_REQUESTED')).toISOString()).toBe('2026-11-09T00:00:00.000Z');
    expect(submittedAtOf(sub('APPROVED')).toISOString()).toBe('2026-11-01T00:00:00.000Z');
  });
});
