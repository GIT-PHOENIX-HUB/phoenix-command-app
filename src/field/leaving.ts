/** What a sign-out leaves behind on this device. */
import { isStarted } from './log.ts';
import { photoCount } from './photosending.ts';
import { fileCount } from './attachments.ts';
import type { RequestRecord } from './requests.ts';
import type { LogForm, LogRecord, Punch, Sendable } from './types.ts';

export interface Leaving {
  /** Never reached the office. */
  unsentPunches: number;
  unsentLogs: number;
  /** Sent, but the office said it does not keep them. */
  notKeptPunches: number;
  notKeptLogs: number;
  /** A log still being written. */
  draft: boolean;
  /** Not at the office yet, of logs and of requests. */
  photos: number;
  /** Voice notes that are not at the office yet. */
  voice: number;
  /** Requests the office has not stored. */
  requests: number;
}

export function leaving(punches: Punch[], logs: LogRecord[], form: LogForm | null, requests: RequestRecord[] = []): Leaving {
  const notAtOffice = (files: { id: string }[], sends: Parameters<typeof fileCount>[1]) => files.length - fileCount(files, sends).atOffice;
  const unsent = (record: Sendable) => ['needs_place', 'waiting', 'refused', 'held'].includes(record.state);
  const notKept = (record: Sendable) => record.state === 'received';
  return {
    unsentPunches: punches.filter(unsent).length,
    unsentLogs: logs.filter(unsent).length,
    notKeptPunches: punches.filter(notKept).length,
    notKeptLogs: logs.filter(notKept).length,
    draft: form !== null && isStarted(form),
    photos: logs.reduce((sum, log) => sum + log.form.photos.length - photoCount(log).atOffice, form?.photos.length ?? 0)
      + requests.reduce((sum, request) => sum + notAtOffice(request.form.photos, request.photoSends), 0),
    voice: logs.reduce((sum, log) => sum + notAtOffice(log.form.voice ?? [], log.voiceSends), form?.voice?.length ?? 0)
      + requests.reduce((sum, request) => sum + notAtOffice(request.form.voice, request.voiceSends), 0),
    requests: requests.filter((request) => request.state !== 'stored').length,
  };
}

/** How many records would be lost with this device. Notes that the office never gets are not counted. */
export const onlyHere = (left: Leaving): number => (
  left.unsentPunches + left.unsentLogs + left.notKeptPunches + left.notKeptLogs + Number(left.draft) + left.photos + left.voice + left.requests
);

/** True when the last answer about this kind of record was that the office stored it. */
export function officeKeeps(records: Sendable[]): boolean {
  return records.filter((record) => record.state === 'stored' || record.state === 'received').at(-1)?.state === 'stored';
}
