/**
 * A press is aimed at what the worker saw. When the clock's buttons change by
 * themselves (the office's word arrives, a punch is refused, a break grows
 * old), a press in the next moment was aimed at what stood there before. So
 * for a short time no press is taken, and the screen says so.
 *
 * The same after a press that was meant for something else and brought the clock's buttons under the finger: the
 * second tap of two was aimed at what stood there before.
 */

import { DOUBLE_TAP_MS } from './timeclock.ts';

/** About the time a person needs to see that the buttons are different. */
export const SETTLE_MS = 1_000;

/** How long the answer to a press stays when nobody takes it away. It can lie over a button, so it does not stay for good. */
export const ANSWER_MS = 6_000;

export interface Steady {
  /** What decides the buttons in one place is `key` now. True when that is a change nobody here pressed for. */
  shown(slot: string, key: string, now: number): boolean;
  /** The worker's own press leads to `key`, so that change starts no wait, and neither does what it changes in any other place. */
  own(slot: string, key: string): void;
  /** The worker's press made a punch. */
  punched(now: number): void;
  /** What lay under the finger went away or became another screen, so the clock's buttons may lie there now. */
  uncovered(now: number): void;
  /** The place is gone from the screen. Its next look is a first one. */
  forget(slot: string): void;
  /** Whether a press at `now` may be taken. */
  taken(now: number): boolean;
  /** What to say about a press at `now` that may not be taken. Just after a punch it is never that nothing was punched. */
  refusal(now: number): 'not_taken' | 'too_soon';
}

export function steady(): Steady {
  const keys = new Map<string, string>();
  let movedAt = -Infinity;
  let punchedAt = -Infinity;
  return {
    shown(slot, key, now) {
      const before = keys.get(slot);
      keys.set(slot, key);
      if (before === undefined || before === key) return false;
      movedAt = now;
      return true;
    },
    own(slot, key) {
      keys.clear();
      keys.set(slot, key);
    },
    punched(now) {
      punchedAt = now;
    },
    uncovered(now) {
      movedAt = now;
    },
    forget(slot) {
      keys.delete(slot);
    },
    taken: (now) => now - movedAt >= SETTLE_MS,
    refusal: (now) => (now - punchedAt < DOUBLE_TAP_MS ? 'too_soon' : 'not_taken'),
  };
}
