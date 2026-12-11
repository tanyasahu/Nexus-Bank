import { NativeModules } from 'react-native';
import { clearCookieJar } from '../../src/api/cookies';

describe('clearCookieJar', () => {
  const original = (NativeModules as any).Networking;
  afterEach(() => {
    (NativeModules as any).Networking = original;
    jest.useRealTimers();
  });

  it('asks the native networking module to clear the cookie store, then resolves', async () => {
    const clearCookies = jest.fn((cb: (ok: boolean) => void) => cb(true));
    (NativeModules as any).Networking = { clearCookies };
    await expect(clearCookieJar()).resolves.toBeUndefined();
    expect(clearCookies).toHaveBeenCalledTimes(1);
  });

  it('resolves when the native module is not available', async () => {
    (NativeModules as any).Networking = undefined;
    await expect(clearCookieJar()).resolves.toBeUndefined();
  });

  it('resolves when the native call throws', async () => {
    (NativeModules as any).Networking = {
      clearCookies: () => {
        throw new Error('boom');
      },
    };
    await expect(clearCookieJar()).resolves.toBeUndefined();
  });

  it('gives up after the timeout if the native call never answers', async () => {
    jest.useFakeTimers();
    (NativeModules as any).Networking = { clearCookies: jest.fn() };
    const p = clearCookieJar(2000);
    jest.advanceTimersByTime(2000);
    await expect(p).resolves.toBeUndefined();
  });
});
