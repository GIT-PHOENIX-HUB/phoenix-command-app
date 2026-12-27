import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { gateway } from '../api/gateway.ts';
import type { Problem } from '../api/errors.ts';
import { clockWatch } from '../field/clockwatch.ts';
import { clockwork } from '../field/clockwork.ts';
import type { ClockView, Notice, OfficeWord } from '../field/clockwork.ts';
import { sendAttachments, sendsToRetry } from '../field/attachments.ts';
import { keptList } from '../field/late.ts';
import type { LatePunch } from '../field/late.ts';
import { leaving, onlyHere } from '../field/leaving.ts';
import { keepRoom, lostMore, lostPunches, noteLost } from '../field/lost.ts';
import type { LostPunch } from '../field/lost.ts';
import { logRecordFrom } from '../field/log.ts';
import { nothingGoes, sendWaiting } from '../field/outbox.ts';
import type { OutboxResult } from '../field/outbox.ts';
import { olderCount, olderRecords } from '../field/older.ts';
import type { Older } from '../field/older.ts';
import { sendPhotos } from '../field/photosending.ts';
import { freePhotos } from '../field/photofree.ts';
import { photoForOffice, readPhoto, removePhoto } from '../field/photos.ts';
import { quickPlace, warmPlace } from '../field/place.ts';
import { requestFrom, withAnswers } from '../field/requests.ts';
import type { RequestForm, RequestRecord } from '../field/requests.ts';
import { sendEverything } from '../field/sending.ts';
import { SETTLE_MS, steady } from '../field/steady.ts';
import { DeviceFullError, PUNCH_RESERVE, deviceLock, recordList, windowShare } from '../field/store.ts';
import { markAhead, markClock } from '../field/timeclock.ts';
import type { ClockAction, ClockState, Shift } from '../field/timeclock.ts';
import type { Claim, JobRef, LogForm, LogRecord, OpenShift, PhotoSend, Punch, Sendable } from '../field/types.ts';
import { wayToOffice } from '../field/waiting.ts';
import type { Way } from '../field/waiting.ts';
import { answerLog, logsToConfirm, shownLogs } from '../field/unsigned.ts';
import type { ClockStatus, PunchAtOffice, WriteReceipt } from '../api/contracts.ts';
import type { Auth, Person } from '../hooks/useAuth';
import { leftScreen } from './browser.ts';

const RETRY_MS = 60_000;
const CLOCK_CHECK_MS = 15_000;

export type { Notice };

/** One thing said to the worker. Each is an object of its own, so the same words said twice are two answers. */
export interface Said {
  notice: Notice;
}

const say = (notice: Notice): Said => ({ notice });

const aboutPlace = ({ notice }: Said): boolean => notice === 'place_denied' || notice === 'place_failed';

export interface Field {
  /** Null for a signed-in worker. Otherwise this visit, and everything here is only what was added in it. */
  visit: string | null;
  state: ClockState;
  punches: Punch[];
  /** Punches this device had no room for. They are sent like the others, and are gone from here when the app closes. */
  unkept: Punch[];
  keepAgain: () => Promise<void>;
  /** Punches a full phone did not keep before the app was closed. The office may have one whose answer never came. */
  lost: LostPunch[];
  /** How many more it lost, without room for their times. */
  lostMore: number;
  /** The worker has told the office about them. */
  toldOffice: () => void;
  logs: LogRecord[];
  requests: RequestRecord[];
  waiting: number;
  /** What is on its way to the office, of everything this worker has on this phone. Without a sign-in only how many. */
  way: Way;
  /** Punches somebody added without signing in, which the worker has not answered for yet. Empty without a sign-in. */
  toConfirm: Punch[];
  /** Daily logs added the same way, not answered for yet. */
  logsToConfirm: LogRecord[];
  /** The worker's answer about one of them. It goes to the office with that record. */
  answer: (kind: 'punch' | 'log', id: string, answer: Claim) => Promise<void>;
  /** Shifts that were never clocked out and wait for the office to fix. */
  leftOpen: OpenShift[];
  /** Punches the office says were sent late, from this phone or another one of this worker's. */
  late: LatePunch[];
  /** Punches the worker said were not theirs, kept here and not sent. Empty without a sign-in. */
  held: Punch[];
  /** The office's last answer about this worker's clock. Null until it gives one. */
  office: ClockStatus | null;
  /** The office's own list of the worker's punches. Null until there is one, and without a sign-in. */
  listed: PunchAtOffice[] | null;
  /** The first day that list was asked about. Null until the office answered about it in this window. */
  listedFrom: string | null;
  /** Without a sign-in: when the shift on this phone began and ended, for the day of its log. Nothing else of it is told. */
  hiddenShift: Shift | null;
  /** Whether the office's hours are its word of now. */
  officeWord: OfficeWord;
  /** The clock's buttons changed by themselves a moment ago, and no press is taken yet. */
  settling: boolean;
  /** The worker's tap took away what stood over the clock's buttons, or opened the screen they are on: for a moment no press there is taken. */
  uncover: () => void;
  /** A screen says what decides its own buttons besides the clock, such as the job a tap on "Clock in" starts. */
  shows: (screen: string, key: string) => void;
  /** That screen is gone. */
  leaves: (screen: string) => void;
  /** Whether a press may be taken now. When not, the worker is told that it was not. */
  taken: () => boolean;
  /** A press was taken, so the answer to the one before it goes. `asks`: the button only asked to be pressed once more, and that second press may follow at once. */
  pressed: (asks: boolean) => void;
  /** Logs and photos that are only on this device, and punches, but not the log being written. */
  onlyHere: number;
  /** Whether the browser agreed never to clear this device's records by itself. Null until it answers. */
  lasting: boolean | null;
  sending: boolean;
  locating: boolean;
  /** Why the last sending run stopped. */
  stoppedBy: Problem | null;
  said: Said | null;
  clearNotice: () => void;
  press: (action: ClockAction, job?: JobRef | null) => Promise<boolean>;
  addLog: (form: LogForm) => Promise<boolean>;
  addRequest: (form: RequestForm, lang: string) => Promise<boolean>;
  /** Sends one record the office did not take, or the stuck photos of one log. */
  sendAgain: (id: string) => Promise<void>;
  /** Sends every punch, or every log, that the office answered without storing. */
  sendUnstored: (kind: 'punches' | 'logs') => Promise<void>;
  send: (options?: { ask?: boolean }) => Promise<void>;
  /** Records with no proven owner, for a person at the office to settle. Empty without a sign-in. */
  older: Older[];
}

const isWaiting = (record: Sendable) => record.state === 'waiting' || record.state === 'needs_place';

/** What decides which of the clock's buttons stand where, and how far down the page. */
const buttonsOf = ({ state, toConfirm, held }: ClockView): string => [state.status, Boolean(state.elsewhere), toConfirm.length, held.length].join('|');

/** Everything the worker records on this device, and its way to the office. */
export function useField(person: Person, getToken: Auth['getToken'], online: boolean, visit: string | null): Field {
  const signedIn = visit === null;
  const punchList = useMemo(() => recordList<Punch>(localStorage, `phoenix-punches:${person.id}`, deviceLock, windowShare(`phoenix-carried:${person.id}`), PUNCH_RESERVE), [person.id]);
  const logList = useMemo(() => recordList<LogRecord>(localStorage, `phoenix-logs:${person.id}`), [person.id]);
  const requestList = useMemo(() => recordList<RequestRecord>(localStorage, `phoenix-requests:${person.id}`), [person.id]);
  const [requests, setRequests] = useState<RequestRecord[]>(() => requestList.read());
  /** When this window first saw the worker signed in. Punches added without a sign-in wait this long for an answer. */
  const signedInAt = useRef(0);
  if (signedIn && signedInAt.current === 0) signedInAt.current = Date.now();
  if (!signedIn) signedInAt.current = 0;
  const visitNow = useRef(visit);
  visitNow.current = visit;

  const [, setDrawn] = useState(0);
  /** The clock's own records are read from the device at every draw. This asks for one. */
  const redraw = useCallback(() => setDrawn((count) => count + 1), []);
  const watch = useMemo(() => clockWatch(localStorage), []);
  /** The app has been on the screen since the last look at the clock. */
  const inView = useRef(document.visibilityState === 'visible');
  const [logs, setLogs] = useState<LogRecord[]>(() => logList.read());
  const [sending, setSending] = useState(false);
  const [locating, setLocating] = useState(false);
  const [stoppedBy, setStoppedBy] = useState<Problem | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const clearNotice = useCallback(() => setSaid(null), []);

  const [older, setOlder] = useState<Older[]>([]);
  const { id } = person;

  const reload = useCallback(() => {
    redraw();
    setLogs(logList.read());
    setRequests(requestList.read());
    setOlder(signedIn ? olderRecords(localStorage) : []);
  }, [redraw, logList, requestList, signedIn]);

  const tokenRef = useRef(getToken);
  tokenRef.current = getToken;

  const asking = useRef(false);
  const clock = useMemo(() => clockwork({
    list: punchList,
    officeList: keptList(localStorage, `phoenix-office-punches:${id}`),
    gateway,
    getToken: ({ ask }) => tokenRef.current({ ask, owner: id }),
    lock: deviceLock,
    watch,
    visit: () => visitNow.current,
    signedInAt: () => signedInAt.current,
    readPlace: async () => {
      const screen = leftScreen();
      try {
        return await quickPlace(navigator.geolocation, { left: screen.left });
      } finally {
        screen.stop();
      }
    },
  }), [punchList, id, watch]);
  // A worker who signed out, or another worker's sign-in, ends this clock: what it still hears from the office is not used.
  // It is started here too: React's development mode runs every effect, its end and the effect again when a screen opens.
  useEffect(() => {
    clock.start();
    return () => clock.stop();
  }, [clock]);

  const guard = useMemo(() => steady(), []);
  const [settling, setSettling] = useState(false);
  const settleTimer = useRef<ReturnType<typeof setTimeout>>();
  const moved = useCallback(() => {
    setSettling(true);
    clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => setSettling(false), SETTLE_MS);
  }, []);
  useEffect(() => () => clearTimeout(settleTimer.current), []);
  const shows = useCallback((screen: string, key: string) => { if (guard.shown(screen, key, performance.now())) moved(); }, [guard, moved]);
  const uncover = useCallback(() => {
    guard.uncovered(performance.now());
    moved();
  }, [guard, moved]);
  const leaves = useCallback((screen: string) => guard.forget(screen), [guard]);

  const sender = useMemo(() => {
    const getToken = () => tokenRef.current({ ask: asking.current, owner: id });
    const common = { lock: deviceLock, getToken };
    const onAnswer = async (_: Sendable, { receivedAt }: WriteReceipt, asked: number, answered: number) => {
      if (!receivedAt || !watch.office(receivedAt, asked, answered)) return;
      await punchList.update((all) => all.map((punch) => (
        isWaiting(punch) ? markClock(punch) : punch
      )), { carry: true });
    };
    const media = async (): Promise<OutboxResult> => {
      const quiet = { lock: deviceLock, getToken: () => tokenRef.current({ ask: false, owner: id }) };
      const steps = [
        () => sendPhotos({ ...quiet, list: logList, read: photoForOffice, send: gateway.sendPhoto }),
        () => sendAttachments({
          ...quiet, list: logList, kind: 'voice', files: (log) => log.form.voice ?? [], sends: (log) => log.voiceSends,
          withSends: (log, voiceSends) => ({ ...log, voiceSends }), read: readPhoto, send: (logId, note, token) => gateway.sendVoice('log', logId, note, token),
        }),
        () => sendAttachments({
          ...quiet, list: requestList, kind: 'photos', files: (request) => request.form.photos, sends: (request) => request.photoSends,
          withSends: (request, photoSends) => ({ ...request, photoSends }), read: photoForOffice, send: gateway.sendRequestPhoto,
        }),
        () => sendAttachments({
          ...quiet, list: requestList, kind: 'voice', files: (request) => request.form.voice, sends: (request) => request.voiceSends,
          withSends: (request, voiceSends) => ({ ...request, voiceSends }), read: readPhoto, send: (requestId, note, token) => gateway.sendVoice('request', requestId, note, token),
        }),
      ];
      let sent = 0;
      let stoppedBy: OutboxResult['stoppedBy'] = null;
      for (const step of steps) {
        const result = await step();
        sent += result.sent;
        stoppedBy ??= result.stoppedBy;
        if (nothingGoes(result.stoppedBy)) break;
      }
      // Room for the next photos. A full phone says so at the next record.
      await freePhotos({ logs: logList, requests: requestList, remove: removePhoto }).catch(() => undefined);
      return { sent, stoppedBy };
    };
    return sendEverything({
      punches: () => clock.sendPunches({ ask: asking.current, inView: inView.current }),
      logs: () => sendWaiting({ ...common, onAnswer, list: logList, send: gateway.sendLog }),
      requests: () => sendWaiting({ ...common, list: requestList, send: gateway.sendRequest }),
      media,
    });
  }, [clock, punchList, logList, requestList, id, watch]);

  const sendRef = useRef<() => Promise<void>>(async () => undefined);

  /** What the office says about this worker: the clock, and its answers to requests. Each is kept only from a live answer. */
  const readOffice = useCallback(async () => {
    if (!signedIn) return;
    const held = clock.view().held.length;
    await clock.readOffice();
    redraw();
    if (held > 0 && clock.view().held.length === 0) void sendRef.current();
    if (!requestList.read().some((request) => request.state === 'stored' && request.answer?.progress !== 'done')) return;
    try {
      const { known, answers } = await gateway.myAnswers(await tokenRef.current({ ask: false, owner: id }));
      if (!known) return;
      await requestList.update((all) => withAnswers(all, answers));
      setRequests(requestList.read());
    } catch {
      // No such route yet, or no signal: no answer is shown.
    }
  }, [signedIn, id, requestList, clock, redraw]);

  const send = useCallback(async ({ ask = false }: { ask?: boolean } = {}) => {
    try {
      asking.current = ask;
      if ([...punchList.read(), ...logList.read(), ...requestList.read()].some(isWaiting)) {
        setSending(true);
        const result = await sender.hours();
        setStoppedBy(result.stoppedBy);
      }
      void sender.media().then(reload, () => undefined);
      await readOffice();
    } catch (error) {
      if (!(error instanceof DeviceFullError)) throw error;
      setSaid(say('device_full'));
    } finally {
      asking.current = false;
      reload();
      setSending(false);
    }
  }, [punchList, logList, requestList, reload, sender, readOffice]);

  sendRef.current = send;

  const locate = useCallback(async () => {
    if (clock.locating()) return;
    setLocating(true);
    try {
      const failed = await clock.locate();
      if (failed) setSaid(say(failed));
      else setSaid((current) => (current && aboutPlace(current) ? null : current));
      reload();
    } finally {
      setLocating(false);
    }
    await send();
  }, [clock, reload, send]);

  const taken = useCallback(() => {
    const now = performance.now();
    const may = guard.taken(now);
    if (!may) setSaid(say(guard.refusal(now)));
    return may;
  }, [guard]);
  /** The answer above the menu is on the screen, and its going starts a wait. */
  const answered = useRef(false);
  const pressed = useCallback((asks: boolean) => {
    if (asks) answered.current = false;
    setSaid((current) => (current && !aboutPlace(current) ? null : current));
  }, []);

  const press = useCallback(async (action: ClockAction, job: JobRef | null = null) => {
    if (!taken()) return false;
    setSaid(null);
    const { ok, notice: why } = await clock.press(action, job, { inView: inView.current });
    if (why) setSaid(say(why));
    // The buttons this press leads to are the worker's own doing.
    if (ok) {
      guard.own('clock', buttonsOf(clock.view()));
      guard.punched(performance.now());
    }
    reload();
    if (ok) void (punchList.read().some((punch) => punch.state === 'needs_place') ? locate() : send());
    return ok;
  }, [clock, guard, taken, punchList, reload, locate, send]);

  const keepAgain = useCallback(async () => {
    const kept = await clock.keepAgain();
    setSaid(kept ? null : say('device_full'));
    reload();
    if (kept) await send();
  }, [clock, reload, send]);

  const addLog = useCallback(async (form: LogForm) => {
    try {
      const record = { ...logRecordFrom(form, crypto.randomUUID(), new Date()), ...(visit === null ? {} : { unsigned: visit }) };
      await logList.update((all) => [...all, record]);
    } catch (error) {
      if (!(error instanceof DeviceFullError)) throw error;
      setSaid(say('device_full'));
      return false;
    }
    reload();
    void send();
    return true;
  }, [logList, reload, send, visit]);

  const addRequest = useCallback(async (form: RequestForm, lang: string) => {
    try {
      const record = requestFrom(form, crypto.randomUUID(), new Date(), lang);
      await requestList.update((all) => [...all, record]);
    } catch (error) {
      if (!(error instanceof DeviceFullError)) throw error;
      setSaid(say('device_full'));
      return false;
    }
    reload();
    void send();
    return true;
  }, [requestList, reload, send]);

  const answer = useCallback(async (kind: 'punch' | 'log', recordId: string, claim: Claim) => {
    // The next question comes to lie under the finger, and an answer cannot be taken back.
    if (!taken()) return;
    setSaid(null);
    try {
      if (kind === 'punch') await clock.answer(recordId, claim);
      else await logList.update((all) => answerLog(all, recordId, claim));
    } catch (error) {
      if (!(error instanceof DeviceFullError)) throw error;
      setSaid(say('device_full'));
      return;
    }
    uncover(); // The question stood above the clock's buttons.
    reload();
    await send();
  }, [clock, taken, uncover, logList, reload, send]);

  const sendAgain = useCallback(async (id: string) => {
    const reset = <T extends Sendable>(all: T[]) => all.map((record) => (
      record.id === id && record.state === 'refused' ? { ...record, state: 'waiting' as const, problem: null } : record
    ));
    await clock.sendAgain(id);
    // The photos and the voice notes of that record go again too.
    const files = <T extends { id: string; photoSends?: Record<string, PhotoSend>; voiceSends?: Record<string, PhotoSend> }>(record: T): T => (
      record.id === id ? { ...record, photoSends: sendsToRetry(record.photoSends), voiceSends: sendsToRetry(record.voiceSends) } : record
    );
    await requestList.update((all) => reset(all).map(files));
    await logList.update((all) => reset(all).map(files));
    reload();
    await send({ ask: true });
  }, [clock, logList, requestList, reload, send]);

  const sendUnstored = useCallback(async (kind: 'punches' | 'logs') => {
    const again = <T extends Sendable>(all: T[]) => all.map((record) => (
      record.state === 'received' ? { ...record, state: 'waiting' as const } : record
    ));
    if (kind === 'punches') await clock.sendUnstored();
    else await logList.update(again);
    reload();
    await send({ ask: true });
  }, [clock, logList, reload, send]);

  // Runs at once when the signal returns and when a sign-in finishes, then keeps trying.
  useEffect(() => {
    reload();
    if (!online) return undefined;
    void send();
    const onVisible = () => { if (document.visibilityState === 'visible') void send(); };
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(() => void send(), RETRY_MS);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    };
  }, [online, signedIn, reload, send]);

  // So the reading at the next punch is there at once.
  useEffect(() => {
    const warm = () => { if (document.visibilityState === 'visible') void warmPlace(navigator.geolocation, navigator.permissions); };
    warm();
    document.addEventListener('visibilitychange', warm);
    return () => document.removeEventListener('visibilitychange', warm);
  }, []);

  // Another open tab changed a list.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === punchList.key || event.key === logList.key || event.key === requestList.key) reload();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [punchList, logList, requestList, reload]);

  useEffect(() => {
    const look = async () => {
      const marked = watch.check({ inView: inView.current });
      inView.current = document.visibilityState === 'visible';
      const ahead = (punch: Punch, index: number, all: Punch[]) => markAhead(all, new Date())[index] !== punch;
      if (!marked || !punchList.read().some(ahead)) return;
      await punchList.update((all) => markAhead(all, new Date()), { carry: true });
      reload();
    };
    const onLook = () => void look().catch(() => undefined); // A full device says so at the next punch.
    onLook();
    const timer = setInterval(onLook, CLOCK_CHECK_MS);
    document.addEventListener('visibilitychange', onLook);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onLook);
    };
  }, [watch, punchList, reload]);

  // Asked again after the first record, because a browser may say no to an app nobody has used yet.
  const [lasting, setLasting] = useState<boolean | null>(null);
  const view = clock.view();
  const buttons = buttonsOf(view);
  const used = view.punches.length + logs.length > 0;
  useEffect(() => {
    if (lasting) return;
    void (async () => {
      const { storage } = navigator;
      setLasting(Boolean(await storage?.persisted?.() || await storage?.persist?.()));
    })().catch(() => setLasting(false));
  }, [used, lasting]);

  const shown = useMemo(() => shownLogs(logs, visit), [logs, visit]);
  const mine = useMemo(() => (visit === null ? requests : []), [requests, visit]);
  const { punches } = view;
  const asked = visit === null ? logsToConfirm(logs) : [];

  // What is only in the open app is written down, so the phone can still say so after it was closed. The note is
  // read at every draw, as the punches are, so a second window says the same.
  const onlyInApp = view.unkept.filter((punch) => punch.state !== 'stored');
  const inAppNow = useRef(onlyInApp);
  inAppNow.current = onlyInApp;
  const inAppIds = onlyInApp.map((punch) => punch.id).join('|');
  /** Punches this window has held itself. One of them that is no longer held was kept or stored, not lost. */
  const heldHere = useRef(new Set<string>());
  const noted = useRef('');
  useEffect(() => keepRoom(localStorage), []);
  // Looked at after every draw. `noted` keeps it to one write for each change.
  useEffect(() => {
    if (noted.current === inAppIds) return;
    noted.current = inAppIds;
    for (const punch of inAppNow.current) heldHere.current.add(punch.id);
    noteLost(
      localStorage, id, inAppNow.current,
      lostPunches(localStorage, id).filter((punch) => !heldHere.current.has(punch.id)), lostMore(localStorage, id, heldHere.current),
    );
  });
  const notLost = new Set([...heldHere.current, ...onlyInApp.map((punch) => punch.id)]);
  const lost = signedIn ? lostPunches(localStorage, id).filter((punch) => !notLost.has(punch.id)) : [];
  const more = signedIn ? lostMore(localStorage, id, notLost) : 0;
  // At the moment the screen is changed: before it is painted and before any press on it. It has no list of what to watch,
  // on purpose. The clock is read from outside React while drawing, and React sometimes draws, sees that none of its own
  // state changed and throws that drawing away: it keeps the new list but does not run the check, so at the next drawing
  // the list looks unchanged and the check never runs. Without a list it runs at every drawing that reaches the screen,
  // and `guard` compares with its own memory.
  // The words about lost punches stand above the buttons, so those move when the words go.
  useLayoutEffect(() => {
    const now = performance.now();
    const changed = [guard.shown('clock', buttons, now), guard.shown('lost', String(lost.length + more), now)];
    if (changed.includes(true)) moved();
  });
  // The answer above the menu lies over the buttons. However it goes, the tap that comes next may have been meant for it.
  const covered = said !== null && !aboutPlace(said);
  useLayoutEffect(() => {
    if (answered.current && !covered) uncover();
    answered.current = covered;
  }, [covered, uncover]);
  const toldOffice = () => {
    noteLost(localStorage, id, inAppNow.current);
    redraw();
  };

  const way = wayToOffice({
    punches: punchList.read(), logs, requests, online, signedIn, asks: view.toConfirm.length + asked.length > 0,
    lost: lost.length + more, older: olderCount(older),
  });

  return {
    visit,
    state: view.state,
    punches,
    unkept: view.unkept,
    keepAgain,
    lost,
    lostMore: more,
    toldOffice,
    logs: shown,
    requests: mine,
    waiting: [...punches, ...shown, ...mine].filter(isWaiting).length,
    way,
    toConfirm: view.toConfirm,
    logsToConfirm: asked,
    answer,
    held: view.held,
    office: view.office,
    leftOpen: view.leftOpen,
    late: view.late,
    listed: view.listed,
    listedFrom: view.listedFrom,
    hiddenShift: view.hiddenShift,
    settling,
    uncover,
    shows,
    leaves,
    taken,
    pressed,
    officeWord: signedIn && !online ? 'unreached' : view.word,
    onlyHere: onlyHere(leaving(punches, shown, null, mine)) + olderCount(older),
    lasting,
    sending,
    locating,
    stoppedBy,
    said,
    clearNotice,
    press,
    addLog,
    addRequest,
    sendAgain,
    sendUnstored,
    send,
    older,
  };
}
