import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, ProductCode } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { istDate } from '../../banking/common/money';
import { CustomerStatusService } from '../../customer-identity/customer-status/customer-status.service';
import { BankingRuleError } from '../../banking/common/rule-error';
import { ageYears } from './recommendation';
import { toSummary } from './application-view';

type Tx = Prisma.TransactionClient;
const DAY = 86_400_000;

/**
 * Shared customer-side application logic for loans and credit cards
 * (ADR-0021; TD §3.2, §5.3). Submit flows live in the product modules and
 * call these helpers inside their transaction, after the per-customer
 * advisory lock (`lockCustomer` in product-actions.service.ts).
 */
@Injectable()
export class ApplicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly customerStatus: CustomerStatusService,
  ) {}

  async list(customerId: string) {
    const rows = await this.prisma.application.findMany({ where: { customerId }, orderBy: { submittedAt: 'desc' } });
    return rows.map(toSummary);
  }

  async get(customerId: string, id: string) {
    const a = await this.prisma.application.findFirst({ where: { id, customerId } });
    if (!a) throw new NotFoundException('Application not found.');
    return toSummary(a);
  }

  /**
   * ADR-0021 §6–7: one open application per product, and no new one within
   * 30 days of a decline. Call under the per-customer advisory lock.
   */
  async assertCanApply(tx: Tx, customerId: string, productCode: ProductCode, now: Date) {
    await this.customerStatus.assertActive(customerId, tx); // TD §6.4: no new applications while restricted
    const open = await tx.application.findFirst({
      where: { customerId, productCode, status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } },
    });
    if (open) throw new BankingRuleError('APPLICATION_OPEN', 'You already have an application for this product in progress.');
    const declined = await tx.application.findFirst({
      where: { customerId, productCode, status: 'DECLINED', decidedAt: { gt: new Date(now.getTime() - 30 * DAY) } },
    });
    if (declined) throw new BankingRuleError('REAPPLY_TOO_SOON', 'You can apply again 30 days after the last decision.');
  }

  /** ADR-0021 §5: `<prefix>-<product>-<YYMM>-<5 digits>`, counter per prefix-product-YYMM (IST). */
  async nextReference(tx: Tx, prefix: 'NXL' | 'NXC', product: string, now: Date) {
    const d = istDate(now);
    const key = `${prefix}-${product}-${d.slice(2, 4)}${d.slice(5, 7)}`;
    const c = await tx.referenceCounter.upsert({ where: { key }, create: { key, value: 1 }, update: { value: { increment: 1 } } });
    return `${key}-${String(c.value).padStart(5, '0')}`;
  }

  /** Age from the approved KYC date of birth (TD §7). */
  async customerAge(customerId: string, now: Date) {
    const kyc = await this.prisma.kycSubmission.findFirst({ where: { customerId, status: 'APPROVED' }, orderBy: { createdAt: 'desc' } });
    return ageYears((kyc?.personalInfo as { dob?: string } | null)?.dob, istDate(now));
  }

  /** Σ EMIs of the customer's ACTIVE NEXUS loans (FOIR, eligibility). */
  async existingEmi(customerId: string, tx: Tx | PrismaService = this.prisma) {
    const r = await tx.loan.aggregate({ _sum: { emiPaise: true }, where: { customerId, status: 'ACTIVE' } });
    return r._sum.emiPaise ?? 0n;
  }
}
