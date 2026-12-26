import { describe, expect, it, vi } from 'vitest';
import { createApi, normalizeBase } from '../../src/core/api';
import type { OutboxEntry } from '../../src/core/types';

function entry(kind: OutboxEntry['kind'], payload: unknown, id = 'e-1'): OutboxEntry {
  return { id, seq: 1, ownerId: 'alex', kind, createdAt: '2026-01-15T15:00:00.000Z', payload: payload as never, state: 'queued', attempts: 0 };
}
const json = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

function api(fetchImpl: typeof fetch, token: string | null = 'tok') {
  const onAuthFailed = vi.fn();
  return { api: createApi({ base: 'https://gw.example/', getToken: async () => token, fetch: fetchImpl, onAuthFailed }), onAuthFailed };
}

describe('api: existing contract is kept', () => {
  it('clock punch: POST /v1/timeclock with action, timestamp of the tap, location', async () => {
    const f = vi.fn(async () => json(200, { ok: true }));
    const { api: a } = api(f as never);
    const r = await a.send(entry('clock', { action: 'clock_in', timestamp: '2026-01-15T07:02:00.000Z', location: { lat: 1, lng: 2 }, jobId: 'job-a' }), undefined);
    expect(r).toEqual({ ok: true, duplicate: false });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://gw.example/v1/timeclock');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer tok');
    expect(headers['Idempotency-Key']).toBe('e-1');
    expect(Object.keys(headers).some((h) => /functions-key/i.test(h))).toBe(false); // no shared key from the browser
    expect(JSON.parse(init.body as string)).toEqual({ action: 'clock_in', timestamp: '2026-01-15T07:02:00.000Z', location: { lat: 1, lng: 2 }, jobId: 'job-a', clientId: 'e-1' });
  });

  it('daily log: POST /v1/dailylog with every paper-form field', async () => {
    const f = vi.fn(async () => json(200));
    const { api: a } = api(f as never);
    const log = { date: '01/15/2026', technicianName: 'Alex', jobAddress: 'x', phase: 'rough-in', completedWork: [], incompleteWork: [], notes: '', materialNeeded: '', techSignature: 'signed', leadSignature: '', photos: [], voiceNoteIds: [], lang: 'en' };
    await a.send(entry('dailylog', log), undefined);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://gw.example/v1/dailylog');
    const body = JSON.parse(init.body as string);
    for (const k of ['date', 'technicianName', 'jobAddress', 'phase', 'completedWork', 'incompleteWork', 'notes', 'materialNeeded', 'techSignature', 'leadSignature', 'photos', 'timestamp']) {
      expect(body).toHaveProperty(k);
    }
    expect(body.timestamp).toBe('2026-01-15T15:00:00.000Z');
  });
});

describe('api: what each answer means for the outbox', () => {
  const cases: [number, string][] = [
    [401, 'auth'],
    [500, 'server'],
    [503, 'server'],
    [429, 'server'],
    [408, 'server'],
    [400, 'rejected'],
    [413, 'rejected'],
    [422, 'rejected'],
    [403, 'rejected'],
  ];
  for (const [status, reason] of cases) {
    it(`${status} → ${reason}`, async () => {
      const { api: a, onAuthFailed } = api((async () => json(status, { error: 'why' })) as never);
      const r = await a.send(entry('clock', {}), undefined);
      expect(r).toMatchObject({ ok: false, reason });
      expect(onAuthFailed).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
    });
  }

  it('a dropped connection → network (keep and retry)', async () => {
    const { api: a } = api((async () => {
      throw new TypeError('Failed to fetch');
    }) as never);
    expect(await a.send(entry('clock', {}), undefined)).toMatchObject({ ok: false, reason: 'network' });
  });

  it('no token → auth, and nothing leaves the phone', async () => {
    const f = vi.fn();
    const { api: a } = api(f as never, null);
    expect(await a.send(entry('clock', {}), undefined)).toMatchObject({ ok: false, reason: 'auth' });
    expect(f).not.toHaveBeenCalled();
  });

  it('does not send if the signed-in person changed while the token was being fetched', async () => {
    const f = vi.fn(async () => json(200));
    let who: string | null = 'alex';
    const a = createApi({
      base: '',
      fetch: f as never,
      getToken: async () => {
        who = 'rosa'; // the switch happens during the wait
        return 'rosa-token';
      },
      currentOwner: () => who,
    });
    expect(await a.send(entry('clock', {}), undefined)).toMatchObject({ ok: false, reason: 'auth' });
    expect(f).not.toHaveBeenCalled();
  });

  it('does not read with a new sign-in for a screen the previous person opened', async () => {
    const f = vi.fn(async () => json(200, {}));
    let who: string | null = 'alex';
    const a = createApi({ base: '', fetch: f as never, getToken: async () => ((who = 'rosa'), 'rosa-token'), currentOwner: () => who });
    await expect(a.get('/v1/me/record')).rejects.toMatchObject({ kind: 'http' });
    expect(f).not.toHaveBeenCalled();
  });

  it('a replayed write is reported as a duplicate', async () => {
    const { api: a } = api((async () => json(200, { ok: true, duplicate: true }, { 'Idempotent-Replay': 'true' })) as never);
    expect(await a.send(entry('clock', {}), undefined)).toEqual({ ok: true, duplicate: true });
  });

  it('an empty 2xx answer still counts as sent', async () => {
    const { api: a } = api((async () => new Response(null, { status: 204 })) as never);
    expect(await a.send(entry('clock', {}), undefined)).toEqual({ ok: true, duplicate: false });
  });
});

describe('api: files and other entries', () => {
  it('sends a photo as raw bytes with its details in a header', async () => {
    const f = vi.fn(async () => json(200));
    const { api: a } = api(f as never);
    const meta = { id: 'p1', type: 'photo', mime: 'image/jpeg', capturedAt: 'x', caption: 'Panel — año' };
    const blob = new Blob(['abc'], { type: 'image/jpeg' });
    await a.send(entry('attachment', meta, 'p1'), blob);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://gw.example/v1/attachments');
    expect(init.body).toBe(blob);
    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('image/jpeg');
    expect(JSON.parse(decodeURIComponent(headers['X-Phoenix-Meta']))).toEqual(meta);
  });

  it('a file entry whose file is gone is rejected, not retried for ever', async () => {
    const { api: a } = api((async () => json(200)) as never);
    expect(await a.send(entry('attachment', { id: 'p1', mime: 'image/jpeg' }), undefined)).toMatchObject({ ok: false, reason: 'rejected' });
  });

  it('routes item, status and signature entries', async () => {
    const f = vi.fn(async () => json(200));
    const { api: a } = api(f as never);
    await a.send(entry('item', { id: 'i1' }), undefined);
    await a.send(entry('itemUpdate', { itemId: 'i 1', status: 'seen' }), undefined);
    await a.send(entry('logSign', { logId: 'l1', signature: 'signed' }), undefined);
    expect(f.mock.calls.map((c) => (c as unknown as [string])[0])).toEqual([
      'https://gw.example/v1/items',
      'https://gw.example/v1/items/i%201/status',
      'https://gw.example/v1/dailylog/l1/sign',
    ]);
  });

  it('get() throws a typed error and reports an expired sign-in', async () => {
    const { api: a, onAuthFailed } = api((async () => json(401)) as never);
    await expect(a.get('/v1/me')).rejects.toMatchObject({ kind: 'auth' });
    expect(onAuthFailed).toHaveBeenCalled();
  });

  it('meta() never throws and defaults to "not sample"', async () => {
    const { api: a } = api((async () => {
      throw new Error('offline');
    }) as never);
    expect(await a.meta()).toEqual({ sample: false });
    const { api: b } = api((async () => json(200, { sample: true })) as never);
    expect(await b.meta()).toEqual({ sample: true });
  });

  it('normalizeBase trims spaces and trailing slashes', () => {
    expect(normalizeBase('  https://gw.example// ')).toBe('https://gw.example');
    expect(normalizeBase(undefined)).toBe('');
  });
});
