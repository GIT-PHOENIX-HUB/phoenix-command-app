import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { problemFrom } from '../api/errors.ts';
import type { Problem } from '../api/errors.ts';

function watchConnection(changed: () => void): () => void {
  window.addEventListener('online', changed);
  window.addEventListener('offline', changed);
  return () => {
    window.removeEventListener('online', changed);
    window.removeEventListener('offline', changed);
  };
}

export const useOnline = () => useSyncExternalStore(watchConnection, () => navigator.onLine !== false);

export function useNow(everyMs: number): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = setInterval(tick, everyMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [everyMs]);
  return now;
}

export type Display = 'auto' | 'sun' | 'dark';
const DISPLAY_KEY = 'phoenix-display';

export function useDisplay(): [Display, (display: Display) => void] {
  const [display, setDisplay] = useState<Display>(() => {
    const saved = localStorage.getItem(DISPLAY_KEY);
    return saved === 'sun' || saved === 'dark' ? saved : 'auto';
  });
  useEffect(() => {
    localStorage.setItem(DISPLAY_KEY, display);
    document.documentElement.dataset.display = display;
  }, [display]);
  return [display, setDisplay];
}

export type Reading<T> =
  | { status: 'loading'; data: null; problem: null }
  | { status: 'ready'; data: T; problem: null }
  | { status: 'problem'; data: null; problem: Problem };

/**
 * Runs a read when the screen opens, again when the signal returns if it had failed, and when `reload` is called.
 * What was read stays on the screen when the signal goes.
 */
export function useReading<T>(read: () => Promise<T>, deps: React.DependencyList): [Reading<T>, () => void] {
  const online = useOnline();
  const [attempt, setAttempt] = useState(0);
  const [reading, setReading] = useState<Reading<T>>({ status: 'loading', data: null, problem: null });
  // The caller lists what `read` depends on.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(read, deps);
  const have = useRef<{ run: typeof run; attempt: number } | null>(null);

  useEffect(() => {
    if (have.current?.run === run && have.current.attempt === attempt) return undefined;
    let current = true;
    setReading({ status: 'loading', data: null, problem: null });
    run().then(
      (data) => {
        if (!current) return;
        have.current = { run, attempt };
        setReading({ status: 'ready', data, problem: null });
      },
      (error) => { if (current) setReading({ status: 'problem', data: null, problem: problemFrom(error) }); },
    );
    return () => { current = false; };
  }, [run, online, attempt]);

  return [reading, () => setAttempt((value) => value + 1)];
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Resolves when the app leaves the screen: pocketed, switched away from, or closed. `stop` ends the watch. */
export function leftScreen(): { left: Promise<void>; stop: () => void } {
  let stop = () => undefined as void;
  const left = new Promise<void>((resolve) => {
    const onChange = () => { if (document.visibilityState === 'hidden') resolve(); };
    const onHide = () => resolve();
    document.addEventListener('visibilitychange', onChange);
    window.addEventListener('pagehide', onHide);
    stop = () => {
      document.removeEventListener('visibilitychange', onChange);
      window.removeEventListener('pagehide', onHide);
    };
    if (document.visibilityState === 'hidden') resolve();
  });
  return { left, stop };
}
