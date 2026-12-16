/** Photos kept on this device, at full size. They are added, never removed. */

const DATABASE = 'phoenix-command';
const STORE = 'photos';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function keepPhoto(photo: { id: string; name: string; person: string; blob: Blob }): Promise<void> {
  const database = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const work = database.transaction(STORE, 'readwrite');
      work.objectStore(STORE).put({ ...photo, keptAt: new Date().toISOString() });
      work.oncomplete = () => resolve();
      work.onerror = () => reject(work.error);
      work.onabort = () => reject(work.error);
    });
  } finally {
    database.close();
  }
}

export async function readPhoto(id: string): Promise<Blob | null> {
  const database = await open();
  try {
    return await new Promise<Blob | null>((resolve, reject) => {
      const request = database.transaction(STORE).objectStore(STORE).get(id);
      request.onsuccess = () => resolve(request.result?.blob ?? null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}
