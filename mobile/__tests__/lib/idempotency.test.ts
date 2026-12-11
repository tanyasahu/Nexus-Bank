import { attemptKey, newIdempotencyKey } from '../../src/lib/idempotency';

describe('newIdempotencyKey', () => {
  it('returns a v4 UUID, different each call', () => {
    const a = newIdempotencyKey();
    const b = newIdempotencyKey();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });
});

describe('attemptKey', () => {
  it('keeps the same key for retries of one attempt', () => {
    const k = attemptKey();
    const first = k.current();
    expect(k.current()).toBe(first);
    expect(k.current()).toBe(first);
  });

  it('issues a new key only when a new attempt starts', () => {
    const k = attemptKey();
    const first = k.current();
    const second = k.next();
    expect(second).not.toBe(first);
    expect(k.current()).toBe(second);
  });

  it('accepts a generator (deterministic in tests)', () => {
    let n = 0;
    const k = attemptKey(() => `key-${++n}`);
    expect(k.current()).toBe('key-1');
    expect(k.current()).toBe('key-1');
    expect(k.next()).toBe('key-2');
  });
});
