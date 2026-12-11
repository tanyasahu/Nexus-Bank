/**
 * Wipes the native cookie store (Android keeps cookies between sessions).
 *
 * Why: an old, expired `nexus_session` cookie left over from an earlier sign-in
 * was sent next to the fresh one. The backend then saw an expired token, could
 * not refresh it, cleared both cookies and answered 403 "No authenticated
 * customer", and the app signed the customer out a few seconds after sign-in.
 * Clearing before every sign-in (and after sign-out) means only the cookies from
 * the new login are ever sent. The app still never reads or stores a token.
 *
 * Never throws and never waits longer than `timeoutMs`, so it cannot block sign-in.
 */
import { NativeModules } from 'react-native';

export function clearCookieJar(timeoutMs = 2000): Promise<void> {
  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    try {
      const networking = (NativeModules as { Networking?: { clearCookies?: (cb: (ok: boolean) => void) => void } }).Networking;
      if (networking?.clearCookies) networking.clearCookies(() => finish());
      else finish();
    } catch {
      finish();
    }
  });
}
