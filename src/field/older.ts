/**
 * Records this device kept under a username, before workers were told apart by
 * their tenant and object id. They are held until somebody with that username
 * signs in and says they are theirs. Nothing is sent before that.
 */
import { readDraft } from './draft.ts';
import { emptyLog, isStarted } from './log.ts';
import type { Owner } from './owner.ts';
import { hasPlace, park } from './parked.ts';
import { DeviceFullError, recordList } from './store.ts';
import type { KeyValue, RecordList } from './store.ts';
import type { LogForm, LogRecord, Punch } from './types.ts';

export interface Older {
  punches: Punch[];
  logs: LogRecord[];
  /** The log that was being written. */
  draft: LogForm | null;
  first: string | null;
  last: string | null;
}

interface Answer {
  /** Whoever said the records are theirs. */
  owner: string | null;
  /** Everyone who said they are not. */
  refusedBy: string[];
}

const OLDER_DRAFT = 'older';
const answerKey = (username: string) => `phoenix-older:${username}`;

function readAnswer(storage: KeyValue, username: string): Answer {
  try {
    const saved = JSON.parse(storage.getItem(answerKey(username)) ?? 'null');
    return {
      owner: typeof saved?.owner === 'string' ? saved.owner : null,
      refusedBy: Array.isArray(saved?.refusedBy) ? saved.refusedBy : [],
    };
  } catch {
    return { owner: null, refusedBy: [] };
  }
}

function keepAnswer(storage: KeyValue, username: string, answer: Answer): void {
  try {
    storage.setItem(answerKey(username), JSON.stringify(answer));
  } catch {
    throw new DeviceFullError();
  }
}

/** What waits for this worker's answer, or what a claim that was cut short left behind. Null when there is nothing. */
export function olderRecords(storage: KeyValue, { id, username }: Owner): Older | null {
  if (!username) return null;
  const answer = readAnswer(storage, username);
  if ((answer.owner ?? id) !== id || answer.refusedBy.includes(id)) return null;
  const left = <T extends { id: string }>(kind: string): T[] => {
    const own = new Set(recordList<T>(storage, `phoenix-${kind}:${id}`).read().map((record) => record.id));
    return recordList<T>(storage, `phoenix-${kind}:${username}`).read().filter((record) => !own.has(record.id));
  };
  const punches = left<Punch>('punches');
  const logs = left<LogRecord>('logs');
  const { form } = readDraft(storage, username, emptyLog({ name: '', job: null, now: new Date() }));
  const draft = isStarted(form) && !hasPlace(storage, id, OLDER_DRAFT) ? form : null;
  if (!punches.length && !logs.length && !draft) return null;
  const times = [...punches.map((punch) => punch.at), ...logs.map((log) => log.writtenAt)].sort();
  return { punches, logs, draft, first: times[0] ?? null, last: times.at(-1) ?? null };
}

/** The worker says they are theirs. The old copies stay where they are. */
export async function claimOlder(
  storage: KeyValue,
  person: Owner,
  lists: { punches: RecordList<Punch>; logs: RecordList<LogRecord> },
): Promise<void> {
  const username = person.username ?? '';
  const answer = readAnswer(storage, username);
  if (answer.owner !== null && answer.owner !== person.id) throw new Error('These records are somebody else\'s');
  const older = olderRecords(storage, person);
  if (!older) return;
  // First, so a second worker on this device can never be offered them as well.
  keepAnswer(storage, username, { ...answer, owner: person.id });
  await lists.punches.update((own) => [...older.punches, ...own]);
  await lists.logs.update((own) => [...older.logs, ...own]);
  if (older.draft) park(storage, person.id, OLDER_DRAFT, older.draft);
}

/** The worker says they are not. They stay locked for whoever they belong to. */
export function refuseOlder(storage: KeyValue, { id, username }: Owner): void {
  if (!username) return;
  const answer = readAnswer(storage, username);
  keepAnswer(storage, username, { ...answer, refusedBy: [...new Set([...answer.refusedBy, id])] });
}
