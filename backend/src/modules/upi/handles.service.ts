import { Injectable, NotFoundException } from '@nestjs/common';
import { ActorType, UpiHandle } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../customer-identity/audit/audit.service';
import { AccountsService } from '../banking/accounts/accounts.service';
import { BankingRuleError } from '../banking/common/rule-error';
import { accountTypeLabel, isNexusHandle, maskShort, parseUpiQuery } from './upi-rules';

const titleCase = (s: string) => s.replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const accountLabel = (a: { type: string; accountNumber: string }) => `${a.type.charAt(0)}${a.type.slice(1).toLowerCase()} ${a.accountNumber.slice(-4)}`;

/** What a payee handle resolves to on the simulated rail (ADR-0043 §1, ADR-0044 §6). */
export interface ResolvedPayee {
  handle: string;
  name: string;
  /** NEXUS customer payee: their account and customer; null for merchants and external handles (EXTERNAL is credited). */
  accountId: string | null;
  customerId: string | null;
  merchant: { name: string; category: string } | null;
  flagged: boolean;
}

/** TD §3: list handles, change linked account, resolve (handle or mobile), merchant + flagged lookup. */
@Injectable()
export class HandlesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
    private readonly audit: AuditService,
  ) {}

  async list(customerId: string) {
    const handles = await this.prisma.upiHandle.findMany({ where: { customerId }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] });
    const accounts = await this.prisma.account.findMany({ where: { id: { in: handles.map((h) => h.accountId) } } });
    const byId = new Map(accounts.map((a) => [a.id, a]));
    return handles.map((h) => this.view(h, byId.get(h.accountId)));
  }

  private view(h: UpiHandle, a?: { type: string; accountNumber: string }) {
    return {
      handle: h.handle,
      kind: h.kind,
      isPrimary: h.isPrimary,
      accountId: h.accountId,
      accountLabel: a ? accountLabel(a) : null,
      accountType: a ? accountTypeLabel(a.type) : null,
      accountNumberMasked: a ? maskShort(a.accountNumber) : null,
    };
  }

  /** Point one of my handles at another of my active bank accounts (ADR-0044 §1). */
  async setAccount(customerId: string, handle: string, accountId: string) {
    const h = await this.prisma.upiHandle.findUnique({ where: { handle: handle.trim().toLowerCase() } });
    if (!h || h.customerId !== customerId) throw new NotFoundException('UPI ID not found.');
    const account = await this.accounts.owned(customerId, accountId);
    if (account.status !== 'ACTIVE') throw new BankingRuleError('ACCOUNT_RESTRICTED', 'Choose an active account.');
    if (h.accountId === account.id) return this.view(h, account);
    const updated = await this.prisma.$transaction(async (tx) => {
      const u = await tx.upiHandle.update({ where: { id: h.id }, data: { accountId: account.id } });
      await this.audit.write(
        {
          customerId,
          actorType: ActorType.CUSTOMER,
          actorId: customerId,
          action: 'UPI_HANDLE_RELINKED',
          metadata: { handle: h.handle, fromAccountId: h.accountId, toAccountId: account.id },
        },
        tx,
      );
      return u;
    });
    return this.view(updated, account);
  }

  /** My handle for an account: the one linked to it (name handle first), else my primary handle. */
  async payerHandleFor(customerId: string, accountId: string) {
    const handles = await this.prisma.upiHandle.findMany({ where: { customerId }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] });
    const linked = handles.find((h) => h.accountId === accountId) ?? handles[0];
    if (linked) return linked.handle;
    const c = await this.prisma.customer.findUnique({ where: { id: customerId } });
    return c?.upiId ?? null;
  }

  /** GET /upi/resolve shape (TD §5). */
  async resolveView(customerId: string, q: string) {
    const r = await this.resolve(customerId, q);
    return { handle: r.handle, name: r.name, verified: true as const, ...(r.merchant ? { merchant: { category: r.merchant.category } } : {}), flagged: r.flagged };
  }

  /**
   * Handle or 10-digit mobile → payee. `@nxbk`: a merchant, or a NEXUS
   * customer's handle (its account must be active); any other domain is a
   * simulated external payee. Own handles resolve (paying your other account
   * is allowed, BR §8); SAME_ACCOUNT is decided at create, against the source.
   */
  async resolve(customerId: string, q: string): Promise<ResolvedPayee> {
    const parsed = parseUpiQuery(q);
    if (!parsed) throw new BankingRuleError('UPI_HANDLE_NOT_FOUND', 'Enter a UPI ID like name@bank or a 10-digit mobile number.');
    const handle = parsed.handle;
    const flagged = !!(await this.prisma.upiFlaggedHandle.findUnique({ where: { handle } }));

    if (!isNexusHandle(handle)) {
      return { handle, name: titleCase(handle.split('@')[0]), accountId: null, customerId: null, merchant: null, flagged };
    }
    const merchant = await this.prisma.upiMerchant.findUnique({ where: { handle } });
    if (merchant) return { handle, name: merchant.name, accountId: null, customerId: null, merchant: { name: merchant.name, category: merchant.category }, flagged };

    const h = await this.prisma.upiHandle.findUnique({ where: { handle } });
    if (!h) {
      throw parsed.kind === 'MOBILE'
        ? new BankingRuleError('UPI_MOBILE_NOT_LINKED', 'No UPI ID is linked to this number.')
        : new BankingRuleError('UPI_HANDLE_NOT_FOUND', 'No NEXUS customer has this UPI ID.');
    }
    const [owner, account] = await Promise.all([
      this.prisma.customer.findUnique({ where: { id: h.customerId } }),
      this.prisma.account.findUnique({ where: { id: h.accountId } }),
    ]);
    if (!owner || !account || account.status !== 'ACTIVE' || owner.status === 'CLOSED') {
      throw new BankingRuleError('UPI_HANDLE_NOT_FOUND', 'This UPI ID can’t receive money right now.');
    }
    return { handle, name: `${owner.firstName} ${owner.lastName}`, accountId: account.id, customerId: owner.id, merchant: null, flagged };
  }
}
