import { AutoChecksService } from './auto-checks.service';

describe('AutoChecksService', () => {
  const service = new AutoChecksService();

  const validPersonalInfo = { panName: 'Aarav Kapoor', aadhaarName: 'Aarav Kapoor', dob: '1991-02-14' };
  const validAddress = { line1: '123 MG Road', city: 'Bengaluru', pincode: '560001' };
  const validDocuments = { panNumber: 'ABKPK1234M', aadhaarNumber: '123456789012' };

  it('accepts the exact field shapes the real KYC form sends (regression guard for the registration/KYC smoke-test bug)', () => {
    const result = service.run('submission-1', validPersonalInfo, validAddress, validDocuments);

    expect(result.total).toBe(5);
    // Only FACE_MATCH is seed-dependent; everything else must pass with valid input.
    expect(result.failures.every((f) => f.check === 'FACE_MATCH')).toBe(true);
    expect(result.passed).toBeGreaterThanOrEqual(4);
  });

  it('flags a PAN/Aadhaar name mismatch', () => {
    const result = service.run(
      'submission-2',
      { ...validPersonalInfo, aadhaarName: 'Someone Else' },
      validAddress,
      validDocuments,
    );
    expect(result.failures.some((f) => f.check === 'NAME_MATCH')).toBe(true);
  });

  it('flags an invalid PAN/Aadhaar number format instead of requiring a file', () => {
    const result = service.run('submission-3', validPersonalInfo, validAddress, {
      panNumber: 'not-a-pan',
      aadhaarNumber: '123',
    });
    expect(result.failures.some((f) => f.check === 'DOCUMENT_FORMAT')).toBe(true);
  });

  it('flags an incomplete address', () => {
    const result = service.run('submission-4', validPersonalInfo, { line1: '123 MG Road' }, validDocuments);
    expect(result.failures.some((f) => f.check === 'ADDRESS_CONSISTENCY')).toBe(true);
  });

  it('flags a senior customer from date of birth without needing a loan-amount field', () => {
    const result = service.run(
      'submission-5',
      { ...validPersonalInfo, dob: '1950-01-01' },
      validAddress,
      validDocuments,
    );
    expect(result.riskFlags).toContain('Senior customer');
  });

  it('produces a stable, seeded face-match percentage for the same submission id', () => {
    const a = service.run('same-id', validPersonalInfo, validAddress, validDocuments);
    const b = service.run('same-id', validPersonalInfo, validAddress, validDocuments);
    expect(a.faceMatchPercent).toBe(b.faceMatchPercent);
    expect(a.faceMatchPercent).toBeGreaterThanOrEqual(55);
    expect(a.faceMatchPercent).toBeLessThanOrEqual(99);
  });
});
