/**
 * Integration tests for POST /admin/customers/:id/status (TD §5.2, §9.2).
 * Real AppModule, real DB. Test customers are left in place (append-only audit).
 */
import { JournalType } from '@prisma/client';
import { adminCall, call, key, newCustomer, TestCustomer, useIntApp } from '../../../test-support/int-harness';
import { BankingBootstrapService, SYSTEM } from '../../banking/bootstrap/banking-bootstrap.service';
import { LedgerService } from '../../banking/ledger/ledger.service';

jest.setTimeout(90_000);
const ctx = useIntApp();

const OPS = 'adm-priya-menon';
const COMPLIANCE = 'adm-neha-kulkarni';
const CREDIT = 'adm-karan-malhotra';
const status = (id: string, admin: string | null, toStatus: string, reason = 'Routine test change', idem: string | null = key()) =>
  adminCall(ctx, admin, 'POST', `/admin/customers/${id}/status`, { toStatus, reason }, idem ? { 'idempotency-key': idem } : {});

/** Move the customer's whole balance to a system account so the close checks pass. */
async function zeroOut(c: TestCustomer) {
  const acct = await ctx.prisma.account.findUniqueOrThrow({ where: { id: c.accountId } });
  if (acct.balancePaise === 0n) return;
  const funding = await ctx.app.get(BankingBootstrapService).systemAccountId(SYSTEM.FUNDING);
  await ctx.app.get(LedgerService).post({
    type: JournalType.SAMPLE,
    description: 'test zero-out',
    lines: [
      { accountId: c.accountId, amountPaise: -acct.balancePaise, narration: 'zero' },
      { accountId: funding, amountPaise: acct.balancePaise, narration: 'zero' },
    ],
  });
}

const auditCount = (customerId: string, action = 'CUSTOMER_STATUS_CHANGED') => ctx.prisma.auditLogEntry.count({ where: { customerId, action } });

describe('POST /admin/customers/:id/status', () => {
  it('freezes (debit), returns the AdminCustomer shape and audits with reason and role', async () => {
    const c = await newCustomer(ctx);
    const r = await status(c.id, OPS, 'DEBIT_FROZEN', '  Suspicious pattern  ');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      id: c.id,
      status: 'DEBIT_FROZEN',
      statusReason: 'Suspicious pattern',
      statusChangedBy: { id: OPS, name: 'Priya Menon' },
      activated: true,
      allowedTransitions: ['ACTIVE', 'TOTAL_FROZEN', 'CLOSED'],
    });
    expect(Object.keys(r.body)).toEqual(
      expect.arrayContaining(['customerNumber', 'name', 'mobile', 'tier', 'relationshipValuePaise', 'rm', 'summary', 'closeBlockers', 'statusChangedAt']),
    );
    expect(r.body.closed).toBeUndefined();
    const entry = await ctx.prisma.auditLogEntry.findFirstOrThrow({ where: { customerId: c.id, action: 'CUSTOMER_STATUS_CHANGED' } });
    expect(entry).toMatchObject({ actorType: 'ADMIN', actorId: OPS, reason: 'Suspicious pattern' });
    expect(entry.metadata).toMatchObject({ from: 'ACTIVE', to: 'DEBIT_FROZEN', adminId: OPS, role: 'OPERATIONS_MANAGER' });
    const note = await ctx.prisma.notification.findFirstOrThrow({ where: { customerId: c.id, kind: 'ACCOUNT_RESTRICTED' } });
    expect(note.title).toBe('Your account has a restriction');
  });

  it('walks every legal transition and notifies on restore', async () => {
    const c = await newCustomer(ctx);
    for (const to of ['DEBIT_FROZEN', 'TOTAL_FROZEN', 'DEBIT_FROZEN', 'ACTIVE', 'TOTAL_FROZEN', 'ACTIVE']) {
      expect((await status(c.id, OPS, to)).status).toBe(200);
    }
    expect(await auditCount(c.id)).toBe(6);
    expect(await ctx.prisma.notification.count({ where: { customerId: c.id, kind: 'ACCOUNT_RESTORED' } })).toBe(2);
  });

  it('rejects same-state with INVALID_TRANSITION and writes no audit entry', async () => {
    const c = await newCustomer(ctx);
    const r = await status(c.id, OPS, 'ACTIVE');
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('INVALID_TRANSITION');
    expect(await auditCount(c.id)).toBe(0);
  });

  it('requires an Idempotency-Key, a 3-500 char reason and a valid toStatus (400)', async () => {
    const c = await newCustomer(ctx);
    expect((await status(c.id, OPS, 'DEBIT_FROZEN', 'ok reason', null)).status).toBe(400);
    expect((await status(c.id, OPS, 'DEBIT_FROZEN', 'ab')).status).toBe(400);
    expect((await status(c.id, OPS, 'DEBIT_FROZEN', 'x'.repeat(501))).status).toBe(400);
    expect((await status(c.id, OPS, 'SLEEPING')).status).toBe(400);
    const badId = await adminCall(ctx, OPS, 'POST', '/admin/customers/not-a-uuid/status', { toStatus: 'DEBIT_FROZEN', reason: 'abc' }, { 'idempotency-key': key() });
    expect(badId.status).toBe(400);
    expect(await auditCount(c.id)).toBe(0);
  });

  it('replays the stored response for the same key: one change, one audit entry', async () => {
    const c = await newCustomer(ctx);
    const k = key();
    const a = await status(c.id, OPS, 'TOTAL_FROZEN', 'First call', k);
    const b = await status(c.id, OPS, 'TOTAL_FROZEN', 'First call', k);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(b.body).toEqual(a.body);
    expect(await auditCount(c.id)).toBe(1);
  });

  it('404 for an unknown customer', async () => {
    const r = await status('00000000-0000-4000-8000-000000000000', OPS, 'DEBIT_FROZEN');
    expect(r.status).toBe(404);
  });

  it('CUSTOMER_NOT_ACTIVATED for a customer who is not activated', async () => {
    const c = await newCustomer(ctx);
    await ctx.prisma.customer.update({ where: { id: c.id }, data: { activated: false } }); // test fixture only
    const r = await status(c.id, OPS, 'DEBIT_FROZEN');
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('CUSTOMER_NOT_ACTIVATED');
  });

  describe('permissions (TD §4.3)', () => {
    it('Compliance can freeze but not close (403 PERMISSION_DENIED); Credit Manager cannot call it', async () => {
      const c = await newCustomer(ctx);
      expect((await status(c.id, COMPLIANCE, 'DEBIT_FROZEN')).status).toBe(200);
      const close = await status(c.id, COMPLIANCE, 'CLOSED');
      expect(close.status).toBe(403);
      expect(close.body.code).toBe('PERMISSION_DENIED');
      const credit = await status(c.id, CREDIT, 'ACTIVE');
      expect(credit.status).toBe(403);
      expect(credit.body.code).toBe('PERMISSION_DENIED');
      expect(await auditCount(c.id)).toBe(1);
    });
    it('no admin header is 403 ADMIN_UNKNOWN', async () => {
      const c = await newCustomer(ctx);
      const r = await status(c.id, null, 'DEBIT_FROZEN');
      expect(r.status).toBe(403);
      expect(r.body.code).toBe('ADMIN_UNKNOWN');
    });
  });

  describe('close', () => {
    it('CLOSE_BLOCKED with BALANCE_NOT_ZERO while a balance remains, nothing changes', async () => {
      const c = await newCustomer(ctx);
      const r = await status(c.id, OPS, 'CLOSED');
      expect(r.status).toBe(422);
      expect(r.body.code).toBe('CLOSE_BLOCKED');
      expect(r.body.blockers[0]).toMatchObject({ code: 'BALANCE_NOT_ZERO' });
      expect(r.body.blockers[0].amountPaise).toBeGreaterThan(0);
      expect((await ctx.prisma.customer.findUniqueOrThrow({ where: { id: c.id } })).status).toBe('ACTIVE');
      expect(await auditCount(c.id)).toBe(0);
    });

    it('CLOSE_BLOCKED lists an in-flight payment', async () => {
      const c = await newCustomer(ctx);
      await zeroOut(c);
      await ctx.prisma.payment.create({
        data: {
          customerId: c.id,
          fromAccountId: c.accountId,
          kind: 'TRANSFER',
          mode: 'IMPS',
          payeeName: 'X',
          amountPaise: 100n,
          status: 'AWAITING_OTP',
          reference: `T-${key()}`,
          idempotencyKey: key(),
        },
      });
      const r = await status(c.id, OPS, 'CLOSED');
      expect(r.status).toBe(422);
      expect(r.body.blockers.map((b: { code: string }) => b.code)).toEqual(['PAYMENT_IN_FLIGHT']);
      expect(r.body.blockers[0].count).toBe(1);
    });

    it('closes a zero-balance customer: accounts closed, cards blocked (DAMAGED, no replacement), schedules cancelled, audited', async () => {
      const c = await newCustomer(ctx);
      await zeroOut(c);
      const card = await ctx.prisma.card.findFirstOrThrow({ where: { customerId: c.id, kind: 'DEBIT', status: 'ACTIVE' } });
      const benef = await ctx.prisma.beneficiary.findFirst({ where: { customerId: c.id } });
      let scheduleId: string | null = null;
      if (benef) {
        const s = await ctx.prisma.scheduledTransfer.create({
          data: {
            customerId: c.id,
            fromAccountId: c.accountId,
            beneficiaryId: benef.id,
            amountPaise: 100n,
            mode: 'IMPS',
            frequency: 'MONTHLY',
            dayOfMonth: 5,
            nextRunAt: new Date(Date.now() + 86_400_000),
            status: 'ACTIVE',
            idempotencyKey: key(),
          },
        });
        scheduleId = s.id;
      }
      const r = await status(c.id, OPS, 'CLOSED', 'Customer asked to close');
      expect(r.status).toBe(200);
      expect(r.body.status).toBe('CLOSED');
      expect(r.body.allowedTransitions).toEqual([]);
      expect(r.body.closed).toEqual({ accountsClosed: 1, cardsBlocked: 1, schedulesCancelled: scheduleId ? 1 : 0 });
      expect((await ctx.prisma.account.findUniqueOrThrow({ where: { id: c.accountId } })).status).toBe('CLOSED');
      const blocked = await ctx.prisma.card.findUniqueOrThrow({ where: { id: card.id } });
      expect(blocked).toMatchObject({ status: 'BLOCKED', blockReason: 'DAMAGED', activeDebitForAccountId: null });
      expect(await ctx.prisma.card.count({ where: { customerId: c.id } })).toBe(1);
      expect(await auditCount(c.id)).toBe(1);
      expect(await auditCount(c.id, 'ACCOUNT_CLOSED')).toBe(1);
      expect(await auditCount(c.id, 'CARD_BLOCKED')).toBe(1);
      expect(await ctx.prisma.notification.count({ where: { customerId: c.id, kind: { in: ['ACCOUNT_RESTRICTED', 'ACCOUNT_RESTORED'] } } })).toBe(0);
      const again = await status(c.id, OPS, 'ACTIVE');
      expect(again.status).toBe(422);
      expect(again.body.code).toBe('INVALID_TRANSITION');
    });

    it('closing cancels an active scheduled transfer', async () => {
      const c = await newCustomer(ctx);
      const benef = await ctx.prisma.beneficiary.create({
        data: { customerId: c.id, name: 'Pal', accountNumber: '123456789012', ifsc: 'NXBK0000123', bankName: 'NEXUS', kind: 'INTERNAL' },
      });
      const s = await ctx.prisma.scheduledTransfer.create({
        data: {
          customerId: c.id,
          fromAccountId: c.accountId,
          beneficiaryId: benef.id,
          amountPaise: 100n,
          mode: 'IMPS',
          frequency: 'MONTHLY',
          dayOfMonth: 5,
          nextRunAt: new Date(Date.now() + 86_400_000),
          status: 'ACTIVE',
          idempotencyKey: key(),
        },
      });
      await zeroOut(c);
      const r = await status(c.id, OPS, 'CLOSED');
      expect(r.status).toBe(200);
      expect(r.body.closed.schedulesCancelled).toBe(1);
      expect((await ctx.prisma.scheduledTransfer.findUniqueOrThrow({ where: { id: s.id } })).status).toBe('CANCELLED');
      expect(await auditCount(c.id, 'SCHEDULED_TRANSFER_CANCELLED')).toBe(1);
    });
  });

  it('concurrent identical changes: one wins, the other sees the new state', async () => {
    const c = await newCustomer(ctx);
    const [a, b] = await Promise.all([status(c.id, OPS, 'DEBIT_FROZEN'), status(c.id, COMPLIANCE, 'DEBIT_FROZEN')]);
    expect([a.status, b.status].sort()).toEqual([200, 422]);
    const loser = a.status === 422 ? a : b;
    expect(loser.body.code).toBe('INVALID_TRANSITION');
    expect(await auditCount(c.id)).toBe(1);
  });

  it('reads stay open for a frozen customer', async () => {
    const c = await newCustomer(ctx);
    await status(c.id, OPS, 'TOTAL_FROZEN');
    expect((await call(ctx, c.id, 'GET', '/banking/overview')).status).toBe(200);
  });
});
