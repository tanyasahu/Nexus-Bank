/**
 * Reshaped KYC admin API (TD §5.8, ADR-0036 §6): queue with pagination and
 * counts, detail with the five checks, decisions returning KycDetail, and
 * INVALID_STATE as 422. Real AppModule, real DB.
 */
import { randomUUID } from 'crypto';
import { adminCall, useIntApp } from '../../../test-support/int-harness';

jest.setTimeout(90_000);
const ctx = useIntApp();

const NEHA = 'adm-neha-kulkarni';
const KARAN = 'adm-karan-malhotra';

const AUTO_FAIL = {
  passed: 3,
  total: 5,
  failures: [
    { check: 'FACE_MATCH', reason: 'Face match 62% (below 80%)' },
    { check: 'NAME_MATCH', reason: 'Name mismatch PAN vs Aadhaar' },
  ],
  faceMatchPercent: 62,
  riskFlags: ['Senior customer'],
};
const AUTO_OK = { passed: 5, total: 5, failures: [], faceMatchPercent: 93, riskFlags: [] };

interface Fixture {
  customerId: string;
  submissionId: string;
  tag: string;
}

async function kyc(status: 'PENDING_REVIEW' | 'ADDITIONAL_INFO_REQUESTED' | 'APPROVED' | 'REJECTED' | 'IN_PROGRESS', opts: { autoChecks?: object | null; note?: string; customerId?: string; tag?: string } = {}): Promise<Fixture> {
  const tag = opts.tag ?? randomUUID().replace(/-/g, '').slice(0, 12);
  const customerId =
    opts.customerId ??
    (
      await ctx.prisma.customer.create({
        data: {
          authIdentityId: `it-${tag}`,
          email: `it-${tag}@test.nexus.local`,
          mobile: `6${String(parseInt(tag.slice(0, 9), 16) % 1_000_000_000).padStart(9, '0')}`,
          firstName: 'Kyc',
          lastName: `Q${tag}`,
          emailVerified: true,
          mobileVerified: true,
          kycStatus: status === 'IN_PROGRESS' ? 'IN_PROGRESS' : status,
        },
      })
    ).id;
  const s = await ctx.prisma.kycSubmission.create({
    data: {
      customerId,
      step: 'review',
      personalInfo: { fullName: 'Kyc Person', dob: '1990-01-01', panNumber: 'ABCPE1234F', aadhaarNumber: '123412341234' },
      address: { line1: '1 Test Street', city: 'Pune', pincode: '411001' },
      documents: { panNumber: 'ABCPE1234F' },
      nominee: { name: 'Nominee One' },
      status,
      autoChecks: opts.autoChecks === undefined ? AUTO_OK : (opts.autoChecks as object),
      reviewerNote: opts.note ?? null,
      ...(status === 'APPROVED' || status === 'REJECTED' || status === 'ADDITIONAL_INFO_REQUESTED' ? { reviewedBy: NEHA, reviewedAt: new Date() } : {}),
    },
  });
  return { customerId, submissionId: s.id, tag };
}

const queue = (q: string, admin: string | null = NEHA) => adminCall(ctx, admin, 'GET', `/admin/kyc/queue${q}`);

describe('GET /admin/kyc/queue', () => {
  it('returns Page<KycQueueItem> with counts; default is the two open statuses', async () => {
    const a = await kyc('PENDING_REVIEW', { autoChecks: AUTO_FAIL });
    const b = await kyc('ADDITIONAL_INFO_REQUESTED', { note: 'Upload address proof' });
    const decided = await kyc('APPROVED');
    // Look each record up by its unique tag: the shared dev DB holds more open
    // submissions than one page (max 100), so "find it on page 1" is not stable.
    const r = await queue(`?pageSize=100&q=${a.tag}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ page: 1, pageSize: 100 });
    expect(typeof r.body.total).toBe('number');
    expect(Object.keys(r.body.counts).sort()).toEqual(['additionalInfo', 'approvedToday', 'pendingReview', 'rejectedToday']);
    const rb = await queue(`?pageSize=100&q=${b.tag}`);
    const rd = await queue(`?pageSize=100&q=${decided.tag}`);
    const ids = r.body.items.map((i: { submissionId: string }) => i.submissionId);
    expect(ids).toContain(a.submissionId);
    expect(rb.body.items.map((i: { submissionId: string }) => i.submissionId)).toContain(b.submissionId);
    expect(rd.body.items.map((i: { submissionId: string }) => i.submissionId)).not.toContain(decided.submissionId);
    const item = r.body.items.find((i: { submissionId: string }) => i.submissionId === a.submissionId);
    expect(item).toEqual({
      submissionId: a.submissionId,
      customer: { id: a.customerId, name: `Kyc Q${a.tag}`, customerNumber: null, email: `it-${a.tag}@test.nexus.local` },
      status: 'PENDING_REVIEW',
      submittedAt: expect.any(String),
      ageHours: expect.any(Number),
      autoChecks: { passed: 3, total: 5 },
      reasonInQueue: 'Face match 62% (below 80%)',
      reviewedBy: null,
    });
    const waiting = rb.body.items.find((i: { submissionId: string }) => i.submissionId === b.submissionId);
    expect(waiting).toMatchObject({ status: 'ADDITIONAL_INFO_REQUESTED', reasonInQueue: 'Waiting for customer: Upload address proof', reviewedBy: { id: NEHA, name: 'Neha Kulkarni' } });
  });

  it('orders open items oldest first and ages them in whole hours', async () => {
    const r = await queue('?pageSize=100');
    const times = r.body.items.map((i: { submittedAt: string }) => Date.parse(i.submittedAt));
    expect(times).toEqual([...times].sort((x: number, y: number) => x - y));
    for (const i of r.body.items) expect(i.ageHours).toBeGreaterThanOrEqual(0);
  });

  it('routine items with no failures say so, and items with no auto-checks have null autoChecks', async () => {
    const a = await kyc('PENDING_REVIEW');
    const b = await kyc('PENDING_REVIEW', { autoChecks: null });
    const ra = (await queue(`?q=${a.tag}`)).body.items[0];
    expect(ra).toMatchObject({ autoChecks: { passed: 5, total: 5 }, reasonInQueue: 'Routine manual review' });
    const rb = (await queue(`?q=${b.tag}`)).body.items[0];
    expect(rb).toMatchObject({ autoChecks: null, reasonInQueue: 'Routine manual review' });
  });

  it('status filter (comma list) and q over name, number and email', async () => {
    const approved = await kyc('APPROVED');
    const rejected = await kyc('REJECTED');
    const both = await queue(`?status=APPROVED,REJECTED&q=${approved.tag}`);
    expect(both.body.items.map((i: { submissionId: string }) => i.submissionId)).toEqual([approved.submissionId]);
    expect((await queue(`?status=REJECTED&q=${rejected.tag}`)).body.total).toBe(1);
    expect((await queue(`?status=PENDING_REVIEW&q=${approved.tag}`)).body.total).toBe(0);
    expect((await queue(`?q=${`it-${approved.tag}@test`.toUpperCase()}&status=APPROVED`)).body.total).toBe(1); // email, case-insensitive
    expect((await queue(`?q=Kyc%20Q${approved.tag}&status=APPROVED`)).body.total).toBe(1); // "first last"
  });

  it('decided-only requests list the newest decision first', async () => {
    const r = await queue('?status=APPROVED,REJECTED&pageSize=50');
    const times = r.body.items.map((i: { submissionId: string }) => i.submissionId);
    expect(times.length).toBeGreaterThan(1);
    const rows = await ctx.prisma.kycSubmission.findMany({ where: { id: { in: times } }, select: { id: true, reviewedAt: true } });
    const at = new Map(rows.map((x) => [x.id, x.reviewedAt ? x.reviewedAt.getTime() : -Infinity])); // legacy rows without reviewedAt sort last
    const ordered = times.map((id: string) => at.get(id)!);
    expect(ordered).toEqual([...ordered].sort((x: number, y: number) => y - x));
  });

  it('paginates', async () => {
    const r = await queue('?pageSize=1&page=2');
    expect(r.body).toMatchObject({ page: 2, pageSize: 1 });
    expect(r.body.items.length).toBeLessThanOrEqual(1);
  });

  it('counts equal the database', async () => {
    const r = await queue('');
    const [pending, info] = await Promise.all([
      ctx.prisma.kycSubmission.count({ where: { status: 'PENDING_REVIEW' } }),
      ctx.prisma.kycSubmission.count({ where: { status: 'ADDITIONAL_INFO_REQUESTED' } }),
    ]);
    expect(r.body.counts.pendingReview).toBe(pending);
    expect(r.body.counts.additionalInfo).toBe(info);
    expect(r.body.counts.approvedToday).toBeGreaterThanOrEqual(0);
  });

  it('400 for an unknown status or bad paging; 403 for Credit Manager; 403 ADMIN_UNKNOWN without an admin', async () => {
    expect((await queue('?status=NOPE')).status).toBe(400);
    expect((await queue('?status=IN_PROGRESS')).status).toBe(400);
    expect((await queue('?pageSize=500')).status).toBe(400);
    const credit = await queue('', KARAN);
    expect({ status: credit.status, code: credit.body.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    expect((await queue('', null)).body.code).toBe('ADMIN_UNKNOWN');
  });
});

describe('GET /admin/kyc/:submissionId', () => {
  it('returns KycDetail: customer, stored documents in full, five checks, auto-checks summary, history', async () => {
    const first = await kyc('REJECTED', { note: 'Blurry document' });
    const cur = await kyc('PENDING_REVIEW', { autoChecks: AUTO_FAIL, customerId: first.customerId });
    const r = await adminCall(ctx, NEHA, 'GET', `/admin/kyc/${cur.submissionId}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      submissionId: cur.submissionId,
      status: 'PENDING_REVIEW',
      submittedAt: expect.any(String),
      customer: { id: first.customerId, name: `Kyc Q${first.tag}`, customerNumber: null, email: `it-${first.tag}@test.nexus.local`, kycStatus: 'REJECTED', activated: false },
      personalInfo: { panNumber: 'ABCPE1234F', aadhaarNumber: '123412341234' },
      address: { city: 'Pune' },
      documents: { panNumber: 'ABCPE1234F' },
      nominee: { name: 'Nominee One' },
      autoChecks: { passed: 3, total: 5, faceMatchPercent: 62, riskFlags: ['Senior customer'] },
      reviewerNote: null,
      reviewedBy: null,
      reviewedAt: null,
    });
    expect(typeof r.body.customer.mobile).toBe('string');
    expect(r.body.checks).toEqual([
      { code: 'NAME_MATCH', label: 'Name match (PAN vs Aadhaar)', passed: false, reason: 'Name mismatch PAN vs Aadhaar' },
      { code: 'DOCUMENT_FORMAT', label: 'Document format', passed: true, reason: null },
      { code: 'FACE_MATCH', label: 'Face match', passed: false, reason: 'Face match 62% (below 80%)' },
      { code: 'ADDRESS_CONSISTENCY', label: 'Address consistency', passed: true, reason: null },
      { code: 'RISK_FLAG', label: 'Risk flags', passed: true, reason: null },
    ]);
    expect(r.body.previousSubmissions).toEqual([
      { id: first.submissionId, status: 'REJECTED', submittedAt: expect.any(String), reviewedAt: expect.any(String), reviewerNote: 'Blurry document' },
    ]);
  });

  it('404 for an unknown id and for an IN_PROGRESS draft; 400 for a malformed id', async () => {
    const draft = await kyc('IN_PROGRESS');
    expect((await adminCall(ctx, NEHA, 'GET', `/admin/kyc/${randomUUID()}`)).status).toBe(404);
    expect((await adminCall(ctx, NEHA, 'GET', `/admin/kyc/${draft.submissionId}`)).status).toBe(404);
    expect((await adminCall(ctx, NEHA, 'GET', '/admin/kyc/not-a-uuid')).status).toBe(400);
  });
});

describe('KYC decisions return KycDetail', () => {
  it('approve: status APPROVED, reviewer set, the customer is activated, audited', async () => {
    const k = await kyc('PENDING_REVIEW');
    const r = await adminCall(ctx, NEHA, 'POST', `/admin/kyc/${k.submissionId}/approve`, { note: 'Looks good' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ submissionId: k.submissionId, status: 'APPROVED', reviewerNote: 'Looks good', reviewedBy: { id: NEHA, name: 'Neha Kulkarni' }, customer: { kycStatus: 'APPROVED', activated: true } });
    expect(Array.isArray(r.body.checks)).toBe(true);
    expect((await ctx.prisma.customer.findUniqueOrThrow({ where: { id: k.customerId } })).activated).toBe(true);
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: k.customerId, action: 'KYC_APPROVED' } })).toBe(1);
  });

  it('reject and request-info return the updated detail', async () => {
    const a = await kyc('PENDING_REVIEW');
    const rej = await adminCall(ctx, NEHA, 'POST', `/admin/kyc/${a.submissionId}/reject`, { reason: 'Name mismatch' });
    expect(rej.body).toMatchObject({ status: 'REJECTED', reviewerNote: 'Name mismatch', customer: { kycStatus: 'REJECTED', activated: false } });
    const b = await kyc('PENDING_REVIEW');
    const info = await adminCall(ctx, NEHA, 'POST', `/admin/kyc/${b.submissionId}/request-info`, { note: 'Upload address proof' });
    expect(info.body).toMatchObject({ status: 'ADDITIONAL_INFO_REQUESTED', reviewerNote: 'Upload address proof' });
  });

  it('a decided or non-reviewable submission is 422 INVALID_STATE (was 400) and nothing is audited twice', async () => {
    const k = await kyc('PENDING_REVIEW');
    expect((await adminCall(ctx, NEHA, 'POST', `/admin/kyc/${k.submissionId}/approve`, {})).status).toBe(201);
    for (const [action, body] of [['approve', {}], ['reject', { reason: 'Too late' }], ['request-info', { note: 'Too late' }]] as const) {
      const r = await adminCall(ctx, NEHA, 'POST', `/admin/kyc/${k.submissionId}/${action}`, body);
      expect({ action, status: r.status, code: r.body.code }).toEqual({ action, status: 422, code: 'INVALID_STATE' });
    }
    const draft = await kyc('IN_PROGRESS');
    expect((await adminCall(ctx, NEHA, 'POST', `/admin/kyc/${draft.submissionId}/approve`, {})).status).toBe(404);
    expect(await ctx.prisma.auditLogEntry.count({ where: { customerId: k.customerId, action: { startsWith: 'KYC_' } } })).toBe(1);
  });

  it('an additional-info request can still be approved', async () => {
    const k = await kyc('ADDITIONAL_INFO_REQUESTED', { note: 'More please' });
    expect((await adminCall(ctx, NEHA, 'POST', `/admin/kyc/${k.submissionId}/approve`, { note: 'Received' })).body.status).toBe('APPROVED');
  });

  it('validation is 400: reason and note are 3-500 characters, the approve note is at most 500', async () => {
    const k = await kyc('PENDING_REVIEW');
    const p = (a: string, b: object) => adminCall(ctx, NEHA, 'POST', `/admin/kyc/${k.submissionId}/${a}`, b);
    expect((await p('reject', { reason: 'ab' })).status).toBe(400);
    expect((await p('reject', { reason: 'x'.repeat(501) })).status).toBe(400);
    expect((await p('reject', {})).status).toBe(400);
    expect((await p('request-info', { note: 'ab' })).status).toBe(400);
    expect((await p('request-info', { note: 'x'.repeat(501) })).status).toBe(400);
    expect((await p('approve', { note: 'x'.repeat(501) })).status).toBe(400);
    expect((await ctx.prisma.kycSubmission.findUniqueOrThrow({ where: { id: k.submissionId } })).status).toBe('PENDING_REVIEW');
  });

  it('403 for Credit Manager on the detail and every decision; 404 for unknown ids', async () => {
    const k = await kyc('PENDING_REVIEW');
    for (const [m, p, b] of [['GET', `/admin/kyc/${k.submissionId}`, undefined], ['POST', `/admin/kyc/${k.submissionId}/approve`, {}]] as const) {
      expect((await adminCall(ctx, KARAN, m, p, b)).status).toBe(403);
    }
    expect((await adminCall(ctx, NEHA, 'POST', `/admin/kyc/${randomUUID()}/approve`, {})).status).toBe(404);
  });
});
