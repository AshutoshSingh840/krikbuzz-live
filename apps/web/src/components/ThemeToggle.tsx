import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

// The pre-paint script in public/theme.js reads this same browser-local value.
const KEY = 'kb:theme';
type Theme = 'system' | 'light' | 'dark';
const asTheme = (value: unknown): Theme => value === 'light' || value === 'dark' ? value : 'system';

const SYSTEM_DARK = '(prefers-color-scheme: dark)';
const systemIsDark = () => matchMedia(SYSTEM_DARK).matches;
function subscribeToSystem(notify: () => void) {
  const media = matchMedia(SYSTEM_DARK);
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
}

export function ThemeToggle() {
  const [theme, setTheme] = useState(() => asTheme(document.documentElement.dataset.theme));

  const prefersDark = useSyncExternalStore(subscribeToSystem, systemIsDark);
  const dark = theme === 'system' ? prefersDark : theme === 'dark';
  const active = useRef<{ transition: ViewTransition; next: 'light' | 'dark' } | null>(null);

  const apply = useCallback((next: Theme) => {
    const { dataset } = document.documentElement;
    if (next === 'system') delete dataset.theme;
    else dataset.theme = next;
    setTheme(next);
  }, []);

  const clearInk = useCallback(() => {
    const root = document.documentElement;
    root.classList.remove('vt-ink');
    for (const prop of ['--ink-x', '--ink-y', '--ink-diameter']) root.style.removeProperty(prop);
  }, []);

  const skipInk = useCallback(() => {
    const previous = active.current;
    if (!previous) return;
    active.current = null;
    previous.transition.skipTransition();
    clearInk();
  }, [clearInk]);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== KEY && event.key !== null) return;
      try {
        if (event.storageArea !== localStorage) return;
        skipInk();
        apply(asTheme(localStorage.getItem(KEY)));
      } catch { /* Keep the in-page choice if storage is unavailable. */ }
    };
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('storage', sync);
      skipInk();
    };
  }, [apply, skipInk]);

  function toggle(control: HTMLButtonElement) {
    const root = document.documentElement;
    // Count another tap against the last choice, even if its snapshot is still pending.
    const current = active.current?.next ?? asTheme(root.dataset.theme);
    const currentDark = current === 'system' ? systemIsDark() : current === 'dark';
    const next = currentDark ? 'light' : 'dark';
    const wasAnimating = active.current !== null;
    skipInk();
    const commit = () => {
      apply(next);
      try {
        localStorage.setItem(KEY, next);
      } catch { /* The choice still works for this page. */ }
    };
    // A second choice wins immediately. Only a local change of palette needs a snapshot.
    if (wasAnimating || typeof document.startViewTransition !== 'function'
      || matchMedia('(prefers-reduced-motion: reduce)').matches
      || !CSS.supports('selector(::view-transition-new(root))') || !CSS.supports('mask-size', '1px 1px')) {
      commit();
      return;
    }

    const bounds = control.getBoundingClientRect();
    const x = bounds.left + bounds.width / 2;
    const y = bounds.top + bounds.height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    root.style.setProperty('--ink-x', `${x}px`);
    root.style.setProperty('--ink-y', `${y}px`);
    // The ragged circle occupies only the centre of the mask. Leave room to cover every corner.
    root.style.setProperty('--ink-diameter', `${radius * 4}px`);
    root.classList.add('vt-ink');
    try {
      const transition = document.startViewTransition(() => {
        if (active.current?.transition === transition) flushSync(commit);
      });
      active.current = { transition, next };
      void transition.ready.catch(() => { /* Hidden tabs and interrupted reveals can skip the snapshots. */ });
      const finish = () => {
        if (active.current?.transition !== transition) return;
        active.current = null;
        clearInk();
      };
      void transition.finished.then(finish, finish);
    } catch {
      clearInk();
      commit();
    }
  }

  return (
    <button type="button" className="theme-toggle" aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      onClick={event => toggle(event.currentTarget)}>
      <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {dark ? <>
          <circle cx="10" cy="10" r="3.6" />
          <path d="M10 1.5v2.2M10 16.3v2.2M1.5 10h2.2M16.3 10h2.2M4 4l1.6 1.6M14.4 14.4 16 16M16 4l-1.6 1.6M5.6 14.4 4 16" />
        </> : <path d="M17 11.5A7.5 7.5 0 0 1 8.5 3a7.5 7.5 0 1 0 8.5 8.5Z" />}
      </svg>
    </button>
  );
}
