/** Lists kept on this device. Records are added and updated, never removed. */

export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type Lock = <T>(name: string, work: () => Promise<T> | T) => Promise<T>;

const chains = new Map<string, Promise<unknown>>();

const oneTabLock: Lock = (name, work) => {
  const result = (chains.get(name) ?? Promise.resolve()).then(() => work());
  chains.set(name, result.catch(() => undefined));
  return result as Promise<any>;
};

/** Where windows of the app see which of them holds a lock. */
export interface LeaseStore {
  /** Takes or renews, in one step no other window can split. False when somebody else holds it. */
  take(name: string, holder: string, now: number, until: number): Promise<boolean>;
  release(name: string, holder: string): Promise<void>;
}

/** A lock for browsers without Web Locks. A window that dies frees it when its lease runs out. */
export function leaseLock(store: LeaseStore, { leaseMs = 15_000, retryMs = 60 } = {}): Lock {
  return async (name, work) => {
    const holder = crypto.randomUUID();
    const take = () => store.take(name, holder, Date.now(), Date.now() + leaseMs);
    try {
      while (!(await take())) await new Promise((resolve) => { setTimeout(resolve, retryMs); });
    } catch {
      // No lease store here, as in some private windows. A punch must not wait for one.
      return work();
    }
    const renew = setInterval(() => void take().catch(() => undefined), leaseMs / 3);
    try {
      return await work();
    } finally {
      clearInterval(renew);
      await store.release(name, holder).catch(() => undefined);
    }
  };
}

interface Lease {
  name: string;
  holder: string;
  until: number;
}

/** A readwrite transaction runs alone across every window, which makes `take` one step. */
export function databaseLeases(factory: IDBFactory): LeaseStore {
  const open = () => new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open('phoenix-locks', 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('leases', { keyPath: 'name' }); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const change = async (name: string, next: (held: Lease | undefined) => Lease | null): Promise<boolean> => {
    const database = await open();
    try {
      return await new Promise<boolean>((resolve, reject) => {
        const step = database.transaction('leases', 'readwrite');
        const leases = step.objectStore('leases');
        let taken = false;
        const request = leases.get(name);
        request.onsuccess = () => {
          const lease = next(request.result as Lease | undefined);
          taken = lease !== null;
          if (lease) leases.put(lease);
        };
        step.oncomplete = () => resolve(taken);
        step.onerror = () => reject(step.error);
        step.onabort = () => reject(step.error);
      });
    } finally {
      database.close();
    }
  };
  return {
    take: (name, holder, now, until) => change(name, (held) => (
      !held || held.holder === holder || held.until <= now ? { name, holder, until } : null
    )),
    release: async (name, holder) => {
      await change(name, (held) => (held?.holder === holder ? { name, holder, until: 0 } : null));
    },
  };
}

/** One holder at a time across every open window. */
export const deviceLock: Lock = (name, work) => {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request(name, async () => work()) as Promise<any>;
  }
  if (typeof indexedDB !== 'undefined') return oneTabLock(name, () => leaseLock(databaseLeases(indexedDB))(name, work));
  return oneTabLock(name, work);
};

export class DeviceFullError extends Error {
  constructor() {
    super('This device could not keep the record');
    this.name = 'DeviceFullError';
  }
}

/** Keeps a copy of a value nobody can read before it is written over. */
export function setAside(storage: KeyValue, key: string): void {
  try {
    storage.setItem(`${key}:unreadable:${Date.now()}`, storage.getItem(key) ?? '');
  } catch {
    throw new DeviceFullError();
  }
}

export interface RecordList<T extends { id: string }> {
  key: string;
  read(): T[];
  /** Runs `change` on the newest copy and keeps what it returns. */
  update(change: (records: T[]) => T[]): Promise<T[]>;
}

export function recordList<T extends { id: string }>(storage: KeyValue, key: string, lock: Lock = deviceLock): RecordList<T> {
  let known: T[] = [];

  const readKept = (): T[] | null => {
    const raw = storage.getItem(key);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as T[];
    } catch {
      // Falls through.
    }
    return null;
  };

  /**
   * The kept list, plus any record this window has seen that is no longer in
   * it. Browsers may show one window an old copy for a moment, and a list
   * written from that copy would be short.
   */
  const read = (): T[] => {
    const kept = readKept() ?? [];
    const ids = new Set(kept.map((record) => record.id));
    known.forEach((record, index) => {
      if (ids.has(record.id)) return;
      const before = kept.findIndex((other) => other.id === known[index - 1]?.id);
      kept.splice(before < 0 && index > 0 ? kept.length : before + 1, 0, record);
      ids.add(record.id);
    });
    known = kept;
    return kept;
  };

  return {
    key,
    read,
    update: (change) => lock(`list:${key}`, () => {
      // An unreadable list is set aside, never written over.
      if (readKept() === null) setAside(storage, key);
      const before = read();
      const after = change(before);
      const kept = new Set(after.map((record) => record.id));
      if (before.some((record) => !kept.has(record.id))) throw new Error('A kept record may not be dropped');
      try {
        storage.setItem(key, JSON.stringify(after));
      } catch {
        throw new DeviceFullError();
      }
      known = after;
      return after;
    }),
  };
}
