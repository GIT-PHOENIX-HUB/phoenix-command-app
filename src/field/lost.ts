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

/** Punches in the note that it had no room to name. The first element of the note, when there are any. */
interface Unnamed {
  /** Lost by an earlier opening of the app than the last punch in the note. */
  before?: number;
  /** Held by the same open app as the last punch in the note. */
  beside?: number;
  /** The id of that last punch, when not even it could be named. */
  of?: string;
}

function readNote(storage: Pick<KeyValue, 'getItem'>, person: string): { punches: LostPunch[]; unnamed: Unnamed } {
  try {
    const saved: unknown = JSON.parse(storage.getItem(`${LOST_KEY}${person}`) ?? '[]');
    if (!Array.isArray(saved)) return { punches: [], unnamed: {} };
    const unnamed: unknown = saved.find((each) => typeof each === 'object' && each !== null && !isLost(each));
    return { punches: saved.filter(isLost), unnamed: unnamed ?? {} };
  } catch {
    return { punches: [], unnamed: {} };
  }
}

export const lostPunches = (storage: Pick<KeyValue, 'getItem'>, person: string): LostPunch[] => readNote(storage, person).punches;

/** How many more were lost than `lostPunches` names, leaving out the ones that belong to the punches in `held`. */
export function lostMore(storage: Pick<KeyValue, 'getItem'>, person: string, held: ReadonlySet<string>): number {
  const { punches, unnamed: { before = 0, beside = 0, of } } = readNote(storage, person);
  const last = punches.at(-1)?.id ?? of;
  return before + (last !== undefined && held.has(last) ? 0 : beside);
}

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

/**
 * Writes down the punches that are only in the open app right now: not kept by
 * the phone and not stored by the office, after the ones an earlier opening of
 * the app lost (`earlier`, and `moreBefore` without names). With none, the note
 * is taken away. Where the names of all do not fit, the oldest are only counted,
 * so the note never says too few.
 * A phone with no room even for a count says nothing more than it did.
 */
export function noteLost(storage: Notes, person: string, onlyInApp: Punch[], earlier: LostPunch[] = [], moreBefore = 0): void {
  const now = onlyInApp.map(({ id, at, reason, job }): LostPunch => ({ id, at, reason, job: (job?.id ?? '').slice(0, JOB_LENGTH) }));
  const old = earlier.filter((lost) => !now.some((punch) => punch.id === lost.id));
  const all = [...old, ...now];
  const key = `${LOST_KEY}${person}`;
  /** The note with the oldest `unnamed` of them only counted. */
  const note = (unnamed: number): string => {
    const before = moreBefore + Math.min(unnamed, old.length);
    const beside = Math.max(0, unnamed - old.length);
    const counted: Unnamed = {
      ...(before ? { before } : {}),
      ...(beside ? { beside } : {}),
      ...(beside && unnamed === all.length ? { of: all[all.length - 1].id } : {}),
    };
    return JSON.stringify([...(before || beside ? [counted] : []), ...all.slice(unnamed)]);
  };
  try {
    if (all.length + moreBefore === 0) {
      storage.removeItem(key);
      keepRoom(storage);
      return;
    }
    try {
      storage.setItem(key, note(0));
      return;
    } catch {
      storage.removeItem(ROOM_KEY);
    }
    for (let unnamed = 0; unnamed <= all.length; unnamed += 1) {
      try {
        storage.setItem(key, note(unnamed));
        return;
      } catch {
        // One name less.
      }
    }
  } catch {
    // This browser lets nothing be written at all.
  }
}
