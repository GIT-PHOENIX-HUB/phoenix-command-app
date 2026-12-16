/** Lists kept on this device. Records are added and updated, never removed. */

export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type Lock = <T>(name: string, work: () => Promise<T> | T) => Promise<T>;

const chains = new Map<string, Promise<unknown>>();

/** One holder at a time across every open tab, or within this tab on older browsers. */
export const deviceLock: Lock = (name, work) => {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request(name, async () => work()) as Promise<any>;
  }
  const result = (chains.get(name) ?? Promise.resolve()).then(() => work());
  chains.set(name, result.catch(() => undefined));
  return result as Promise<any>;
};

export class DeviceFullError extends Error {
  constructor() {
    super('This device could not keep the record');
    this.name = 'DeviceFullError';
  }
}

export interface RecordList<T extends { id: string }> {
  key: string;
  read(): T[];
  /** Runs `change` on the newest copy and keeps what it returns. */
  update(change: (records: T[]) => T[]): Promise<T[]>;
}

export function recordList<T extends { id: string }>(storage: KeyValue, key: string, lock: Lock = deviceLock): RecordList<T> {
  const read = (): T[] => {
    const raw = storage.getItem(key);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as T[];
    } catch {
      // Falls through: an unreadable list is set aside by `update`, never written over.
    }
    return [];
  };

  return {
    key,
    read,
    update: (change) => lock(`list:${key}`, () => {
      const raw = storage.getItem(key);
      const before = read();
      if (raw && before.length === 0 && raw !== '[]') storage.setItem(`${key}:unreadable:${Date.now()}`, raw);
      const after = change(before);
      const kept = new Set(after.map((record) => record.id));
      if (before.some((record) => !kept.has(record.id))) throw new Error('A kept record may not be dropped');
      try {
        storage.setItem(key, JSON.stringify(after));
      } catch {
        throw new DeviceFullError();
      }
      return after;
    }),
  };
}
