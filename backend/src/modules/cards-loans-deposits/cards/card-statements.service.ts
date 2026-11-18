import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ActorType, Prisma } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { istDate } from '../../banking/common/money';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { NotificationsService } from '../../banking/notifications/notifications.service';
import { dateOnly, dateStr, istDayStart, minimumDue, statementMonthsDue, statementPeriod, statementStatus } from './card-rules';
import { CardsService } from './cards.service';

const inr = (p: bigint) => (Number(p) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dayMonth = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Credit card statements, overdue flag, statement list and PDF (TD §6 jobs 6–7, §5.2; ADR-0020 §4–5). */
@Injectable()
export class CardStatementsService {
  private readonly logger = new Logger(CardStatementsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cards: CardsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly clock: SandboxClock,
  ) {}

  /** −Σ postings with valueDate < istStart(date) — a sum, independent of insertion order. */
  private async outstandingBefore(accountId: string, date: string) {
    const r = await this.prisma.ledgerPosting.aggregate({ _sum: { amountPaise: true }, where: { accountId, valueDate: { lt: istDayStart(date) } } });
    return -(r._sum.amountPaise ?? 0n);
  }

  /** Job 6. Idempotent through @@unique([creditAccountId, periodStart]). */
  async generateStatements(): Promise<number> {
    const today = this.cards.today();
    const accounts = await this.prisma.account.findMany({ where: { type: 'CREDIT_CARD', customerId: { not: null } } });
    let created = 0;
    for (const a of accounts) {
      try {
        const last = await this.prisma.cardStatement.findFirst({ where: { creditAccountId: a.id }, orderBy: { periodStart: 'desc' } });
        const months = statementMonthsDue(istDate(a.openedAt).slice(0, 7), last ? dateStr(last.periodStart).slice(0, 7) : null, today);
        for (const ym of months) {
          const p = statementPeriod(ym);
          const balance = await this.outstandingBefore(a.id, p.statementDate);
          if (balance <= 0n) continue;
          const minDue = minimumDue(balance);
          try {
            const s = await this.prisma.cardStatement.create({
              data: {
                creditAccountId: a.id,
                periodStart: dateOnly(p.periodStart),
                periodEnd: dateOnly(p.periodEnd),
                statementDate: dateOnly(p.statementDate),
                dueDate: dateOnly(p.dueDate),
                statementBalancePaise: balance,
                minimumDuePaise: minDue,
              },
            });
            created++;
            await this.notifications.notify(
              a.customerId!,
              'CARD_STATEMENT',
              `Card statement: ₹${inr(balance)} due by ${dayMonth(p.dueDate)}`,
              `Minimum due ₹${inr(minDue)}. Interest and late fees are not charged in this sandbox.`,
            );
            await this.audit.write({
              customerId: a.customerId,
              actorType: ActorType.SYSTEM,
              action: 'CARD_STATEMENT_GENERATED',
              metadata: { statementId: s.id, creditAccountId: a.id, periodStart: p.periodStart, statementBalancePaise: Number(balance), minimumDuePaise: Number(minDue) },
            });
          } catch (e) {
            if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
          }
        }
      } catch (e) {
        this.logger.error(`Statement generation failed for account ${a.id}`, e as Error);
      }
    }
    return created;
  }

  /** Job 7: notify once per statement via a conditional update on overdueNotifiedAt. */
  async flagOverdue(): Promise<number> {
    const today = this.cards.today();
    const candidates = await this.prisma.cardStatement.findMany({ where: { dueDate: { lt: dateOnly(today) }, overdueNotifiedAt: null } });
    let flagged = 0;
    for (const s of candidates) {
      try {
        const paid = await this.cards.paidSince(s.creditAccountId, dateStr(s.statementDate));
        if (paid >= s.minimumDuePaise) continue;
        const n = await this.prisma.cardStatement.updateMany({ where: { id: s.id, overdueNotifiedAt: null }, data: { overdueNotifiedAt: this.clock.now() } });
        if (n.count !== 1) continue;
        flagged++;
        const a = await this.prisma.account.findUniqueOrThrow({ where: { id: s.creditAccountId } });
        await this.notifications.notify(a.customerId!, 'CARD_OVERDUE', 'Card bill overdue', `The minimum due of ₹${inr(s.minimumDuePaise)} wasn’t paid by ${dayMonth(dateStr(s.dueDate))}. Interest and late fees are not charged in this sandbox.`);
        await this.audit.write({
          customerId: a.customerId,
          actorType: ActorType.SYSTEM,
          action: 'CARD_OVERDUE',
          metadata: { statementId: s.id, minimumDuePaise: Number(s.minimumDuePaise), paidSincePaise: Number(paid) },
        });
      } catch (e) {
        this.logger.error(`Overdue flag failed for statement ${s.id}`, e as Error);
      }
    }
    return flagged;
  }

  async list(customerId: string, cardId: string) {
    const card = await this.cards.owned(customerId, cardId);
    if (card.kind !== 'CREDIT') return [];
    const today = this.cards.today();
    const rows = await this.prisma.cardStatement.findMany({ where: { creditAccountId: card.accountId }, orderBy: { periodStart: 'desc' } });
    return Promise.all(
      rows.map(async (s) => {
        const paid = await this.cards.paidSince(s.creditAccountId, dateStr(s.statementDate));
        return {
          id: s.id,
          periodStart: dateStr(s.periodStart),
          periodEnd: dateStr(s.periodEnd),
          statementDate: dateStr(s.statementDate),
          dueDate: dateStr(s.dueDate),
          statementBalancePaise: Number(s.statementBalancePaise),
          minimumDuePaise: Number(s.minimumDuePaise),
          paidSincePaise: Number(paid),
          status: statementStatus({ statementBalancePaise: s.statementBalancePaise, minimumDuePaise: s.minimumDuePaise, dueDate: dateStr(s.dueDate) }, paid, today),
        };
      }),
    );
  }

  async pdf(customerId: string, cardId: string, statementId: string): Promise<{ filename: string; body: Buffer }> {
    const card = await this.cards.owned(customerId, cardId);
    const s = await this.prisma.cardStatement.findFirst({ where: { id: statementId, creditAccountId: card.accountId } });
    if (!s) throw new NotFoundException('Statement not found.');
    const from = istDayStart(dateStr(s.periodStart));
    const to = istDayStart(dateStr(s.statementDate));
    const rows = await this.prisma.ledgerPosting.findMany({
      where: { accountId: card.accountId, valueDate: { gte: from, lt: to } },
      orderBy: [{ valueDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    const opening = await this.outstandingBefore(card.accountId, dateStr(s.periodStart));
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<void>((r) => doc.on('end', () => r()));
    doc.fontSize(16).text('NEXUS BANK — Signature Credit Card statement (sandbox)');
    doc.fontSize(10).text(`Card •••• •••• •••• ${card.panLast4} · ${card.holderName}`);
    doc.text(`Period ${dateStr(s.periodStart)} to ${dateStr(s.periodEnd)} · Statement date ${dateStr(s.statementDate)} · Due ${dateStr(s.dueDate)}`);
    doc.moveDown().text(`Opening outstanding: ₹${inr(opening)}`);
    for (const p of rows) doc.text(`${istDate(p.valueDate)}  ${p.narration}  ${p.amountPaise < 0n ? '-' : '+'}₹${inr(p.amountPaise < 0n ? -p.amountPaise : p.amountPaise)}`);
    doc.moveDown().text(`Statement balance: ₹${inr(s.statementBalancePaise)}`);
    doc.text(`Minimum due: ₹${inr(s.minimumDuePaise)}`);
    doc.moveDown().fontSize(8).text('Sandbox document. Interest and late fees are not charged in this sandbox.');
    doc.end();
    await done;
    return { filename: `NEXUS-card-statement-${card.panLast4}-${dateStr(s.periodStart).slice(0, 7)}.pdf`, body: Buffer.concat(chunks) };
  }
}
