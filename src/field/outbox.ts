/** Sends what is waiting on this device, oldest first, one at a time. */
import type { WriteReceipt } from '../api/contracts.ts';
import { problemFrom } from '../api/errors.ts';
import type { Problem, ProblemKind } from '../api/errors.ts';
import type { Lock, RecordList } from './store.ts';
import type { Sendable } from './types.ts';

/** These say nothing is wrong with the record itself, so it waits and the run ends. */
const TRY_LATER: ReadonlySet<ProblemKind> = new Set([
  'offline', 'timeout', 'signin', 'refused', 'busy', 'down', 'missing', 'unreadable',
]);
/** True also for anything the office itself says to try again later. */
export const canTryLater = (problem: Problem): boolean => TRY_LATER.has(problem.kind) || problem.retryAfter !== null;

const KEPT_TIME_TOLERANCE_MS = 2 * 60_000;

export interface OutboxOptions<T extends Sendable> {
  list: RecordList<T>;
  send: (record: T, token: string) => Promise<WriteReceipt>;
  getToken: () => Promise<string>;
  lock: Lock;
  now?: () => Date;
  /** The moment the record is about, when the gateway ought to keep it. */
  momentOf?: (record: T) => string;
  /** Runs on every answer, before the next record is picked. `asked` and `answered` are this device's times around it. */
  onAnswer?: (record: T, receipt: WriteReceipt, asked: number, answered: number) => Promise<void>;
  /**
   * Fixes what may still change in a record at its first try. When an answer is
   * lost the office may have the record, and it takes one id with one content.
   * A refusal sets it free.
   */
  freeze?: (record: T) => Partial<T>;
  thaw?: Partial<T>;
  /** Records that may not go yet, because of one before them. */
  holds?: (records: T[]) => Set<string>;
}

export interface OutboxResult {
  sent: number;
  /** Why the run ended with records still waiting, if it did. */
  stoppedBy: Problem | null;
}

export function sendWaiting<T extends Sendable>(options: OutboxOptions<T>): Promise<OutboxResult> {
  const { list, send, getToken, lock, now = () => new Date(), momentOf, onAnswer, freeze, thaw, holds } = options;

  const patch = (id: string, change: Partial<T> | Partial<Sendable>) => list.update((records) => (
    records.map((record) => (record.id === id ? { ...record, ...change } : record))
  ));

  return lock(`send:${list.key}`, async () => {
    let sent = 0;
    let token: string | null = null;
    const settled = new Set<string>();

    for (;;) {
      // Order matters: an "out" must not reach the office before its "in".
      const records = list.read();
      const held = holds?.(records);
      const next = records.find((record) => (
        !settled.has(record.id) && !held?.has(record.id) && (record.state === 'waiting' || record.state === 'needs_place')
      ));
      if (!next || next.state === 'needs_place') return { sent, stoppedBy: null };
      settled.add(next.id);

      try {
        if (token === null) token = await getToken();
        const frozen = freeze?.(next) ?? {};
        await patch(next.id, { ...frozen, tries: next.tries + 1, lastTryAt: now().toISOString() });
        const asked = now().getTime();
        const receipt = await send({ ...next, ...frozen }, token);
        const answered = now().getTime();
        const moment = momentOf?.(next);
        const moved = Boolean(moment && receipt.keptAt
          && Math.abs(Date.parse(receipt.keptAt) - Date.parse(moment)) > KEPT_TIME_TOLERANCE_MS);
        await patch(next.id, {
          state: receipt.stored ? 'stored' : 'received',
          sentAt: now().toISOString(),
          officeId: receipt.officeId,
          officeTime: moved ? receipt.keptAt : null,
          problem: null,
          ...(receipt.stored ? {} : thaw),
          ...(receipt.officeLook ? { officeLook: true } : {}),
        });
        sent += 1;
        await onAnswer?.(next, receipt, asked, answered);
      } catch (error) {
        const problem = problemFrom(error);
        if (canTryLater(problem)) {
          await patch(next.id, { problem });
          return { sent, stoppedBy: problem };
        }
        await patch(next.id, { ...thaw, state: 'refused', problem });
      }
    }
  });
}
