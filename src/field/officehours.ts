/**
 * The hours as the office counts them, from its own list of the worker's
 * punches. A punch the office does not have yet stands beside them as it was
 * pressed. The pairing follows `stretches` in the gateway's
 * field_records/clock.py; tests/live/days.js compares the two.
 */
import type { PunchAtOffice } from '../api/contracts.ts';
import { LONG_MS, counted, hoursBetween, isNote, stretches } from './timeclock.ts';
import type { Stretch } from './timeclock.ts';
import type { JobRef, Punch, PunchReason } from './types.ts';
import { dayKey, dayStart } from './worktime.ts';

const MINUTE_MS = 60_000;

/** A punch the office's list does not hold. It ends the shift that is open, as it does on this phone. */
const notListed = (punch: Punch): PunchAtOffice => ({
  id: punch.id, at: punch.at, reason: punch.reason, job: punch.job?.id ?? '', arrived: null, late: null, strong: false, look: punch.look,
  action: punch.action, inId: punch.inId ?? null, counts: true, startCounts: true, beside: false, void: false, ends: true, change: null,
});

/** The office's punches in its own order, with those it does not have put in by their time. One it refused, or that is never sent, is not at the office. */
function together(punches: Punch[], listed: PunchAtOffice[]): PunchAtOffice[] {
  const known = new Set(listed.map((punch) => punch.id));
  const all = [...listed];
  for (const punch of counted(punches)) {
    if (known.has(punch.id) || punch.state === 'refused' || punch.state === 'local') continue;
    let place = all.length;
    while (place > 0 && Date.parse(all[place - 1].at) > Date.parse(punch.at)) place -= 1;
    all.splice(place, 0, notListed(punch));
  }
  return all;
}

/** Whether a clock-out that names `inId` ends the open clock-in `start`: that one and no other, except where the office changed what stood between. */
function namer(all: PunchAtOffice[]): (inId: string | null, start: PunchAtOffice) => boolean {
  const ins = new Map<string, PunchAtOffice>();
  /** For a clock-in the office set aside, the one whose shift goes on in its place. */
  const goesOn = new Map<string, string | null>();
  let before: PunchAtOffice | null = null;
  for (const punch of all) {
    if (punch.action !== 'out' && punch.change !== 'added') {
      ins.set(punch.id, punch);
      if (punch.void && punch.action === 'switch') goesOn.set(punch.id, punch.inId);
      else if (punch.void && !punch.beside && before?.void && before.action === 'out') goesOn.set(punch.id, before.inId);
    }
    if (!punch.beside) before = punch;
  }
  return (inId, start) => {
    const seen = new Set<string>();
    let name = inId;
    while (name !== null && goesOn.has(name) && !seen.has(name)) {
      seen.add(name);
      name = goesOn.get(name) ?? null;
    }
    const named = name === null ? undefined : ins.get(name);
    if (!named || named.beside) return false;
    return named === start || start.change === 'added'
      || (start.ends && !named.void && Date.parse(named.at) <= Date.parse(start.at));
  };
}

/**
 * Each stretch of work the office counts. One it does not count has no hours. An open one runs to `now`. A clock-in with
 * no clock-out before the next clock-in is one with no hours that needs a look: the office lists it to settle.
 */
export function officeStretches(punches: Punch[], listed: PunchAtOffice[], now: Date): Stretch[] {
  const all = together(punches, listed);
  const ends = namer(all);
  const found: Stretch[] = [];
  let open: { punch: PunchAtOffice; began: number } | null = null;
  const close = (end: Date, counts: boolean, isOpen: boolean) => {
    const { punch, began } = open!;
    const from = new Date(punch.at);
    // The office's own list says which long shift it settled. Only one it has not seen the end of is judged here.
    const whole = counts && punch.startCounts && end > from;
    found.push({
      job: punch.job ? { id: punch.job, title: '' } : null, from, to: whole && !(isOpen && end.getTime() - began > LONG_MS) ? end : from,
      punchedTo: end, open: isOpen, look: false,
    });
  };
  for (const punch of all) {
    if (punch.void || punch.beside) continue;
    const at = new Date(punch.at);
    let began = at.getTime();
    if (open && punch.action !== 'in' && (punch.ends || ends(punch.inId, open.punch))) {
      const unseen = !listed.includes(punch) && at.getTime() - open.began > LONG_MS;
      close(at, punch.counts && !unseen, false);
      if (punch.action === 'switch') began = open.began;
      open = null;
    }
    if (punch.action === 'out') continue;
    if (open) {
      const from = new Date(open.punch.at);
      found.push({ job: open.punch.job ? { id: open.punch.job, title: '' } : null, from, to: from, punchedTo: from, open: false, look: true });
    }
    open = { punch, began };
  }
  if (open) close(now, true, true);
  return found;
}

export interface ShownHours {
  /** Hours to show: the office's, or this phone's own while there is no list. */
  between(start: Date, end: Date): number;
  /** What the punches on this phone come to by themselves. */
  here(start: Date, end: Date): number;
  /** On some day between the two they are a minute or more apart, and not only because another phone has that day's punches. */
  differs(start: Date, end: Date): boolean;
  /** On some day between the two the office counts hours from punches this phone does not have, and changed none of them. */
  elsewhere(start: Date, end: Date): boolean;
  /** This phone's own stretches, which carry the marks "Needs a look". */
  own: Stretch[];
}

export function shownHours(punches: Punch[], listed: PunchAtOffice[] | null, now: Date): ShownHours {
  const own = stretches(punches, now);
  const office = listed ? officeStretches(punches, listed, now) : own;
  const here = (start: Date, end: Date) => hoursBetween(own, start, end);
  const between = (start: Date, end: Date) => hoursBetween(office, start, end);
  const days = (punches: { at: string }[]) => new Set(punches.map((punch) => dayKey(new Date(punch.at))));
  const ownDays = days(counted(punches));
  const touched = days((listed ?? []).filter((punch) => punch.change !== null || punch.void || !punch.counts || !punch.startCounts));
  /** The days on which the two are a minute or more apart: `plain` for those where the reason is only another phone's punches. */
  const apart = (start: Date, end: Date, plain: boolean): boolean => {
    if (office === own) return false;
    for (let day = start; day < end; day = dayStart(day, 1)) {
      const next = dayStart(day, 1);
      if (Math.abs(between(day, next) - here(day, next)) * 60 * MINUTE_MS < MINUTE_MS) continue;
      const key = dayKey(day);
      if (plain === (here(day, next) === 0 && !ownDays.has(key) && !touched.has(key))) return true;
    }
    return false;
  };
  return { between, here, own, differs: (start, end) => apart(start, end, false), elsewhere: (start, end) => apart(start, end, true) };
}

/** Why the office does not simply count a punch, or a shift. */
export type DoubtReason = 'open' | 'held' | 'missed' | 'clock';

/** A punch on the office's list that it holds, does not count or doubts, from whichever phone, or a shift nobody ended. */
export interface OfficeDoubt {
  id: string;
  at: string;
  why: DoubtReason;
}

/**
 * What stands against "every punch is clean" on the office's own list. A punch
 * the office set aside is settled, and so is a doubt about a time once the
 * office gave or confirmed that time.
 */
export function officeDoubts(punches: Punch[], listed: PunchAtOffice[] | null, now: Date): OfficeDoubt[] {
  if (!listed) return [];
  const found: OfficeDoubt[] = [];
  for (const { id, at, look, strong, ends, counts, startCounts, void: aside } of listed) {
    if (aside) continue;
    const held = !counts || !startCounts;
    if (held || (strong && !ends)) found.push({ id, at, why: look ?? 'held' });
  }
  const doubted = new Set(found.map((doubt) => doubt.at));
  for (const { open, look, from, to, punchedTo } of officeStretches(punches, listed, now)) {
    const at = from.toISOString();
    const neverEnded = look || (open && to.getTime() === from.getTime() && punchedTo > from);
    if (neverEnded && !doubted.has(at)) found.push({ id: `open:${at}`, at, why: 'open' });
  }
  return found.sort((one, other) => Date.parse(one.at) - Date.parse(other.at));
}

/** A punch the office set aside, corrected or added. */
export interface OfficeChange {
  id: string;
  at: string;
  reason: PunchReason;
  job: JobRef | null;
  change: NonNullable<PunchAtOffice['change']>;
  /** This phone has the punch itself. */
  here: boolean;
}

export function officeChanges(punches: Punch[], listed: PunchAtOffice[] | null): OfficeChange[] {
  const own = new Map(punches.map((punch) => [punch.id, punch]));
  return (listed ?? []).flatMap(({ id, at, reason, job, change }) => {
    const mine = own.get(id);
    if (change === null || (mine && (isNote(mine) || mine.claim === 'not_mine'))) return [];
    return [{ id, at, reason, job: job ? { id: job, title: mine?.job?.id === job ? mine.job.title : '' } : null, change, here: mine !== undefined }];
  });
}
