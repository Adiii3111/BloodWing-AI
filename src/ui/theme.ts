// Light / dark theme. Light is the default; the choice is remembered per browser.

import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';
const KEY = 'bloodwing.theme';
const listeners = new Set<() => void>();

function initial(): Theme {
  try {
    const s = localStorage.getItem(KEY);
    if (s === 'light' || s === 'dark') return s;
  } catch {
    /* storage unavailable */
  }
  return 'light';
}

let current: Theme = initial();
if (typeof document !== 'undefined') document.documentElement.dataset.theme = current;

export function setTheme(t: Theme) {
  current = t;
  document.documentElement.dataset.theme = t;
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export function useTheme(): Theme {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => current,
  );
}
