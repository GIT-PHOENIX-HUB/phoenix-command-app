/** What a sign-out leaves behind on this device. */
import { isStarted } from './log.ts';
import { photoCount } from './photosending.ts';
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
  /** Not at the office yet. */
  photos: number;
}

export function leaving(punches: Punch[], logs: LogRecord[], form: LogForm | null): Leaving {
  const unsent = (record: Sendable) => ['needs_place', 'waiting', 'refused'].includes(record.state);
  const notKept = (record: Sendable) => record.state === 'received';
  return {
    unsentPunches: punches.filter(unsent).length,
    unsentLogs: logs.filter(unsent).length,
    notKeptPunches: punches.filter(notKept).length,
    notKeptLogs: logs.filter(notKept).length,
    draft: form !== null && isStarted(form),
    photos: logs.reduce((sum, log) => sum + log.form.photos.length - photoCount(log).atOffice, form?.photos.length ?? 0),
  };
}

/** How many records would be lost with this device. Notes that the office never gets are not counted. */
export const onlyHere = (left: Leaving): number => (
  left.unsentPunches + left.unsentLogs + left.notKeptPunches + left.notKeptLogs + Number(left.draft) + left.photos
);

/** True when the last answer about this kind of record was that the office stored it. */
export function officeKeeps(records: Sendable[]): boolean {
  return records.filter((record) => record.state === 'stored' || record.state === 'received').at(-1)?.state === 'stored';
}
