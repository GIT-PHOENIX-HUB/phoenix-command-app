/**
 * Everything the time clock does on this phone, with no screen in it: a press
 * becomes a punch, punches go to the office in the order they were pressed,
 * and the office's own word about the worker's clock is laid beside them.
 * The screens call this through state/useField.ts.
 */
import type { ClockStatus, OfficeRecord, PunchAtOffice, WriteReceipt } from '../api/contracts.ts';
import type { Problem } from '../api/errors.ts';
import type { ClockWatch } from './clockwatch.ts';
import { latePunches } from './late.ts';
import type { KeptList, LatePunch } from './late.ts';
import { sendWaiting } from './outbox.ts';
import type { OutboxResult } from './outbox.ts';
import { givenUpOnPlace } from './place.ts';
import type { PlaceResult } from './place.ts';
import type { Lock, RecordList } from './store.ts';
import { ClockRuleError, THAWED, freezePunch, leftOpenHere, markClock, notesOwed, officeKeepsFailing, punchFor, retryAfter } from './timeclock.ts';
import type { ClockAction, ClockState } from './timeclock.ts';
import type { Claim, JobRef, OpenShift, Punch } from './types.ts';
import { CLAIM_WAIT_MS, answerPunch, heldPunches, officeKeepsMark, releaseHeld, shownPunches, shownState, toConfirm } from './unsigned.ts';

/** `place_denied` and `place_failed` only tell the worker how the punch went. They stop nothing. */
export type Notice = ClockRuleError['code'] | 'device_full' | 'place_denied' | 'place_failed';

export interface ClockGateway {
  sendPunch(punch: Punch, token: string): Promise<WriteReceipt>;
  clockStatus(token: string): Promise<ClockStatus>;
  keepsSignInMark(token: string): Promise<boolean | null>;
  punchAtOffice(punch: Punch, token: string): Promise<OfficeRecord | null>;
  punchesAtOffice(token: string): Promise<PunchAtOffice[] | null>;
}

export interface ClockworkOptions {
  list: RecordList<Punch>;
  gateway: ClockGateway;
  /** Where the office's list of punches is kept for the next time the app is opened. */
  officeList?: KeptList;
  getToken: (options: { ask: boolean }) => Promise<string>;
  lock: Lock;
  watch: ClockWatch;
  /** Null for a signed-in worker, otherwise the visit: see unsigned.ts. */
  visit: () => string | null;
  /** When this window first saw the worker signed in. Zero without a sign-in. */
  signedInAt: () => number;
  /** One reading of where the phone is, which ends within the wait place.ts allows. */
  readPlace: () => Promise<PlaceResult>;
  now?: () => Date;
  newId?: () => string;
}

/**
 * Whether what is shown is the office's word of now: `current` when it answered
 * after the last change here, `unreached` when it was asked and did not answer.
 */
export type OfficeWord = 'waiting' | 'current' | 'unreached';

export interface ClockView {
  state: ClockState;
  /** Every punch this window may show, oldest first. */
  punches: Punch[];
  /** Punches this device had no room for. They are sent like the others, and are gone from here when the app closes. */
  unkept: Punch[];
  /** Punches somebody added without signing in, which the worker has not answered for yet. Empty without a sign-in. */
  toConfirm: Punch[];
  /** Punches the worker said were not theirs, kept here and not sent. Empty without a sign-in. */
  held: Punch[];
  /** The office's last answer about this worker's clock. Null until it gives one. */
  office: ClockStatus | null;
  /** Shifts that were never clocked out and wait for the office. */
  leftOpen: OpenShift[];
  /** The office's own list of the worker's punches, as it was last read or as the device kept it. Null without a sign-in, or when there is none. */
  listed: PunchAtOffice[] | null;
  word: OfficeWord;
  /** Punches the office says were sent late, from this phone and, for a signed-in worker, from any other. */
  late: LatePunch[];
}

export interface Clockwork {
  press(action: ClockAction, job?: JobRef | null, options?: { inView?: boolean }): Promise<{ ok: boolean; notice: Notice | null }>;
  /** Gives every punch that waits for a location one reading, or lets it go without. */
  locate(): Promise<Notice | null>;
  locating(): boolean;
  /** `inView`: the app was on the screen since the last look at the clock. See clockwatch.ts. */
  sendPunches(options?: { ask?: boolean; inView?: boolean }): Promise<OutboxResult>;
  /** Asks the office where it has this worker's clock. */
  readOffice(): Promise<void>;
  /** The worker's answer about one punch added without a sign-in. False when the device could not keep it. */
  answer(id: string, claim: Claim): Promise<void>;
  /** Tries again to write down what the device had no room for. True when it is written. */
  keepAgain(): Promise<boolean>;
  sendAgain(id: string): Promise<void>;
  sendUnstored(): Promise<void>;
  view(): ClockView;
}

/** What the office's answer about the clock was asked against. A change on this phone since then makes the answer old. */
const basisOf = (punches: Punch[]): string => punches.map((punch) => `${punch.id}:${punch.state}:${punch.claim ?? ''}`).join('|');

/** The office's list of punches is long, so it is read again only after this, or when something changed. */
const LIST_AGE_MS = 10 * 60_000;

/** The office gives the last two weeks. What it said of older punches is kept for the weeks "Where I stand" counts. */
const LISTED_DAYS_MS = 13 * 86_400_000;
const KEPT_DAYS_MS = 35 * 86_400_000;
function withOlder(before: PunchAtOffice[], read: PunchAtOffice[], now: Date): PunchAtOffice[] {
  const ids = new Set(read.map((punch) => punch.id));
  const age = (punch: PunchAtOffice) => now.getTime() - Date.parse(punch.at);
  return [...before.filter((punch) => !ids.has(punch.id) && age(punch) > LISTED_DAYS_MS && age(punch) < KEPT_DAYS_MS), ...read];
}

/** A punch as the office holds it, written over the phone's copy, so the phone says what the office has. */
const asAtOffice = (record: OfficeRecord): Partial<Punch> => ({
  state: 'stored',
  officeId: record.officeId,
  officeFlags: record.flags,
  officeLook: record.onHold,
  problem: null,
  inIdSent: record.inId,
  lookSent: record.look === 'clock' || record.look === 'missed' ? record.look : null,
  claimSent: record.withoutSignIn ?? undefined,
});

const unsent = (punch: Punch) => punch.state === 'waiting' || punch.state === 'needs_place';

const markUnsent = (punches: Punch[]) => punches.map((punch) => (unsent(punch) ? markClock(punch) : punch));

/** The id of a record the office already holds was sent with other contents. The office kept the first. */
const usedId = (problem: Problem): boolean => problem.kind === 'conflict' && problem.code === 'CONFLICT';

export function clockwork(options: ClockworkOptions): Clockwork {
  const { list, gateway, officeList, getToken, lock, watch, visit, signedInAt, readPlace, now = () => new Date(), newId = () => crypto.randomUUID() } = options;
  const signedIn = () => visit() === null;
  const quietToken = () => getToken({ ask: false });
  let office: { status: ClockStatus; basis: string } | null = null;
  /** Whether the office has shown that it keeps the mark of a punch added without a sign-in. */
  let marksKept: boolean | null = null;
  let reading = false;
  let officeAnsweredAt = 0;
  /** Whether the office answered when it was last asked, about the clock and about the list. */
  let reached: boolean | null = null;
  /** The office's own list of this worker's punches, and what the clock looked like when it was read. */
  let listed: { punches: PunchAtOffice[]; basis: string; at: number } | null = null;
  const kept = officeList?.read();
  // With no basis, so it is read again as soon as the office can be asked.
  if (kept) listed = { punches: kept, basis: '', at: 0 };

  const change = (work: (punches: Punch[]) => Punch[]) => list.update(work, { carry: true });
  const freshOffice = (punches: Punch[]): ClockStatus | null => (
    signedIn() && office !== null && office.basis === basisOf(punches) ? office.status : null
  );
  const waitsForAnswer = (punch: Punch) => Boolean(punch.unsigned && !punch.claim) && now().getTime() - signedInAt() < CLAIM_WAIT_MS;

  const learnMark = async (): Promise<boolean> => {
    const punches = list.read();
    if (officeKeepsMark(punches, marksKept)) return true;
    if (!signedIn() || !punches.some((punch) => punch.state === 'held' || (punch.unsigned && !punch.claim))) return false;
    try {
      marksKept = await gateway.keepsSignInMark(await quietToken());
    } catch {
      // No such route, or no signal: nothing is known, and a "not mine" punch stays on the phone.
    }
    return officeKeepsMark(punches, marksKept);
  };

  const readList = async (status: ClockStatus, basis: string): Promise<boolean> => {
    const { status: is, since, inId, onHold, leftOpen, weekHours } = status;
    // While the worker is on the clock the hours grow by themselves.
    const seen = JSON.stringify([basis, is, since, inId, onHold, leftOpen, is === 'in' ? null : weekHours]);
    const age = listed === null ? Infinity : now().getTime() - listed.at;
    if (listed?.basis === seen && age >= 0 && age < LIST_AGE_MS) return true;
    try {
      const punches = await gateway.punchesAtOffice(await quietToken());
      if (!punches) return false;
      listed = { punches: withOlder(listed?.punches ?? [], punches, now()), basis: seen, at: now().getTime() };
      officeList?.write(listed.punches);
      return true;
    } catch {
      // No signal: the phone goes by the list it kept and by its own punches.
      return false;
    }
  };

  /** Writes the notes the office is owed about its punches. True when there is one to send. */
  const writeNotes = async (): Promise<boolean> => {
    const owed = (all: Punch[]) => notesOwed(all, now(), officeAnsweredAt);
    if (owed(list.read()).length === 0) return false;
    await change((all) => [...all, ...owed(all)]);
    return true;
  };

  const sendPunches: Clockwork['sendPunches'] = async ({ ask = false, inView = false } = {}) => {
    // A clock that was changed may have been wrong at any punch the office does not have yet.
    if (watch.check({ inView }) && markUnsent(list.read()).some((punch, index) => punch !== list.read()[index])) await change(markUnsent);
    // Only the window that is reading the location right now may hold a punch for it, and place.ts says how long.
    if (!reading && list.read().some((punch) => punch.state === 'needs_place')) {
      await change((all) => givenUpOnPlace(all, now(), 'unavailable'));
    }
    const run = () => sendWaiting<Punch>({
      list,
      lock,
      now,
      getToken: () => getToken({ ask }),
      send: gateway.sendPunch,
      momentOf: (punch) => punch.at,
      freeze: freezePunch,
      thaw: THAWED,
      routeOf: (punch) => (punch.action === 'switch' ? 'switch' : 'punch'),
      stopAt: waitsForAnswer,
      inOrder: true,
      mayPass: (punch) => officeKeepsFailing(punch, now()),
      again: retryAfter,
      settle: async (punch, problem, token) => {
        if (!usedId(problem)) return null;
        const held = await gateway.punchAtOffice(punch, token);
        return held && asAtOffice(held);
      },
      onAnswer: async (record, { receivedAt, firstReceivedAt }, asked, answered) => {
        const wrongNow = receivedAt !== null && watch.office(receivedAt, asked, answered);
        const wrongThen = firstReceivedAt !== undefined && record.firstTryAt !== undefined
          && watch.repeated(firstReceivedAt, Date.parse(record.firstTryAt), answered);
        if (!wrongNow && !wrongThen) return;
        await change((all) => all.map((punch) => (punch.id === record.id || (wrongNow && unsent(punch)) ? markClock(punch) : punch)));
      },
    });
    // After the run, so a punch the office takes this time gets no note.
    const first = await run();
    if (!(await writeNotes())) return first;
    const second = await run();
    return { sent: first.sent + second.sent, stoppedBy: second.stoppedBy };
  };

  const locate: Clockwork['locate'] = async () => {
    if (reading) return null;
    reading = true;
    let notice: Notice | null = null;
    try {
      const result = await readPlace();
      if ('failed' in result) {
        // The punch goes anyway, marked "no location". The notice only says so.
        notice = result.failed === 'denied' ? 'place_denied' : 'place_failed';
        await change((all) => givenUpOnPlace(all, now(), result.failed === 'denied' ? 'denied' : 'unavailable'));
      } else {
        await change((all) => all.map((punch) => (punch.state === 'needs_place' ? { ...punch, place: result.place, state: 'waiting' } : punch)));
      }
    } finally {
      reading = false;
    }
    return notice;
  };

  return {
    locate,
    locating: () => reading,
    sendPunches,

    async press(action, job = null, { inView = false } = {}) {
      // Read here, so waiting for a lock or the satellites never moves the time.
      const at = now();
      const clockMoved = watch.check({ inView });
      let made: Punch | null = null;
      try {
        await change((all) => {
          made = punchFor(all, { action, now: at, job, clockMoved, office: freshOffice(all), newId });
          const who = visit();
          if (who !== null) made.unsigned = who;
          // A clock that was changed may have been wrong at any punch the office does not have yet.
          const before = clockMoved ? markUnsent(all) : all;
          return [...before, made];
        });
      } catch (error) {
        if (error instanceof ClockRuleError) return { ok: false, notice: error.code };
        throw error;
      }
      if (clockMoved) watch.settle();
      return { ok: true, notice: null };
    },

    async readOffice() {
      if (!signedIn()) return;
      const basis = basisOf(list.read());
      try {
        const status = await gateway.clockStatus(await quietToken());
        if (!status.known) reached = false;
        else {
          office = { status, basis };
          officeAnsweredAt = now().getTime();
          reached = await readList(status, basis);
        }
      } catch {
        reached = false;
        // No such route yet, or no signal: the phone goes by its own punches, as the screen says.
      }
      if (await learnMark() && heldPunches(list.read()).length > 0) await change(releaseHeld);
    },

    async answer(id, claim) {
      const officeHolds = claim === 'not_mine' && await learnMark();
      await change((all) => answerPunch(all, id, claim, officeHolds));
    },

    async keepAgain() {
      await change((all) => all);
      return list.notKept().length === 0;
    },

    async sendAgain(id) {
      await change((all) => all.map((punch) => (punch.id === id && punch.state === 'refused' ? { ...punch, state: 'waiting' as const, problem: null } : punch)));
    },

    async sendUnstored() {
      await change((all) => all.map((punch) => (punch.state === 'received' ? { ...punch, state: 'waiting' as const } : punch)));
    },

    view() {
      const all = list.read();
      const who = visit();
      const status = freshOffice(all);
      const lost = new Set(list.notKept());
      const punches = shownPunches(all, who);
      return {
        state: shownState(all, who, status),
        punches,
        unkept: punches.filter((punch) => lost.has(punch.id)),
        toConfirm: who === null ? toConfirm(all) : [],
        held: who === null ? heldPunches(all) : [],
        office: who === null ? office?.status ?? null : null,
        leftOpen: who !== null ? [] : status ? status.leftOpen : leftOpenHere(all),
        listed: who === null ? listed?.punches ?? null : null,
        word: who !== null || reached === null ? 'waiting' : !reached ? 'unreached' : status ? 'current' : 'waiting',
        late: latePunches(punches, who === null ? listed?.punches ?? null : null),
      };
    },
  };
}
