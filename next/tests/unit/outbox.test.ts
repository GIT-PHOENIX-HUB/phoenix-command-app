import { describe, expect, it } from 'vitest';
import { Outbox, backoffSeconds, type Sender } from '../../src/core/outbox';
import { MemoryStore } from '../../src/core/store';
import type { OutboxEntry, SendResult } from '../../src/core/types';

const punchIn = { action: 'clock_in' as const, timestamp: '2026-01-15T07:00:00.000Z', location: null };

/** A pretend server that keeps one record per id, like the real one must. */
function fakeServer() {
  const records = new Map<string, OutboxEntry>();
  const calls: string[] = [];
  let script: ((e: OutboxEntry) => SendResult | 'drop-after-store' | undefined) | null = null;
  const send: Sender = async (e) => {
    calls.push(e.id);
    const scripted = script?.(e);
    if (scripted === 'drop-after-store') {
      records.set(e.id, e);
      throw new TypeError('connection lost');
    }
    if (scripted) return scripted;
    const duplicate = records.has(e.id);
    if (!duplicate) records.set(e.id, e);
    return { ok: true, duplicate };
  };
  return { records, calls, send, setScript: (s: typeof script) => (script = s) };
}

function setup(owner: string | null = 'alex', store = new MemoryStore()) {
  const server = fakeServer();
  let who = owner;
  let now = new Date('2026-01-15T12:00:00.000Z');
  const outbox = new Outbox({ store, send: server.send, ownerId: () => who, now: () => now });
  return { outbox, server, store, setOwner: (o: string | null) => (who = o), setNow: (d: string) => (now = new Date(d)) };
}

describe('outbox: nothing is lost', () => {
  it('stores an entry before add() returns', async () => {
    const { outbox, store } = setup();
    const e = await outbox.add('clock', punchIn);
    expect((await store.get<OutboxEntry>('outbox', e.id))?.state).toBe('queued');
  });

  it('keeps entries across a restart (new Outbox over the same storage)', async () => {
    const { outbox, store } = setup();
    await outbox.add('clock', punchIn);
    const again = setup('alex', store);
    await again.outbox.load();
    expect(again.outbox.pending()).toHaveLength(1);
    await again.outbox.flush();
    expect(again.server.records.size).toBe(1);
  });

  it('keeps everything when there is no signal, then sends in the order made', async () => {
    const { outbox, server } = setup();
    server.setScript(() => ({ ok: false, reason: 'network' }));
    const a = await outbox.add('clock', punchIn);
    const b = await outbox.add('item', { id: 'i1', type: 'material', category: 'wire', urgency: 'now', text: '', lang: 'en', attachmentIds: [], needsDecision: false });
    const c = await outbox.add('clock', { ...punchIn, action: 'clock_out' });
    const r1 = await outbox.flush();
    expect(r1).toMatchObject({ sent: 0, remaining: 3, stopped: 'network' });
    expect(server.calls).toEqual([a.id]); // stops at the first failure, does not skip ahead
    server.setScript(null);
    const r2 = await outbox.flush();
    expect(r2).toMatchObject({ sent: 3, remaining: 0, stopped: null });
    expect(server.calls.slice(1)).toEqual([a.id, b.id, c.id]);
  });

  it('stores the file with its entry and removes it only after it is sent', async () => {
    const { outbox, store, server } = setup();
    const blob = new Blob(['photo-bytes'], { type: 'image/jpeg' });
    const e = await outbox.add('attachment', { id: 'p1', type: 'photo', mime: 'image/jpeg', capturedAt: 'x' }, { id: 'p1', blob });
    expect(await store.get('blobs', e.id)).toBeDefined();
    server.setScript(() => ({ ok: false, reason: 'server' }));
    await outbox.flush();
    expect(await store.get('blobs', e.id)).toBeDefined();
    server.setScript(null);
    await outbox.flush();
    expect(await store.get('blobs', e.id)).toBeUndefined();
    expect(outbox.getSnapshot()[0].state).toBe('sent');
  });

  it('treats a thrown sender as "no signal", not as lost', async () => {
    const { outbox, server } = setup();
    server.setScript(() => {
      throw new Error('boom');
    });
    await outbox.add('clock', punchIn);
    const r = await outbox.flush();
    expect(r).toMatchObject({ stopped: 'network', remaining: 1 });
  });
});

describe('outbox: no duplicates', () => {
  it('sends again with the same id when the answer was lost; the server keeps one record', async () => {
    const { outbox, server } = setup();
    const e = await outbox.add('clock', punchIn);
    let first = true;
    server.setScript(() => (first ? ((first = false), 'drop-after-store') : undefined));
    const r1 = await outbox.flush();
    expect(r1.stopped).toBe('network');
    expect(server.records.size).toBe(1); // the server did store it
    expect(outbox.pending()).toHaveLength(1); // the phone does not know that yet
    const r2 = await outbox.flush();
    expect(r2.sent).toBe(1);
    expect(server.calls).toEqual([e.id, e.id]);
    expect(server.records.size).toBe(1);
    expect(outbox.getSnapshot()[0]).toMatchObject({ state: 'sent', duplicate: true, attempts: 2 });
  });

  it('adding the same id twice keeps one entry', async () => {
    const { outbox } = setup();
    await outbox.add('dailylog', {} as never, { id: 'log-1' });
    await outbox.add('dailylog', {} as never, { id: 'log-1' });
    expect(outbox.getSnapshot()).toHaveLength(1);
  });

  it('many flush() calls at once make one run', async () => {
    const { outbox, server } = setup();
    await outbox.add('clock', punchIn);
    await outbox.add('clock', { ...punchIn, action: 'clock_out' });
    await Promise.all([outbox.flush(), outbox.flush(), outbox.flush()]);
    expect(server.calls).toHaveLength(2);
  });

  it('does not resend an entry another tab already sent', async () => {
    const store = new MemoryStore();
    const tabA = setup('alex', store);
    const e = await tabA.outbox.add('clock', punchIn);
    const tabB = setup('alex', store);
    await tabB.outbox.load();
    await tabA.outbox.flush();
    const r = await tabB.outbox.flush();
    expect(r.sent).toBe(0);
    expect(tabB.server.calls).toEqual([]);
    expect(tabB.outbox.getSnapshot().find((x) => x.id === e.id)?.state).toBe('sent');
  });

  it('picks up an entry added while a run is in progress', async () => {
    const { outbox, server } = setup();
    await outbox.add('clock', punchIn);
    let added = false;
    server.setScript(() => {
      if (!added) {
        added = true;
        void outbox.add('clock', { ...punchIn, action: 'clock_out' });
      }
      return undefined;
    });
    const r = await outbox.flush();
    expect(r.sent).toBe(2);
  });
});

describe('outbox: expired sign-in', () => {
  it('stops, keeps everything, and sends once after signing in again', async () => {
    const { outbox, server } = setup();
    await outbox.add('clock', punchIn);
    await outbox.add('clock', { ...punchIn, action: 'clock_out' });
    server.setScript(() => ({ ok: false, reason: 'auth' }));
    const r1 = await outbox.flush();
    expect(r1).toMatchObject({ stopped: 'auth', remaining: 2, sent: 0 });
    expect(server.calls).toHaveLength(1);
    server.setScript(null);
    const r2 = await outbox.flush();
    expect(r2).toMatchObject({ sent: 2, remaining: 0 });
    expect(server.records.size).toBe(2);
  });

  it('sends nothing when nobody is signed in', async () => {
    const { outbox, server, setOwner } = setup();
    await outbox.add('clock', punchIn);
    setOwner(null);
    const r = await outbox.flush();
    expect(r.stopped).toBe('auth');
    expect(server.calls).toEqual([]);
  });

  it("never sends one person's entries with another person's sign-in", async () => {
    const { outbox, server, setOwner } = setup('alex');
    await outbox.add('clock', punchIn);
    setOwner('rosa');
    await outbox.add('clock', punchIn);
    const r = await outbox.flush();
    expect(r.sent).toBe(1);
    expect([...server.records.values()].map((e) => e.ownerId)).toEqual(['rosa']);
    expect(outbox.othersPending()).toHaveLength(1);
    setOwner('alex');
    await outbox.flush();
    expect(server.records.size).toBe(2);
  });
});

describe('outbox: the person changes while a run is in progress', () => {
  it('stops before sending the next entry under the new sign-in', async () => {
    const { outbox, server, setOwner } = setup('alex');
    await outbox.add('clock', punchIn);
    await outbox.add('clock', { ...punchIn, action: 'clock_out' });
    server.setScript(() => {
      setOwner('rosa'); // Rosa signs in while Alex's first entry is on its way
      return undefined;
    });
    const r = await outbox.flush();
    expect(server.calls).toHaveLength(1);
    expect(r.stopped).toBe('auth');
    expect(outbox.othersPending()).toHaveLength(1); // Alex's second entry waits for Alex
  });
});

describe('outbox: entries the server refuses', () => {
  it('marks only that entry, keeps it visible, and carries on with the rest', async () => {
    const { outbox, server } = setup();
    const bad = await outbox.add('clock', punchIn);
    const good = await outbox.add('clock', { ...punchIn, action: 'clock_out' });
    server.setScript((e) => (e.id === bad.id ? { ok: false, reason: 'rejected', message: '422 bad' } : undefined));
    const r = await outbox.flush();
    expect(r).toMatchObject({ sent: 1, rejected: 1, remaining: 0, stopped: null });
    const snap = outbox.getSnapshot();
    expect(snap.find((e) => e.id === bad.id)).toMatchObject({ state: 'rejected', lastError: '422 bad' });
    expect(snap.find((e) => e.id === good.id)?.state).toBe('sent');
    server.setScript(null);
    await outbox.retry(bad.id);
    expect((await outbox.flush()).sent).toBe(1);
  });
});

describe('outbox: an entry on hold (waiting a moment for a location)', () => {
  it('is saved at once, waits, and keeps later entries behind it', async () => {
    const { outbox, server, setNow } = setup();
    const e = await outbox.add('clock', punchIn, { holdMs: 6000 });
    await outbox.add('clock', { ...punchIn, action: 'clock_out' });
    const r1 = await outbox.flush();
    expect(r1).toMatchObject({ sent: 0, held: true, stopped: null });
    expect(await outbox.amend<'clock'>(e.id, { location: { lat: 1, lng: 2 } })).toBe(true);
    const r2 = await outbox.flush();
    expect(r2.sent).toBe(2);
    expect((server.records.get(e.id)!.payload as typeof punchIn).location).toEqual({ lat: 1, lng: 2 });
    // an amend after the hold ran out must not touch an entry that may already be on its way
    const late = await outbox.add('clock', punchIn, { holdMs: 1000 });
    setNow('2026-01-15T12:00:05.000Z');
    expect(await outbox.amend<'clock'>(late.id, { location: { lat: 9, lng: 9 } })).toBe(false);
    expect((await outbox.flush()).sent).toBe(1);
  });

  it('an amend that races with a send can never overwrite the sent entry', async () => {
    const { outbox, server, setNow } = setup();
    const e = await outbox.add('clock', punchIn, { holdMs: 1000 });
    setNow('2026-01-15T12:00:02.000Z'); // the hold has just run out
    const [flushed, amended] = await Promise.all([outbox.flush(), outbox.amend<'clock'>(e.id, { location: { lat: 1, lng: 2 } })]);
    expect(flushed.sent).toBe(1);
    expect(amended).toBe(false);
    expect(outbox.getSnapshot()[0].state).toBe('sent');
    expect((await outbox.flush()).sent).toBe(0);
    expect(server.calls).toHaveLength(1);
  });

  it('amend waits for the cross-tab lock, so it cannot land on top of a send from another tab', async () => {
    const store = new MemoryStore();
    let tail: Promise<unknown> = Promise.resolve();
    const withLock = <T,>(fn: () => Promise<T>) => {
      const run = tail.then(fn, fn);
      tail = run.catch(() => undefined);
      return run;
    };
    let now = new Date('2026-01-15T12:00:00.000Z');
    const sent: string[] = [];
    const mk = () => new Outbox({ store, send: async (e) => (sent.push(e.id), { ok: true, duplicate: false }), ownerId: () => 'alex', now: () => now, withLock });
    const tabA = mk();
    const tabB = mk();
    const e = await tabA.add('clock', punchIn, { holdMs: 1000 });
    await tabB.load();
    now = new Date('2026-01-15T12:00:02.000Z');
    const [, amended] = await Promise.all([tabB.flush(), tabA.amend<'clock'>(e.id, { location: { lat: 1, lng: 2 } })]);
    expect(amended).toBe(false);
    expect((await store.get<OutboxEntry>('outbox', e.id))?.state).toBe('sent');
    await tabA.flush();
    expect(sent).toHaveLength(1);
  });

  it('release() lets it go without a location', async () => {
    const { outbox } = setup();
    const e = await outbox.add('clock', punchIn, { holdMs: 6000 });
    await outbox.release(e.id);
    expect((await outbox.flush()).sent).toBe(1);
  });
});

describe('outbox: housekeeping', () => {
  it('forgets sent entries after a week but never unsent ones', async () => {
    const store = new MemoryStore();
    const a = setup('alex', store);
    await a.outbox.add('clock', punchIn);
    await a.outbox.flush();
    a.server.setScript(() => ({ ok: false, reason: 'network' }));
    await a.outbox.add('clock', { ...punchIn, action: 'clock_out' });
    const later = setup('alex', store);
    later.setNow('2026-03-01T12:00:00.000Z');
    await later.outbox.load();
    expect(later.outbox.getSnapshot().map((e) => e.state)).toEqual(['queued']);
  });

  it('waits longer after repeated failures, up to five minutes', () => {
    expect([1, 2, 3, 4, 5, 6, 20].map(backoffSeconds)).toEqual([5, 15, 30, 60, 120, 300, 300]);
  });
});
