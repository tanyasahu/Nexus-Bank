import { Injectable, NotFoundException } from '@nestjs/common';
import { PaymentKind, PaymentMode, PaymentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { toNum } from '../../banking/common/money';
import { actionLabel } from '../audit/audit-actions';
import { parseCsvEnum, parseDateRange, parseInt64, parsePaging, parseSort, parseString, rangeFilter } from '../common/admin-query';
import { adminRefs, customerNameWhere, customerRefs, fallbackCustomer } from '../common/refs';
import { failureLabel } from './failure-labels';
import { AdminLedgerService } from './admin-ledger.service';

const STATUSES = ['AWAITING_OTP', 'PROCESSING', 'SUCCESS', 'FAILED'] as const;
const KINDS = ['TRANSFER', 'UPI', 'BILL', 'CARD_BILL'] as const;
const MODES = ['INTERNAL', 'NEFT', 'IMPS', 'RTGS', 'UPI', 'BILLPAY'] as const;

/** TD §5.4 payments. */
@Injectable()
export class AdminPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: AdminLedgerService,
  ) {}

  private async rows(payments: Prisma.PaymentGetPayload<{ include: { customer: true } }>[]) {
    const accounts = await this.prisma.account.findMany({
      where: { id: { in: [...new Set(payments.map((p) => p.fromAccountId))] } },
      select: { id: true, accountNumber: true },
    });
    const num = new Map(accounts.map((a) => [a.id, a.accountNumber]));
    return payments.map((p) => ({
      id: p.id,
      reference: p.reference,
      utr: p.utr,
      createdAt: p.createdAt.toISOString(),
      completedAt: p.completedAt?.toISOString() ?? null,
      customer: { id: p.customer.id, name: `${p.customer.firstName} ${p.customer.lastName}`.trim(), customerNumber: p.customer.customerNumber },
      fromAccountNumber: num.get(p.fromAccountId) ?? '',
      kind: p.kind,
      mode: p.mode,
      payeeName: p.payeeName,
      status: p.status,
      failureCode: p.failureCode,
      failureReason: failureLabel(p.failureCode),
      amountPaise: toNum(p.amountPaise)!,
      feePaise: toNum(p.feePaise)!,
      remarks: p.remarks,
    }));
  }

  async list(q: Record<string, unknown>) {
    const { page, pageSize, skip } = parsePaging(q);
    const sort = parseSort(q.sort, ['createdAt_desc', 'amount_desc'] as const);
    const statuses = parseCsvEnum(q.status, STATUSES, 'status');
    const kinds = parseCsvEnum(q.kind, KINDS, 'kind');
    const modes = parseCsvEnum(q.mode, MODES, 'mode');
    const min = parseInt64(q.minAmountPaise, 'minAmountPaise');
    const max = parseInt64(q.maxAmountPaise, 'maxAmountPaise');
    const range = rangeFilter(parseDateRange(q.from, q.to));
    const search = parseString(q.q, 'q');
    const customerId = parseString(q.customerId, 'customerId');
    const accountId = parseString(q.accountId, 'accountId');

    const or: Prisma.PaymentWhereInput[] = [];
    if (search) {
      const accs = await this.prisma.account.findMany({ where: { accountNumber: { contains: search } }, select: { id: true }, take: 500 });
      or.push(
        { reference: { contains: search, mode: 'insensitive' } },
        { utr: { contains: search, mode: 'insensitive' } },
        { payeeName: { contains: search, mode: 'insensitive' } },
        { customer: customerNameWhere(search) },
        ...(accs.length ? [{ fromAccountId: { in: accs.map((a) => a.id) } }] : []),
      );
    }
    const base: Prisma.PaymentWhereInput = {
      ...(kinds ? { kind: { in: kinds as PaymentKind[] } } : {}),
      ...(modes ? { mode: { in: modes as PaymentMode[] } } : {}),
      ...(min !== undefined || max !== undefined ? { amountPaise: { ...(min !== undefined ? { gte: min } : {}), ...(max !== undefined ? { lte: max } : {}) } } : {}),
      ...(range ? { createdAt: range } : {}),
      ...(customerId ? { customerId } : {}),
      ...(accountId ? { fromAccountId: accountId } : {}),
      ...(or.length ? { OR: or } : {}),
    };
    const where: Prisma.PaymentWhereInput = { ...base, ...(statuses ? { status: { in: statuses as PaymentStatus[] } } : {}) };
    const [items, total, byStatus] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        include: { customer: true },
        orderBy: sort === 'amount_desc' ? [{ amountPaise: 'desc' }, { id: 'asc' }] : [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take: pageSize,
      }),
      this.prisma.payment.count({ where }),
      this.prisma.payment.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
    ]);
    const n = (s: PaymentStatus) => byStatus.find((b) => b.status === s)?._count._all ?? 0;
    return {
      items: await this.rows(items),
      total,
      page,
      pageSize,
      counts: { all: byStatus.reduce((s, b) => s + b._count._all, 0), awaitingOtp: n('AWAITING_OTP'), processing: n('PROCESSING'), success: n('SUCCESS'), failed: n('FAILED') },
    };
  }

  async detail(id: string) {
    const p = await this.prisma.payment.findUnique({ where: { id }, include: { customer: true } });
    if (!p) throw new NotFoundException('Payment not found.');
    const [row] = await this.rows([p]);
    const [toAccount, biller, card, journal, audit] = await Promise.all([
      p.toAccountId ? this.prisma.account.findUnique({ where: { id: p.toAccountId }, select: { accountNumber: true } }) : null,
      p.billerId ? this.prisma.biller.findUnique({ where: { id: p.billerId } }) : null,
      p.cardId ? this.prisma.card.findUnique({ where: { id: p.cardId }, select: { panLast4: true } }) : null,
      p.journalEntryId ? this.ledger.detail(p.journalEntryId).catch(() => null) : null,
      this.prisma.auditLogEntry.findMany({ where: { metadata: { path: ['paymentId'], equals: id } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    ]);
    const admins = await adminRefs(this.prisma, audit.filter((a) => a.actorType === 'ADMIN').map((a) => a.actorId));
    const custs = await customerRefs(this.prisma, [p.customerId]);
    return {
      ...row,
      toAccountNumber: toAccount?.accountNumber ?? null,
      upiId: p.upiId,
      billerName: biller?.name ?? null,
      consumerNumber: p.consumerNumber,
      cardLast4: card?.panLast4 ?? null,
      scheduledTransferId: p.scheduledTransferId,
      journal,
      audit: audit.map((a) => {
        const md = (a.metadata ?? null) as Record<string, unknown> | null;
        return {
          id: a.id,
          createdAt: a.createdAt.toISOString(),
          actorType: a.actorType,
          actorId: a.actorId,
          actorName: a.actorType === 'SYSTEM' ? 'System' : a.actorType === 'ADMIN' ? (admins.get(a.actorId ?? '')?.name ?? a.actorId ?? '') : (custs.get(a.actorId ?? '')?.name ?? a.actorId ?? ''),
          actorRole: a.actorType === 'ADMIN' && typeof md?.role === 'string' ? md.role : null,
          action: a.action,
          actionLabel: actionLabel(a.action),
          reason: a.reason,
          customer: a.customerId ? (custs.get(a.customerId) ?? fallbackCustomer(a.customerId)) : null,
          metadata: md,
        };
      }),
    };
  }
}

