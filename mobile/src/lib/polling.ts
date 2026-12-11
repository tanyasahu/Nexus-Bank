import { isFinalPaymentStatus } from './status';

/** Pending UPI payments are re-read every 3 s until final (upi-flow.md §1). */
export const POLL_INTERVAL_MS = 3000;
/** Stop after 3 minutes; the scheduler settles within about a minute (ADR-0044 §5). */
export const POLL_MAX_MS = 3 * 60_000;

export interface PollOptions<T extends { status: string }> {
  fetch: () => Promise<T>;
  onUpdate: (r: T) => void;
  /** 'final': the status is final. 'timeout': gave up while still pending. */
  onDone: (last: T | null, why: 'final' | 'timeout') => void;
  intervalMs?: number;
  maxMs?: number;
}

/** Starts polling; returns a stop function (call it when the screen goes away). */
export function pollPayment<T extends { status: string }>(o: PollOptions<T>): () => void {
  const interval = o.intervalMs ?? POLL_INTERVAL_MS;
  const max = o.maxMs ?? POLL_MAX_MS;
  let stopped = false;
  let elapsed = 0;
  let last: T | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const tick = async () => {
    if (stopped) return;
    elapsed += interval;
    try {
      const r = await o.fetch();
      if (stopped) return;
      last = r;
      o.onUpdate(r);
      if (isFinalPaymentStatus(r.status)) {
        stopped = true;
        o.onDone(r, 'final');
        return;
      }
    } catch {
      // A failed read is retried on the next tick.
      if (stopped) return;
    }
    if (elapsed >= max) {
      stopped = true;
      o.onDone(last, 'timeout');
      return;
    }
    timer = setTimeout(tick, interval);
  };

  timer = setTimeout(tick, interval);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
