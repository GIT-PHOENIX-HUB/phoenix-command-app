// Wires the pieces together: storage, sign-in, API, outbox, and the rules for
// when to try sending. One instance for the whole app.

import { createApi, ApiError, normalizeBase, type Api } from '../core/api';
import { DemoAuth, MsalAuth, readMsalSettings, type AuthProvider } from '../core/auth';
import { IdbStore } from '../core/idbStore';
import { detectLang } from '../core/i18n';
import { Outbox, backoffSeconds } from '../core/outbox';
import { stopSpeaking } from '../core/speech';
import type { Store } from '../core/store';
import type { EntryKind, Lang, Me, OutboxEntry, PayloadByKind } from '../core/types';

export type LocationPref = 'unset' | 'on' | 'off';

export interface AppState {
  ready: boolean;
  me: Me | null;
  /** ok: can send. expired: keep working, ask to sign in again. out: nobody signed in. */
  auth: 'ok' | 'expired' | 'out';
  online: boolean;
  sample: boolean;
  sync: 'idle' | 'sending' | 'trouble';
  lang: Lang;
  theme: 'dark' | 'bright';
  locationPref: LocationPref;
  updateReady: boolean;
}

type Listener = () => void;

const LS = {
  me: 'pcn.me',
  account: 'pcn.me.account',
  lang: 'pcn.lang',
  theme: 'pcn.theme',
  sample: 'pcn.sample',
  loc: (id: string) => `pcn.loc.${id}`,
};

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export class Runtime {
  readonly store: Store;
  readonly auth: AuthProvider;
  readonly api: Api;
  readonly outbox: Outbox;
  readonly authMode: 'demo' | 'msal';
  readonly msalConfigured: boolean;

  private state: AppState;
  private listeners = new Set<Listener>();
  private failures = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private waitingWorker: ServiceWorker | null = null;

  constructor() {
    const env = import.meta.env as unknown as Record<string, string | undefined>;
    const base = normalizeBase(env.VITE_API_BASE);
    this.authMode = env.VITE_AUTH_MODE === 'demo' ? 'demo' : 'msal';
    const msalSettings = readMsalSettings(env);
    this.msalConfigured = msalSettings !== null;
    this.auth = this.authMode === 'demo' ? new DemoAuth(base) : new MsalAuth(msalSettings);
    this.store = new IdbStore();
    this.api = createApi({
      base,
      getToken: () => this.auth.getToken(),
      onAuthFailed: () => this.authExpired(),
      currentOwner: () => this.state.me?.id ?? null,
    });
    this.outbox = new Outbox({
      store: this.store,
      send: (e, b) => this.api.send(e, b),
      ownerId: () => this.state.me?.id ?? null,
      // Web Locks keep two open tabs from sending at once. On the rare browser without them,
      // the outbox still re-reads each entry before sending and the server keeps one record per id.
      withLock: navigator.locks ? (fn) => navigator.locks.request('pcn-outbox', fn) as never : undefined,
    });
    const me = readJson<Me>(LS.me);
    this.state = {
      ready: false,
      me,
      auth: me ? 'ok' : 'out',
      online: navigator.onLine,
      sample: localStorage.getItem(LS.sample) === '1',
      sync: 'idle',
      lang: detectLang(localStorage.getItem(LS.lang), navigator.languages ?? [navigator.language]),
      theme: localStorage.getItem(LS.theme) === 'bright' ? 'bright' : 'dark',
      locationPref: me ? ((localStorage.getItem(LS.loc(me.id)) as LocationPref) ?? 'unset') : 'unset',
      updateReady: false,
    };
    this.applyDocument();
  }

  // ---- state plumbing ----
  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getState = () => this.state;
  private set(patch: Partial<AppState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }
  private applyDocument() {
    document.documentElement.lang = this.state.lang;
    document.documentElement.dataset.theme = this.state.theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', this.state.theme === 'bright' ? '#f4f1ea' : '#0b0b0c');
  }

  // ---- start ----
  async start() {
    window.addEventListener('online', () => {
      this.set({ online: true });
      this.failures = 0;
      this.kick();
      this.refreshRemote();
    });
    window.addEventListener('offline', () => this.set({ online: false }));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.kick();
        this.refreshRemote();
      }
    });
    setInterval(() => this.outbox.pending().length && this.kick(), 60_000);

    // 1. Show the app from what is on the phone. No network needed.
    await this.outbox.load().catch(() => undefined);
    this.set({ ready: true });

    // 2. Then find out about sign-in and the server, without blocking the screen.
    void this.api.meta().then((m) => {
      if (this.state.online || m.sample) {
        localStorage.setItem(LS.sample, m.sample ? '1' : '0');
        this.set({ sample: m.sample });
      }
    });
    try {
      await this.auth.init();
    } catch {
      /* offline or sign-in library failed to load: keep going with the saved profile */
    }
    await this.dropProfileOfAnotherAccount();
    const token = await this.auth.getToken();
    if (token) {
      await this.loadMe();
      this.kick();
    } else if (this.state.me) {
      this.set({ auth: 'expired' });
    }
  }

  private async loadMe() {
    try {
      const me = await this.api.get<Me>('/v1/me');
      this.setMe({ id: me.id, displayName: me.displayName, role: me.role });
    } catch (err) {
      if (err instanceof ApiError && err.kind === 'auth') return;
      // Gateway unreachable: fall back to the saved profile, or the name from the sign-in itself.
      const acct = this.auth.account();
      if (!this.state.me && acct) this.setMe({ id: acct.id, displayName: acct.name, role: 'tech' });
      else if (this.state.me) this.set({ auth: 'ok' });
    }
  }

  /**
   * The saved profile is only trusted for the sign-in account it was saved under. If a
   * different account is signed in now (shared phone or browser), forget the saved profile,
   * so that account can never act as the previous person, even with the gateway unreachable.
   */
  private async dropProfileOfAnotherAccount() {
    const acct = this.auth.account();
    if (!acct || !this.state.me) return;
    if (localStorage.getItem(LS.account) === acct.id) return;
    localStorage.removeItem(LS.me);
    localStorage.removeItem(LS.account);
    await this.store.clear('cache').catch(() => undefined);
    this.set({ me: null, auth: 'out' });
  }

  private setMe(me: Me) {
    localStorage.setItem(LS.me, JSON.stringify(me));
    localStorage.setItem(LS.account, this.auth.account()?.id ?? '');
    this.set({ me, auth: 'ok', locationPref: (localStorage.getItem(LS.loc(me.id)) as LocationPref) ?? 'unset' });
  }

  // ---- sign-in ----
  async signIn(userId?: string) {
    const me = await this.auth.signIn(userId ?? (this.authMode === 'demo' ? this.state.me?.id : undefined));
    if (me) {
      this.setMe(me);
      this.failures = 0;
      this.kick();
      this.refreshRemote();
    }
  }

  async signOut() {
    await this.auth.signOut().catch(() => undefined);
    localStorage.removeItem(LS.me);
    localStorage.removeItem(LS.account);
    // Saved copies of server data are removed. Unsent entries stay: they are the person's work.
    await this.store.clear('cache').catch(() => undefined);
    this.set({ me: null, auth: 'out' });
  }

  authExpired() {
    this.auth.invalidate();
    if (this.state.me && this.state.auth !== 'expired') this.set({ auth: 'expired' });
  }

  // ---- settings ----
  setLang(lang: Lang) {
    stopSpeaking(); // never keep reading in the language the person just left
    localStorage.setItem(LS.lang, lang);
    this.set({ lang });
    this.applyDocument();
  }
  setTheme(theme: AppState['theme']) {
    localStorage.setItem(LS.theme, theme);
    this.set({ theme });
    this.applyDocument();
  }
  setLocationPref(pref: LocationPref) {
    if (this.state.me) localStorage.setItem(LS.loc(this.state.me.id), pref);
    this.set({ locationPref: pref });
  }

  // ---- sending ----
  /** Save an entry on the phone, then try to send. Resolves as soon as it is saved. */
  async enqueue<K extends EntryKind>(kind: K, payload: PayloadByKind[K], opts?: Parameters<Outbox['add']>[2]): Promise<OutboxEntry<K>> {
    const entry = await this.outbox.add(kind, payload, opts);
    this.kick();
    return entry as OutboxEntry<K>;
  }

  /** Try to send now. Safe to call any time. */
  kick = () => {
    if (!this.state.me || this.running) return;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    void this.run();
  };

  private async run() {
    this.running = true;
    try {
      for (;;) {
        if (!this.outbox.pending().length) {
          this.set({ sync: 'idle' });
          return;
        }
        if (!navigator.onLine) {
          this.set({ sync: 'idle' });
          return;
        }
        this.set({ sync: 'sending' });
        const owner = this.state.me?.id;
        const r = await this.outbox.flush();
        if (r.sent > 0) this.refreshRemote();
        if (this.state.me?.id !== owner) {
          // Someone else signed in while this run was going. Its result says nothing about
          // their sign-in: leave it alone and start a run for them.
          if (!this.state.me) return;
          continue;
        }
        if (r.stopped === 'auth') {
          this.authExpired();
          this.set({ sync: 'idle' });
          return;
        }
        if (r.stopped) {
          this.failures++;
          this.set({ sync: navigator.onLine ? 'trouble' : 'idle' });
          this.retryTimer = setTimeout(this.kick, backoffSeconds(this.failures) * 1000);
          return;
        }
        this.failures = 0;
        if (r.held) {
          this.set({ sync: 'idle' });
          this.retryTimer = setTimeout(this.kick, 700);
          return;
        }
      }
    } finally {
      this.running = false;
    }
  }

  /** Ask every screen showing server data to fetch it again. */
  refreshRemote() {
    window.dispatchEvent(new Event('pcn:refresh'));
  }

  // ---- app updates ----
  registerServiceWorker() {
    if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        const watch = (w: ServiceWorker | null) => {
          if (!w) return;
          w.addEventListener('statechange', () => {
            if (w.state === 'installed' && navigator.serviceWorker.controller) {
              this.waitingWorker = w;
              this.set({ updateReady: true });
            }
          });
        };
        if (reg.waiting && navigator.serviceWorker.controller) {
          this.waitingWorker = reg.waiting;
          this.set({ updateReady: true });
        }
        reg.addEventListener('updatefound', () => watch(reg.installing));
      })
      .catch(() => undefined);
  }

  applyUpdate() {
    navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true });
    this.waitingWorker?.postMessage('SKIP_WAITING');
  }
}

export const runtime = new Runtime();
