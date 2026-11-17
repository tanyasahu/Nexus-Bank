/**
 * Extension points BankingModule exports so Module 03 can plug in without a
 * circular dependency (cards-loans-deposits technical-design §9.2 "Wiring";
 * ADR-0025 §4). Module 03 imports BankingModule; BankingModule never imports
 * Module 03 and there is no forwardRef. NestJS has no native multi-providers,
 * so each token is a small registry that BankingModule provides; Module 03's
 * classes call `registry.register(this)` in `onModuleInit`, and Module 02's
 * SchedulerService / OverviewService read the registry at run time.
 *
 *   @Inject(SCHEDULED_JOBS) jobs: Registry<ScheduledJob>
 *   @Inject(COMING_UP_PROVIDERS) providers: Registry<ComingUpProvider>
 */
export class Registry<T> {
  private readonly items: T[] = [];

  register(item: T) {
    this.items.push(item);
  }

  /** Registration order. */
  list(): readonly T[] {
    return [...this.items];
  }
}

export const SCHEDULED_JOBS = 'SCHEDULED_JOBS';
export const COMING_UP_PROVIDERS = 'COMING_UP_PROVIDERS';

/**
 * Where a registered job runs in SchedulerService.runOnce (TD §6):
 * settle → BEFORE_TRANSFERS jobs → scheduled transfers → savings interest →
 * AFTER_INTEREST jobs. Within a slot, jobs run in registration order.
 */
export type JobSlot = 'BEFORE_TRANSFERS' | 'AFTER_INTEREST';

export interface ScheduledJob {
  name: string;
  slot: JobSlot;
  /** Must be safe to re-run on the same date, and should catch per-entity failures itself. */
  run(): Promise<unknown>;
}

/** TD §5.1. `autoPay`: true when taken automatically; false when the customer must pay (card bill). */
export interface ComingUpItem {
  kind: 'SCHEDULED' | 'EMI' | 'CARD_BILL' | 'RD_INSTALMENT';
  title: string;
  amountPaise: number;
  /** Module 03 items: IST business date "YYYY-MM-DD". SCHEDULED items: the run's ISO timestamp (Module 02, unchanged). */
  date: string;
  autoPay: boolean;
  /** Deep-link target (TD §5.1 revision b); all null for SCHEDULED. */
  cardId: string | null;
  loanId: string | null;
  depositId: string | null;
}

export interface ComingUpProvider {
  /** Items dated within [from, to] — IST business dates "YYYY-MM-DD", inclusive. */
  comingUp(customerId: string, from: string, to: string): Promise<ComingUpItem[]>;
}
