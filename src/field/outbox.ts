/** Sends what is waiting on this device, oldest first, one at a time. */
import type { WriteReceipt } from '../api/contracts.ts';
import { problemFrom } from '../api/errors.ts';
import type { Problem, ProblemKind } from '../api/errors.ts';
import type { Lock, RecordList } from './store.ts';
import type { Sendable } from './types.ts';

/** These say nothing is wrong with the record itself, so it waits and the run ends. */
export const TRY_LATER: ReadonlySet<ProblemKind> = new Set([
  'offline', 'timeout', 'signin', 'refused', 'busy', 'down', 'missing', 'unreadable',
]);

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
  /** Records that may not go yet, because of one before them. */
  holds?: (records: T[]) => Set<string>;
}

export interface OutboxResult {
  sent: number;
  /** Why the run ended with records still waiting, if it did. */
  stoppedBy: Problem | null;
}

export function sendWaiting<T extends Sendable>(options: OutboxOptions<T>): Promise<OutboxResult> {
  const { list, send, getToken, lock, now = () => new Date(), momentOf, onAnswer, holds } = options;

  const patch = (id: string, change: Partial<Sendable>) => list.update((records) => (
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
        await patch(next.id, { tries: next.tries + 1, lastTryAt: now().toISOString() });
        const asked = now().getTime();
        const receipt = await send(next, token);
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
          ...(receipt.officeLook ? { officeLook: true } : {}),
        });
        sent += 1;
        await onAnswer?.(next, receipt, asked, answered);
      } catch (error) {
        const problem = problemFrom(error);
        if (TRY_LATER.has(problem.kind)) {
          await patch(next.id, { problem });
          return { sent, stoppedBy: problem };
        }
        await patch(next.id, { state: 'refused', problem });
      }
    }
  });
}
