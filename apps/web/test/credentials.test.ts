import { describe, expect, it } from 'vitest';
import {
  STORAGE_KEY,
  clearCredentials,
  loadCredentials,
  normalizeBaseUrl,
  saveCredentials,
} from '../src/lib/credentials.js';
import { clearAllDrafts, countDrafts, draftKey, loadDraft, saveDraft } from '../src/lib/drafts.js';

const KEY = 'abcd-secret-key-0123456789';
const creds = (remember: boolean) => ({ baseUrl: 'https://api.test', apiKey: KEY, remember });

describe('key storage', () => {
  it('keeps the key in sessionStorage by default, not in localStorage', () => {
    saveCredentials(creds(false));
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toContain(KEY);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(loadCredentials()).toEqual(creds(false));
  });

  it('"remember" moves it to localStorage only', () => {
    saveCredentials(creds(false));
    saveCredentials(creds(true));
    expect(window.localStorage.getItem(STORAGE_KEY)).toContain(KEY);
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(loadCredentials()).toEqual(creds(true));
    // and back: unchecking removes it from the machine
    saveCredentials(creds(false));
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('logout wipes both stores', () => {
    saveCredentials(creds(true));
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ baseUrl: 'x', apiKey: KEY }));
    clearCredentials();
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(loadCredentials()).toBeNull();
    for (const store of [window.localStorage, window.sessionStorage]) {
      for (let i = 0; i < store.length; i++)
        expect(store.getItem(store.key(i) ?? '')).not.toContain(KEY);
    }
  });

  it('survives blocked or corrupted storage', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(() => saveCredentials(creds(false), { session: broken, local: broken })).not.toThrow();
    expect(loadCredentials({ session: broken, local: broken })).toBeNull();
    expect(() => clearCredentials({ session: broken, local: broken })).not.toThrow();
    window.sessionStorage.setItem(STORAGE_KEY, '{not json');
    expect(loadCredentials()).toBeNull();
  });

  it('never logs the key while saving or loading', () => {
    const seen: unknown[][] = [];
    const orig = { log: console.log, warn: console.warn, error: console.error, info: console.info };
    for (const k of Object.keys(orig) as (keyof typeof orig)[])
      console[k] = (...a: unknown[]) => void seen.push(a);
    try {
      saveCredentials(creds(true));
      loadCredentials();
      clearCredentials();
    } finally {
      Object.assign(console, orig);
    }
    expect(JSON.stringify(seen)).not.toContain(KEY);
  });
});

describe('normalizeBaseUrl', () => {
  it('trims, adds https and removes trailing slashes', () => {
    expect(normalizeBaseUrl(' api.test/ ')).toBe('https://api.test');
    expect(normalizeBaseUrl('http://127.0.0.1:8787/')).toBe('http://127.0.0.1:8787');
    expect(normalizeBaseUrl('https://x.workers.dev/v1/')).toBe('https://x.workers.dev/v1');
  });
  it('refuses empty values, other schemes and credentials inside the url', () => {
    expect(normalizeBaseUrl('')).toBeNull();
    expect(normalizeBaseUrl('ftp://x.test')).toBeNull();
    expect(normalizeBaseUrl('https://user:pass@x.test')).toBeNull();
  });
});

describe('drafts', () => {
  it('saves, loads and counts drafts per project; logout can remove all', () => {
    const a = draftKey('https://api.test', 'p1');
    expect(saveDraft(a, { name: 'A', spec: { x: 1 }, baseUpdatedAt: 5, savedAt: 9 })).toBe(true);
    saveDraft(draftKey('https://api.test', 'p2'), {
      name: 'B',
      spec: {},
      baseUpdatedAt: 1,
      savedAt: 2,
    });
    expect(loadDraft(a)).toMatchObject({ name: 'A', baseUpdatedAt: 5 });
    expect(loadDraft(draftKey('https://other.test', 'p1'))).toBeNull();
    expect(countDrafts()).toBe(2);
    expect(clearAllDrafts()).toBe(2);
    expect(loadDraft(a)).toBeNull();
  });

  it('a full or blocked store does not break the editor', () => {
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('quota', 'QuotaExceededError');
      },
      removeItem: () => {},
    };
    expect(saveDraft('k', { name: 'A', spec: {}, baseUpdatedAt: 0, savedAt: 0 }, full)).toBe(false);
  });
});
