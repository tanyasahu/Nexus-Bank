import { pollPayment, POLL_INTERVAL_MS } from '../../src/lib/polling';

type R = { status: string };

describe('pollPayment', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const flush = async (ms: number) => {
    await jest.advanceTimersByTimeAsync(ms);
  };

  it('polls every 3 seconds and stops on a final status', async () => {
    const statuses = ['PROCESSING', 'PROCESSING', 'REVERSED', 'SUCCESS'];
    const fetch = jest.fn(async (): Promise<R> => ({ status: statuses.shift()! }));
    const onUpdate = jest.fn();
    const onDone = jest.fn();
    pollPayment({ fetch, onUpdate, onDone });

    expect(POLL_INTERVAL_MS).toBe(3000);
    expect(fetch).not.toHaveBeenCalled();
    await flush(3000);
    expect(fetch).toHaveBeenCalledTimes(1);
    await flush(3000);
    expect(fetch).toHaveBeenCalledTimes(2);
    await flush(3000);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(onDone).toHaveBeenCalledWith({ status: 'REVERSED' }, 'final');
    await flush(30000);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(onUpdate).toHaveBeenCalledTimes(3);
  });

  it('stops when cancelled (screen left)', async () => {
    const fetch = jest.fn(async (): Promise<R> => ({ status: 'PROCESSING' }));
    const stop = pollPayment({ fetch, onUpdate: jest.fn(), onDone: jest.fn() });
    await flush(3000);
    stop();
    await flush(30000);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('gives up after the time limit', async () => {
    const fetch = jest.fn(async (): Promise<R> => ({ status: 'PROCESSING' }));
    const onDone = jest.fn();
    pollPayment({ fetch, onUpdate: jest.fn(), onDone, maxMs: 9000 });
    await flush(60000);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(onDone).toHaveBeenCalledWith({ status: 'PROCESSING' }, 'timeout');
  });

  it('keeps polling through a failed request', async () => {
    const fetch = jest
      .fn<Promise<R>, []>()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ status: 'SUCCESS' });
    const onDone = jest.fn();
    pollPayment({ fetch, onUpdate: jest.fn(), onDone });
    await flush(6000);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(onDone).toHaveBeenCalledWith({ status: 'SUCCESS' }, 'final');
  });
});
