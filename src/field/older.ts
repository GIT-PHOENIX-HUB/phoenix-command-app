/**
 * Records this device kept under a username, before workers were told apart by
 * their tenant and object id. A username can be given to somebody else, so
 * nothing here proves whose they are. The app never sends them, never counts
 * them and never lets anybody take them over. It only shows that they are here
 * and makes a copy for the office, where a person decides whose they are.
 */
import { DRAFT_KEY, readDraft } from './draft.ts';
import { emptyLog, isStarted } from './log.ts';
import { recordList } from './store.ts';
import type { KeyValue } from './store.ts';
import type { LogForm, LogRecord, Punch } from './types.ts';

export interface Older {
  username: string;
  punches: Punch[];
  logs: LogRecord[];
  /** The log that was being written. */
  draft: LogForm | null;
  first: string | null;
  last: string | null;
}

const KINDS = ['phoenix-punches:', 'phoenix-logs:', DRAFT_KEY];

export function olderRecords(storage: KeyValue & Pick<Storage, 'length' | 'key'>): Older[] {
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index) ?? '');
  const names = KINDS.flatMap((kind) => keys.filter((key) => key.startsWith(kind)).map((key) => key.slice(kind.length)));
  // An id has a slash between the tenant and the person. No username has one.
  return [...new Set(names)].filter((name) => name && !name.includes('/')).sort().flatMap((username) => {
    const punches = recordList<Punch>(storage, `phoenix-punches:${username}`).read();
    const logs = recordList<LogRecord>(storage, `phoenix-logs:${username}`).read();
    const { form } = readDraft(storage, username, emptyLog({ name: '', job: null, now: new Date() }));
    const draft = isStarted(form) ? form : null;
    if (!punches.length && !logs.length && !draft) return [];
    const times = [...punches.map((punch) => punch.at), ...logs.map((log) => log.writtenAt)].sort();
    return [{ username, punches, logs, draft, first: times[0] ?? null, last: times.at(-1) ?? null }];
  });
}

export const olderCount = (older: Older[]): number => (
  older.reduce((sum, { punches, logs, draft }) => sum + punches.length + logs.length + Number(draft !== null), 0)
);
