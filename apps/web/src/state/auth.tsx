import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { ApiClient } from '../lib/api.js';
import type { Health } from '../lib/api.js';
import { clearCredentials, loadCredentials, saveCredentials } from '../lib/credentials.js';
import type { Credentials } from '../lib/credentials.js';
import { clearAllDrafts } from '../lib/drafts.js';

interface AuthState {
  creds: Omit<Credentials, 'apiKey'> | null;
  /** Null until connected. */
  api: ApiClient | null;
  health: Health | null;
  connect(creds: Credentials): void;
  logout(): void;
}

const AuthContext = createContext<AuthState | null>(null);

export function useAuth(): AuthState {
  const v = useContext(AuthContext);
  if (!v) throw new Error('AuthProvider is missing');
  return v;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  // the key lives only inside the ApiClient closure and in storage, never in React state/props
  const [client, setClient] = useState<{
    api: ApiClient;
    remember: boolean;
    baseUrl: string;
  } | null>(() => {
    const c = loadCredentials();
    return c
      ? {
          api: new ApiClient({ baseUrl: c.baseUrl, apiKey: c.apiKey }),
          remember: c.remember,
          baseUrl: c.baseUrl,
        }
      : null;
  });
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    setHealth(null);
    if (!client) return;
    const ac = new AbortController();
    client.api
      .health({ signal: ac.signal })
      .then(setHealth)
      .catch(() => undefined);
    return () => ac.abort();
  }, [client]);

  const connect = useCallback((creds: Credentials) => {
    saveCredentials(creds);
    setClient({
      api: new ApiClient({ baseUrl: creds.baseUrl, apiKey: creds.apiKey }),
      remember: creds.remember,
      baseUrl: creds.baseUrl,
    });
  }, []);

  const logout = useCallback(() => {
    clearCredentials();
    clearAllDrafts();
    setClient(null);
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      creds: client ? { baseUrl: client.baseUrl, remember: client.remember } : null,
      api: client?.api ?? null,
      health,
      connect,
      logout,
    }),
    [client, health, connect, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
