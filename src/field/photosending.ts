/** Sends the photos of stored logs, one at a time. Each has its own id, so a second try can never be kept twice. */
import type { WriteReceipt } from '../api/contracts.ts';
import { GatewayProblem, problemFrom } from '../api/errors.ts';
import { canTryLater } from './outbox.ts';
import type { OutboxResult } from './outbox.ts';
import type { Lock, RecordList } from './store.ts';
import type { LogRecord, PhotoRef, PhotoSend } from './types.ts';

const KINDS: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif',
};

/** What the office takes as a photo. */
export const OFFICE_KINDS = ['image/jpeg', 'image/png', 'image/webp'];
export const OFFICE_MAX_BYTES = 20 * 1024 * 1024;

/** Some phones give a photo no type. */
export const photoType = (name: string, type: string): string => (
  type || KINDS[name.split('.').at(-1)!.toLowerCase()] || 'application/octet-stream'
);

export interface PhotoCount {
  atOffice: number;
  total: number;
  /** Tried, and not going again by themselves. */
  stuck: number;
}

const sendOf = (log: LogRecord, { id }: PhotoRef): PhotoSend | undefined => log.photoSends?.[id];

export function photoCount(log: LogRecord): PhotoCount {
  const sends = log.form.photos.map((photo) => sendOf(log, photo)?.state);
  return {
    atOffice: sends.filter((state) => state === 'stored').length,
    total: sends.length,
    stuck: sends.filter((state) => state === 'refused' || state === 'received').length,
  };
}

export const photosToSend = (log: LogRecord): PhotoRef[] => (
  log.state === 'stored' && log.officeId
    ? log.form.photos.filter((photo) => (sendOf(log, photo)?.state ?? 'waiting') === 'waiting')
    : []
);

export interface PhotoOptions {
  list: RecordList<LogRecord>;
  read: (id: string) => Promise<Blob | null>;
  send: (logId: string, photo: { id: string; name: string; blob: Blob }, token: string) => Promise<WriteReceipt>;
  getToken: () => Promise<string>;
  lock: Lock;
}

export function sendPhotos({ list, read, send, getToken, lock }: PhotoOptions): Promise<OutboxResult> {
  const note = (logId: string, photoId: string, change: PhotoSend) => list.update((logs) => logs.map((log) => (
    log.id === logId ? { ...log, photoSends: { ...log.photoSends, [photoId]: change } } : log
  )));

  return lock(`photos:${list.key}`, async () => {
    let sent = 0;
    for (;;) {
      const log = list.read().find((each) => photosToSend(each).length > 0);
      if (!log) return { sent, stoppedBy: null };
      const photo = photosToSend(log)[0];
      try {
        const blob = await read(photo.id);
        if (!blob) throw new GatewayProblem({ kind: 'invalid', code: 'PHOTO_GONE' });
        if (!OFFICE_KINDS.includes(photoType(photo.name, blob.type))) throw new GatewayProblem({ kind: 'invalid', code: 'PHOTO_KIND' });
        const receipt = await send(log.officeId, { ...photo, blob }, await getToken());
        await note(log.id, photo.id, { state: receipt.stored ? 'stored' : 'received', officeId: receipt.officeId, problem: null });
        sent += 1;
      } catch (error) {
        const problem = problemFrom(error);
        if (canTryLater(problem)) return { sent, stoppedBy: problem };
        await note(log.id, photo.id, { state: 'refused', officeId: '', problem });
      }
    }
  });
}
