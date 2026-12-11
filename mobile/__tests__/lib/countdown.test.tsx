import { act, renderHook } from '@testing-library/react-native';
import { clockText, secondsRemaining, useCountdown } from '../../src/lib/countdown';

describe('countdown from expiresInSeconds', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('secondsRemaining uses only receipt-relative deltas', () => {
    expect(secondsRemaining(300, 1000, 1000)).toBe(300);
    expect(secondsRemaining(300, 1000, 61_500)).toBe(240);
    expect(secondsRemaining(5, 0, 60_000)).toBe(0);
    expect(clockText(272)).toBe('4:32');
  });

  it('ticks down locally regardless of any server timestamp', () => {
    const { result } = renderHook(() => useCountdown(300));
    expect(result.current).toEqual({ text: '5:00', secondsLeft: 300 });
    act(() => void jest.advanceTimersByTime(65_000));
    expect(result.current).toEqual({ text: '3:55', secondsLeft: 235 });
    act(() => void jest.advanceTimersByTime(400_000));
    expect(result.current?.secondsLeft).toBe(0);
  });

  it('returns null when the field is missing', () => {
    expect(renderHook(() => useCountdown(undefined)).result.current).toBeNull();
    expect(renderHook(() => useCountdown(null)).result.current).toBeNull();
  });
});
