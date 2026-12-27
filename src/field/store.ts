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

/**
 * Room kept back for the hours. A browser that has no room for one more record
 * still lets a value get shorter, so a full phone gives up a piece of this and
 * has room for the next punch.
 */
export interface Reserve {
  key: string;
  /** In characters, as browsers count local storage. */
  size: number;
}

/** About twenty punches with everything that is kept about them. */
export const PUNCH_RESERVE: Reserve = { key: 'phoenix-reserve', size: 16_384 };
/** Given up beyond what a record needs, for the small notes written with it. */
const RESERVE_STEP = 512;

export interface RecordList<T extends { id: string }> {
  key: string;
  read(): T[];
  /**
   * Runs `change` on the newest copy and keeps what it returns. With `carry`, a
   * device with no room does not lose the change: this window goes on with it
   * and writes it down at the next change that fits.
   */
  update(change: (records: T[]) => T[], options?: { carry?: boolean }): Promise<T[]>;
  /** The ids of records this window holds that are not written on the device. They are gone when the app closes. */
  notKept(): string[];
}

/**
 * How the app's windows on one device tell each other what the device had no
 * room for, so no window shows a clock the others have moved on from. `null`
 * says that everything is written down again.
 */
export interface Share<T> {
  post(records: T[] | null): void;
  listen(take: (records: T[] | null) => void): void;
}

/** A share between the windows of this browser. Undefined where the browser has none. */
export function windowShare<T>(name: string): Share<T> | undefined {
  if (typeof BroadcastChannel === 'undefined') return undefined;
  const channel = new BroadcastChannel(name);
  return {
    post: (records) => channel.postMessage(records),
    listen: (take) => { channel.onmessage = (event: MessageEvent) => take(event.data as T[] | null); },
  };
}

export function recordList<T extends { id: string }>(storage: KeyValue, key: string, lock: Lock = deviceLock, share?: Share<T>, reserve?: Reserve): RecordList<T> {
  let known: T[] = [];
  /** What this window could not write down, and each record as the device had it then. */
  let carried: { records: T[]; base: Map<string, string> } | null = null;

  const fillReserve = () => {
    if (!reserve) return;
    try {
      if ((storage.getItem(reserve.key) ?? '').length < reserve.size) storage.setItem(reserve.key, '.'.repeat(reserve.size));
    } catch {
      // No room to spare now. It is taken at a later record.
    }
  };
  fillReserve();

  /** Writes the list, on a full device into the room kept back for it. */
  const write = (value: string) => {
    try {
      storage.setItem(key, value);
    } catch (full) {
      const left = reserve ? (storage.getItem(reserve.key) ?? '').length : 0;
      if (!reserve || left === 0) throw full;
      const needed = value.length - (storage.getItem(key) ?? '').length + key.length + RESERVE_STEP;
      storage.setItem(reserve.key, '.'.repeat(Math.max(0, left - Math.max(needed, RESERVE_STEP))));
      try {
        storage.setItem(key, value);
      } catch {
        // This browser counts its room another way.
        storage.setItem(reserve.key, '');
        storage.setItem(key, value);
      }
      return;
    }
    fillReserve();
  };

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
  const baseNow = () => new Map((readKept() ?? []).map((record) => [record.id, JSON.stringify(record)]));
  share?.listen((records) => { carried = records ? { records, base: baseNow() } : null; });

  /** The carried records over the kept ones. A record another window has written since is taken from the device. */
  const withCarried = (kept: T[]): T[] => {
    if (!carried) return kept;
    const { base } = carried;
    const written = new Map(kept.map((record) => [record.id, record]));
    const mine = new Set(carried.records.map((record) => record.id));
    const changedThere = (record: T) => written.has(record.id) && JSON.stringify(written.get(record.id)) !== base.get(record.id);
    return [
      ...carried.records.map((record) => (changedThere(record) ? written.get(record.id)! : record)),
      ...kept.filter((record) => !mine.has(record.id)),
    ];
  };

  const read = (): T[] => {
    const kept = withCarried(readKept() ?? []);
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
    notKept: () => {
      if (!carried) return [];
      const written = new Set((readKept() ?? []).map((record) => record.id));
      return carried.records.filter((record) => !written.has(record.id)).map((record) => record.id);
    },
    update: (change, { carry = false } = {}) => lock(`list:${key}`, () => {
      // An unreadable list is set aside, never written over.
      if (readKept() === null) {
        try {
          setAside(storage, key);
        } catch (error) {
          if (!carry) throw error;
        }
      }
      const before = read();
      const after = change(before);
      const kept = new Set(after.map((record) => record.id));
      if (before.some((record) => !kept.has(record.id))) throw new Error('A kept record may not be dropped');
      try {
        write(JSON.stringify(after));
        if (carried) share?.post(null);
        carried = null;
      } catch {
        if (!carry) throw new DeviceFullError();
        carried = { records: after, base: baseNow() };
        share?.post(after);
      }
      known = after;
      return after;
    }),
  };
}
