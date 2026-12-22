/** What a sign-out leaves behind on this device. */
import { isStarted } from './log.ts';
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
  /** Photos are never sent. */
  photos: number;
}

export function leaving(punches: Punch[], logs: LogRecord[], form: LogForm): Leaving {
  const unsent = (record: Sendable) => ['needs_place', 'waiting', 'refused'].includes(record.state);
  const notKept = (record: Sendable) => record.state === 'received';
  const photos = new Set([form, ...logs.map((log) => log.form)].flatMap((each) => each.photos.map((photo) => photo.id)));
  return {
    unsentPunches: punches.filter(unsent).length,
    unsentLogs: logs.filter(unsent).length,
    notKeptPunches: punches.filter(notKept).length,
    notKeptLogs: logs.filter(notKept).length,
    draft: isStarted(form),
    photos: photos.size,
  };
}

/** True when the last answer about this kind of record was that the office stored it. */
export function officeKeeps(records: Sendable[]): boolean {
  return records.filter((record) => record.state === 'stored' || record.state === 'received').at(-1)?.state === 'stored';
}
