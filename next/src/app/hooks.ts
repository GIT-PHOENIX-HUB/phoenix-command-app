import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ApiError } from '../core/api';
import { makeT, type T } from '../core/i18n';
import { speak, speechState, stopSpeaking, canSpeak } from '../core/speech';
import type { OutboxEntry } from '../core/types';
import { runtime, type AppState } from './runtime';

export function useApp(): AppState {
  return useSyncExternalStore(runtime.subscribe, runtime.getState);
}

export function useT(): T {
  const { lang } = useApp();
  return useMemo(() => makeT(lang), [lang]);
}

export function useOutbox(): OutboxEntry[] {
  return useSyncExternalStore(runtime.outbox.subscribe, runtime.outbox.getSnapshot);
}

/** Re-renders every `ms` so clocks and "x minutes ago" stay right. */
export function useNow(ms = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

// ---- hash routing ------------------------------------------------------------
function currentRoute(): string {
  return window.location.hash.replace(/^#\/?/, '') || '';
}
const routeListeners = new Set<() => void>();
window.addEventListener('hashchange', () => routeListeners.forEach((l) => l()));

export function useRoute(): string {
  return useSyncExternalStore(
    (l) => {
      routeListeners.add(l);
      return () => routeListeners.delete(l);
    },
    currentRoute,
  );
}

export function go(route: string) {
  window.location.hash = `#/${route}`;
  window.scrollTo(0, 0);
}

// ---- server data with a saved copy -------------------------------------------
export interface Remote<T> {
  data: T | undefined;
  savedAt: string | undefined;
  /** True when the last try failed and `data` is the saved copy. */
  stale: boolean;
  loading: boolean;
  refresh: () => void;
}

interface Cached<T> {
  data: T;
  at: string;
}

/**
 * Reads server data: shows the copy saved on the phone at once, then the fresh
 * answer when it arrives. With no signal the saved copy stays, labelled with its time.
 */
export function useRemote<T>(path: string | null, pollMs = 0): Remote<T> {
  const { me } = useApp();
  const key = me && path ? `${me.id}:${path}` : null;
  const [state, setState] = useState<{ key: string | null; data?: T; savedAt?: string; stale: boolean; loading: boolean }>({ key, stale: false, loading: !!key });
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  const load = useCallback(async () => {
    if (!key || !path) return;
    const cached = await runtime.store.get<Cached<T>>('cache', key).catch(() => undefined);
    if (!alive.current) return;
    setState((s) => (s.key === key && s.data !== undefined ? s : { key, data: cached?.data, savedAt: cached?.at, stale: false, loading: true }));
    try {
      const data = await runtime.api.get<T>(path);
      // The answer belongs to whoever was signed in when it was asked for. If that changed, drop it:
      // it must never be saved or shown under another person's name.
      if (runtime.getState().me?.id !== key.split(':')[0]) return;
      const at = new Date().toISOString();
      await runtime.store.put('cache', key, { data, at } satisfies Cached<T>).catch(() => undefined);
      if (alive.current) setState({ key, data, savedAt: at, stale: false, loading: false });
    } catch (err) {
      if (err instanceof ApiError && err.kind === 'auth') runtime.authExpired();
      if (alive.current) setState((s) => ({ ...s, key, stale: true, loading: false }));
    }
  }, [key, path]);

  useEffect(() => {
    void load();
    const onRefresh = () => void load();
    window.addEventListener('pcn:refresh', onRefresh);
    const id = pollMs ? setInterval(() => document.visibilityState === 'visible' && navigator.onLine && void load(), pollMs) : null;
    return () => {
      window.removeEventListener('pcn:refresh', onRefresh);
      if (id) clearInterval(id);
    };
  }, [load, pollMs]);

  const fresh = state.key === key;
  return { data: fresh ? state.data : undefined, savedAt: fresh ? state.savedAt : undefined, stale: fresh && state.stale, loading: !fresh || state.loading, refresh: load };
}

// ---- drafts: half-finished entries survive a closed app ------------------------
export function useDraft<D>(name: string, initial: () => D): [D, (patch: Partial<D> | ((d: D) => D)) => void, () => Promise<void>, boolean] {
  const { me } = useApp();
  const key = `${me?.id ?? 'anon'}:${name}`;
  const [draft, setDraft] = useState<D>(initial);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const latest = useRef(draft);
  // A draft belongs to one person. Until this person's own draft has been read, nothing is
  // "loaded", and a draft read for someone else is never shown.
  const loaded = loadedKey === key;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const blank = useMemo(() => initial(), [key]);

  useEffect(() => {
    let on = true;
    if (loadedKey !== null && loadedKey !== key) {
      latest.current = blank; // edits made before the read finishes start from an empty draft
      setDraft(blank);
    }
    runtime.store
      .get<D>('drafts', key)
      .then((saved) => {
        if (!on) return;
        latest.current = saved ? { ...initial(), ...saved } : initial();
        setDraft(latest.current);
      })
      .catch(() => undefined)
      .finally(() => on && setLoadedKey(key));
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const update = useCallback(
    (patch: Partial<D> | ((d: D) => D)) => {
      const next = typeof patch === 'function' ? patch(latest.current) : { ...latest.current, ...patch };
      latest.current = next;
      setDraft(next);
      void runtime.store.put('drafts', key, next).catch(() => undefined);
    },
    [key],
  );

  const clear = useCallback(async () => {
    latest.current = initial();
    setDraft(latest.current);
    await runtime.store.del('drafts', key).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return [loaded || loadedKey === null ? draft : blank, update, clear, loaded];
}

// ---- read aloud ---------------------------------------------------------------
export function useSpeaker(id: string) {
  const { lang } = useApp();
  const active = useSyncExternalStore(speechState.subscribe, speechState.get) === id;
  useEffect(() => () => void (speechState.get() === id && stopSpeaking()), [id]);
  return {
    available: canSpeak(),
    speaking: active,
    toggle: (text: string) => (active ? stopSpeaking() : speak(id, text, lang)),
  };
}
