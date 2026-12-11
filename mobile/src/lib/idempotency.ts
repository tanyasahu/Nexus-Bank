/**
 * Idempotency keys for money-moving calls (ADR-0014): one key per user
 * attempt, reused when that attempt is retried (e.g. after a network error),
 * so a retry never moves money twice.
 */

const hex = (n: number) => n.toString(16).padStart(2, '0');

function randomBytes(n: number): number[] {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (c?.getRandomValues) return Array.from(c.getRandomValues(new Uint8Array(n)));
  return Array.from({ length: n }, () => Math.floor(Math.random() * 256));
}

/** RFC 4122 v4 UUID. Not a secret: it only de-duplicates retries. */
export function newIdempotencyKey(): string {
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.map(hex).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export interface AttemptKey {
  /** The key for the current attempt; the same on every call until next(). */
  current(): string;
  /** Start a new attempt (the user changed something or tries again on purpose). */
  next(): string;
}

export function attemptKey(generate: () => string = newIdempotencyKey): AttemptKey {
  let key: string | null = null;
  return {
    current: () => (key ??= generate()),
    next: () => (key = generate()),
  };
}
