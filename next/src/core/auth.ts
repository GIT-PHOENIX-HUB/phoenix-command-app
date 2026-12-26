// Sign-in behind one small interface, so the app does not care which is in use.
//
//  - MsalAuth: the existing Microsoft sign-in (same library, same scopes and
//    session-only token storage as src/auth/msalConfig.js), but with no built-in
//    tenant or client ids: they come from the build settings or sign-in is off.
//  - DemoAuth: sample people from the stand-in server. Only for trying the app
//    and for tests. Selected with VITE_AUTH_MODE=demo.
//
// getToken() never opens a window or leaves the page. If it returns null the
// app keeps working, keeps saving, and asks the person to sign in again.

import type { Me } from './types';

export interface AuthProvider {
  readonly mode: 'demo' | 'msal';
  init(): Promise<void>;
  getToken(): Promise<string | null>;
  /** Demo: signs in and returns the person. Microsoft: leaves the page to sign in and returns null. */
  signIn(userId?: string): Promise<Me | null>;
  signOut(): Promise<void>;
  /** Called when the server says the token is no longer good. */
  invalidate(): void;
  /** Name from the sign-in itself, used only if the gateway cannot be asked who this is. */
  account(): { id: string; name: string } | null;
  people?(): Promise<(Me & { lang?: string })[]>;
}

const DEMO_TOKEN_KEY = 'pcn.demo.token';

export class DemoAuth implements AuthProvider {
  readonly mode = 'demo' as const;
  private token: { token: string; expiresAt: string } | null = null;

  constructor(
    private base: string,
    private storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = sessionStorage,
    private f: typeof fetch = (...a) => fetch(...a),
    private now: () => number = () => Date.now(),
  ) {}

  async init() {
    try {
      const raw = this.storage.getItem(DEMO_TOKEN_KEY);
      this.token = raw ? JSON.parse(raw) : null;
    } catch {
      this.token = null;
    }
  }

  async getToken() {
    if (!this.token) return null;
    if (new Date(this.token.expiresAt).getTime() <= this.now()) return null;
    return this.token.token;
  }

  async people() {
    const res = await this.f(`${this.base}/demo/people`);
    if (!res.ok) throw new Error(`people ${res.status}`);
    return res.json();
  }

  async signIn(userId?: string) {
    const res = await this.f(`${this.base}/demo/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId }),
    });
    if (!res.ok) throw new Error(`login ${res.status}`);
    const body = (await res.json()) as { token: string; expiresAt: string; me: Me };
    this.token = { token: body.token, expiresAt: body.expiresAt };
    this.storage.setItem(DEMO_TOKEN_KEY, JSON.stringify(this.token));
    return { id: body.me.id, displayName: body.me.displayName, role: body.me.role };
  }

  async signOut() {
    this.invalidate();
  }

  invalidate() {
    this.token = null;
    this.storage.removeItem(DEMO_TOKEN_KEY);
  }

  account() {
    return null;
  }
}

export interface MsalSettings {
  clientId: string;
  tenantId: string;
  apiScope: string;
}

/** Reads the Microsoft sign-in settings. Returns null (sign-in off) unless all are present. */
export function readMsalSettings(env: Record<string, string | undefined>): MsalSettings | null {
  const clientId = (env.VITE_AZURE_CLIENT_ID ?? '').trim();
  const tenantId = (env.VITE_AZURE_TENANT_ID ?? '').trim();
  if (!clientId || !tenantId) return null;
  const apiScope = (env.VITE_API_SCOPE ?? '').trim() || `api://${clientId}/.default`;
  return { clientId, tenantId, apiScope };
}

export class MsalAuth implements AuthProvider {
  readonly mode = 'msal' as const;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private app: any = null;
  private dead = false;

  constructor(private settings: MsalSettings | null) {}

  get configured() {
    return this.settings !== null;
  }

  async init() {
    if (!this.settings || this.app) return;
    // Loaded on demand so the first screen does not wait for the sign-in library.
    const { PublicClientApplication } = await import('@azure/msal-browser');
    const app = new PublicClientApplication({
      auth: {
        clientId: this.settings.clientId,
        authority: `https://login.microsoftonline.com/${this.settings.tenantId}`,
        redirectUri: window.location.origin,
        postLogoutRedirectUri: window.location.origin,
      },
      cache: { cacheLocation: 'sessionStorage' },
    });
    await app.initialize();
    const result = await app.handleRedirectPromise().catch(() => null);
    const account = result?.account ?? app.getActiveAccount() ?? app.getAllAccounts()[0] ?? null;
    if (account) app.setActiveAccount(account);
    this.app = app;
  }

  async getToken() {
    if (!this.app || !this.settings || this.dead) return null;
    const account = this.app.getActiveAccount();
    if (!account) return null;
    try {
      const r = await this.app.acquireTokenSilent({ scopes: [this.settings.apiScope], account });
      return r.accessToken as string;
    } catch {
      return null; // never open a window from the background; the app shows "sign in again"
    }
  }

  async signIn() {
    if (!this.settings) throw new Error('not configured');
    await this.init();
    this.dead = false;
    // A full-page redirect: pop-ups are unreliable in an installed phone app.
    await this.app.loginRedirect({ scopes: ['User.Read', 'openid', 'profile', 'email'] });
    return null;
  }

  async signOut() {
    if (!this.app) return;
    const account = this.app.getActiveAccount();
    await this.app.clearCache({ account }).catch(() => undefined);
    this.app.setActiveAccount(null);
  }

  invalidate() {
    this.dead = true;
  }

  account() {
    const a = this.app?.getActiveAccount();
    return a ? { id: a.localAccountId as string, name: (a.name || a.username || '') as string } : null;
  }
}
