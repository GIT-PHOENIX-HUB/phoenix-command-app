/**
 * Punches the office says were sent late: the time the phone gave and the time
 * the office got it are far apart. Most were pressed with no signal and are
 * right. A few were made by a clock that was wrong and set right again, and
 * only the worker can tell which. The mark is the office's, so it is the same
 * on every phone. It changes no hours and is not a "needs a look".
 */
import { OFFICE_FLAGS } from '../api/contracts.ts';
import type { PunchAtOffice } from '../api/contracts.ts';
import type { KeyValue } from './store.ts';
import { isNote, needsLook } from './timeclock.ts';
import type { JobRef, Look, Punch, PunchReason } from './types.ts';
import { dayKey, dayStart } from './worktime.ts';

export interface LatePunch {
  id: string;
  at: string;
  reason: PunchReason;
  job: JobRef | null;
  /** When the office got it, as far as is known. */
  arrived: string | null;
  /** This phone has the punch itself. Otherwise only the office's list does. */
  here: boolean;
  /** Something stronger is said about it too, so no word that it may be fine. */
  strong: boolean;
  /** Why, when the punch or the office's list says so. */
  look: Look | null;
}

/** The office's list as the device keeps it, for when the app is opened with no signal. */
export interface KeptList {
  read(): PunchAtOffice[] | null;
  write(list: PunchAtOffice[]): void;
}

/**
 * `office` is the office's own list, null until it gives one. It decides about
 * every punch on it, because a person there may have settled the time since. For
 * the others the answer that stored the punch does, which the phone keeps.
 */
export function latePunches(punches: Punch[], office: PunchAtOffice[] | null): LatePunch[] {
  const listed = new Map((office ?? []).map((each) => [each.id, each]));
  const own = new Set(punches.map((punch) => punch.id));
  const here = punches
    .filter((punch) => punch.state === 'stored' && !isNote(punch) && punch.claim !== 'not_mine'
      && (listed.get(punch.id)?.late ?? punch.officeFlags?.includes(OFFICE_FLAGS.sentLate) === true))
    .map((punch) => {
      const said = listed.get(punch.id);
      const ahead = punch.officeFlags?.includes(OFFICE_FLAGS.timeAhead) === true;
      return {
        id: punch.id, at: punch.at, reason: punch.reason, job: punch.job, here: true,
        arrived: said?.arrived ?? punch.sentAt,
        strong: needsLook(punch) || ahead || said?.strong === true,
        look: punch.look ?? (ahead ? 'clock' : said?.look ?? null),
      };
    });
  const elsewhere = (office ?? [])
    .filter((each) => each.late && !own.has(each.id))
    .map(({ id, at, reason, job, arrived, strong, look }) => ({ id, at, reason, job: job ? { id: job, title: '' } : null, arrived, here: false, strong, look }));
  return [...here, ...elsewhere];
}

export const calmLate = (late: LatePunch[]): LatePunch[] => late.filter((punch) => !punch.strong);

export const lateOnDay = (late: LatePunch[], day: Date): LatePunch[] => late.filter((punch) => dayKey(new Date(punch.at)) === dayKey(day));

/** For the card on Today: today's, and yesterday's that came in only today, such as a clock-out sent just after midnight. */
export const lateForToday = (late: LatePunch[], now: Date): LatePunch[] => [
  ...lateOnDay(late, dayStart(now, -1)).filter(({ arrived }) => arrived === null || Number.isNaN(Date.parse(arrived)) || dayKey(new Date(arrived)) === dayKey(now)),
  ...lateOnDay(late, now),
];

/** Only the punches that `latePunches` may have a word about are kept. */
export const keptList = (storage: KeyValue, key: string): KeptList => ({
  read() {
    try {
      const kept: unknown = JSON.parse(storage.getItem(key) ?? 'null');
      const whole = Array.isArray(kept) && kept.every((each) => typeof each?.id === 'string' && !Number.isNaN(Date.parse(each.at)));
      return whole ? kept as PunchAtOffice[] : null;
    } catch {
      return null;
    }
  },
  write(list) {
    try {
      storage.setItem(key, JSON.stringify(list.filter(({ late }) => late !== false)));
    } catch {
      // No room: this window still has the list, and the next one asks the office.
    }
  },
});
