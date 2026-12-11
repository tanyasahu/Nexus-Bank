import React from 'react';

const pad = (n: number) => String(n).padStart(2, '0');

/** Whole seconds left, from the server's relative figure and the moment it was received (device monotonic-ish deltas, never server timestamps). */
export function secondsRemaining(initialSeconds: number, receivedAtMs: number, nowMs: number): number {
  return Math.max(0, initialSeconds - Math.floor((nowMs - receivedAtMs) / 1000));
}

/** "4:32" from whole seconds. */
export const clockText = (s: number) => `${Math.floor(s / 60)}:${pad(s % 60)}`;

/**
 * Counts down from `expiresInSeconds` (taken when this hook first sees it) once a second.
 * Returns null when the server did not send the field, so callers show no countdown.
 */
export function useCountdown(expiresInSeconds: number | null | undefined): { text: string; secondsLeft: number } | null {
  const received = React.useRef<{ from: number | null | undefined; at: number }>({ from: undefined, at: 0 });
  if (received.current.from !== expiresInSeconds) received.current = { from: expiresInSeconds, at: Date.now() };
  const [, tick] = React.useState(0);
  const has = typeof expiresInSeconds === 'number' && expiresInSeconds >= 0;
  React.useEffect(() => {
    if (!has) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [has]);
  if (!has) return null;
  const secondsLeft = secondsRemaining(expiresInSeconds as number, received.current.at, Date.now());
  return { text: clockText(secondsLeft), secondsLeft };
}
