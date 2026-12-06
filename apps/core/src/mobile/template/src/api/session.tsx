import { useQueryClient } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { api, setTokens, type Session } from './client';

/** The signed-in client: kept in the device's keychain / keystore, renewed by itself. */
const KEY = 'lintelia.session';
const storage = {
  read: async () => (Platform.OS === 'web' ? globalThis.localStorage?.getItem(KEY) ?? null : SecureStore.getItemAsync(KEY)),
  write: async (value: string | null) => {
    if (Platform.OS === 'web') { if (value) globalThis.localStorage?.setItem(KEY, value); else globalThis.localStorage?.removeItem(KEY); return; }
    if (value) await SecureStore.setItemAsync(KEY, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
    else await SecureStore.deleteItemAsync(KEY);
  },
};

let beforeSignOut: () => Promise<void> = async () => undefined;
/** What has to be said while the session still is (this phone is not told about this person any more). */
export const onSignOut = (run: () => Promise<void>) => { beforeSignOut = run; };

interface SessionValue { ready: boolean; session: Session | null; signIn(session: Session): void; signOut(): void }
const Context = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const current = useRef<Session | null>(null);

  const put = useCallback((next: Session | null) => {
    current.current = next;
    setSession(next);
    // Only what is needed to renew the session is kept on the device.
    void storage.write(next ? JSON.stringify({ token: next.token, expiresAt: next.expiresAt, refreshToken: next.refreshToken, user: { userId: next.user.userId, email: next.user.email, name: next.user.name, kind: next.user.kind } }) : null).catch(() => undefined);
    if (!next) queryClient.clear();
  }, [queryClient]);

  useEffect(() => {
    setTokens({ get: () => current.current, set: put });
    storage.read().then((raw) => {
      if (raw) { const saved = JSON.parse(raw) as Session; current.current = saved; setSession(saved); }
    }).catch(() => undefined).finally(() => setReady(true));
  }, [put]);

  const value = useMemo<SessionValue>(() => ({
    ready, session, signIn: (next) => { queryClient.clear(); put(next); },
    signOut: () => { void beforeSignOut().catch(() => undefined).then(() => api.post('/auth/logout')).catch(() => undefined).finally(() => put(null)); },
  }), [ready, session, put, queryClient]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useSession() {
  const value = useContext(Context);
  if (!value) throw new Error('SessionProvider is missing');
  return value;
}
