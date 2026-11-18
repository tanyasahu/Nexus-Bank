import { Injectable } from '@nestjs/common';
import { ActorType, JournalType } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { BankingBootstrapService, SYSTEM } from '../bootstrap/banking-bootstrap.service';
import { bankAccountTypeFilter } from '../common/account-types';
import { accrueMilliPaise, quarterEndOnOrAfter } from '../common/banking-rules';
import { isFreezeError } from '../common/rule-error';
import { LedgerService } from '../ledger/ledger.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SandboxClock } from '../sandbox/sandbox-clock.service';

const DAY = 24 * 60 * 60 * 1000;
const utcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/**
 * Savings interest (ADR-0016 §1): accrue daily, credit at quarter end. Skipped
 * days (e.g. after a clock fast-forward) accrue at the current balance — a
 * documented sandbox approximation.
 */
@Injectable()
export class InterestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly bootstrap: BankingBootstrapService,
    private readonly notifications: NotificationsService,
    private readonly clock: SandboxClock,
    private readonly audit: AuditService,
  ) {}

  /** `accountId` limits the run to one account (tests and targeted catch-up); omitted = every account. */
  async run(opts: { accountId?: string } = {}) {
    const today = utcDay(this.clock.now());
    const accounts = await this.prisma.account.findMany({
      // Bank accounts only (TD §9.2 item 11): card/deposit ledger accounts have rate 0 anyway.
      where: { type: bankAccountTypeFilter(), status: 'ACTIVE', interestRateBps: { gt: 0 }, ...(opts.accountId ? { id: opts.accountId } : {}) },
    });
    for (const a of accounts) {
      const startDay = utcDay(a.lastAccruedOn ?? a.openedAt);
      let day = startDay;
      let skipped = false;
      let accrued = a.accruedMilliPaise;
      let balance = a.balancePaise;
      while (day < today) {
        const snapshot = { day, accrued }; // restart point if a freeze stops this quarter (TD §6.4)
        // Accrue up to (and including) the next quarter end, then credit.
        const quarterEnd = quarterEndOnOrAfter(day);
        const until = quarterEnd < today ? new Date(quarterEnd.getTime() + DAY) : today;
        const days = Math.round((until.getTime() - day.getTime()) / DAY);
        accrued += accrueMilliPaise(balance, a.interestRateBps, days);
        day = until;
        if (quarterEnd < today) {
          const credit = accrued / 1000n;
          accrued -= credit * 1000n;
          if (credit > 0n) {
            let entry;
            try {
              entry = await this.ledger.post({
              type: JournalType.INTEREST,
              description: 'Savings interest',
              valueDate: quarterEnd,
              lines: [
                { accountId: await this.bootstrap.systemAccountId(SYSTEM.INTEREST), amountPaise: -credit, narration: 'Interest paid' },
                { accountId: a.id, amountPaise: credit, narration: `Interest credit · ${(a.interestRateBps / 100).toFixed(2)}% p.a.` },
              ],
            });
            } catch (e) {
              // TOTAL_FROZEN owner: skip, keep what was already credited, retry this quarter on the next run.
              if (!isFreezeError(e)) throw e;
              if (snapshot.day.getTime() !== startDay.getTime()) {
                await this.prisma.account.update({ where: { id: a.id }, data: { accruedMilliPaise: snapshot.accrued, lastAccruedOn: snapshot.day } });
              }
              skipped = true;
              break;
            }
            balance += credit;
            await this.audit.write({
              customerId: a.customerId,
              actorType: ActorType.SYSTEM,
              action: 'INTEREST_CREDITED',
              metadata: {
                accountId: a.id,
                journalEntryId: entry.id,
                amountPaise: credit.toString(),
                rateBps: a.interestRateBps,
                quarterEnd: quarterEnd.toISOString().slice(0, 10),
              },
            });
            if (a.customerId) {
              await this.notifications.notify(a.customerId, 'INTEREST', 'Interest credited', `₹${(Number(credit) / 100).toLocaleString('en-IN')} interest added to your savings account.`);
            }
          }
        }
      }
      if (!skipped) await this.prisma.account.update({ where: { id: a.id }, data: { accruedMilliPaise: accrued, lastAccruedOn: today } });
    }
  }
}
