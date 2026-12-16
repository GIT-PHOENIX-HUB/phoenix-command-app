/** The rules of the clock, with no browser or network in them. */
import type { JobRef, Place, Punch, PunchReason } from './types.ts';

export type ClockAction = 'start' | 'break' | 'resume' | 'switch' | 'stop';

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

export function clockState(punches: Punch[], now: Date): ClockState {
  const last = punches[punches.length - 1];
  if (!last) return { status: 'out', job: null, since: null };
  if (last.action === 'in') return { status: 'in', job: last.job, since: last.at };
  // A break left open overnight was the end of that day.
  if (last.reason === 'break_start' && dayKey(new Date(last.at)) === dayKey(now)) {
    return { status: 'break', job: last.job, since: last.at };
  }
  return { status: 'out', job: null, since: last.at };
}

export interface ActionInput {
  action: ClockAction;
  now: Date;
  job?: JobRef | null;
  place?: Place | null;
  newId: () => string;
}

/** Two taps in a row must not clock in and straight out again. */
const DOUBLE_TAP_MS = 3_000;

/**
 * The punches one press of a button makes. Throws instead of making a punch
 * that does not follow from the last one, so a second press cannot count twice.
 */
export function punchesFor(punches: Punch[], { action, now, job = null, place = null, newId }: ActionInput): Punch[] {
  const state = clockState(punches, now);
  const sinceLast = state.since === null ? Infinity : now.getTime() - new Date(state.since).getTime();
  if (sinceLast >= 0 && sinceLast < DOUBLE_TAP_MS) throw new ClockRuleError('too_soon');

  const make = (direction: 'in' | 'out', reason: PunchReason, onJob: JobRef | null): Punch => ({
    id: newId(),
    action: direction,
    reason,
    at: now.toISOString(),
    job: onJob,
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
      return [make('in', 'shift_start', job)];
    case 'break':
      if (state.status !== 'in') throw new ClockRuleError('already_out');
      return [make('out', 'break_start', state.job)];
    case 'resume':
      if (state.status !== 'break') throw new ClockRuleError(state.status === 'in' ? 'already_in' : 'already_out');
      return [make('in', 'break_end', job ?? state.job)];
    case 'switch':
      if (state.status !== 'in') throw new ClockRuleError('already_out');
      if (!job) throw new ClockRuleError('job_needed');
      if (job.id === state.job?.id) throw new ClockRuleError('same_job');
      return [make('out', 'switch_out', state.job), make('in', 'switch_in', job)];
    case 'stop':
      // On a break the worker is already out, so the office gets no second "out".
      if (state.status === 'break') return [{ ...make('out', 'shift_end', state.job), state: 'local' }];
      if (state.status !== 'in') throw new ClockRuleError('already_out');
      return [make('out', 'shift_end', state.job)];
  }
}

export interface Stretch {
  job: JobRef | null;
  from: Date;
  to: Date;
  open: boolean;
}

/** Pairs each "in" with the next "out". An open stretch runs to `now`. */
export function stretches(punches: Punch[], now: Date): Stretch[] {
  const result: Stretch[] = [];
  let open: Punch | null = null;
  for (const punch of punches) {
    if (punch.action === 'in') {
      open = punch;
    } else if (open) {
      const from = new Date(open.at);
      const to = new Date(punch.at);
      if (to > from) result.push({ job: open.job, from, to, open: false });
      open = null;
    }
  }
  if (open && now > new Date(open.at)) {
    result.push({ job: open.job, from: new Date(open.at), to: now, open: true });
  }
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

export function dayStart(date: Date, offset = 0): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
}

/** Weeks start on Monday. */
export function weekStart(date: Date): Date {
  return dayStart(date, -((date.getDay() + 6) % 7));
}

/** A calendar day on this device as YYYY-MM-DD. */
export function dayKey(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function weekDays(punches: Punch[], now: Date): { date: Date; hours: number; today: boolean; ahead: boolean }[] {
  const list = stretches(punches, now);
  const monday = weekStart(now);
  const today = dayStart(now).getTime();
  return Array.from({ length: 7 }, (_, index) => {
    const date = dayStart(monday, index);
    return {
      date,
      hours: hoursBetween(list, date, dayStart(monday, index + 1)),
      today: date.getTime() === today,
      ahead: date.getTime() > today,
    };
  });
}

const FORGOTTEN_AFTER_HOURS = 14;

/** A stretch this long is more likely a missed punch than a working day. */
export function looksForgotten(state: ClockState, now: Date): boolean {
  return state.status === 'in' && state.since !== null
    && now.getTime() - new Date(state.since).getTime() > FORGOTTEN_AFTER_HOURS * 3_600_000;
}
