import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { DemoAuth, MsalAuth, readMsalSettings } from '../../src/core/auth';
import { IdbStore } from '../../src/core/idbStore';
import { newId } from '../../src/core/ids';
import { Outbox } from '../../src/core/outbox';

describe('phone storage (IndexedDB)', () => {
  it('stores, lists, deletes and clears', async () => {
    const s = new IdbStore(new IDBFactory(), 't1');
    await s.put('outbox', 'a', { n: 1 });
    await s.put('outbox', 'b', { n: 2 });
    expect(await s.get('outbox', 'a')).toEqual({ n: 1 });
    expect((await s.all<{ n: number }>('outbox')).map((x) => x.n).sort()).toEqual([1, 2]);
    await s.del('outbox', 'a');
    expect(await s.get('outbox', 'a')).toBeUndefined();
    await s.clear('outbox');
    expect(await s.all('outbox')).toEqual([]);
  });

  it('keeps collections apart', async () => {
    const s = new IdbStore(new IDBFactory(), 't2');
    await s.put('drafts', 'k', 'draft');
    expect(await s.get('cache', 'k')).toBeUndefined();
  });

  it('an outbox on real IndexedDB survives being reopened', async () => {
    const factory = new IDBFactory();
    const first = new Outbox({ store: new IdbStore(factory, 't3'), send: async () => ({ ok: false, reason: 'network' }), ownerId: () => 'alex' });
    await first.add('clock', { action: 'clock_in', timestamp: new Date().toISOString(), location: null });
    await first.flush();
    const sent: string[] = [];
    const second = new Outbox({ store: new IdbStore(factory, 't3'), send: async (e) => (sent.push(e.id), { ok: true, duplicate: false }), ownerId: () => 'alex' });
    await second.load();
    expect(second.pending()).toHaveLength(1);
    await second.flush();
    expect(sent).toHaveLength(1);
  });

  it('makes ids that do not repeat', () => {
    const ids = new Set(Array.from({ length: 500 }, newId));
    expect(ids.size).toBe(500);
    expect([...ids][0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

describe('sign-in', () => {
  it('sample sign-in keeps a token for the session and forgets it when told it expired', async () => {
    const storage = memoryStorage();
    let now = 1000;
    const f = (async () =>
      new Response(JSON.stringify({ token: 'demo.alex.1.2', expiresAt: new Date(5000).toISOString(), me: { id: 'alex', displayName: 'Alex', role: 'tech', lang: 'en' } }))) as typeof fetch;
    const auth = new DemoAuth('', storage, f, () => now);
    await auth.init();
    expect(await auth.getToken()).toBeNull();
    expect(await auth.signIn('alex')).toEqual({ id: 'alex', displayName: 'Alex', role: 'tech' });
    expect(await auth.getToken()).toBe('demo.alex.1.2');
    const reopened = new DemoAuth('', storage, f, () => now);
    await reopened.init();
    expect(await reopened.getToken()).toBe('demo.alex.1.2');
    now = 6000; // past expiry: no token, without asking the server
    expect(await reopened.getToken()).toBeNull();
    now = 1000;
    reopened.invalidate();
    expect(await reopened.getToken()).toBeNull();
    expect(storage.getItem('pcn.demo.token')).toBeNull();
  });

  it('Microsoft sign-in has no built-in ids: without settings it is simply off', async () => {
    expect(readMsalSettings({})).toBeNull();
    expect(readMsalSettings({ VITE_AZURE_CLIENT_ID: 'abc' })).toBeNull();
    expect(readMsalSettings({ VITE_AZURE_CLIENT_ID: ' abc ', VITE_AZURE_TENANT_ID: ' def ' })).toEqual({ clientId: 'abc', tenantId: 'def', apiScope: 'api://abc/.default' });
    expect(readMsalSettings({ VITE_AZURE_CLIENT_ID: 'abc', VITE_AZURE_TENANT_ID: 'def', VITE_API_SCOPE: 'api://x/y' })?.apiScope).toBe('api://x/y');
    const off = new MsalAuth(null);
    expect(off.configured).toBe(false);
    await off.init();
    expect(await off.getToken()).toBeNull();
    await expect(off.signIn()).rejects.toThrow();
  });

  it('no identifier of a real tenant or app is written into the source', async () => {
    const { readFileSync, readdirSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (n === 'node_modules' || n === 'dist' ? [] : statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
    const guid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    const hits = walk('.').filter((f) => /\.(ts|tsx|js|mjs|json|html|md|example)$/.test(f) && !f.endsWith('package-lock.json')).filter((f) => guid.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
});
