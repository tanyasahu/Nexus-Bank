import { BadRequestException } from '@nestjs/common';
import { VerificationService } from './verification.service';
import { EmailVerificationState } from './verification.types';

/**
 * Email verification state machine test (technical-design.md §5.1):
 * PENDING -> VERIFIED on correct token; expired/incorrect tokens must not
 * transition the state.
 */
describe('VerificationService email state machine', () => {
  function buildService(customer = { id: 'customer-1', emailVerified: false }) {
    const prisma = {
      customer: {
        findUnique: jest.fn().mockResolvedValue(customer),
        update: jest.fn().mockResolvedValue({ ...customer, emailVerified: true }),
      },
    } as any;
    const audit = { write: jest.fn().mockResolvedValue(undefined) } as any;
    const activation = { recompute: jest.fn().mockResolvedValue(undefined) } as any;
    const service = new VerificationService(prisma, audit, activation);
    return { service, prisma, audit, activation };
  }

  it('starts PENDING after send, and moves to VERIFIED on the correct token', async () => {
    const { service, audit, activation } = buildService();

    const sendResult = await service.sendEmailVerification('customer-1');
    expect(sendResult.state).toBe(EmailVerificationState.PENDING);

    const confirmResult = await service.confirmEmail('customer-1', sendResult.devToken);
    expect(confirmResult.state).toBe(EmailVerificationState.VERIFIED);

    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'EMAIL_VERIFIED', customerId: 'customer-1' }),
    );
    expect(activation.recompute).toHaveBeenCalledWith('customer-1');
  });

  it('rejects an incorrect token without transitioning state', async () => {
    const { service, audit } = buildService();
    await service.sendEmailVerification('customer-1');

    await expect(service.confirmEmail('customer-1', 'wrong-token')).rejects.toBeInstanceOf(BadRequestException);
    expect(audit.write).not.toHaveBeenCalled();
  });

  it('rejects confirmation with no pending verification at all', async () => {
    const { service } = buildService();
    await expect(service.confirmEmail('customer-1', 'any-token')).rejects.toBeInstanceOf(BadRequestException);
  });
});
