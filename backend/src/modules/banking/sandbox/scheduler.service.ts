import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Registry, SCHEDULED_JOBS, ScheduledJob } from '../common/registries';
import { InterestService } from '../interest/interest.service';
import { PaymentsService } from '../payments/payments.service';
import { SchedulesService } from '../schedules/schedules.service';

/**
 * In-process sandbox job loop (ADR-0015 §4). A production deployment needs a
 * durable queue (pre-production checklist).
 *
 * Order (cards-loans-deposits technical-design §6): settle processing
 * payments → BEFORE_TRANSFERS jobs (Module 03 EMI and RD collection) →
 * scheduled transfers → savings interest → AFTER_INTEREST jobs (statements,
 * overdue, deposit accrual, maturity). Collection runs before scheduled
 * transfers so a same-day transfer can't take money an EMI or RD needed.
 * Module 03 jobs register through the SCHEDULED_JOBS registry.
 *
 * Each job runs in its own try/catch, so one failing job never stops the
 * later ones. A runOnce() call while a run is in progress queues exactly one
 * more run (all such callers join it) instead of being dropped, so e.g.
 * /sandbox/clock/advance always sees a run at the advanced time (TD §9.2
 * item 10).
 */
@Injectable()
export class SchedulerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SchedulerService.name);
  private timer?: NodeJS.Timeout;
  private current: Promise<void> | null = null;
  private queued: Promise<void> | null = null;

  constructor(
    private readonly payments: PaymentsService,
    private readonly schedules: SchedulesService,
    private readonly interest: InterestService,
    @Inject(SCHEDULED_JOBS) private readonly jobs: Registry<ScheduledJob>,
  ) {}

  onApplicationBootstrap() {
    if (process.env.DISABLE_SCHEDULER === 'true') return;
    this.timer = setInterval(() => void this.runOnce(), 30_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  runOnce(): Promise<void> {
    if (this.queued) return this.queued;
    if (this.current) {
      const startNext = () => {
        this.queued = null;
        return this.start();
      };
      this.queued = this.current.then(startNext, startNext);
      return this.queued;
    }
    return this.start();
  }

  private start(): Promise<void> {
    const run: Promise<void> = this.runAll().finally(() => {
      if (this.current === run) this.current = null;
    });
    this.current = run;
    return run;
  }

  private async runAll() {
    const registered = this.jobs.list();
    const steps: Array<{ name: string; run: () => Promise<unknown> }> = [
      { name: 'payments.settleProcessing', run: () => this.payments.settleProcessing() },
      ...registered.filter((j) => j.slot === 'BEFORE_TRANSFERS'),
      { name: 'schedules.runDue', run: () => this.schedules.runDue() },
      { name: 'interest.run', run: () => this.interest.run() },
      ...registered.filter((j) => j.slot === 'AFTER_INTEREST'),
    ];
    for (const step of steps) {
      try {
        await step.run();
      } catch (e) {
        this.logger.error(`Sandbox job ${step.name} failed`, e as Error);
      }
    }
  }
}
