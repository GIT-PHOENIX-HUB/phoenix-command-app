/** The rules of the clock, with no browser or network in them. */
import type { ClockStatus } from '../api/contracts.ts';
import type { OfficePunch } from '../api/errors.ts';
import { routeIsShut } from './outbox.ts';
import type { JobRef, Look, OpenShift, Place, Punch, PunchReason } from './types.ts';
import { dayKey, dayStart, weekStart } from './worktime.ts';

/**
 * `missed` answers an old break: the worker went back to work and did not punch.
 * `restart` is the morning after a forgotten clock-out: a new shift starts and the old one stays open for the office.
 */
export type ClockAction = 'start' | 'break' | 'resume' | 'switch' | 'stop' | 'missed' | 'restart' | 'note_break' | 'note_missed';

/**
 * A note to the office in the shape of a punch, the only shape it keeps. It
 * names no clock-in, so the office ends no shift with it: it holds the note at
 * zero hours, beside the shifts, and marks the day. Neither side's clock moves.
 */
export const isNote = (punch: Punch): boolean => (
  punch.reason === 'note_break' || punch.reason === 'note_missed' || punch.reason === 'note_clock' || punch.reason === 'note_refused'
);

export interface ClockState {
  status: 'out' | 'in' | 'break';
  job: JobRef | null;
  /** Start of the current stretch: working, or on break. */
  since: string | null;
  /** The office did not take a punch of this shift, and a person there has to check it. */
  check: boolean;
  /** The clock-in that is open, by the id it was sent with. Null when there is none, or it is another phone's. */
  inId: string | null;
  /** This is what the office has, and this phone's own punches do not say it. */
  elsewhere?: boolean;
  /** Without a sign-in `since` is not told. This is the one moment that is, for `openFrom`. */
  openSince?: string | null;
  /** With `elsewhere`: what this phone's own punches said instead. */
  disagrees?: ClockState['status'];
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
 * Without the notes, and without the punches the office starts and ends no shift with: see
 * `heldForOwner`. One of them that is still held on the phone is not at the
 * office at all. A punch that rests on one of them does not stand either: the
 * end of a break nobody took, "done for the day" on that break, or a clock-out
 * that names a clock-in the office holds. The office refuses or holds those.
 */
export function counted(all: Punch[]): Punch[] {
  const punches = all.filter((punch) => !isNote(punch));
  if (!punches.some(heldForOwner)) return punches;
  const out = new Set<string>();
  /** The last punch that went, or would go, to the office. */
  let before: Punch | null = null;
  return punches.filter((punch) => {
    const onBreakNobodyTook = (punch.reason === 'break_end' || punch.state === 'local')
      && before?.reason === 'break_start' && out.has(before.id);
    const namesOneLeftOut = punch.action !== 'in' && punch.inId !== undefined && out.has(punch.inId);
    const left = heldForOwner(punch) || (!punch.fromOffice && (onBreakNobodyTook || namesOneLeftOut));
    if (left) out.add(punch.id);
    if (punch.state !== 'local') before = punch;
    return !left;
  });
}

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
  return stateAtOffice(all, punches, here, office) ?? here;
}

/**
 * What the office has, where this phone's own punches say something else: the
 * worker punched on another phone, this one lost a record, or the office
 * holds or corrected a punch. `office` must be an answer from after the last
 * change on this phone (see clockwork.ts), and it decides nothing while
 * something here is still to be sent, because the office does not have that yet.
 */
function stateAtOffice(all: Punch[], punches: Punch[], here: ClockState, office?: ClockStatus | null): ClockState | null {
  if (!office?.known) return null;
  if (all.some((punch) => !isNote(punch) && (punch.state === 'waiting' || punch.state === 'needs_place'))) return null;
  const sameMoment = (one: string | null, other: string | null) => one !== null && other !== null && Date.parse(one) === Date.parse(other);
  if (office.status === 'in') {
    if (here.status === 'in' && (office.inId ? here.inId === office.inId : sameMoment(here.since, office.since))) return null;
  } else {
    if (here.status === office.status) return null;
    // The office does not get "done for the day" on a break, and names a break only on its own day.
    const sent = punches.filter((punch) => punch.state !== 'local').at(-1);
    if (here.status !== 'in' && sent?.reason === 'break_start' && sameMoment(sent.at, office.since)) return null;
  }
  const differs = here.status !== 'out' || office.status === 'out';
  return {
    status: office.status,
    job: office.status !== 'out' && office.job ? { id: office.job, title: '' } : null,
    since: office.since,
    check: false,
    // On a break the clock-in is already ended at the office, so there is none to name.
    inId: office.status === 'in' ? office.inId : null,
    elsewhere: true,
    ...(differs ? { disagrees: here.status } : {}),
  };
}

/**
 * A punch the office holds at zero hours until a person settles it: one the
 * worker said was not theirs, or one that went before the worker was asked.
 * The office starts and ends no shift with it, so neither does the phone.
 */
export const heldForOwner = (punch: Punch): boolean => (
  punch.claim === 'not_mine'
  // An office set to count a punch nobody answered for says so by not holding it.
  || (punch.claimSent === 'not_asked' && !(punch.state === 'stored' && punch.officeLook !== true))
);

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

/** This many failures in a row are more than one bad moment, so the worker hands in the hours too. */
const TELL_AFTER = 3;
/** After this many answers that the office failed, over this long, the punches behind go on without this one. */
const PASS_AFTER = 5;
const PASS_AFTER_MS = 30 * 60_000;
/** How long the clock names a punch the office refused. */
const REFUSED_SHOWN_MS = 14 * 24 * 3_600_000;

/** Punches the office refused, or keeps failing on: the worker has to hand in those hours. */
export const notTakenYet = (punches: Punch[], now: Date): Punch[] => punches.filter((punch) => punch.reason !== 'note_refused' && (
  punch.state === 'refused'
    ? now.getTime() - Date.parse(punch.at) < REFUSED_SHOWN_MS
    : punch.state === 'waiting' && (punch.faults ?? 0) >= TELL_AFTER
));

/**
 * The office itself keeps answering that it failed on this punch. One that only
 * timed out may still arrive, so it is never passed. The office gets a note
 * about it (see `notesOwed`), and joins it to the others if it arrives later.
 */
export const officeKeepsFailing = (punch: Punch, now: Date): boolean => (
  punch.state === 'waiting' && (punch.problem?.status ?? 0) > 0 && punch.problem?.kind !== 'busy'
  && (punch.faults ?? 0) >= PASS_AFTER && now.getTime() - Date.parse(punch.failingSince ?? '') >= PASS_AFTER_MS
);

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

/** The office refused the punch because of where the worker's clock stood, not because of what the punch says. */
const refusedByClock = (punch: Punch): boolean => punch.state === 'refused' && punch.problem?.kind === 'conflict' && punch.problem.code !== 'CONFLICT';

/**
 * For the moment the office stored `stored`: every punch pressed after it that
 * the office refused before it had that one goes again by itself, under the
 * same id. A punch refused since then stays refused.
 */
export function retryAfter(punches: Punch[], stored: Punch): Punch[] {
  if (isNote(stored)) return punches;
  const from = punches.findIndex((punch) => punch.id === stored.id);
  const arrived = Date.parse(stored.sentAt ?? '');
  return punches.map((punch, index) => {
    const triedBefore = punch.lastTryAt === null || Number.isNaN(arrived) || Date.parse(punch.lastTryAt) <= arrived;
    return index > from && from >= 0 && refusedByClock(punch) && triedBefore ? { ...punch, state: 'waiting' as const, problem: null } : punch;
  });
}

const FORGOTTEN_AFTER_HOURS = 14;
/** A shift longer than this counts for nothing until the office settles it. The office uses the same length. */
export const LONG_MS = FORGOTTEN_AFTER_HOURS * 3_600_000;

/**
 * The open shift began on an earlier Colorado day. The worker may be working
 * through the night, or may have forgotten to clock out: only they know, so
 * the screens offer both.
 */
export function beganEarlier(state: ClockState, now: Date): boolean {
  return state.status === 'in' && state.since !== null && dayKey(new Date(state.since)) < dayKey(now);
}

/** Since when a worker still clocked in from an earlier day is on the clock, also where nobody signed in. Null on any other day. */
export function openFrom(state: ClockState, now: Date): string | null {
  const since = state.since ?? state.openSince ?? null;
  return beganEarlier({ ...state, since }, now) ? since : null;
}

/** When a shift began, and when it ended or its break began. */
export interface Shift {
  from: string;
  to: string | null;
}

/** The last shift on this phone. "Done for the day" on a break ends it where the break began, and never goes to the office. */
export function lastShift(punches: Punch[]): Shift | null {
  const own = counted(punches).filter((punch) => punch.state !== 'local');
  const start = lastIndex(own, (punch) => punch.reason === 'shift_start');
  const last = own.at(-1);
  return start < 0 || !last ? null : { from: own[start].at, to: last.action === 'out' ? last.at : null };
}

/** Shifts this phone left open for the office by starting a new one, oldest first. One the office refused left nothing. */
export const leftOpenHere = (punches: Punch[]): OpenShift[] => (
  punches.filter((punch) => punch.leavesOpen && punch.state !== 'refused').map((punch) => punch.leavesOpen!)
);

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
export const DOUBLE_TAP_MS = 3_000;

const makeNote = (id: string, reason: PunchReason, look: Look, at: string, job: JobRef | null): Punch => ({
  id, action: 'out', reason, at, job, fromJob: null, look, place: null,
  state: 'waiting', tries: 0, lastTryAt: null, sentAt: null, officeId: '', officeTime: null, problem: null,
});

/** The worker's word that a punch is missing, for a phone that offers no button for it. */
function noteFor(all: Punch[], reason: 'note_break' | 'note_missed', now: Date, newId: () => string, job: JobRef | null): Punch {
  const since = now.getTime() - Date.parse(all.filter((punch) => punch.reason === reason).at(-1)?.at ?? '');
  if (since >= 0 && since < DOUBLE_TAP_MS) throw new ClockRuleError('too_soon');
  return makeNote(newId(), reason, 'missed', now.toISOString(), job);
}

/**
 * What the office has to be told in a note because the punch itself does not say it there:
 *  - it has the punch without the mark that the clock was wrong, because the phone learned that only afterwards;
 *  - it would not take the punch as written, or keeps failing on it while it answers other things. It keeps its own
 *    note only of a 409.
 * A note has the punch's own time and job, so it stands on the same line of the
 * office's list. Its id comes from the punch's, so each is said once.
 * `officeAnsweredAt` is when the office last told this phone where the worker's clock stands.
 */
export function notesOwed(punches: Punch[], now: Date, officeAnsweredAt = 0): Punch[] {
  const told = new Set(punches.map((punch) => punch.id));
  /** The office answered after it began to fail on this one, so it is not simply down. */
  const officeIsUp = (punch: Punch) => {
    const since = Date.parse(punch.failingSince ?? '');
    return officeAnsweredAt > since || punches.some((other) => other.state === 'stored' && Date.parse(other.sentAt ?? '') > since);
  };
  const owed = (punch: Punch): Punch | null => {
    if (isNote(punch)) return null;
    if (punch.state === 'stored' && punch.look === 'clock' && punch.lookSent !== undefined && punch.lookSent !== 'clock') {
      return makeNote(`${punch.id}-clock`, 'note_clock', 'clock', punch.at, punch.job);
    }
    if ((punch.state === 'refused' && punch.problem?.kind !== 'conflict') || (officeKeepsFailing(punch, now) && officeIsUp(punch))) {
      return makeNote(`${punch.id}-missed`, 'note_refused', 'missed', punch.at, punch.job);
    }
    return null;
  };
  return punches.map(owed).filter((note): note is Punch => note !== null && !told.has(note.id));
}

/** The mark that a punch was made by a clock that was wrong. It is stronger than "missed": the office holds the hours. */
export const markClock = (punch: Punch): Punch => (punch.look === 'clock' || isNote(punch) ? punch : { ...punch, look: 'clock' });

/**
 * The punch one press of a button makes. Throws instead of making a punch that
 * does not follow from the last one, so a second press cannot count twice.
 */
export function punchFor(
  all: Punch[],
  { action, now, job = null, place = null, clockMoved = false, office = null, newId }: ActionInput,
): Punch {
  if (action === 'note_break' || action === 'note_missed') return noteFor(all, action, now, newId, clockState(all, office).job);
  const punches = counted(all);
  const state = clockState(punches, office);
  const sinceLast = state.since === null ? Infinity : now.getTime() - new Date(state.since).getTime();
  if (sinceLast >= 0 && sinceLast < DOUBLE_TAP_MS) throw new ClockRuleError('too_soon');

  let look: Look | null = null;
  if (clockMoved || sinceLast < 0) look = 'clock';
  // A new shift after a forgotten clock-out is whole. The shift it leaves open carries the mark.
  else if (looksForgotten(state, now) && action !== 'restart') look = 'missed';
  // The office and this phone did not agree, so a punch is missing between them. Both get to say so.
  else if (state.disagrees !== undefined) look = 'missed';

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
    case 'restart':
      if (state.status !== 'in') throw new ClockRuleError('already_out');
      if (!beganEarlier(state, now)) throw new ClockRuleError('already_in');
      if (!job) throw new ClockRuleError('job_needed');
      return { ...make('in', 'shift_start', job), leavesOpen: { id: state.inId, at: state.since!, job: state.job?.id ?? '' } };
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
  Date.parse(punch.at) > now.getTime() + SCREEN_LAG_MS ? markClock(punch) : punch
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
    // As at the office: too long to be a working day, so no hours until a person settles it.
    const long = end.getTime() - from.getTime() > LONG_MS;
    result.push({
      job: start.job,
      from,
      to: end > from && !long ? end : from,
      punchedTo: long ? from : end,
      open: isOpen,
      look: look || long || needsLook(start) || end.getTime() < from.getTime() - (isOpen ? SCREEN_LAG_MS : 0),
    });
  };

  for (const punch of counted(punches)) {
    const at = new Date(punch.at);
    // An "in" on top of an "in" was never clocked out: it counts for nothing, as at the office.
    // An "out" with nothing open has lost its other half too.
    if (open && punch.action === 'in') close(open, new Date(open.at), false, true);
    else if (open) close(open, at, false, needsLook(punch));
    else if (punch.action === 'out' && (needsLook(punch) || punch.state !== 'local')) {
      const from = new Date((punch.state === 'local' && lastOut?.at) || punch.at);
      result.push({ job: punch.job, from, to: from, punchedTo: from, open: false, look: true });
    }
    open = punch.action === 'out' ? null : punch;
    if (punch.action === 'out') lastOut = punch;
  }
  if (open) close(open, now, true, false);
  for (const note of punches.filter(isNote)) {
    const at = new Date(note.at);
    result.push({ job: note.job, from: at, to: at, punchedTo: at, open: false, look: true });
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

/** The Monday of this week, or of the week `back` weeks before it. */
export const mondayOf = (now: Date, back = 0): Date => dayStart(weekStart(now), -7 * back);

/**
 * The punches of one week, in the order they were pressed. A changed clock can
 * give one an earlier time than the one before it; it stays with the week in
 * which it was pressed, so none is on two lists and none is on no list.
 */
export function weekPunches(punches: Punch[], now: Date, back = 0): Punch[] {
  const first = (weeks: number) => {
    const index = punches.findIndex((punch) => new Date(punch.at) >= mondayOf(now, weeks));
    return index < 0 ? punches.length : index;
  };
  return punches.slice(first(back), back === 0 ? undefined : first(back - 1));
}

/** The seven days of this week, or of an earlier one. The hours are counted the same way in each. */
export function weekDays(punches: Punch[], now: Date, back = 0): WorkDay[] {
  const list = stretches(punches, now);
  const monday = mondayOf(now, back);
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
