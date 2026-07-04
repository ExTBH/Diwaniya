/**
 * Theme store — light/dark, persisted to localStorage and applied as
 * `data-theme` on <html>. Default is light (نهاري دافئ) — the OS preference is
 * intentionally NOT followed; only an explicit user choice (the Profile toggle,
 * persisted) overrides it. So a fresh visitor always lands in light.
 *
 * Built in its own Solid `createRoot` so the signal outlives any component tree
 * (the toggle lives in Profile, but the value is read app-wide). Side-effect-free
 * at module scope: nothing touches the DOM until `initTheme()` runs once at boot.
 */
import { createRoot, createSignal } from 'solid-js';

export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'dwn-theme';

function readStored(): Theme | null {
  if (typeof localStorage === 'undefined') return null;
  const v = localStorage.getItem(STORAGE_KEY);
  return v === 'light' || v === 'dark' ? v : null;
}

/** Resolve the theme on first load: the stored choice if any, else light. */
function resolveInitial(): Theme {
  return readStored() ?? 'light';
}

function apply(theme: Theme): void {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', theme);
  }
}

const store = createRoot(() => {
  const [theme, setThemeSignal] = createSignal<Theme>(resolveInitial());

  function setTheme(next: Theme): void {
    setThemeSignal(next);
    apply(next);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, next);
    }
  }

  function toggleTheme(): void {
    setTheme(theme() === 'dark' ? 'light' : 'dark');
  }

  return { theme, setTheme, toggleTheme };
});

/**
 * Apply the resolved theme to the document once at startup. Call from the client
 * entry before/at render. Idempotent.
 */
export function initTheme(): void {
  apply(store.theme());
}

/** Reactive theme accessors. `theme()` is a Solid accessor. */
export function useTheme(): {
  theme: () => Theme;
  toggleTheme: () => void;
  setTheme: (t: Theme) => void;
} {
  return { theme: store.theme, toggleTheme: store.toggleTheme, setTheme: store.setTheme };
}
