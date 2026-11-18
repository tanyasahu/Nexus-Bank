import { Inject, Injectable } from '@nestjs/common';
import { COMING_UP_PROVIDERS, ComingUpItem, ComingUpProvider, Registry } from '../../banking/common/registries';
import { istDate } from '../../banking/common/money';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { sandboxScore, SANDBOX_SCORE_NOTE } from '../applications/recommendation';
import { CardsService } from '../cards/cards.service';
import { DepositsService } from '../deposits/deposits.service';
import { LoansService } from '../loans/loans.service';

const COMING_UP_DAYS = 30;
const addIstDays = (d: string, n: number) => istDate(new Date(Date.parse(`${d}T12:00:00+05:30`) + n * 86_400_000));
const itemDay = (d: string) => (d.length > 10 ? istDate(new Date(d)) : d);

/** Dashboard widgets + Module 03 coming-up items (TD §5.1). Composes the product services; owns no data. */
@Injectable()
export class ProductsService {
  constructor(
    private readonly cards: CardsService,
    private readonly loans: LoansService,
    private readonly deposits: DepositsService,
    private readonly clock: SandboxClock,
    @Inject(COMING_UP_PROVIDERS) private readonly providers: Registry<ComingUpProvider>,
  ) {}

  async summary(customerId: string) {
    const cards = await this.cards.list(customerId, false);
    const credit = cards.find((c) => c.kind === 'CREDIT');
    const info = credit?.credit as { toPayPaise: number; dueDate: string | null; overdue: boolean } | null | undefined;
    const loans = (await this.loans.list(customerId)).filter((l) => l.status === 'ACTIVE');
    return {
      cards: { debitCount: cards.filter((c) => c.kind === 'DEBIT').length, creditCount: cards.filter((c) => c.kind === 'CREDIT').length },
      creditCard:
        credit && info
          ? {
              cardId: credit.id,
              panLast4: credit.panLast4,
              holderName: credit.holderName,
              expiry: credit.expiry,
              toPayPaise: info.toPayPaise,
              payByDate: info.toPayPaise > 0 ? info.dueDate : null,
              overdue: info.overdue,
            }
          : null,
      loans: loans.map((l) => ({
        loanId: l.id,
        productName: l.productName,
        rateBps: l.rateBps,
        principalPaise: l.principalPaise,
        outstandingPrincipalPaise: l.outstandingPrincipalPaise,
        paidPercent: l.paidPercent,
        nextEmiPaise: l.nextEmiDate ? l.emiPaise : null,
        nextEmiDate: l.nextEmiDate,
        overdue: l.overdue,
      })),
      deposits: await this.deposits.productsSummary(customerId),
      comingUp: await this.comingUp(customerId),
    };
  }

  /** Module 03 items only (no SCHEDULED), today..today+30 IST, sorted by date. */
  private async comingUp(customerId: string): Promise<ComingUpItem[]> {
    const from = istDate(this.clock.now());
    const to = addIstDays(from, COMING_UP_DAYS);
    const items: ComingUpItem[] = [];
    for (const p of this.providers.list()) items.push(...(await p.comingUp(customerId, from, to)));
    return items
      .filter((i) => itemDay(i.date) >= from && itemDay(i.date) <= to)
      .map((item, index) => ({ item, index }))
      .sort((a, b) => itemDay(a.item.date).localeCompare(itemDay(b.item.date)) || a.index - b.index)
      .map(({ item }) => item);
  }

  sandboxScore(customerId: string) {
    return { score: sandboxScore(customerId), label: 'Sandbox score' as const, note: SANDBOX_SCORE_NOTE };
  }
}
