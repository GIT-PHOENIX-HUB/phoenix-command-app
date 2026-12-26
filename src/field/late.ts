/**
 * Punches the office says were sent late: the time the phone gave and the time
 * the office got it are far apart. Most were pressed with no signal and are
 * right. A few were made by a clock that was wrong and set right again, and
 * only the worker can tell which. The mark is the office's, so it is the same
 * on every phone. It changes no hours and is not a "needs a look".
 */
import { OFFICE_FLAGS } from '../api/contracts.ts';
import type { PunchAtOffice } from '../api/contracts.ts';
import { isNote, needsLook } from './timeclock.ts';
import type { JobRef, Look, Punch, PunchReason } from './types.ts';
import { dayKey } from './worktime.ts';

export interface LatePunch {
  id: string;
  at: string;
  reason: PunchReason;
  job: JobRef | null;
  /** This phone has the punch itself. Otherwise only the office's list does. */
  here: boolean;
  /** Something stronger is said about it too, so no word that it may be fine. */
  strong: boolean;
  /** Why, when the punch or the office's list says so. */
  look: Look | null;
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
    .map((punch) => ({
      id: punch.id, at: punch.at, reason: punch.reason, job: punch.job, here: true,
      strong: needsLook(punch) || listed.get(punch.id)?.strong === true,
      look: punch.look ?? listed.get(punch.id)?.look ?? null,
    }));
  const elsewhere = (office ?? [])
    .filter((each) => each.late && !own.has(each.id))
    .map(({ id, at, reason, job, strong, look }) => ({ id, at, reason, job: job ? { id: job, title: '' } : null, here: false, strong, look }));
  return [...here, ...elsewhere];
}

export const calmLate = (late: LatePunch[]): LatePunch[] => late.filter((punch) => !punch.strong);

export const lateOnDay = (late: LatePunch[], day: Date): LatePunch[] => late.filter((punch) => dayKey(new Date(punch.at)) === dayKey(day));
