/**
 * Frees the room a photo takes on the phone, once the office has said it
 * stored that photo. A photo with any other answer, or none, is never removed.
 * The record of the photo stays for good.
 */
import type { RequestRecord } from './requests.ts';
import type { RecordList } from './store.ts';
import type { LogRecord, PhotoRef, PhotoSend, Sendable } from './types.ts';

type WithPhotos = Sendable & { photoSends?: Record<string, PhotoSend> };

const photosOf = (record: LogRecord | RequestRecord): PhotoRef[] => record.form.photos;
const confirmed = (record: WithPhotos, id: string): boolean => {
  const sent = record.photoSends?.[id];
  return record.state === 'stored' && sent?.state === 'stored' && sent.officeId !== '';
};

/** The ids of photos the office has confirmed, that are still on the phone and that no record still has to send. */
export function photosToFree(logs: LogRecord[], requests: RequestRecord[]): string[] {
  const records = [...logs, ...requests];
  const stillNeeded = new Set(records.flatMap((record) => photosOf(record).filter(({ id }) => !confirmed(record, id)).map(({ id }) => id)));
  const free = records.flatMap((record) => photosOf(record)
    .filter(({ id }) => confirmed(record, id) && !record.photoSends![id].freed && !stillNeeded.has(id))
    .map(({ id }) => id));
  return [...new Set(free)];
}

const markFreed = <T extends WithPhotos>(freed: Set<string>) => (records: T[]): T[] => records.map((record) => {
  const ids = Object.keys(record.photoSends ?? {}).filter((id) => freed.has(id) && confirmed(record, id));
  if (ids.length === 0) return record;
  const photoSends = { ...record.photoSends };
  for (const id of ids) photoSends[id] = { ...photoSends[id], freed: true };
  return { ...record, photoSends };
});

/** Removes the confirmed photos and notes it. Answers how many were removed. */
export async function freePhotos({ logs, requests, remove }: {
  logs: RecordList<LogRecord>;
  requests: RecordList<RequestRecord>;
  remove: (id: string) => Promise<void>;
}): Promise<number> {
  const freed = new Set<string>();
  for (const id of photosToFree(logs.read(), requests.read())) {
    try {
      await remove(id);
      freed.add(id);
    } catch {
      // Still on the phone, and tried again after the next send.
    }
  }
  if (freed.size === 0) return 0;
  await logs.update(markFreed<LogRecord>(freed));
  await requests.update(markFreed<RequestRecord>(freed));
  return freed.size;
}
