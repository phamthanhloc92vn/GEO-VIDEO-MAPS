import type { StorageLike } from './credentials.js';

/** Unsaved work of a project, kept in localStorage so a crash or closed tab does not lose it. */

export interface Draft {
  name: string;
  spec: unknown;
  /** `updatedAt` of the server version this draft was made from. */
  baseUpdatedAt: number;
  savedAt: number;
}

const PREFIX = 'geovideo.draft.v1.';

function store(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export const draftKey = (apiBase: string, projectId: string): string =>
  `${PREFIX}${apiBase}|${projectId}`;

export function saveDraft(key: string, draft: Draft, s: StorageLike | null = store()): boolean {
  try {
    s?.setItem(key, JSON.stringify(draft));
    return s !== null;
  } catch {
    return false; // quota exceeded or storage blocked: the editor still works
  }
}

export function loadDraft(key: string, s: StorageLike | null = store()): Draft | null {
  try {
    const raw = s?.getItem(key);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Draft>;
    if (typeof v.name === 'string' && typeof v.savedAt === 'number' && 'spec' in v) {
      return {
        name: v.name,
        spec: v.spec,
        baseUpdatedAt: Number(v.baseUpdatedAt) || 0,
        savedAt: v.savedAt,
      };
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function clearDraft(key: string, s: StorageLike | null = store()): void {
  try {
    s?.removeItem(key);
  } catch {
    /* ignore */
  }
}

/** Removes every draft (logout on a shared machine). Returns how many were removed. */
export function clearAllDrafts(): number {
  let n = 0;
  try {
    const ls = window.localStorage;
    const keys: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k?.startsWith(PREFIX)) keys.push(k);
    }
    for (const k of keys) {
      ls.removeItem(k);
      n++;
    }
  } catch {
    /* ignore */
  }
  return n;
}

export function countDrafts(): number {
  try {
    const ls = window.localStorage;
    let n = 0;
    for (let i = 0; i < ls.length; i++) if (ls.key(i)?.startsWith(PREFIX)) n++;
    return n;
  } catch {
    return 0;
  }
}
