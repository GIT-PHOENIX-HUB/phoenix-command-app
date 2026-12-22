/** The rules of the clock, with no browser or network in them. */
import type { JobRef, Look, Place, Punch, PunchReason } from './types.ts';
import { dayKey, dayStart, weekStart } from './worktime.ts';

/** `missed` answers an old break: the worker went back to work and did not punch. */
export type ClockAction = 'start' | 'break' | 'resume' | 'switch' | 'stop' | 'missed';

export interface ClockState {
  status: 'out' | 'in' | 'break';
  job: JobRef | null;
  /** Start of the current stretch: working, or on break. */
  since: string | null;
}

export class ClockRuleError extends Error {
  code: 'already_in' | 'already_out' | 'same_job' | 'job_needed' | 'too_soon';

  constructor(code: ClockRuleError['code']) {
    super(code);
    this.name = 'ClockRuleError';
    this.code = code;
  }
}

export function clockState(punches: Punch[]): ClockState {
  const last = punches[punches.length - 1];
  if (!last) return { status: 'out', job: null, since: null };
  if (last.action !== 'out') return { status: 'in', job: last.job, since: last.at };
  if (last.reason === 'break_start') return { status: 'break', job: last.job, since: last.at };
  return { status: 'out', job: null, since: last.at };
}

/** A break from an earlier day. Only the worker knows whether it was the end of that day. */
export function breakNeedsAnswer(state: ClockState, now: Date): boolean {
  return state.status === 'break' && state.since !== null && dayKey(new Date(state.since)) !== dayKey(now);
}

const FORGOTTEN_AFTER_HOURS = 14;

/** A stretch this long is more likely a missed punch than a working day. */
export function looksForgotten(state: ClockState, now: Date): boolean {
  return state.status === 'in' && state.since !== null
    && now.getTime() - new Date(state.since).getTime() > FORGOTTEN_AFTER_HOURS * 3_600_000;
}

export interface ActionInput {
  action: ClockAction;
  now: Date;
  job?: JobRef | null;
  place?: Place | null;
  /** The phone's clock was set back since the last punch. */
  clockMoved?: boolean;
  newId: () => string;
}

/** Two taps in a row must not clock in and straight out again. */
const DOUBLE_TAP_MS = 3_000;

/**
 * The punch one press of a button makes. Throws instead of making a punch that
 * does not follow from the last one, so a second press cannot count twice.
 */
export function punchFor(
  punches: Punch[],
  { action, now, job = null, place = null, clockMoved = false, newId }: ActionInput,
): Punch {
  const state = clockState(punches);
  const sinceLast = state.since === null ? Infinity : now.getTime() - new Date(state.since).getTime();
  if (sinceLast >= 0 && sinceLast < DOUBLE_TAP_MS) throw new ClockRuleError('too_soon');

  let look: Look | null = null;
  if (clockMoved || sinceLast < 0) look = 'clock';
  else if (looksForgotten(state, now)) look = 'missed';

  const make = (direction: Punch['action'], reason: PunchReason, onJob: JobRef | null): Punch => ({
    id: newId(),
    ...(direction !== 'in' && punches.length ? { inId: punches[punches.length - 1].id } : {}),
    action: direction,
    reason,
    at: now.toISOString(),
    job: onJob,
    fromJob: null,
    look,
    place,
    state: place ? 'waiting' : 'needs_place',
    tries: 0,
    lastTryAt: null,
    sentAt: null,
    officeId: '',
    officeTime: null,
    problem: null,
  });

  switch (action) {
    case 'start':
      if (state.status !== 'out') throw new ClockRuleError('already_in');
      if (!job) throw new ClockRuleError('job_needed');
      return make('in', 'shift_start', job);
    case 'break':
      if (state.status !== 'in') throw new ClockRuleError('already_out');
      return make('out', 'break_start', state.job);
    case 'resume':
      if (state.status !== 'break') throw new ClockRuleError(state.status === 'in' ? 'already_in' : 'already_out');
      return make('in', 'break_end', job ?? state.job);
    case 'switch':
      if (state.status !== 'in') throw new ClockRuleError('already_out');
      if (!job) throw new ClockRuleError('job_needed');
      if (job.id === state.job?.id) throw new ClockRuleError('same_job');
      // One record, so leaving one job can never reach the office without starting the next.
      return { ...make('switch', 'switch', job), fromJob: state.job };
    case 'stop':
      // On a break the worker is already out, so the office gets no second "out".
      if (state.status === 'break') return { ...make('out', 'shift_end', state.job), state: 'local' };
      if (state.status !== 'in') throw new ClockRuleError('already_out');
      return make('out', 'shift_end', state.job);
    case 'missed':
      if (state.status !== 'break') throw new ClockRuleError(state.status === 'in' ? 'already_in' : 'already_out');
      return { ...make('out', 'shift_end', state.job), state: 'local', look: 'missed' };
  }
}

export interface Stretch {
  job: JobRef | null;
  from: Date;
  /** Never before `from`. */
  to: Date;
  /** The end as it was punched, which a changed clock can put before the start. */
  punchedTo: Date;
  open: boolean;
  /** Something is wrong with these times, and a person has to fix them. */
  look: boolean;
}

/** A screen draws with a time that may be some seconds old. */
const SCREEN_LAG_MS = 60_000;

/** Pairs each start with the next end. An open stretch runs to `now`. */
export function stretches(punches: Punch[], now: Date): Stretch[] {
  const result: Stretch[] = [];
  let open: Punch | null = null;
  let lastOut: Punch | null = null;

  const close = (start: Punch, end: Date, isOpen: boolean, look: boolean) => {
    const from = new Date(start.at);
    result.push({
      job: start.job,
      from,
      to: end > from ? end : from,
      punchedTo: end,
      open: isOpen,
      look: look || Boolean(start.look) || end.getTime() < from.getTime() - (isOpen ? SCREEN_LAG_MS : 0),
    });
  };

  for (const punch of punches) {
    const at = new Date(punch.at);
    // An "in" on top of an "in", or an "out" with nothing open, has lost its other half.
    if (open) close(open, at, false, Boolean(punch.look) || punch.action === 'in');
    else if (punch.action === 'out' && (punch.look || punch.state !== 'local')) {
      const from = new Date((punch.state === 'local' && lastOut?.at) || punch.at);
      result.push({ job: punch.job, from, to: from, punchedTo: from, open: false, look: true });
    }
    open = punch.action === 'out' ? null : punch;
    if (punch.action === 'out') lastOut = punch;
  }
  if (open) close(open, now, true, false);
  return result;
}

export function hoursBetween(list: Stretch[], start: Date, end: Date, jobId?: string): number {
  let ms = 0;
  for (const stretch of list) {
    if (jobId !== undefined && stretch.job?.id !== jobId) continue;
    const from = Math.max(stretch.from.getTime(), start.getTime());
    const to = Math.min(stretch.to.getTime(), end.getTime());
    if (to > from) ms += to - from;
  }
  return ms / 3_600_000;
}

/** Stretches a person has to fix that begin or end in this time. */
export function looksBetween(list: Stretch[], start: Date, end: Date): number {
  const inside = (date: Date) => date >= start && date < end;
  return list.filter((stretch) => stretch.look && (inside(stretch.from) || inside(stretch.punchedTo))).length;
}

export interface WorkDay {
  date: Date;
  hours: number;
  looks: number;
  today: boolean;
  ahead: boolean;
}

export function weekDays(punches: Punch[], now: Date): WorkDay[] {
  const list = stretches(punches, now);
  const monday = weekStart(now);
  const today = dayStart(now).getTime();
  return Array.from({ length: 7 }, (_, index) => {
    const date = dayStart(monday, index);
    const next = dayStart(monday, index + 1);
    return {
      date,
      hours: hoursBetween(list, date, next),
      looks: looksBetween(list, date, next),
      today: date.getTime() === today,
      ahead: date.getTime() > today,
    };
  });
}
