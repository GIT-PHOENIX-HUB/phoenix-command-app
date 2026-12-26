/** The rules of the clock, with no browser or network in them. */
import type { ClockStatus } from '../api/contracts.ts';
import type { OfficePunch } from '../api/errors.ts';
import { routeIsShut } from './outbox.ts';
import type { JobRef, Look, Place, Punch, PunchReason } from './types.ts';
import { dayKey, dayStart, weekStart } from './worktime.ts';

/** `missed` answers an old break: the worker went back to work and did not punch. */
export type ClockAction = 'start' | 'break' | 'resume' | 'switch' | 'stop' | 'missed';

export interface ClockState {
  status: 'out' | 'in' | 'break';
  job: JobRef | null;
  /** Start of the current stretch: working, or on break. */
  since: string | null;
  /** The office did not take a punch of this shift, and a person there has to check it. */
  check: boolean;
  /** The clock-in that is open, by the id it was sent with. Null when there is none, or it is another phone's. */
  inId: string | null;
  /** The clock-in is not on this phone: the office has it, from another one. */
  elsewhere?: boolean;
}

export class ClockRuleError extends Error {
  code: 'already_in' | 'already_out' | 'same_job' | 'job_needed' | 'too_soon';

  constructor(code: ClockRuleError['code']) {
    super(code);
    this.name = 'ClockRuleError';
    this.code = code;
  }
}

/**
 * Without the punches the office starts and ends no shift with: see
 * `heldForOwner`. One of them that is still held on the phone is not at the
 * office at all.
 */
const counted = (punches: Punch[]): Punch[] => (punches.some(heldForOwner) ? punches.filter((punch) => !heldForOwner(punch)) : punches);

/** A punch that does not build on the ones before it here: a new shift, or one pressed after the office said what it has. */
const startsClean = (punch: Punch) => punch.reason === 'shift_start' || punch.fromOffice === true;

/** `findLastIndex`, which phones from before 2022 do not have. */
function lastIndex(punches: Punch[], fits: (punch: Punch) => boolean): number {
  let index = punches.length - 1;
  while (index >= 0 && !fits(punches[index])) index -= 1;
  return index;
}

/** The office's word on the last refused punch, while nothing that starts clean came after it. Undefined when it gave none. */
function saidByOffice(punches: Punch[]): OfficePunch | null | undefined {
  const index = lastIndex(punches, (punch) => punch.state === 'refused' && punch.problem?.office !== undefined);
  return index < 0 || punches.slice(index + 1).some(startsClean) ? undefined : punches[index].problem?.office;
}

/**
 * Whether the worker is on the clock. After a refusal that is what the office
 * says it has, until the worker punches again.
 */
export function clockState(all: Punch[], office?: ClockStatus | null): ClockState {
  const punches = counted(all);
  const here = stateHere(punches);
  return (here.status === 'out' && saidByOffice(punches) === undefined && stateElsewhere(punches, office)) || here;
}

/**
 * A clock-in or a break the office has and this phone does not: the worker changed
 * phones, or this one lost its records. Only a live answer newer than
 * everything here counts, and never while something here is still to be sent.
 */
function stateElsewhere(punches: Punch[], office?: ClockStatus | null): ClockState | null {
  if (!office?.known || office.status === 'out' || !office.since) return null;
  if (punches.some((punch) => punch.state === 'waiting' || punch.state === 'needs_place')) return null;
  if (office.inId && punches.some((punch) => punch.id === office.inId)) return null;
  const last = punches.at(-1);
  if (last && Date.parse(last.at) >= Date.parse(office.since)) return null;
  // On a break the clock-in is already ended at the office, so there is none to name.
  return {
    status: office.status, job: office.job ? { id: office.job, title: '' } : null, since: office.since, check: false,
    inId: office.status === 'in' ? office.inId : null, elsewhere: true,
  };
}

/**
 * A punch the office holds at zero hours until a person settles it: one the
 * worker said was not theirs, or one that went before the worker was asked.
 * The office starts and ends no shift with it, so neither does the phone.
 */
export const heldForOwner = (punch: Punch): boolean => punch.claim === 'not_mine' || punch.claimSent === 'not_asked';

function stateHere(punches: Punch[]): ClockState {
  const shift = punches.slice(Math.max(0, lastIndex(punches, (punch) => punch.reason === 'shift_start')));
  const check = shift.some((punch) => punch.state === 'refused');
  const office = saidByOffice(punches);
  if (office) {
    const { action, at, job, id } = office;
    if (action === 'in') return { status: 'in', job: job ? { id: job, title: '' } : null, since: at, check, inId: id };
  }
  if (office !== undefined) return { status: 'out', job: null, since: office?.at ?? null, check, inId: null };
  const last = punches.at(-1);
  if (!last) return { status: 'out', job: null, since: null, check, inId: null };
  if (last.action !== 'out') return { status: 'in', job: last.job, since: last.at, check, inId: last.id };
  if (last.reason === 'break_start') return { status: 'break', job: last.job, since: last.at, check, inId: null };
  return { status: 'out', job: null, since: last.at, check, inId: null };
}

/** A break from an earlier day. Only the worker knows whether it was the end of that day. */
export function breakNeedsAnswer(state: ClockState, now: Date): boolean {
  return state.status === 'break' && state.since !== null && dayKey(new Date(state.since)) !== dayKey(now);
}

/** A person has to look at this punch before anyone is paid from it. */
export const needsLook = (punch: Punch): boolean => (
  Boolean(punch.look) || punch.state === 'refused' || punch.officeLook === true || heldForOwner(punch)
);

/** A punch the office does not have and will not get soon: refused, or sent to a route it lacks. */
const notTaken = (punch: Punch): boolean => punch.state === 'refused' || (punch.state === 'waiting' && routeIsShut(punch.problem));

/**
 * The clock-in a clock-out or a switch ends, as the office knows it. A job
 * switch the office did not take is passed over, so the shift it has can still
 * be closed; `skipped` says a punch is missing in between.
 */
export function namedIn(punch: Punch, all: Punch[]): { inId?: string; skipped: boolean } {
  let inId = punch.inId;
  let skipped = false;
  const seen = new Set<string>();
  while (inId && !seen.has(inId)) {
    const named = all.find((each) => each.id === inId);
    if (!named || named.action !== 'switch' || !notTaken(named)) break;
    seen.add(inId);
    inId = named.inId;
    skipped = true;
  }
  return { ...(inId ? { inId } : {}), skipped };
}

/** What a punch says that could still change, fixed at the first try. See `freeze` in outbox.ts. */
export function freezePunch(punch: Punch, all: Punch[]): Partial<Punch> {
  const frozen: Partial<Punch> = {};
  let skipped = false;
  if (punch.inIdSent === undefined && punch.action !== 'in') {
    const named = namedIn(punch, all);
    frozen.inIdSent = named.inId ?? null;
    skipped = named.skipped;
  }
  if (punch.lookSent === undefined) frozen.lookSent = punch.look ?? (skipped ? 'missed' : null);
  if (punch.unsigned && punch.claimSent === undefined) frozen.claimSent = punch.claim ?? 'not_asked';
  return frozen;
}

/** Sets a refused punch free to be sent again as it stands then. */
export const THAWED: Partial<Punch> = { lookSent: undefined, inIdSent: undefined, claimSent: undefined };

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
  /** The phone's clock was changed since the last punch, or is wrong now. */
  clockMoved?: boolean;
  /** The office's last answer about this worker's clock, for a phone that has no punches of its own. */
  office?: ClockStatus | null;
  newId: () => string;
}

/** Two taps in a row must not clock in and straight out again. */
const DOUBLE_TAP_MS = 3_000;

/**
 * The punch one press of a button makes. Throws instead of making a punch that
 * does not follow from the last one, so a second press cannot count twice.
 */
export function punchFor(
  all: Punch[],
  { action, now, job = null, place = null, clockMoved = false, office = null, newId }: ActionInput,
): Punch {
  const punches = counted(all);
  const state = clockState(punches, office);
  const sinceLast = state.since === null ? Infinity : now.getTime() - new Date(state.since).getTime();
  if (sinceLast >= 0 && sinceLast < DOUBLE_TAP_MS) throw new ClockRuleError('too_soon');

  let look: Look | null = null;
  if (clockMoved || sinceLast < 0) look = 'clock';
  else if (looksForgotten(state, now)) look = 'missed';

  const fromOffice = saidByOffice(punches) !== undefined || state.elsewhere === true;
  const make = (direction: Punch['action'], reason: PunchReason, onJob: JobRef | null): Punch => ({
    id: newId(),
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
    ...(direction !== 'in' && state.inId ? { inId: state.inId } : {}),
    ...(fromOffice ? { fromOffice } : {}),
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

/** A screen draws with a time that may be some seconds old. */
const SCREEN_LAG_MS = 60_000;

/** Marks punches whose time is still to come, which only a clock that was wrong can have made. */
export const markAhead = (punches: Punch[], now: Date): Punch[] => punches.map((punch) => (
  !punch.look && Date.parse(punch.at) > now.getTime() + SCREEN_LAG_MS ? { ...punch, look: 'clock' } : punch
));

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
      look: look || needsLook(start) || end.getTime() < from.getTime() - (isOpen ? SCREEN_LAG_MS : 0),
    });
  };

  for (const punch of counted(punches)) {
    const at = new Date(punch.at);
    // An "in" on top of an "in", or an "out" with nothing open, has lost its other half.
    if (open) close(open, at, false, needsLook(punch) || punch.action === 'in');
    else if (punch.action === 'out' && (needsLook(punch) || punch.state !== 'local')) {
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
