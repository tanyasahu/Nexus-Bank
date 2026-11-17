import { KycStatus } from '@prisma/client';
import { KycService } from './kyc.service';

function makeService(activeDraft: unknown) {
  const prisma = {
    kycSubmission: { findFirst: jest.fn().mockResolvedValue(activeDraft) },
  };
  const service = new KycService(prisma as never, {} as never, {} as never);
  return { service, prisma };
}

describe('KycService.getDraft (ADR-0006 draft resume)', () => {
  it('returns the saved step and answers of the active draft', async () => {
    const { service, prisma } = makeService({
      step: '2',
      personalInfo: { panName: 'Resume Tester' },
      address: { city: 'Pune' },
      documents: {},
      nominee: null,
    });

    await expect(service.getDraft('customer-1')).resolves.toEqual({
      draft: {
        step: '2',
        personalInfo: { panName: 'Resume Tester' },
        address: { city: 'Pune' },
        documents: {},
        nominee: null,
      },
    });

    // Only resumable drafts count — never an approved/rejected/pending-review submission.
    expect(prisma.kycSubmission.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          customerId: 'customer-1',
          status: { in: [KycStatus.IN_PROGRESS, KycStatus.ADDITIONAL_INFO_REQUESTED] },
        },
      }),
    );
  });

  it('returns draft: null when the customer has nothing to resume', async () => {
    const { service } = makeService(null);
    await expect(service.getDraft('customer-1')).resolves.toEqual({ draft: null });
  });
});
