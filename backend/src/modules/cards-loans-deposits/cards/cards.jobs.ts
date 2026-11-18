import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleInit } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { ACCOUNT_OPENED, AccountOpenedEvent } from '../../banking/accounts/accounts.service';
import { isBankAccountType } from '../../banking/common/account-types';
import { COMING_UP_PROVIDERS, ComingUpItem, ComingUpProvider, Registry, SCHEDULED_JOBS, ScheduledJob } from '../../banking/common/registries';
import { PrismaService } from '../../../prisma/prisma.service';
import { dateStr } from './card-rules';
import { CardStatementsService } from './card-statements.service';
import { CardsService } from './cards.service';

/** `account.opened` → debit card; startup backfill (ADR-0019 §1, TD §9.2 item 7). */
@Injectable()
export class DebitCardIssuer implements OnApplicationBootstrap {
  private readonly logger = new Logger(DebitCardIssuer.name);
  constructor(private readonly cards: CardsService) {}

  @OnEvent(ACCOUNT_OPENED, { async: true, promisify: true })
  async onAccountOpened(e: AccountOpenedEvent) {
    if (isBankAccountType(e.type)) await this.cards.issueDebitFor(e.accountId, 'ACCOUNT_OPENED');
  }

  async onApplicationBootstrap() {
    if (process.env.DISABLE_CARD_BACKFILL === 'true') return;
    try {
      const n = await this.cards.backfill();
      if (n) this.logger.log(`Debit card backfill issued ${n} card(s).`);
    } catch (e) {
      this.logger.error('Debit card backfill failed', e as Error);
    }
  }
}

/** TD §6 jobs 6–7 in the AFTER_INTEREST slot. */
@Injectable()
export class CardsJobs implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_JOBS) private readonly jobs: Registry<ScheduledJob>,
    private readonly statements: CardStatementsService,
  ) {}

  onModuleInit() {
    this.jobs.register({ name: 'cards.generateStatements', slot: 'AFTER_INTEREST', run: () => this.statements.generateStatements() });
    this.jobs.register({ name: 'cards.flagOverdue', slot: 'AFTER_INTEREST', run: () => this.statements.flagOverdue() });
  }
}

/** CARD_BILL coming-up items (TD §5.1): only while toPay > 0; date = dueDate; autoPay false. */
@Injectable()
export class CardsComingUp implements ComingUpProvider, OnModuleInit {
  constructor(
    @Inject(COMING_UP_PROVIDERS) private readonly providers: Registry<ComingUpProvider>,
    private readonly prisma: PrismaService,
    private readonly cards: CardsService,
  ) {}

  onModuleInit() {
    this.providers.register(this);
  }

  async comingUp(customerId: string, from: string, to: string): Promise<ComingUpItem[]> {
    const cards = await this.prisma.card.findMany({ where: { customerId, kind: 'CREDIT', status: { not: 'BLOCKED' } } });
    const items: ComingUpItem[] = [];
    for (const c of cards) {
      const info = await this.cards.creditInfo(c.accountId);
      if (!info.latestStatement || info.toPayPaise <= 0) continue;
      const due = dateStr(info.latestStatement.dueDate);
      const date = due < from ? from : due; // past due with toPay > 0: clamp to the window start (TD §5.1)
      if (date > to) continue;
      items.push({ kind: 'CARD_BILL', title: `Signature Credit Card ••${c.panLast4}`, amountPaise: info.toPayPaise, date, autoPay: false, cardId: c.id, loanId: null, depositId: null });
    }
    return items;
  }
}
