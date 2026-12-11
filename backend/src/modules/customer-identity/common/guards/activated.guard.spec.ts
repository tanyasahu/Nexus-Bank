import { ExecutionContext } from '@nestjs/common';
import { ActivatedGuard } from './activated.guard';

const ctxFor = (customerId?: string) => ({ switchToHttp: () => ({ getRequest: () => ({ customerId }) }) }) as unknown as ExecutionContext;
const guard = (row: unknown) => new ActivatedGuard({ customer: { findUnique: jest.fn().mockResolvedValue(row) } } as never);

describe('ActivatedGuard', () => {
  it('not activated → 403 with code NOT_ACTIVATED (message unchanged)', async () => {
    await expect(guard({ activated: false, status: 'ACTIVE' }).canActivate(ctxFor('c1'))).rejects.toMatchObject({
      status: 403,
      response: { statusCode: 403, code: 'NOT_ACTIVATED', message: 'Account is not activated; banking features are unavailable.' },
    });
  });
  it('activated → allowed', async () => {
    await expect(guard({ activated: true, status: 'ACTIVE' }).canActivate(ctxFor('c1'))).resolves.toBe(true);
  });
});
