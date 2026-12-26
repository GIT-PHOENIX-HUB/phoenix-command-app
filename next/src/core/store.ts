// Tiny storage interface: named collections of key → value.
// The phone uses IndexedDB (idbStore.ts); unit tests use MemoryStore.

export type Collection = 'outbox' | 'blobs' | 'cache' | 'drafts';
export const COLLECTIONS: Collection[] = ['outbox', 'blobs', 'cache', 'drafts'];

export interface Store {
  get<T>(coll: Collection, key: string): Promise<T | undefined>;
  put<T>(coll: Collection, key: string, value: T): Promise<void>;
  del(coll: Collection, key: string): Promise<void>;
  all<T>(coll: Collection): Promise<T[]>;
  clear(coll: Collection): Promise<void>;
}

export class MemoryStore implements Store {
  private data = new Map<Collection, Map<string, unknown>>();
  private coll(c: Collection) {
    let m = this.data.get(c);
    if (!m) this.data.set(c, (m = new Map()));
    return m;
  }
  async get<T>(c: Collection, key: string) {
    const v = this.coll(c).get(key);
    return v === undefined ? undefined : (clone(v) as T);
  }
  async put<T>(c: Collection, key: string, value: T) {
    this.coll(c).set(key, clone(value));
  }
  async del(c: Collection, key: string) {
    this.coll(c).delete(key);
  }
  async all<T>(c: Collection) {
    return [...this.coll(c).values()].map((v) => clone(v) as T);
  }
  async clear(c: Collection) {
    this.coll(c).clear();
  }
}

function clone<T>(v: T): T {
  if (typeof Blob !== 'undefined' && v instanceof Blob) return v;
  return structuredClone(v);
}
