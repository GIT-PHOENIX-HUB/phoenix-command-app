/**
 * Photos and voice notes kept on this device. A photo is shrunk to a size that
 * fits a job record when it is added. Only photofree.ts removes one, and only
 * after the office has said it stored it.
 */
import { OFFICE_KINDS, OFFICE_MAX_BYTES, photoType } from './photosending.ts';
import { PHOTO_QUALITY, sizeFor } from './photosize.ts';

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

interface KeptPhoto {
  id: string;
  name: string;
  person: string;
  keptAt: string;
  blob: Blob;
  /** The same picture as a JPEG, when the office does not take the original. Kept, so every try sends the same bytes. */
  office?: Blob;
}

async function put(photo: KeptPhoto): Promise<void> {
  const database = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const work = database.transaction(STORE, 'readwrite');
      work.objectStore(STORE).put(photo);
      work.oncomplete = () => resolve();
      work.onerror = () => reject(work.error);
      work.onabort = () => reject(work.error);
    });
  } finally {
    database.close();
  }
}

async function read(id: string): Promise<KeptPhoto | null> {
  const database = await open();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(STORE).objectStore(STORE).get(id);
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}

export const keepPhoto = (photo: Pick<KeptPhoto, 'id' | 'name' | 'person' | 'blob'>): Promise<void> => (
  put({ ...photo, keptAt: new Date().toISOString() })
);

/** A photo, shrunk first when this browser can open it. One it cannot open is kept as it is. */
export async function keepPicture(photo: Pick<KeptPhoto, 'id' | 'name' | 'person' | 'blob'>): Promise<void> {
  await keepPhoto({ ...photo, blob: await shrunk(photo.blob) ?? photo.blob });
}

export async function removePhoto(id: string): Promise<void> {
  const database = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const work = database.transaction(STORE, 'readwrite');
      work.objectStore(STORE).delete(id);
      work.oncomplete = () => resolve();
      work.onerror = () => reject(work.error);
      work.onabort = () => reject(work.error);
    });
  } finally {
    database.close();
  }
}

/** Null when the picture is small enough already, or this browser cannot open it. */
async function shrunk(blob: Blob): Promise<Blob | null> {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { width, height, shrink } = sizeFor(image.naturalWidth, image.naturalHeight);
    if (!shrink) return null;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')!.drawImage(image, 0, 0, width, height);
    const small = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/jpeg', PHOTO_QUALITY); });
    return small && small.size < blob.size ? small : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const readPhoto = async (id: string): Promise<Blob | null> => (await read(id))?.blob ?? null;

/** The most an iPhone can draw at once. */
const MAX_DRAWN_PIXELS = 16_000_000;

/** Null when this browser cannot open the picture. */
async function asJpeg(blob: Blob): Promise<Blob | null> {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, Math.sqrt(MAX_DRAWN_PIXELS / (image.naturalWidth * image.naturalHeight)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(image.naturalWidth * scale);
    canvas.height = Math.floor(image.naturalHeight * scale);
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', 0.92); });
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The photo as the office takes it, or as it is when this browser cannot change it. */
export async function photoForOffice(id: string): Promise<Blob | null> {
  const photo = await read(id);
  if (!photo || photo.office) return photo?.office ?? null;
  const { blob, name } = photo;
  if (OFFICE_KINDS.includes(photoType(name, blob.type)) && blob.size <= OFFICE_MAX_BYTES) return blob;
  const office = await asJpeg(blob);
  if (!office) return blob;
  await put({ ...photo, office });
  return office;
}
