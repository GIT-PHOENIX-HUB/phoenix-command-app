/**
 * What the app may show to somebody who went on without signing in. Anybody
 * could have opened the app, so only what was added since then is shown. A
 * visit is one press of "Keep working as", and it ends when the app is closed.
 */
import { OFFICE_FLAGS } from '../api/contracts.ts';
import { clockState } from './timeclock.ts';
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

/** Whether the worker is clocked in is always shown: without it the next punch would be a guess. */
export function shownState(punches: Punch[], visit: string | null, office: ClockStatus | null = null): ClockState {
  if (visit === null) return clockState(punches, office);
  const state = clockState(punches);
  const last = shownPunches(punches, visit).at(-1);
  if (!last || state.check || last.id !== punches.at(-1)?.id) return { status: state.status, job: null, since: null, check: false, inId: null };
  return { ...state, job: state.job && last.job };
}

const unsent = (punch: Punch) => punch.state === 'waiting' || punch.state === 'needs_place';

/** How long sending waits, after a sign-in, for the worker to say whether those punches are theirs. */
export const CLAIM_WAIT_MS = 2 * 60_000;

/** Punches added without a sign-in that the worker has not answered for and the office does not have yet. */
export const toConfirm = (punches: Punch[]): Punch[] => punches.filter((punch) => punch.unsigned && !punch.claim && unsent(punch));

/** True while punches wait for the worker's answer. After the wait they go marked "not asked". */
export const claimHolds = (punches: Punch[], signedInAt: number, now: number): boolean => (
  toConfirm(punches).length > 0 && now - signedInAt < CLAIM_WAIT_MS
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
 * The worker's answer about the punches. One the worker says is not theirs is
 * sent only to an office that keeps that mark, which then holds the punch at
 * zero hours. Until the office has shown that it does, the punch is held on
 * the phone: kept, shown, and never sent as plain hours.
 */
export const answerPunches = (punches: Punch[], claim: Claim, officeHolds: boolean): Punch[] => (
  answerClaim(punches, claim).map((punch, index) => (
    punch !== punches[index] && claim === 'not_mine' && !officeHolds ? { ...punch, state: 'held' as const } : punch
  ))
);

export const heldPunches = (punches: Punch[]): Punch[] => punches.filter((punch) => punch.state === 'held');

/** For the moment the office has shown that it keeps the mark: the held punches go, as they were pressed, with the worker's answer. */
export const releaseHeld = (punches: Punch[]): Punch[] => punches.map((punch) => (
  punch.state === 'held' ? { ...punch, state: 'waiting' as const, problem: null } : punch
));

/** The worker's answer, on every record it was asked about. */
export const answerClaim = <T extends Punch | LogRecord>(records: T[], claim: Claim): T[] => records.map((record) => (
  record.unsigned && !record.claim && (record.state === 'waiting' || record.state === 'needs_place') ? { ...record, claim } : record
));
