/**
 * A press is aimed at what the worker saw. When the clock's buttons change by
 * themselves (the office's word arrives, a punch is refused, a break grows
 * old), a press in the next moment was aimed at what stood there before. So
 * for a short time no press is taken, and the screen says so.
 */

/** About the time a person needs to see that the buttons are different. */
export const SETTLE_MS = 1_000;

export interface Steady {
  /** What decides the buttons in one place is `key` now. True when that is a change nobody here pressed for. */
  shown(slot: string, key: string, now: number): boolean;
  /** The worker's own press leads to `key`, so that change starts no wait. */
  own(slot: string, key: string): void;
  /** The place is gone from the screen. Its next look is a first one. */
  forget(slot: string): void;
  /** Whether a press at `now` may be taken. */
  taken(now: number): boolean;
}

export function steady(): Steady {
  const keys = new Map<string, string>();
  let movedAt = -Infinity;
  return {
    shown(slot, key, now) {
      const before = keys.get(slot);
      keys.set(slot, key);
      if (before === undefined || before === key) return false;
      movedAt = now;
      return true;
    },
    own(slot, key) {
      keys.set(slot, key);
    },
    forget(slot) {
      keys.delete(slot);
    },
    taken: (now) => now - movedAt >= SETTLE_MS,
  };
}
