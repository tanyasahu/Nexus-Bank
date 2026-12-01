import { Injectable, NotFoundException } from '@nestjs/common';
import { CustomerStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { bankAccountTypeFilter } from '../../banking/common/account-types';
import { tierFor } from '../../banking/common/banking-rules';
import { toNum } from '../../banking/common/money';
import { AdminContext } from '../admin-rbac/admin-identity';
import { CloseBlocker, customerStatusMachine } from './customer-status.machine';
import { CustomerStatusService } from './customer-status.service';

export interface AdminCustomerDetail {
  id: string;
  customerNumber: string | null;
  name: string;
  firstName: string;
  lastName: string;
  email: string;
  mobile: string;
  upiId: string | null;
  createdAt: Date;
  emailVerified: boolean;
  mobileVerified: boolean;
  kycStatus: string;
  activated: boolean;
  status: CustomerStatus;
  statusReason: string | null;
  statusChangedAt: Date | null;
  statusChangedBy: { id: string; name: string } | null;
  tier: 'CLASSIC' | 'PRIVILEGE' | 'WEALTH' | null;
  relationshipValuePaise: number;
  rm: { name: string } | null;
  summary: { accounts: number; activeCards: number; activeLoans: number; activeDeposits: number };
  allowedTransitions: CustomerStatus[];
  closeBlockers: CloseBlocker[];
}

/**
 * TD §5.2 `AdminCustomer`. Shared by `GET /admin/customers/:id` and the
 * response of `POST /admin/customers/:id/status`, so both always agree.
 */
@Injectable()
export class AdminCustomerViewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly status: CustomerStatusService,
  ) {}

  async get(admin: AdminContext, customerId: string): Promise<AdminCustomerDetail> {
    const c = await this.prisma.customer.findUnique({ where: { id: customerId }, include: { rm: true } });
    if (!c) throw new NotFoundException('Customer not found.');
    const [bank, activeCards, activeLoans, activeDeposits, changedBy] = await Promise.all([
      this.prisma.account.findMany({ where: { customerId, type: bankAccountTypeFilter() }, select: { balancePaise: true, status: true } }),
      this.prisma.card.count({ where: { customerId, status: 'ACTIVE' } }),
      this.prisma.loan.count({ where: { customerId, status: 'ACTIVE' } }),
      this.prisma.deposit.count({ where: { customerId, status: 'ACTIVE' } }),
      c.statusChangedById ? this.prisma.adminUser.findUnique({ where: { id: c.statusChangedById } }) : null,
    ]);
    const value = bank.filter((a) => a.status === 'ACTIVE').reduce((s, a) => s + a.balancePaise, 0n);
    const allowedTransitions = c.activated
      ? customerStatusMachine
          .targetsFrom(c.status)
          .filter((to) => admin.permissions.includes(to === 'CLOSED' ? 'customers.close' : 'customers.status'))
      : [];
    const closeBlockers = admin.permissions.includes('customers.close') && c.status !== 'CLOSED' ? await this.status.closeBlockersFor(customerId) : [];
    return {
      id: c.id,
      customerNumber: c.customerNumber,
      name: `${c.firstName} ${c.lastName}`.trim(),
      firstName: c.firstName,
      lastName: c.lastName,
      email: c.email,
      mobile: c.mobile,
      upiId: c.upiId,
      createdAt: c.createdAt,
      emailVerified: c.emailVerified,
      mobileVerified: c.mobileVerified,
      kycStatus: c.kycStatus,
      activated: c.activated,
      status: c.status,
      statusReason: c.statusReason,
      statusChangedAt: c.statusChangedAt,
      statusChangedBy: c.statusChangedById ? { id: c.statusChangedById, name: changedBy?.name ?? c.statusChangedById } : null,
      tier: c.activated ? tierFor(value) : null,
      relationshipValuePaise: toNum(value)!,
      rm: c.rm ? { name: c.rm.name } : null,
      summary: { accounts: bank.length, activeCards, activeLoans, activeDeposits },
      allowedTransitions,
      closeBlockers,
    };
  }
}
