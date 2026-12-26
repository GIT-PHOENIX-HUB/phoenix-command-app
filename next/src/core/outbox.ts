// The outbox: every entry a person makes is saved on the phone first, then sent.
//
// Rules this file keeps:
//  1. add() returns only after the entry is safely stored. Nothing is lost if
//     the app is closed, the phone dies or signal drops one second later.
//  2. An entry stays "queued" until the server has answered. We never guess.
//     If the answer is lost, the entry is sent again with the same id and the
//     server keeps a single record (idempotency key = entry id).
//  3. Entries go in the order they were made, one at a time, by one sender
//     (even with two tabs open).
//  4. A network or server problem stops the run and keeps everything.
//     An expired sign-in stops the run and keeps everything.
//     Only a clear "this entry is not acceptable" answer marks an entry rejected,
//     and it stays visible to the person.
//  5. Only the signed-in person's own entries are sent with their sign-in.

import { newId } from './ids';
import type { Store } from './store';
import type { EntryKind, OutboxEntry, PayloadByKind, SendResult } from './types';

export type Sender = (entry: OutboxEntry, blob: Blob | undefined) => Promise<SendResult>;
export type StopReason = 'network' | 'server' | 'auth' | null;

export interface FlushResult {
  sent: number;
  rejected: number;
  remaining: number;
  stopped: StopReason;
  /** True when the next entry is briefly on hold; call flush again in a moment. */
  held?: boolean;
}

export interface OutboxDeps {
  store: Store;
  send: Sender;
  ownerId: () => string | null;
  now?: () => Date;
  /** Runs fn while holding a cross-tab lock. Default: no cross-tab lock. */
  withLock?: <T>(fn: () => Promise<T>) => Promise<T>;
  keepSentDays?: number;
}

export class Outbox {
  private entries: OutboxEntry[] = [];
  private listeners = new Set<() => void>();
  private flushing: Promise<FlushResult> | null = null;
  private seq = 0;
  private loaded = false;
  lastStop: StopReason = null;

  constructor(private deps: OutboxDeps) {}

  private now() {
    return (this.deps.now?.() ?? new Date()).toISOString();
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = (): OutboxEntry[] => this.entries;

  private emit() {
    this.entries = [...this.entries];
    for (const l of this.listeners) l();
  }

  async load(): Promise<void> {
    const all = await this.deps.store.all<OutboxEntry>('outbox');
    all.sort((a, b) => a.seq - b.seq);
    const keepMs = (this.deps.keepSentDays ?? 7) * 86_400_000;
    const cutoff = (this.deps.now?.() ?? new Date()).getTime() - keepMs;
    const keep: OutboxEntry[] = [];
    for (const e of all) {
      if (e.state === 'sent' && new Date(e.sentAt ?? e.createdAt).getTime() < cutoff) {
        await this.deps.store.del('outbox', e.id);
      } else keep.push(e);
    }
    this.entries = keep;
    this.seq = keep.reduce((m, e) => Math.max(m, e.seq), 0);
    this.loaded = true;
    this.emit();
  }

  /** Save an entry on the phone. Resolves once it is stored. */
  async add<K extends EntryKind>(
    kind: K,
    payload: PayloadByKind[K],
    opts: { id?: string; blob?: Blob; local?: OutboxEntry['local']; createdAt?: string; holdMs?: number } = {},
  ): Promise<OutboxEntry<K>> {
    const ownerId = this.deps.ownerId();
    if (!ownerId) throw new Error('not signed in');
    if (!this.loaded) await this.load();
    const id = opts.id ?? newId();
    const existing = this.entries.find((e) => e.id === id);
    if (existing) return existing as OutboxEntry<K>; // same entry added twice: keep one
    const entry: OutboxEntry<K> = {
      id,
      seq: ++this.seq,
      ownerId,
      kind,
      createdAt: opts.createdAt ?? this.now(),
      payload,
      hasBlob: opts.blob ? true : undefined,
      local: opts.local,
      state: 'queued',
      attempts: 0,
    };
    if (opts.holdMs) entry.holdUntil = new Date(new Date(this.now()).getTime() + opts.holdMs).toISOString();
    // Blob first: an entry must never exist without its file.
    if (opts.blob) await this.deps.store.put('blobs', id, opts.blob);
    await this.deps.store.put('outbox', id, entry);
    this.entries.push(entry);
    this.emit();
    return entry;
  }

  pending(ownerId = this.deps.ownerId()): OutboxEntry[] {
    return this.entries.filter((e) => e.state === 'queued' && e.ownerId === ownerId);
  }

  /** Entries on this phone that belong to someone else and are still waiting. */
  othersPending(): OutboxEntry[] {
    const me = this.deps.ownerId();
    return this.entries.filter((e) => e.state === 'queued' && e.ownerId !== me);
  }

  /** Send everything that is waiting. Safe to call as often as you like. */
  flush(): Promise<FlushResult> {
    if (this.flushing) return this.flushing;
    const run = async () => {
      if (!this.loaded) await this.load();
      const lock = this.deps.withLock ?? (<T,>(fn: () => Promise<T>) => fn());
      return lock(() => this.flushLocked());
    };
    this.flushing = run().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private async flushLocked(): Promise<FlushResult> {
    const res: FlushResult = { sent: 0, rejected: 0, remaining: 0, stopped: null };
    const owner = this.deps.ownerId();
    if (!owner) {
      res.stopped = 'auth';
    } else {
      // Loop on the live list so entries added while sending go out in the same run.
      // One entry at a time, and never while an entry is being amended (see exclusive()).
      while (await this.exclusive(() => this.step(owner, res))) {
        /* next entry */
      }
    }
    res.remaining = this.pending(owner).length;
    this.lastStop = res.stopped;
    this.emit();
    return res;
  }

  /** Sends the next waiting entry. Returns false when the run should stop. */
  private async step(owner: string, res: FlushResult): Promise<boolean> {
    // Someone else may have signed in on this phone while the last entry was on its way.
    // Their sign-in must never carry this person's entries: stop this run at once.
    if (this.deps.ownerId() !== owner) {
      res.stopped = 'auth';
      return false;
    }
    const next = this.entries.find((e) => e.state === 'queued' && e.ownerId === owner);
    if (!next) return false;
    // Another tab may have sent it already: trust what is stored.
    const stored = await this.deps.store.get<OutboxEntry>('outbox', next.id);
    if (!stored) {
      this.entries = this.entries.filter((e) => e.id !== next.id);
      return true;
    }
    if (stored.state !== 'queued') {
      this.replace(stored);
      return true;
    }
    if (stored.holdUntil && stored.holdUntil > this.now()) {
      // Still being completed (e.g. waiting a moment for a location fix). Keep order: wait.
      res.held = true;
      return false;
    }
    const blob = stored.hasBlob ? await this.deps.store.get<Blob>('blobs', stored.id) : undefined;
    let result: SendResult;
    try {
      result = await this.deps.send(stored, blob);
    } catch (err) {
      result = { ok: false, reason: 'network', message: String((err as Error)?.message ?? err) };
    }
    const updated: OutboxEntry = { ...stored, attempts: stored.attempts + 1 };
    if (result.ok) {
      updated.state = 'sent';
      updated.sentAt = this.now();
      updated.duplicate = result.duplicate || undefined;
      updated.lastError = undefined;
      await this.deps.store.put('outbox', updated.id, updated);
      if (updated.hasBlob) await this.deps.store.del('blobs', updated.id);
      this.replace(updated);
      res.sent++;
      return true;
    }
    updated.lastError = result.message ?? result.reason;
    if (result.reason === 'rejected') {
      updated.state = 'rejected';
      await this.deps.store.put('outbox', updated.id, updated);
      this.replace(updated);
      res.rejected++;
      return true;
    }
    await this.deps.store.put('outbox', updated.id, updated);
    this.replace(updated);
    res.stopped = result.reason;
    return false;
  }

  /**
   * Runs fn alone: sending an entry and amending an entry never overlap, so an amend can
   * never be written over an entry that was sent in between its check and its write.
   */
  private locked<T>(fn: () => Promise<T>): Promise<T> {
    return this.deps.withLock ? this.deps.withLock(fn) : fn();
  }

  private gate: Promise<unknown> = Promise.resolve();
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.gate.then(fn, fn);
    this.gate = run.catch(() => undefined);
    return run;
  }

  private replace(e: OutboxEntry) {
    const i = this.entries.findIndex((x) => x.id === e.id);
    if (i >= 0) this.entries[i] = e;
    this.emit();
  }

  /** Put a rejected entry back in line (after the person has been told why). */
  async retry(id: string): Promise<void> {
    const e = this.entries.find((x) => x.id === id);
    if (!e || e.state !== 'rejected') return;
    const updated: OutboxEntry = { ...e, state: 'queued', lastError: undefined };
    await this.deps.store.put('outbox', id, updated);
    this.replace(updated);
  }

  /**
   * Complete an entry that was added on hold, then release it.
   * Does nothing if the hold already ran out and the entry may have been sent.
   */
  amend<K extends EntryKind>(id: string, patch: Partial<PayloadByKind[K]>): Promise<boolean> {
    // Under the same cross-tab lock as sending, so another tab cannot send this entry in between.
    return this.locked(() => this.exclusive(() => this.amendNow<K>(id, patch)));
  }

  private async amendNow<K extends EntryKind>(id: string, patch: Partial<PayloadByKind[K]>): Promise<boolean> {
    const stored = await this.deps.store.get<OutboxEntry>('outbox', id);
    if (!stored || stored.state !== 'queued' || !stored.holdUntil || stored.holdUntil <= this.now()) {
      return false;
    }
    const updated: OutboxEntry = { ...stored, payload: { ...(stored.payload as object), ...patch } as unknown as OutboxEntry['payload'], holdUntil: undefined };
    await this.deps.store.put('outbox', id, updated);
    this.replace(updated);
    return true;
  }

  /** Release a hold without changing the entry. */
  release(id: string): Promise<void> {
    return this.locked(() => this.exclusive(() => this.releaseNow(id)));
  }

  private async releaseNow(id: string): Promise<void> {
    const stored = await this.deps.store.get<OutboxEntry>('outbox', id);
    if (!stored || stored.state !== 'queued' || !stored.holdUntil) return;
    const updated: OutboxEntry = { ...stored, holdUntil: undefined };
    await this.deps.store.put('outbox', id, updated);
    this.replace(updated);
  }

  blob(id: string): Promise<Blob | undefined> {
    return this.deps.store.get<Blob>('blobs', id);
  }
}

/** Seconds to wait before the next automatic try. */
export function backoffSeconds(failures: number): number {
  const steps = [5, 15, 30, 60, 120, 300];
  return steps[Math.min(Math.max(failures, 1), steps.length) - 1];
}
