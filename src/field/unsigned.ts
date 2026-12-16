/**
 * What the app may show to somebody who went on without signing in. Anybody
 * could have opened the app, so only what was added since then is shown. A
 * visit is one press of "Keep working as", and it ends when the app is closed.
 */
import { clockState } from './timeclock.ts';
import type { ClockState } from './timeclock.ts';
import type { LogRecord, Punch } from './types.ts';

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
export function shownState(punches: Punch[], visit: string | null): ClockState {
  const state = clockState(punches);
  if (visit === null) return state;
  const last = shownPunches(punches, visit).at(-1);
  if (!last || state.check || last.id !== punches.at(-1)?.id) return { status: state.status, job: null, since: null, check: false, inId: null };
  return { ...state, job: state.job && last.job };
}
