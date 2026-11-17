import { Registry, ScheduledJob } from '../common/registries';
import { SchedulerService } from './scheduler.service';

/**
 * cards-loans-deposits technical-design §6 and §9.2 item 10: job order with
 * the SCHEDULED_JOBS registry, per-job error isolation, and the queued re-run.
 */
function harness() {
  const calls: string[] = [];
  const job = (name: string, fn?: () => Promise<void>) => jest.fn(async () => {
    calls.push(name);
    if (fn) await fn();
  });
  const payments = { settleProcessing: job('settle') };
  const schedules = { runDue: job('schedules') };
  const interest = { run: job('interest') };
  const jobs = new Registry<ScheduledJob>();
  const svc = new SchedulerService(payments as never, schedules as never, interest as never, jobs);
  return { svc, jobs, calls, payments, schedules, interest };
}

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
};

describe('SchedulerService.runOnce — job order (TD §6)', () => {
  it('settle → BEFORE_TRANSFERS jobs (registration order) → schedules → interest → AFTER_INTEREST jobs', async () => {
    const { svc, jobs, calls } = harness();
    const reg = (name: string, slot: ScheduledJob['slot']) =>
      jobs.register({ name, slot, run: async () => void calls.push(name) });
    reg('cards.generateStatements', 'AFTER_INTEREST');
    reg('loans.collectDue', 'BEFORE_TRANSFERS');
    reg('cards.flagOverdue', 'AFTER_INTEREST');
    reg('deposits.collectRdInstalments', 'BEFORE_TRANSFERS');
    reg('deposits.accrue', 'AFTER_INTEREST');
    reg('deposits.matureDue', 'AFTER_INTEREST');

    await svc.runOnce();

    expect(calls).toEqual([
      'settle',
      'loans.collectDue',
      'deposits.collectRdInstalments',
      'schedules',
      'interest',
      'cards.generateStatements',
      'cards.flagOverdue',
      'deposits.accrue',
      'deposits.matureDue',
    ]);
  });
});

describe('SchedulerService.runOnce — error isolation', () => {
  it('a throwing job never stops the later jobs', async () => {
    const { svc, jobs, calls, payments, interest } = harness();
    payments.settleProcessing.mockImplementationOnce(async () => {
      calls.push('settle');
      throw new Error('settle failed');
    });
    jobs.register({ name: 'loans.collectDue', slot: 'BEFORE_TRANSFERS', run: async () => { calls.push('loans'); throw new Error('boom'); } });
    jobs.register({ name: 'deposits.collectRdInstalments', slot: 'BEFORE_TRANSFERS', run: async () => void calls.push('rd') });
    interest.run.mockImplementationOnce(async () => {
      calls.push('interest');
      throw new Error('interest failed');
    });
    jobs.register({ name: 'cards.generateStatements', slot: 'AFTER_INTEREST', run: async () => void calls.push('statements') });

    await expect(svc.runOnce()).resolves.toBeUndefined();
    expect(calls).toEqual(['settle', 'loans', 'rd', 'schedules', 'interest', 'statements']);
  });
});

describe('SchedulerService.runOnce — called while a run is in progress', () => {
  it('queues exactly one more run; every caller during the run joins it; it resolves when that run completes', async () => {
    const { svc, jobs } = harness();
    const gate = deferred();
    const seen: number[] = [];
    let clock = 1;
    let runs = 0;
    jobs.register({
      name: 'probe',
      slot: 'BEFORE_TRANSFERS',
      run: async () => {
        runs++;
        seen.push(clock); // reads the clock at run time
        if (runs === 1) await gate.promise;
      },
    });

    const first = svc.runOnce();
    await Promise.resolve();
    clock = 2; // e.g. /sandbox/clock/advance during the run
    const second = svc.runOnce();
    const third = svc.runOnce();
    expect(second).toBe(third); // joined the same queued run
    expect(second).not.toBe(first);

    let secondDone = false;
    void second.then(() => (secondDone = true));
    gate.resolve();
    await first;
    await second;
    expect(secondDone).toBe(true);
    expect(runs).toBe(2); // exactly one re-run, not one per caller
    expect(seen).toEqual([1, 2]); // the queued run saw the advanced clock

    await svc.runOnce(); // idle again → a fresh run starts immediately
    expect(runs).toBe(3);
  });
});
