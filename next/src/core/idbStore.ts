import { COLLECTIONS, type Collection, type Store } from './store';

const DB_NAME = 'phoenix-command-next';
const DB_VERSION = 1;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export class IdbStore implements Store {
  private dbp: Promise<IDBDatabase> | null = null;

  constructor(private factory: IDBFactory = indexedDB, private name = DB_NAME) {}

  private db(): Promise<IDBDatabase> {
    if (!this.dbp) {
      this.dbp = new Promise((resolve, reject) => {
        const open = this.factory.open(this.name, DB_VERSION);
        open.onupgradeneeded = () => {
          for (const c of COLLECTIONS) {
            if (!open.result.objectStoreNames.contains(c)) open.result.createObjectStore(c);
          }
        };
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      this.dbp.catch(() => (this.dbp = null));
    }
    return this.dbp;
  }

  private async tx<T>(c: Collection, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.db();
    return new Promise<T>((resolve, reject) => {
      const t = db.transaction(c, mode);
      const r = fn(t.objectStore(c));
      let result: T;
      r.onsuccess = () => (result = r.result);
      // Resolve only when the transaction has committed, so "saved" means saved.
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  get<T>(c: Collection, key: string) {
    return this.tx<T | undefined>(c, 'readonly', (s) => s.get(key));
  }
  async put<T>(c: Collection, key: string, value: T) {
    await this.tx(c, 'readwrite', (s) => s.put(value, key));
  }
  async del(c: Collection, key: string) {
    await this.tx(c, 'readwrite', (s) => s.delete(key));
  }
  all<T>(c: Collection) {
    return this.tx<T[]>(c, 'readonly', (s) => s.getAll());
  }
  async clear(c: Collection) {
    await this.tx(c, 'readwrite', (s) => s.clear());
  }
}

export { req as _req };
