import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { PrismaService } from '../../../prisma/prisma.service';
import { bankAccountTypeFilter } from '../common/account-types';
import { AccountsService } from './accounts.service';

/**
 * Opens the sandbox savings account when a customer is activated (ADR-0011),
 * then gives the customer their two UPI handles on it (Module 08, ADR-0044 §1):
 * the name handle (Customer.upiId, primary) and `<10-digit mobile>@nxbk`.
 */
@Injectable()
export class ActivationListener {
  constructor(
    private readonly accounts: AccountsService,
    private readonly prisma: PrismaService,
  ) {}

  @OnEvent('customer.activated', { promisify: true })
  async onActivated(payload: { customerId: string }) {
    await this.accounts.openInitial(payload.customerId);
    await this.ensureUpiHandles(payload.customerId);
  }

  /** Idempotent (unique handle + skipDuplicates); the same rules as the 20261202120000_upi backfill. */
  async ensureUpiHandles(customerId: string) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId } });
    const account = await this.prisma.account.findFirst({
      where: { customerId, status: 'ACTIVE', type: bankAccountTypeFilter() },
      orderBy: [{ isPrimary: 'desc' }, { openedAt: 'asc' }],
    });
    if (!customer || !account) return;
    const data = [];
    if (customer.upiId) data.push({ handle: customer.upiId.toLowerCase(), customerId, accountId: account.id, kind: 'NAME', isPrimary: true });
    if (/^\d{10}$/.test(customer.mobile)) data.push({ handle: `${customer.mobile}@nxbk`, customerId, accountId: account.id, kind: 'MOBILE', isPrimary: false });
    if (data.length) await this.prisma.upiHandle.createMany({ data, skipDuplicates: true });
  }
}
