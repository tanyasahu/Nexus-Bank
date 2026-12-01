import { PaymentsService } from './payments.service';

describe('PaymentsService.settleProcessing — audit', () => {
  it('audit-logs each PROCESSING → SUCCESS settlement', async () => {
    const p = { id: 'pay-1', customerId: 'c1', status: 'PROCESSING', payeeName: 'Ravi', amountPaise: 100_00n, reference: 'NXB1', mode: 'NEFT', utr: 'U1' };
    const prisma = { payment: { findMany: jest.fn(async () => [p]), updateMany: jest.fn(async () => ({ count: 1 })) } };
    const notifications = { notify: jest.fn() };
    const audit = { write: jest.fn() };
    const clock = { now: () => new Date() };
    const svc = new PaymentsService(
      prisma as never, {} as never, {} as never, {} as never, {} as never, {} as never, notifications as never, clock as never, audit as never, {} as never,
    );
    await svc.settleProcessing();
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: 'c1',
        actorType: 'SYSTEM',
        action: 'PAYMENT_SETTLED',
        metadata: expect.objectContaining({ paymentId: 'pay-1', from: 'PROCESSING', to: 'SUCCESS' }),
      }),
    );
  });
});
