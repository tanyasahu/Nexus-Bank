import { Injectable, NotFoundException } from '@nestjs/common';
import { ActorType, Beneficiary } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { bankAccountTypeFilter } from '../common/account-types';
import { isValidIfsc } from '../common/banking-rules';
import { maskAccount, toNum } from '../common/money';
import { BankingRuleError } from '../common/rule-error';
import { LIMITS } from '../payments/rules';
import { SandboxClock } from '../sandbox/sandbox-clock.service';

const NEXUS_IFSC_PREFIX = 'NXBK';

// Sandbox bank names by IFSC prefix — display only, nothing is contacted.
const BANKS: Record<string, string> = {
  HDFC: 'HDFC Bank', ICIC: 'ICICI Bank', SBIN: 'State Bank of India', UTIB: 'Axis Bank',
  KKBK: 'Kotak Mahindra Bank', PUNB: 'Punjab National Bank', BARB: 'Bank of Baroda', YESB: 'Yes Bank',
};

export interface AddBeneficiaryInput {
  kind: 'INTERNAL' | 'EXTERNAL';
  name?: string;
  nickname?: string;
  accountNumber: string;
  ifsc?: string;
}

@Injectable()
export class BeneficiariesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SandboxClock,
    private readonly audit: AuditService,
  ) {}

  async lookup(accountNumber: string) {
    const a = await this.prisma.account.findFirst({
      where: { accountNumber: accountNumber.trim(), type: bankAccountTypeFilter(), status: 'ACTIVE' },
      include: { customer: true },
    });
    if (!a?.customer) throw new NotFoundException('No NEXUS account with this number.');
    return { name: `${a.customer.firstName} ${a.customer.lastName}`, bankName: 'NEXUS BANK' };
  }

  async view(b: Beneficiary) {
    const now = this.clock.now();
    const coolingUntil = new Date(b.createdAt.getTime() + LIMITS.newBeneficiaryWindowMs);
    const cooling = coolingUntil > now;
    let remaining: bigint | null = null;
    if (cooling) {
      const used = await this.usedSince(b.id, b.createdAt);
      remaining = LIMITS.newBeneficiaryCapPaise - used;
      if (remaining < 0n) remaining = 0n;
    }
    return {
      id: b.id,
      name: b.name,
      nickname: b.nickname,
      accountNumberMasked: maskAccount(b.accountNumber),
      ifsc: b.ifsc,
      bankName: b.bankName,
      kind: b.kind,
      createdAt: b.createdAt,
      coolingUntil: cooling ? coolingUntil : null,
      remainingCoolingLimitPaise: toNum(remaining),
    };
  }

  /** Money already sent to this beneficiary since it was added (SUCCESS + PROCESSING). */
  async usedSince(beneficiaryId: string, since: Date): Promise<bigint> {
    const r = await this.prisma.payment.aggregate({
      _sum: { amountPaise: true },
      where: { beneficiaryId, status: { in: ['SUCCESS', 'PROCESSING'] }, createdAt: { gte: since } },
    });
    return r._sum.amountPaise ?? 0n;
  }

  async list(customerId: string) {
    const items = await this.prisma.beneficiary.findMany({
      where: { customerId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    return Promise.all(items.map((b) => this.view(b)));
  }

  async owned(customerId: string, id: string) {
    const b = await this.prisma.beneficiary.findFirst({ where: { id, customerId, deletedAt: null } });
    if (!b) throw new NotFoundException('Payee not found.');
    return b;
  }

  async add(customerId: string, input: AddBeneficiaryInput) {
    const accountNumber = input.accountNumber.replace(/\s/g, '');
    let data: Omit<Beneficiary, 'id' | 'customerId' | 'createdAt' | 'deletedAt'>;

    if (input.kind === 'INTERNAL') {
      const target = await this.prisma.account.findFirst({
        where: { accountNumber, type: bankAccountTypeFilter(), status: 'ACTIVE' },
        include: { customer: true },
      });
      if (!target?.customer) throw new BankingRuleError('ACCOUNT_NOT_FOUND', 'No NEXUS account with this number.');
      if (target.customerId === customerId) {
        throw new BankingRuleError('CANNOT_ADD_OWN_ACCOUNT', 'This is your own account — use "Own account" transfers instead.');
      }
      data = {
        name: `${target.customer.firstName} ${target.customer.lastName}`,
        nickname: input.nickname?.trim() || null,
        accountNumber,
        ifsc: target.ifsc,
        bankName: 'NEXUS BANK',
        kind: 'INTERNAL',
        internalAccountId: target.id,
      };
    } else {
      const ifsc = (input.ifsc ?? '').trim().toUpperCase();
      if (!isValidIfsc(ifsc)) {
        throw new BankingRuleError('INVALID_IFSC', 'Enter an 11-character IFSC. 5th character must be 0.');
      }
      if (ifsc.startsWith(NEXUS_IFSC_PREFIX)) {
        throw new BankingRuleError('USE_INTERNAL', 'This is a NEXUS BANK IFSC — add it as a NEXUS account instead.');
      }
      if (!/^\d{9,18}$/.test(accountNumber)) {
        throw new BankingRuleError('INVALID_ACCOUNT_NUMBER', 'Account numbers are 9 to 18 digits.');
      }
      if (!input.name?.trim()) throw new BankingRuleError('NAME_REQUIRED', 'Enter the account holder’s name.');
      data = {
        name: input.name.trim(),
        nickname: input.nickname?.trim() || null,
        accountNumber,
        ifsc,
        bankName: BANKS[ifsc.slice(0, 4)] ?? `${ifsc.slice(0, 4)} Bank`,
        kind: 'EXTERNAL',
        internalAccountId: null,
      };
    }

    const exists = await this.prisma.beneficiary.findFirst({
      where: { customerId, accountNumber, ifsc: data.ifsc, deletedAt: null },
    });
    if (exists) throw new BankingRuleError('BENEFICIARY_EXISTS', 'This payee is already saved.');

    const b = await this.prisma.beneficiary.create({ data: { ...data, customerId, createdAt: this.clock.now() } });
    await this.audit.write({
      customerId,
      actorType: ActorType.CUSTOMER,
      actorId: customerId,
      action: 'BENEFICIARY_ADDED',
      metadata: { beneficiaryId: b.id, kind: b.kind, bank: b.bankName },
    });
    return this.view(b);
  }

  async remove(customerId: string, id: string) {
    await this.owned(customerId, id);
    await this.prisma.beneficiary.update({ where: { id }, data: { deletedAt: this.clock.now() } });
    await this.audit.write({
      customerId,
      actorType: ActorType.CUSTOMER,
      actorId: customerId,
      action: 'BENEFICIARY_REMOVED',
      metadata: { beneficiaryId: id },
    });
  }
}
