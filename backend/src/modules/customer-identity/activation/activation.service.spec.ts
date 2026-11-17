import { KycStatus } from '@prisma/client';
import { ActivationService } from './activation.service';

describe('ActivationService.computeActivated (technical-design.md §3, ADR-0002)', () => {
  it('is true only when email verified AND mobile verified AND KYC approved', () => {
    expect(
      ActivationService.computeActivated({
        emailVerified: true,
        mobileVerified: true,
        kycStatus: KycStatus.APPROVED,
      }),
    ).toBe(true);
  });

  it('is false when email is not verified, even if everything else passes', () => {
    expect(
      ActivationService.computeActivated({
        emailVerified: false,
        mobileVerified: true,
        kycStatus: KycStatus.APPROVED,
      }),
    ).toBe(false);
  });

  it('is false when mobile is not verified', () => {
    expect(
      ActivationService.computeActivated({
        emailVerified: true,
        mobileVerified: false,
        kycStatus: KycStatus.APPROVED,
      }),
    ).toBe(false);
  });

  it('is false when KYC is not APPROVED, even if PENDING_REVIEW', () => {
    expect(
      ActivationService.computeActivated({
        emailVerified: true,
        mobileVerified: true,
        kycStatus: KycStatus.PENDING_REVIEW,
      }),
    ).toBe(false);
  });

  it('is false when KYC is REJECTED', () => {
    expect(
      ActivationService.computeActivated({
        emailVerified: true,
        mobileVerified: true,
        kycStatus: KycStatus.REJECTED,
      }),
    ).toBe(false);
  });

  it('there is no partial-activation tier — any single failing check fails activation', () => {
    expect(
      ActivationService.computeActivated({
        emailVerified: false,
        mobileVerified: false,
        kycStatus: KycStatus.NOT_STARTED,
      }),
    ).toBe(false);
  });
});

describe('ActivationService.recompute (integration-shaped unit test with mocked Prisma/Audit)', () => {
  function buildService(customer: {
    emailVerified: boolean;
    mobileVerified: boolean;
    kycStatus: KycStatus;
    activated: boolean;
  }) {
    const updateMock = jest.fn().mockImplementation(({ data }) => ({ ...customer, ...data }));
    const prisma = {
      customer: {
        findUniqueOrThrow: jest.fn().mockResolvedValue(customer),
        update: updateMock,
      },
    } as any;
    const audit = { write: jest.fn().mockResolvedValue(undefined) } as any;
    const events = { emitAsync: jest.fn().mockResolvedValue([]) } as any;
    const service = new ActivationService(prisma, audit, events);
    return { service, prisma, audit, updateMock, events };
  }

  it('announces customer.activated when activation flips to true, so banking can open the account (ADR-0011)', async () => {
    const { service, events } = buildService({
      emailVerified: true,
      mobileVerified: true,
      kycStatus: KycStatus.APPROVED,
      activated: false,
    });

    await service.recompute('customer-1');

    expect(events.emitAsync).toHaveBeenCalledWith('customer.activated', { customerId: 'customer-1' });
  });

  it('does not announce activation when nothing changed', async () => {
    const { service, events } = buildService({
      emailVerified: true,
      mobileVerified: true,
      kycStatus: KycStatus.APPROVED,
      activated: true,
    });

    await service.recompute('customer-1');

    expect(events.emitAsync).not.toHaveBeenCalled();
  });

  it('writes an ACTIVATION_CHANGED audit entry only when activated actually flips', async () => {
    const { service, audit } = buildService({
      emailVerified: true,
      mobileVerified: true,
      kycStatus: KycStatus.PENDING_REVIEW,
      activated: false,
    });
    // simulate KYC just approved, before recompute
    (service as any).prisma.customer.findUniqueOrThrow = jest.fn().mockResolvedValue({
      emailVerified: true,
      mobileVerified: true,
      kycStatus: KycStatus.APPROVED,
      activated: false,
    });

    await service.recompute('customer-1');

    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ACTIVATION_CHANGED', metadata: { to: true } }),
    );
  });

  it('does not write an audit entry when activated stays the same', async () => {
    const { service, audit } = buildService({
      emailVerified: false,
      mobileVerified: true,
      kycStatus: KycStatus.PENDING_REVIEW,
      activated: false,
    });

    await service.recompute('customer-1');

    expect(audit.write).not.toHaveBeenCalled();
  });
});
