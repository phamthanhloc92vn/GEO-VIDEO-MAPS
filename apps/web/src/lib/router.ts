import { useEffect, useState } from 'react';

/**
 * A tiny hash router: "#/projects", "#/p/<id>". Hash routes need no server rewrite rules and work
 * from any static host. A single "blocker" can veto a navigation (unsaved changes).
 */

export interface Route {
  /** "connect" | "projects" | "new" | "editor" | "notfound" */
  name: string;
  params: Record<string, string>;
  path: string;
}

export function parseHash(hash: string): Route {
  const path = hash.replace(/^#/, '').replace(/[?].*$/, '') || '/';
  const parts = path.split('/').filter(Boolean);
  const dec = (s: string | undefined) => {
    try {
      return decodeURIComponent(s ?? '');
    } catch {
      return s ?? '';
    }
  };
  if (parts.length === 0) return { name: 'projects', params: {}, path: '/' };
  if (parts[0] === 'connect' && parts.length === 1) return { name: 'connect', params: {}, path };
  if (parts[0] === 'projects' && parts.length === 1) return { name: 'projects', params: {}, path };
  if (parts[0] === 'new' && parts.length === 1) return { name: 'new', params: {}, path };
  if (parts[0] === 'p' && parts.length === 2) {
    return { name: 'editor', params: { id: dec(parts[1]) }, path };
  }
  return { name: 'notfound', params: {}, path };
}

type Blocker = (nextPath: string) => boolean;
let blocker: Blocker | null = null;
/** The hash the app currently accepts (a browser-made change to something else is a "pop"). */
let accepted = typeof window === 'undefined' ? '' : window.location.hash;

/** While set, `navigate` asks the blocker first (return false to stay). Returns the unregister function. */
export function setNavigationBlocker(fn: Blocker | null): () => void {
  blocker = fn;
  return () => {
    if (blocker === fn) blocker = null;
  };
}

export function navigate(path: string): boolean {
  if (blocker && !blocker(path)) return false;
  const next = `#${path.startsWith('/') ? path : `/${path}`}`;
  accepted = next;
  if (window.location.hash !== next) window.location.hash = next;
  return true;
}

export const hrefTo = (path: string): string => `#${path.startsWith('/') ? path : `/${path}`}`;

/** Intercepts clicks on `<a href="#/...">` and hash changes (back button) so the blocker is asked once. */
function onHashChange(): void {
  const next = window.location.hash;
  if (next === accepted) return;
  const path = next.replace(/^#/, '') || '/';
  if (blocker && !blocker(path)) {
    window.location.hash = accepted; // cannot cancel a hash change: put the old one back
    return;
  }
  accepted = next;
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));
  useEffect(() => {
    accepted = window.location.hash;
    const onChange = () => {
      onHashChange();
      setRoute(parseHash(window.location.hash));
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}
