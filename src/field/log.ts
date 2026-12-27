/** The daily log form: its empty state and what it still needs. */
import type { PunchAtOffice } from '../api/contracts.ts';
import { officeStretches } from './officehours.ts';
import { counted, isNote, stretches } from './timeclock.ts';
import type { ClockState, Shift } from './timeclock.ts';
import { dayFromKey, dayKey, dayStart } from './worktime.ts';
import type { JobRef, LogForm, LogRecord, Punch } from './types.ts';

export function emptyLog({ name, job, now }: { name: string; job: JobRef | null; now: Date }): LogForm {
  return {
    date: dayKey(now),
    job,
    phase: 'rough',
    crew: name,
    hours: '',
    work: '',
    items: [],
    unfinished: '',
    materials: '',
    needed: '',
    photos: [],
    techName: name,
    techSigned: false,
    byHand: {},
  };
}

/** True once the worker has put something in that is worth coming back to. */
export function isStarted(form: LogForm): boolean {
  return Boolean(
    form.hours.trim() || form.work.trim() || form.unfinished.trim() || form.materials.trim()
    || form.needed.trim() || form.photos.length || form.voice?.length
    || form.techSigned || form.items.some((item) => item.task.trim()),
  );
}

/**
 * The worker picks the date or the job, or takes it out. The job that is there already is not a pick. One picked on a
 * log of another day than `today`, the day the app would fill in, is a job for that day, so the date is the worker's too.
 */
export function pick<K extends 'date' | 'job'>(form: LogForm, key: K, value: LogForm[K], today = form.date): LogForm {
  const next = { ...form, [key]: value };
  if (key === 'job' && (next.job?.id.trim() ?? '') === (form.job?.id.trim() ?? '')) return next;
  return { ...next, byHand: { ...form.byHand, [key]: true, ...(key === 'job' && form.date !== today ? { date: true } : {}) } };
}

/**
 * A log nobody has started is about `date`, the day `logDay` gives, and the job of that day, whatever day it
 * was opened on first. A date picked by hand stays. A job picked by hand stays
 * as long as the date does. A started log is the worker's and comes back as it is.
 * `open`: the worker has it on the screen, so its day does not turn under their eyes.
 */
export function renewed(form: LogForm, date: string, job: JobRef | null, open = false): LogForm {
  if (isStarted(form) || (open && form.date !== date && !(form.byHand?.date && job))) return form;
  const { job: jobByHand, ...byHand } = form.byHand ?? {};
  const next = byHand.date || form.date === date
    ? { ...form, job: jobByHand ? form.job : job }
    : { ...form, date, job, byHand };
  return form.date === next.date && (form.job?.id ?? null) === (next.job?.id ?? null) ? form : next;
}

const HOUR_MS = 3_600_000;
/** A shift that ended less than this long ago is still the one the worker writes a log about. */
export const JUST_ENDED_MS = 4 * HOUR_MS;
/** A shift that has run for a whole day is a forgotten clock-out, and its day is over. */
const WHOLE_DAY_MS = 24 * HOUR_MS;

/** The day a shift began, while its log is still to be written. After that, today. */
const dayOfShift = (began: number, sinceEnd: number, now: Date): string => dayKey(
  now.getTime() - began < WHOLE_DAY_MS && sinceEnd < JUST_ENDED_MS && began <= now.getTime() ? new Date(began) : now,
);

/**
 * The day a log nobody has started is about: today, or after midnight the day the shift began, while that shift runs and
 * for a while after it ended. A shift from another phone is known from the office's list, or from what the office says of
 * the clock. Without a sign-in it is `hidden`, because the punches of an earlier opening are not shown.
 */
export function logDay(punches: Punch[], state: Pick<ClockState, 'status' | 'since'>, now: Date, listed: PunchAtOffice[] | null = null, hidden: Shift | null = null): string {
  if (hidden) return dayOfShift(Date.parse(hidden.from), hidden.to === null ? 0 : now.getTime() - Date.parse(hidden.to), now);
  const known = new Set(listed?.map(({ id }) => id));
  // "Done for the day" on a break ends the shift where the break began, and never goes to the office.
  const own = counted(punches).filter(({ id, state: at }) => at !== 'local' && !known.has(id));
  const all = [...(listed ?? []).filter((punch) => !punch.void && !punch.beside), ...own]
    .sort((one, other) => Date.parse(one.at) - Date.parse(other.at));
  const began = Date.parse(all.filter(({ reason }) => reason === 'shift_start').at(-1)?.at ?? state.since ?? '');
  const last = all.at(-1);
  const sinceEnd = last?.action === 'out' ? now.getTime() - Date.parse(last.at) : state.status === 'out' ? Infinity : 0;
  return dayOfShift(began, sinceEnd, now);
}

/** The job a new log is about: the one being worked on, or the one the worker clocked out of today or a moment ago. */
export function jobToday(punches: Punch[], state: { job: JobRef | null }, now: Date): JobRef | null {
  if (state.job) return state.job;
  const last = punches.filter((punch) => !isNote(punch)).at(-1);
  if (!last?.job || last.claim === 'not_mine') return null;
  return dayKey(new Date(last.at)) === dayKey(now) || now.getTime() - Date.parse(last.at) < JUST_ENDED_MS ? last.job : null;
}

/**
 * Whether the clock has the worker on this job at some time of that day: by these punches, by the clock-in the
 * office knows from another phone, or by the office's own list of the worker's punches.
 */
export function clockedOn(punches: Punch[], state: Pick<ClockState, 'status' | 'job' | 'since' | 'elsewhere'>, date: string, jobId: string, now: Date, listed: PunchAtOffice[] | null = null): boolean {
  const day = dayFromKey(date);
  if (!day) return false;
  const next = dayStart(day, 1);
  if (state.elsewhere && state.status === 'in' && state.job?.id === jobId.trim() && state.since && dayKey(new Date(state.since)) === date) return true;
  return [...stretches(punches, now), ...(listed ? officeStretches(punches, listed, now) : [])].some(({ job, from, to }) => job?.id === jobId.trim() && from < next && (from >= day || to > day));
}

/**
 * The worker changes the date to today. The job of a log nobody has started follows the clock again, unless it was
 * clocked today. A started log is about the job the worker wrote it for, so that one is theirs to change.
 */
export function movedToToday(form: LogForm, today: string, job: JobRef | null, clockedToday: boolean): LogForm {
  const moved = pick(form, 'date', today);
  return isStarted(form) || clockedToday ? moved : { ...moved, job, byHand: { date: true } };
}

/** The log as it is sent: signed in the name of the worker whose phone copy it is, whatever an older draft held. */
export const signedAs = (form: LogForm, name: string): LogForm => ({ ...form, techName: name });

export type LogNeed = 'date' | 'job' | 'hours' | 'crew' | 'work' | 'signs';

export function stillNeeded(form: LogForm): LogNeed[] {
  const hours = Number(form.hours);
  const needs: [LogNeed, boolean][] = [
    ['date', !/^\d{4}-\d{2}-\d{2}$/.test(form.date)],
    ['job', !form.job?.id.trim()],
    ['crew', !form.crew.trim()],
    ['hours', !form.hours.trim() || !Number.isFinite(hours) || hours < 0.25 || hours > 24],
    ['work', !form.work.trim() && !form.items.some((item) => item.task.trim())],
    ['signs', !form.techSigned || !form.techName.trim()],
  ];
  return needs.filter(([, missing]) => missing).map(([need]) => need);
}

export function logRecordFrom({ byHand: _, ...form }: LogForm, id: string, now: Date): LogRecord {
  return {
    id,
    writtenAt: now.toISOString(),
    form,
    state: 'waiting',
    tries: 0,
    lastTryAt: null,
    sentAt: null,
    officeId: '',
    officeTime: null,
    problem: null,
  };
}

/** Jobs used on this device, newest first. */
export function recentJobs(used: (JobRef | null)[], limit = 6): JobRef[] {
  const seen = new Map<string, JobRef>();
  for (let index = used.length - 1; index >= 0 && seen.size < limit; index -= 1) {
    const job = used[index];
    if (job && !seen.has(job.id)) seen.set(job.id, job);
  }
  return [...seen.values()];
}
