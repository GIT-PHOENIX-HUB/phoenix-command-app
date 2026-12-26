/**
 * A punch a full phone could not keep lives only in the open app. When the app
 * closes before the office has it, the punch is gone. This is the short note
 * that it existed, small enough to fit where the punch did not, so the phone
 * can still say so when it is opened again.
 */
import type { KeyValue } from './store.ts';
import type { Punch, PunchReason } from './types.ts';

export interface LostPunch {
  id: string;
  at: string;
  reason: PunchReason;
  job: string;
}

export const LOST_KEY = 'phoenix-lost:';

type Notes = KeyValue & { removeItem(key: string): void };

const isLost = (value: unknown): value is LostPunch => (
  typeof value === 'object' && value !== null
  && ['id', 'at', 'reason', 'job'].every((name) => typeof (value as Record<string, unknown>)[name] === 'string')
);

export function lostPunches(storage: Pick<KeyValue, 'getItem'>, person: string): LostPunch[] {
  try {
    const saved: unknown = JSON.parse(storage.getItem(`${LOST_KEY}${person}`) ?? '[]');
    return Array.isArray(saved) ? saved.filter(isLost) : [];
  } catch {
    return [];
  }
}

/**
 * Writes down the punches that are only in the open app right now: not kept by
 * the phone and not stored by the office, after the ones an earlier opening of
 * the app lost. With neither, the note is taken away.
 * A phone with no room even for this says nothing more than it did.
 */
/**
 * Room kept back for the note, because the phone is full at the very moment the
 * note is needed. Less than a punch takes, so giving it up never changes
 * whether the phone can keep a punch.
 */
const ROOM_KEY = 'phoenix-lost-room';
const ROOM = 256;
/** As much of a job's number as the room holds beside the time. */
const JOB_LENGTH = 40;

/** Called when the app opens, while there may still be room. */
export function keepRoom(storage: KeyValue): void {
  try {
    if ((storage.getItem(ROOM_KEY) ?? '').length < ROOM) storage.setItem(ROOM_KEY, '.'.repeat(ROOM));
  } catch {
    // No room to spare now.
  }
}

export function noteLost(storage: Notes, person: string, onlyInApp: Punch[], earlier: LostPunch[] = []): void {
  const now = onlyInApp.map(({ id, at, reason, job }): LostPunch => ({ id, at, reason, job: (job?.id ?? '').slice(0, JOB_LENGTH) }));
  const all = [...earlier.filter((lost) => !now.some((punch) => punch.id === lost.id)), ...now];
  const key = `${LOST_KEY}${person}`;
  try {
    if (all.length === 0) {
      storage.removeItem(key);
      keepRoom(storage);
      return;
    }
    try {
      storage.setItem(key, JSON.stringify(all));
    } catch {
      storage.removeItem(ROOM_KEY);
      // The room holds one punch for certain. The newest is the one nobody has been told about.
      try {
        storage.setItem(key, JSON.stringify(all));
      } catch {
        storage.setItem(key, JSON.stringify(all.slice(-1)));
      }
    }
  } catch {
    // No room for the note either.
  }
}
