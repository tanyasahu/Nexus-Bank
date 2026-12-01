import { Inject, Injectable } from '@nestjs/common';
import { JournalType } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { bankAccountTypeFilter } from '../common/account-types';
import { tierFor } from '../common/banking-rules';
import { istDate, toNum } from '../common/money';
import { COMING_UP_PROVIDERS, ComingUpItem, ComingUpProvider, Registry } from '../common/registries';
import { NotificationsService } from '../notifications/notifications.service';
import { SandboxClock } from '../sandbox/sandbox-clock.service';
import { AccountsService } from './accounts.service';

const monthKey = (d: Date) => d.toISOString().slice(0, 7);

/** Coming-up window: business dates [today, today + 30 days] IST (TD §5.1). */
const COMING_UP_DAYS = 30;
const addIstDays = (isoDate: string, days: number) => istDate(new Date(Date.parse(`${isoDate}T12:00:00+05:30`) + days * 86_400_000));
/** IST business date of an item: date-only strings as-is, timestamps converted. */
const itemDay = (date: string) => (/^\d{4}-\d{2}-\d{2}$/.test(date) ? date : istDate(new Date(date)));

/**
 * Neither income nor spending in insights (TD §9.2 item 8): the sandbox opening
 * credit (ADR-0011), a loan disbursal (borrowed, not earned) and moving the
 * customer's own money into or out of a deposit.
 */
const NOT_INCOME_OR_SPENDING = new Set<JournalType>([
  JournalType.OPENING,
  JournalType.LOAN_DISBURSAL,
  JournalType.DEPOSIT_FUNDING,
  JournalType.DEPOSIT_MATURITY,
  JournalType.DEPOSIT_PREMATURE,
]);

const spendingCategory = (type: JournalType, category: string | null) => {
  if (type === JournalType.CARD_BILL) return 'Credit card bill';
  if (type === JournalType.LOAN_REPAYMENT) return 'Loan EMI';
  if (type === JournalType.CARD_PURCHASE) return category ?? 'Card spends';
  return category ?? 'Other';
};

@Injectable()
export class OverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
    private readonly notifications: NotificationsService,
    private readonly clock: SandboxClock,
    @Inject(COMING_UP_PROVIDERS) private readonly comingUpProviders: Registry<ComingUpProvider>,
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
    // TD §9.2 item 8: totals are bank accounts (list() is bank-only); deposits are
    // the ACTIVE DEPOSIT ledger accounts; CREDIT_CARD balances never count.
    // Investments are out of scope (ADR-0018) and contribute 0.
    const total = accounts.reduce((s, a) => s + BigInt(a.balancePaise), 0n);
    const deposits =
      (await this.prisma.account.aggregate({ _sum: { balancePaise: true }, where: { customerId, type: 'DEPOSIT', status: 'ACTIVE' } }))._sum
        .balancePaise ?? 0n;
    const relationshipValue = total + deposits;
    const now = this.clock.now();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const change = await this.prisma.ledgerPosting.aggregate({
      _sum: { amountPaise: true },
      where: { account: { customerId, type: bankAccountTypeFilter() }, valueDate: { gte: monthStart } },
    });
    const recent = await this.accounts.activity(customerId, accounts.map((a) => a.id), { pageSize: 6 });

    return {
      customer: {
        firstName: customer.firstName,
        lastName: customer.lastName,
        customerNumber: customer.customerNumber,
        upiId: customer.upiId,
        tier: tierFor(relationshipValue), // ADR-0016 §2, ADR-0024 §4
        restriction: customer.status === 'DEBIT_FROZEN' || customer.status === 'TOTAL_FROZEN' ? customer.status : null, // TD §6.4
        comfortMode: customer.comfortMode,
        comfortPrompted: customer.comfortPrompted,
        age: this.ageFrom((kyc?.personalInfo as { dob?: string } | null)?.dob),
        rm: customer.rm ? { name: customer.rm.name, phone: customer.rm.phone, initials: customer.rm.initials } : null,
      },
      totals: {
        totalBalancePaise: toNum(total)!,
        changeThisMonthPaise: toNum(change._sum.amountPaise ?? 0n)!,
        depositsPaise: toNum(deposits)!,
        relationshipValuePaise: toNum(relationshipValue)!,
      },
      accounts,
      recent: recent.items,
      comingUp: await this.comingUp(customerId, now),
      unreadAlerts: await this.notifications.unreadCount(customerId),
    };
  }

  /**
   * Module 02 scheduled transfers plus every registered provider's items
   * (Module 03 EMIs, RD instalments, card bill), within [today, today + 30
   * days] IST, sorted by date (TD §5.1, §9.2 item 9).
   */
  private async comingUp(customerId: string, now: Date): Promise<ComingUpItem[]> {
    const from = istDate(now);
    const to = addIstDays(from, COMING_UP_DAYS);
    const schedules = await this.prisma.scheduledTransfer.findMany({
      where: {
        customerId,
        status: 'ACTIVE',
        nextRunAt: { gte: new Date(`${from}T00:00:00+05:30`), lt: new Date(`${addIstDays(to, 1)}T00:00:00+05:30`) },
      },
      orderBy: { nextRunAt: 'asc' },
    });
    const beneficiaries = await this.prisma.beneficiary.findMany({
      where: { id: { in: schedules.map((s) => s.beneficiaryId) } },
    });
    const benName = new Map(beneficiaries.map((b) => [b.id, b.nickname || b.name]));
    const items: ComingUpItem[] = schedules.map((s) => ({
      kind: 'SCHEDULED',
      title: `Transfer to ${benName.get(s.beneficiaryId) ?? 'payee'}`,
      amountPaise: toNum(s.amountPaise)!,
      date: s.nextRunAt.toISOString(),
      autoPay: true,
      cardId: null,
      loanId: null,
      depositId: null,
    }));
    for (const provider of this.comingUpProviders.list()) {
      items.push(...(await provider.comingUp(customerId, from, to)));
    }
    return items
      .filter((i) => itemDay(i.date) >= from && itemDay(i.date) <= to)
      .map((item, index) => ({ item, index }))
      .sort((a, b) => itemDay(a.item.date).localeCompare(itemDay(b.item.date)) || a.index - b.index)
      .map(({ item }) => item);
  }

  async insights(customerId: string, months: number) {
    const now = this.clock.now();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1));
    // Bank accounts only (TD §9.2 item 8): card purchases on the CREDIT_CARD
    // account aren't bank spending; the card bill that pays them is.
    const postings = await this.prisma.ledgerPosting.findMany({
      where: { account: { customerId, type: bankAccountTypeFilter() }, valueDate: { gte: start } },
      include: { journalEntry: true, account: true },
    });
    const ownAccountIds = new Set(
      (await this.prisma.account.findMany({ where: { customerId, type: bankAccountTypeFilter() } })).map((a) => a.id),
    );
    // Transfers between the customer's own bank accounts are neither income nor spending.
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
      // Opening credit, loan disbursal, deposit funding/maturity/closure: not income or spending.
      if (NOT_INCOME_OR_SPENDING.has(p.journalEntry.type)) continue;
      const m = monthly.get(monthKey(p.valueDate));
      if (m) {
        if (p.amountPaise > 0n) m.inPaise += p.amountPaise;
        else m.outPaise += -p.amountPaise;
      }
      if (p.amountPaise < 0n) {
        const cat = spendingCategory(p.journalEntry.type, p.journalEntry.category);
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
