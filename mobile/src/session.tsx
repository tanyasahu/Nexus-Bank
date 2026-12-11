/**
 * Session state for navigation. Nothing here is persisted: the backend's
 * httpOnly session cookie (Android cookie store) is the only credential, and
 * the backend's 401/403 decide what the customer may do (ADR-0003, ADR-0042 §4).
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from './api/client';
import { clearCookieJar } from './api/cookies';
import { api } from './api/upi';

export type SessionState = 'signedOut' | 'signedIn' | 'notActivated';

interface SessionValue {
  state: SessionState;
  /** Signs in, then asks the backend whether banking is allowed (403 → not activated). */
  signIn: (customerIdOrMobile: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Routes 401/403 to the right place. Returns true when handled. */
  handleAuthError: (e: unknown) => boolean;
}

const Ctx = createContext<SessionValue | null>(null);

export function SessionProvider({ children, initial = 'signedOut' }: { children: React.ReactNode; initial?: SessionState }) {
  const [state, setState] = useState<SessionState>(initial);

  const handleAuthError = useCallback((e: unknown) => {
    if (!(e instanceof ApiError)) return false;
    if (e.notActivated) {
      setState('notActivated');
      return true;
    }
    if (e.signedOut) {
      setState('signedOut');
      return true;
    }
    return false;
  }, []);

  const signIn = useCallback(
    async (id: string, password: string) => {
      // Only the new login's cookies may be sent (see api/cookies.ts).
      await clearCookieJar();
      await api.login(id, password);
      try {
        await api.overview();
        setState('signedIn');
      } catch (e) {
        if (!handleAuthError(e)) throw e;
      }
    },
    [handleAuthError],
  );

  const signOut = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // Signed out locally either way; the cookie is cleared by the backend when reachable.
    }
    await clearCookieJar();
    setState('signedOut');
  }, []);

  const value = useMemo(() => ({ state, signIn, signOut, handleAuthError }), [state, signIn, signOut, handleAuthError]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}

/**
 * Loads data and reloads on demand. 401/403 are handed to the session; other
 * errors are returned for the screen to show.
 */
export function useLoad<T>(load: () => Promise<T>, deps: React.DependencyList = []) {
  const { handleAuthError } = useSession();
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const d = await load();
      if (!alive.current) return;
      setData(d);
      setError(null);
    } catch (e) {
      if (!alive.current) return;
      if (!handleAuthError(e)) setError(e instanceof ApiError ? e : new ApiError(0, undefined, String(e)));
    } finally {
      if (alive.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    reload();
  }, [reload]);

  return { data, error, loading, reload, setData };
}
