/**
 * Sends what is waiting on this device, oldest first, one at a time. One record
 * never stops the ones behind it, except where the order is the point: with
 * `inOrder`, nothing goes past a record that may still arrive.
 */
import type { WriteReceipt } from '../api/contracts.ts';
import { problemFrom } from '../api/errors.ts';
import type { Problem, ProblemKind } from '../api/errors.ts';
import type { Lock, RecordList } from './store.ts';
import type { Sendable } from './types.ts';

/** Nothing else would get through either, so the run ends. */
const NOTHING_GOES: ReadonlySet<ProblemKind> = new Set(['offline', 'signin', 'busy']);
/** The office has no such route, or not for this sign-in. Other routes may still take theirs. */
const ROUTE_SHUT: ReadonlySet<ProblemKind> = new Set(['missing', 'refused']);
/** The phone's own trouble, which says nothing about how the office treats a record. */
const NOT_THE_OFFICE: ReadonlySet<ProblemKind> = new Set(['offline', 'signin']);
/** May be this one record, may be the whole office. Two in a row end the run. */
const MAYBE_ONE: ReadonlySet<ProblemKind> = new Set(['timeout', 'down', 'unreadable']);
const IN_A_ROW = 2;

/** True when nothing is wrong with the record itself, so it stays waiting and is tried again. */
export const canTryLater = (problem: Problem): boolean => (
  NOTHING_GOES.has(problem.kind) || ROUTE_SHUT.has(problem.kind) || MAYBE_ONE.has(problem.kind) || problem.retryAfter !== null
);
export const routeIsShut = (problem: Problem | null | undefined): boolean => Boolean(problem && ROUTE_SHUT.has(problem.kind));
export const nothingGoes = (problem: Problem | null | undefined): boolean => Boolean(problem && NOTHING_GOES.has(problem.kind));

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
  freeze?: (record: T, all: T[]) => Partial<T>;
  thaw?: Partial<T>;
  /** Which of the office's routes takes this record. A route found shut is not asked again in the same run. */
  routeOf?: (record: T) => string;
  /** A record the run may not pass yet. Only for waits with an end: see place.ts and unsigned.ts. */
  stopAt?: (record: T) => boolean;
  /**
   * For records that build on each other, as punches do. A try that ended with
   * no answer may still have arrived, so the run ends there and the same
   * record is tried first at the next one.
   */
  inOrder?: boolean;
  /** With `inOrder`: true for a record that has failed for so long that the ones behind it go on without it. */
  mayPass?: (record: T) => boolean;
  /**
   * Runs when the office has stored a record, on the whole list. It may set
   * records behind that one back to waiting: see `retryAfter` in timeclock.ts.
   */
  again?: (records: T[], stored: T) => T[];
  /**
   * Asked before a record is marked refused. It may answer with what the
   * office holds for that record instead; null leaves it refused. When it
   * cannot find out now it throws, and the record waits.
   */
  settle?: (record: T, problem: Problem, token: string) => Promise<Partial<T> | null>;
}

export interface OutboxResult {
  sent: number;
  /** Why records are still waiting after the run, if any are: the first reason met. */
  stoppedBy: Problem | null;
}

export function sendWaiting<T extends Sendable>(options: OutboxOptions<T>): Promise<OutboxResult> {
  const { list, send, getToken, lock, now = () => new Date(), momentOf, onAnswer, freeze, thaw, routeOf, stopAt, inOrder = false, mayPass, again, settle } = options;

  // How far a record got is never lost to a full device: this window carries it. See store.ts.
  const patch = (id: string, change: Partial<T> | Partial<Sendable>) => list.update((records) => (
    records.map((record) => (record.id === id ? { ...record, ...change } : record))
  ), { carry: true });

  return lock(`send:${list.key}`, async () => {
    let sent = 0;
    let token: string | null = null;
    let stoppedBy: Problem | null = null;
    let failedInARow = 0;
    const settled = new Set<string>();
    const shut = new Map<string, Problem>();

    const requeue = async (storedId: string) => {
      const before = list.read();
      const stored = before.find((record) => record.id === storedId);
      if (!stored || !again) return;
      const after = await list.update((records) => again(records, stored), { carry: true });
      after.forEach((record, index) => { if (record.state === 'waiting' && before[index]?.state !== 'waiting') settled.delete(record.id); });
    };

    for (;;) {
      // Order matters: an "out" should not reach the office before its "in".
      const records = list.read();
      const next = records.find((record) => !settled.has(record.id) && (record.state === 'waiting' || record.state === 'needs_place'));
      if (!next || next.state === 'needs_place' || stopAt?.(next)) return { sent, stoppedBy };
      settled.add(next.id);

      const route = routeOf?.(next);
      const known = route === undefined ? undefined : shut.get(route);
      if (known) {
        await patch(next.id, { problem: known });
        continue;
      }

      let fixed: Partial<T> = {};
      let answer: { receipt: WriteReceipt; asked: number; answered: number } | null = null;
      try {
        if (token === null) token = await getToken();
        const frozen = freeze?.(next, records) ?? {};
        const trying = now().toISOString();
        fixed = { ...frozen, firstTryAt: next.firstTryAt ?? trying } as Partial<T>;
        await patch(next.id, { ...fixed, tries: next.tries + 1, lastTryAt: trying });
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
          ...(receipt.stored ? { officeFlags: receipt.flags ?? [] } : thaw),
          ...(receipt.officeLook ? { officeLook: true } : {}),
          ...(receipt.leftOpen ? { officeLeftOpen: receipt.leftOpen } : {}),
        });
        sent += 1;
        failedInARow = 0;
        answer = { receipt, asked, answered };
        if (receipt.stored && again) await requeue(next.id);
      } catch (error) {
        let problem = problemFrom(error);
        if (!canTryLater(problem) && settle && token !== null) {
          try {
            const held = await settle({ ...next, ...(list.read().find((record) => record.id === next.id) ?? {}) }, problem, token);
            if (held) {
              await patch(next.id, { ...held, sentAt: now().toISOString() });
              sent += 1;
              failedInARow = 0;
              if (again) await requeue(next.id);
              continue;
            }
          } catch (unsettled) {
            problem = problemFrom(unsettled);
          }
        }
        if (!canTryLater(problem)) {
          await patch(next.id, { ...thaw, state: 'refused', problem });
          failedInARow = 0;
          continue;
        }
        await patch(next.id, {
          problem,
          ...(NOT_THE_OFFICE.has(problem.kind) ? {} : { faults: (next.faults ?? 0) + 1, failingSince: next.failingSince ?? now().toISOString() }),
          // Nothing reached the office, so what the record says may still change.
          ...(problem.neverLeft ? Object.fromEntries(Object.keys(fixed).map((name) => [name, next[name as keyof T]])) : {}),
        });
        stoppedBy ??= problem;
        if (NOTHING_GOES.has(problem.kind)) return { sent, stoppedBy: problem };
        if (ROUTE_SHUT.has(problem.kind)) {
          if (route !== undefined) shut.set(route, problem);
          continue;
        }
        const tried = mayPass && list.read().find((record) => record.id === next.id);
        if (tried && mayPass(tried)) continue;
        failedInARow += 1;
        if (inOrder || failedInARow >= IN_A_ROW) return { sent, stoppedBy };
      }
      // After the office's answer is kept. What goes wrong here is this device's trouble and says nothing about the record.
      if (answer) await onAnswer?.(next, answer.receipt, answer.asked, answer.answered);
    }
  });
}
