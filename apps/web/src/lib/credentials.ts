/**
 * Where the API address and key live in the browser.
 *  - default: `sessionStorage` (gone when the tab closes);
 *  - opt-in "remember on this machine": `localStorage`.
 * The key is never logged, never put in a URL, and `clearCredentials` removes it from both.
 */

export interface Credentials {
  baseUrl: string;
  apiKey: string;
  /** True when the key is kept in localStorage. */
  remember: boolean;
}

export const STORAGE_KEY = 'geovideo.connection.v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface Stores {
  session: StorageLike | null;
  local: StorageLike | null;
}

function browserStores(): Stores {
  const pick = (name: 'sessionStorage' | 'localStorage'): StorageLike | null => {
    try {
      return window[name];
    } catch {
      return null; // blocked by the browser (private mode, policy)
    }
  };
  return { session: pick('sessionStorage'), local: pick('localStorage') };
}

/** "https://x.workers.dev/" -> "https://x.workers.dev"; null when it is not an http(s) URL. */
export function normalizeBaseUrl(input: string): string | null {
  const t = input.trim();
  if (t === '') return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null; // never accept credentials inside the URL
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

function parse(raw: string | null): Omit<Credentials, 'remember'> | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Credentials>;
    if (typeof v.baseUrl === 'string' && typeof v.apiKey === 'string' && v.apiKey !== '') {
      return { baseUrl: v.baseUrl, apiKey: v.apiKey };
    }
  } catch {
    /* corrupted entry: treated as absent */
  }
  return null;
}

export function loadCredentials(stores: Stores = browserStores()): Credentials | null {
  const fromSession = parse(safe(() => stores.session?.getItem(STORAGE_KEY) ?? null));
  if (fromSession) return { ...fromSession, remember: false };
  const fromLocal = parse(safe(() => stores.local?.getItem(STORAGE_KEY) ?? null));
  if (fromLocal) return { ...fromLocal, remember: true };
  return null;
}

export function saveCredentials(creds: Credentials, stores: Stores = browserStores()): void {
  const value = JSON.stringify({ baseUrl: creds.baseUrl, apiKey: creds.apiKey });
  // exactly one place holds the key
  safe(() => (creds.remember ? stores.session : stores.local)?.removeItem(STORAGE_KEY));
  safe(() => (creds.remember ? stores.local : stores.session)?.setItem(STORAGE_KEY, value));
}

/** Logout: the key is removed from session AND local storage. */
export function clearCredentials(stores: Stores = browserStores()): void {
  safe(() => stores.session?.removeItem(STORAGE_KEY));
  safe(() => stores.local?.removeItem(STORAGE_KEY));
}

function safe<T>(fn: () => T): T {
  try {
    return fn();
  } catch {
    return undefined as T;
  }
}

/** The API address used before the user types one (build time `VITE_API_BASE`). */
export function defaultApiBase(): string {
  const fromEnv = (import.meta.env?.['VITE_API_BASE'] as string | undefined)?.trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  return import.meta.env?.DEV ? 'http://127.0.0.1:8787' : '';
}
