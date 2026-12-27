/**
 * What the app may show to somebody who went on without signing in. Anybody
 * could have opened the app, so only what was added since then is shown. A
 * visit is one press of "Keep working as", and it ends when the app is closed.
 */
import { OFFICE_FLAGS } from '../api/contracts.ts';
import { clockState, isNote } from './timeclock.ts';
import type { ClockStatus } from '../api/contracts.ts';
import type { ClockState } from './timeclock.ts';
import type { Claim, LogRecord, Punch } from './types.ts';

/** `visit` is null for a signed-in worker. */
export function shownPunches(punches: Punch[], visit: string | null): Punch[] {
  if (visit === null) return punches;
  const added = punches.filter((punch) => punch.unsigned === visit);
  // A punch carries on the job of the one before it, which may be an earlier record.
  const chosen = new Set(added.filter((punch) => punch.reason === 'shift_start' || punch.reason === 'switch').map((punch) => punch.job?.id));
  return added.map((punch) => ({ ...punch, fromJob: null, job: chosen.has(punch.job?.id) ? punch.job : null }));
}

export const shownLogs = (logs: LogRecord[], visit: string | null): LogRecord[] => (
  visit === null ? logs : logs.filter((log) => log.unsigned === visit)
);

/** Whether the worker is clocked in is always shown: without it the next punch would be a guess. So is since when, once a night has passed. */
export function shownState(punches: Punch[], visit: string | null, office: ClockStatus | null = null): ClockState {
  if (visit === null) return clockState(punches, office);
  const state = clockState(punches);
  const last = shownPunches(punches, visit).filter((punch) => !isNote(punch)).at(-1);
  if (!last || state.check || last.id !== punches.filter((punch) => !isNote(punch)).at(-1)?.id) return { status: state.status, job: null, since: null, check: false, inId: null, ...(state.status === 'in' ? { openSince: state.since } : {}) };
  return { ...state, job: state.job && last.job };
}

const unsent = (punch: Punch) => punch.state === 'waiting' || punch.state === 'needs_place';

/** How long sending waits, after a sign-in, for the worker to say whether those punches are theirs. */
export const CLAIM_WAIT_MS = 2 * 60_000;

/**
 * Punches added without a sign-in that the worker has not answered for and the
 * office does not have yet. One that is never sent, such as "done for the day"
 * on a break, is asked about too: it decides whether the worker is on the clock.
 */
export const toConfirm = (punches: Punch[]): Punch[] => punches.filter((punch) => punch.unsigned && !punch.claim && (unsent(punch) || punch.state === 'local'));

/** True while punches wait for the worker's answer. After the wait they go marked "not asked". */
export const claimHolds = (punches: Punch[], signedInAt: number, now: number): boolean => (
  toConfirm(punches).some(unsent) && now - signedInAt < CLAIM_WAIT_MS
);

/**
 * True when the office has shown this phone that it keeps the mark of a punch
 * added without a sign-in: its own record of the worker's punches has a place
 * for the mark (`readBack`, see `readKeepsMark`), or an answer that stored a
 * punch from this phone named the mark.
 */
export const officeKeepsMark = (punches: Punch[], readBack: boolean | null): boolean => (
  readBack === true || punches.some((punch) => punch.state === 'stored' && punch.officeFlags?.includes(OFFICE_FLAGS.withoutSignIn) === true)
);

/**
 * The worker's answer about one punch. One the worker says is not theirs is
 * sent only to an office that keeps that mark, which then holds the punch at
 * zero hours. Until the office has shown that it does, the punch is held on
 * the phone: kept, shown, and never sent as plain hours.
 *
 * A punch that already went out unanswered, with no answer back, is tried with
 * the real answer. If the office has the first one, it says so: see `settle`
 * in clockwork.ts.
 *
 * The punches the worker owns are then made to say what the office can take:
 * see `rebased`.
 */
export function answerPunch(punches: Punch[], id: string, claim: Claim, officeHolds: boolean): Punch[] {
  return rebased(punches.map((punch) => {
    if (punch.id !== id || !punch.unsigned || punch.claim || !(unsent(punch) || punch.state === 'local')) return punch;
    const answered: Punch = { ...punch, claim, ...(punch.claimSent === undefined ? {} : { claimSent: claim }) };
    return claim === 'not_mine' && !officeHolds && punch.state !== 'local' ? { ...answered, state: 'held' as const } : answered;
  }));
}

/**
 * After an answer, a punch the worker owns may rest on one that is not theirs.
 * "Done for the day" on a break nobody took is never sent, yet the office still
 * has the shift open: it becomes a clock-out of that shift. A clock-out that
 * names a clock-in the office holds would end nothing: it names the shift that
 * is open instead. Only a punch that has not been tried is changed.
 */
function rebased(punches: Punch[]): Punch[] {
  const after = [...punches];
  after.forEach((punch, index) => {
    if (isNote(punch) || punch.claim !== 'mine' || punch.action !== 'out' || punch.inIdSent !== undefined) return;
    const before = clockState(after.slice(0, index));
    if (before.status !== 'in' || before.inId === null) return;
    if (punch.state === 'local') after[index] = { ...punch, state: 'waiting', inId: before.inId, ...(punch.place ? {} : { noPlace: 'unavailable' as const }) };
    else if (unsent(punch) && punch.inId !== before.inId && clockState(after.slice(0, index + 1)).status === 'in') after[index] = { ...punch, inId: before.inId };
  });
  return after;
}

export const heldPunches = (punches: Punch[]): Punch[] => punches.filter((punch) => punch.state === 'held');

/** For the moment the office has shown that it keeps the mark: the held punches go, as they were pressed, with the worker's answer. */
export const releaseHeld = (punches: Punch[]): Punch[] => punches.map((punch) => (
  punch.state === 'held' ? { ...punch, state: 'waiting' as const, problem: null } : punch
));

/** Daily logs added without a sign-in that the worker has not answered for and the office does not have yet. */
export const logsToConfirm = (logs: LogRecord[]): LogRecord[] => logs.filter((log) => log.unsigned && !log.claim && log.state === 'waiting');

/** The worker's answer about one daily log. */
export const answerLog = (logs: LogRecord[], id: string, claim: Claim): LogRecord[] => logs.map((log) => (
  log.id === id && log.unsigned && !log.claim && log.state === 'waiting' ? { ...log, claim } : log
));
