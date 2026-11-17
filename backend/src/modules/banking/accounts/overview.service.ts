import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { tierFor } from '../common/banking-rules';
import { toNum } from '../common/money';
import { NotificationsService } from '../notifications/notifications.service';
import { SandboxClock } from '../sandbox/sandbox-clock.service';
import { AccountsService } from './accounts.service';

const monthKey = (d: Date) => d.toISOString().slice(0, 7);

@Injectable()
export class OverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
    private readonly notifications: NotificationsService,
    private readonly clock: SandboxClock,
  ) {}

  private ageFrom(dob: unknown): number | null {
    if (typeof dob !== 'string') return null;
    const birth = new Date(dob);
    if (Number.isNaN(birth.getTime())) return null;
    const now = this.clock.now();
    let age = now.getUTCFullYear() - birth.getUTCFullYear();
    if (now.getUTCMonth() < birth.getUTCMonth() || (now.getUTCMonth() === birth.getUTCMonth() && now.getUTCDate() < birth.getUTCDate())) age--;
    return age;
  }

  async overview(customerId: string) {
    const accounts = await this.accounts.list(customerId);
    const customer = await this.prisma.customer.findUniqueOrThrow({ where: { id: customerId }, include: { rm: true } });
    const kyc = await this.prisma.kycSubmission.findFirst({
      where: { customerId, status: 'APPROVED' },
      orderBy: { createdAt: 'desc' },
    });
    const total = accounts.reduce((s, a) => s + BigInt(a.balancePaise), 0n);
    const now = this.clock.now();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const change = await this.prisma.ledgerPosting.aggregate({
      _sum: { amountPaise: true },
      where: { account: { customerId }, valueDate: { gte: monthStart } },
    });
    const recent = await this.accounts.activity(customerId, accounts.map((a) => a.id), { pageSize: 6 });
    const schedules = await this.prisma.scheduledTransfer.findMany({
      where: { customerId, status: 'ACTIVE' },
      orderBy: { nextRunAt: 'asc' },
      take: 5,
    });
    const beneficiaries = await this.prisma.beneficiary.findMany({
      where: { id: { in: schedules.map((s) => s.beneficiaryId) } },
    });
    const benName = new Map(beneficiaries.map((b) => [b.id, b.nickname || b.name]));

    return {
      customer: {
        firstName: customer.firstName,
        lastName: customer.lastName,
        customerNumber: customer.customerNumber,
        upiId: customer.upiId,
        tier: tierFor(total),
        comfortMode: customer.comfortMode,
        comfortPrompted: customer.comfortPrompted,
        age: this.ageFrom((kyc?.personalInfo as { dob?: string } | null)?.dob),
        rm: customer.rm ? { name: customer.rm.name, phone: customer.rm.phone, initials: customer.rm.initials } : null,
      },
      totals: { totalBalancePaise: toNum(total)!, changeThisMonthPaise: toNum(change._sum.amountPaise ?? 0n)! },
      accounts,
      recent: recent.items,
      comingUp: schedules.map((s) => ({
        kind: 'SCHEDULED',
        title: `Transfer to ${benName.get(s.beneficiaryId) ?? 'payee'}`,
        amountPaise: toNum(s.amountPaise)!,
        date: s.nextRunAt,
      })),
      unreadAlerts: await this.notifications.unreadCount(customerId),
    };
  }

  async insights(customerId: string, months: number) {
    const now = this.clock.now();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1));
    const postings = await this.prisma.ledgerPosting.findMany({
      where: { account: { customerId }, valueDate: { gte: start } },
      include: { journalEntry: true, account: true },
    });
    const ownAccountIds = new Set((await this.prisma.account.findMany({ where: { customerId } })).map((a) => a.id));
    // Transfers between the customer's own accounts are neither income nor spending.
    const ownTransferEntries = new Set<string>();
    const byEntry = new Map<string, number>();
    for (const p of postings) byEntry.set(p.journalEntryId, (byEntry.get(p.journalEntryId) ?? 0) + 1);
    for (const [entryId, count] of byEntry) if (count > 1) ownTransferEntries.add(entryId);

    const monthly = new Map<string, { inPaise: bigint; outPaise: bigint }>();
    for (let i = 0; i < months; i++) {
      monthly.set(monthKey(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1))), { inPaise: 0n, outPaise: 0n });
    }
    const thisMonth = monthKey(now);
    const lastMonth = monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
    const categories = new Map<string, bigint>();
    const lastCategories = new Map<string, bigint>();

    for (const p of postings) {
      if (!ownAccountIds.has(p.accountId) || ownTransferEntries.has(p.journalEntryId)) continue;
      // The sandbox opening credit isn't income (ADR-0011).
      if (p.journalEntry.type === 'OPENING') continue;
      const m = monthly.get(monthKey(p.valueDate));
      if (m) {
        if (p.amountPaise > 0n) m.inPaise += p.amountPaise;
        else m.outPaise += -p.amountPaise;
      }
      if (p.amountPaise < 0n) {
        const cat = p.journalEntry.category ?? 'Other';
        const key = monthKey(p.valueDate);
        if (key === thisMonth) categories.set(cat, (categories.get(cat) ?? 0n) + -p.amountPaise);
        if (key === lastMonth) lastCategories.set(cat, (lastCategories.get(cat) ?? 0n) + -p.amountPaise);
      }
    }

    const current = monthly.get(thisMonth) ?? { inPaise: 0n, outPaise: 0n };
    const saved = current.inPaise - current.outPaise;
    // One plain-language insight: the category that grew most vs last month.
    let note: string | null = null;
    let best = 0;
    for (const [cat, amount] of categories) {
      const prev = lastCategories.get(cat) ?? 0n;
      if (prev > 0n) {
        const pct = Math.round(((Number(amount) - Number(prev)) / Number(prev)) * 100);
        if (pct >= 15 && pct > best) {
          best = pct;
          note = `${cat} spend is ${pct}% higher than last month.`;
        }
      }
    }

    return {
      monthly: [...monthly].map(([month, v]) => ({ month, inPaise: toNum(v.inPaise)!, outPaise: toNum(v.outPaise)! })),
      categories: [...categories]
        .sort((a, b) => Number(b[1] - a[1]))
        .map(([category, amount]) => ({ category, amountPaise: toNum(amount)! })),
      savedPaise: toNum(saved)!,
      savedPercent: current.inPaise > 0n ? Math.round((Number(saved) / Number(current.inPaise)) * 100) : 0,
      note,
    };
  }

  async setPreferences(customerId: string, prefs: { comfortMode?: boolean; comfortPrompted?: boolean }) {
    const c = await this.prisma.customer.update({ where: { id: customerId }, data: prefs });
    return { comfortMode: c.comfortMode, comfortPrompted: c.comfortPrompted };
  }
}
