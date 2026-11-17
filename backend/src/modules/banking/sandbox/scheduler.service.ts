import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { InterestService } from '../interest/interest.service';
import { PaymentsService } from '../payments/payments.service';
import { SchedulesService } from '../schedules/schedules.service';

/**
 * In-process sandbox job loop (ADR-0015 §4). A production deployment needs a
 * durable queue (pre-production checklist). Runs are serialized — a tick is
 * skipped if the previous one is still going.
 */
@Injectable()
export class SchedulerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SchedulerService.name);
  private timer?: NodeJS.Timeout;
  private running: Promise<void> | null = null;

  constructor(
    private readonly payments: PaymentsService,
    private readonly schedules: SchedulesService,
    private readonly interest: InterestService,
  ) {}

  onApplicationBootstrap() {
    if (process.env.DISABLE_SCHEDULER === 'true') return;
    this.timer = setInterval(() => void this.runOnce(), 30_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  runOnce(): Promise<void> {
    if (this.running) return this.running;
    this.running = (async () => {
      try {
        await this.payments.settleProcessing();
        await this.schedules.runDue();
        await this.interest.run();
      } catch (e) {
        this.logger.error('Sandbox job run failed', e as Error);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }
}
