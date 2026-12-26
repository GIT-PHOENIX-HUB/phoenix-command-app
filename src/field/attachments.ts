/**
 * Sends the photos and voice notes of records the office has stored, one at a
 * time, each under its own id so a second try can never be kept twice. A file
 * is never removed from the phone, whatever the office answers.
 */
import type { WriteReceipt } from '../api/contracts.ts';
import { GatewayProblem, problemFrom } from '../api/errors.ts';
import { canTryLater, nothingGoes, routeIsShut } from './outbox.ts';
import type { OutboxResult } from './outbox.ts';
import type { Lock, RecordList } from './store.ts';
import type { PhotoSend, Sendable } from './types.ts';

type Sends = Record<string, PhotoSend>;

export interface AttachmentOptions<T extends Sendable, F extends { id: string }> {
  list: RecordList<T>;
  /** Names the lock, so two kinds of file never wait for each other. */
  kind: string;
  files: (record: T) => F[];
  sends: (record: T) => Sends | undefined;
  withSends: (record: T, sends: Sends) => T;
  read: (id: string) => Promise<Blob | null>;
  send: (officeId: string, file: F & { blob: Blob }, token: string) => Promise<WriteReceipt>;
  getToken: () => Promise<string>;
  lock: Lock;
}

export function filesToSend<T extends Sendable, F extends { id: string }>(
  record: T, { files, sends }: Pick<AttachmentOptions<T, F>, 'files' | 'sends'>,
): F[] {
  if (record.state !== 'stored' || !record.officeId) return [];
  return files(record).filter((file) => (sends(record)?.[file.id]?.state ?? 'waiting') === 'waiting');
}

export function sendAttachments<T extends Sendable, F extends { id: string }>(options: AttachmentOptions<T, F>): Promise<OutboxResult> {
  const { list, kind, sends, withSends, read, send, getToken, lock } = options;
  const note = (recordId: string, fileId: string, change: PhotoSend) => list.update((records) => records.map((record) => (
    record.id === recordId ? withSends(record, { ...sends(record), [fileId]: change }) : record
  )));

  return lock(`${kind}:${list.key}`, async () => {
    let sent = 0;
    let stoppedBy: OutboxResult['stoppedBy'] = null;
    const tried = new Set<string>();
    for (;;) {
      let found: { record: T; file: F } | null = null;
      for (const record of list.read()) {
        const file = filesToSend(record, options).find((each) => !tried.has(each.id));
        if (file) { found = { record, file }; break; }
      }
      if (!found) return { sent, stoppedBy };
      const { record, file } = found;
      tried.add(file.id);
      try {
        const blob = await read(file.id);
        if (!blob) throw new GatewayProblem({ kind: 'invalid', code: 'FILE_GONE' });
        const receipt = await send(record.officeId, { ...file, blob }, await getToken());
        await note(record.id, file.id, { state: receipt.stored ? 'stored' : 'received', officeId: receipt.officeId, problem: null });
        sent += 1;
      } catch (error) {
        const problem = problemFrom(error);
        if (!canTryLater(problem)) {
          await note(record.id, file.id, { state: 'refused', officeId: '', problem });
          continue;
        }
        await note(record.id, file.id, { state: 'waiting', officeId: '', problem });
        stoppedBy ??= problem;
        // No route for this kind of file, or no signal: the rest of this kind would get the same answer.
        if (nothingGoes(problem) || routeIsShut(problem)) return { sent, stoppedBy };
      }
    }
  });
}

/** For "try again": every file that is not at the office goes back to waiting. One the office stored is left alone. */
export const sendsToRetry = (sends: Sends | undefined): Sends | undefined => (sends && Object.fromEntries(
  Object.entries(sends).map(([id, sent]) => [id, sent.state === 'stored' ? sent : { ...sent, state: 'waiting' as const, problem: null }]),
));

export interface FileCount {
  atOffice: number;
  total: number;
  /** Tried, and not going again by themselves. */
  stuck: number;
  /** Still on this phone only because the office has no way to take them yet. */
  noRoute: number;
}

export function fileCount(files: { id: string }[], sends: Sends | undefined): FileCount {
  const states = files.map((file) => sends?.[file.id]);
  return {
    atOffice: states.filter((each) => each?.state === 'stored').length,
    total: files.length,
    stuck: states.filter((each) => each?.state === 'refused' || each?.state === 'received').length,
    noRoute: states.filter((each) => each?.state === 'waiting' && routeIsShut(each.problem)).length,
  };
}
