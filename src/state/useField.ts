import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { gateway } from '../api/gateway.ts';
import type { Problem } from '../api/errors.ts';
import { clockWatch } from '../field/clockwatch.ts';
import { sendAttachments, sendsToRetry } from '../field/attachments.ts';
import { leaving, onlyHere } from '../field/leaving.ts';
import { logRecordFrom } from '../field/log.ts';
import { nothingGoes, sendWaiting } from '../field/outbox.ts';
import type { OutboxResult } from '../field/outbox.ts';
import { olderCount, olderRecords } from '../field/older.ts';
import type { Older } from '../field/older.ts';
import { sendPhotos } from '../field/photosending.ts';
import { freePhotos } from '../field/photofree.ts';
import { photoForOffice, readPhoto, removePhoto } from '../field/photos.ts';
import { givenUpOnPlace, quickPlace, warmPlace } from '../field/place.ts';
import { requestFrom, withAnswers } from '../field/requests.ts';
import type { RequestForm, RequestRecord } from '../field/requests.ts';
import { sendEverything } from '../field/sending.ts';
import { DeviceFullError, deviceLock, recordList } from '../field/store.ts';
import { sendUnkept } from '../field/unkept.ts';
import { ClockRuleError, THAWED, freezePunch, markAhead, punchFor } from '../field/timeclock.ts';
import type { ClockAction, ClockState } from '../field/timeclock.ts';
import type { Claim, JobRef, LogForm, LogRecord, PhotoSend, Punch, Sendable } from '../field/types.ts';
import { CLAIM_WAIT_MS, answerClaim, answerPunches, heldPunches, officeKeepsMark, releaseHeld, shownLogs, shownPunches, shownState, toConfirm } from '../field/unsigned.ts';
import type { ClockStatus, WriteReceipt } from '../api/contracts.ts';
import type { Auth, Person } from '../hooks/useAuth';
import { leftScreen } from './browser.ts';

const RETRY_MS = 60_000;
const CLOCK_CHECK_MS = 15_000;

/** `place_denied` and `place_failed` only tell the worker how the punch went. They stop nothing. */
export type Notice = ClockRuleError['code'] | 'device_full' | 'place_denied' | 'place_failed';

export interface Field {
  /** Null for a signed-in worker. Otherwise this visit, and everything here is only what was added in it. */
  visit: string | null;
  state: ClockState;
  /** Punches, with the ones in `unkept` at the end. */
  punches: Punch[];
  /** Punches this device had no room for. They go straight to the office, and are gone from here when the app closes. */
  unkept: Punch[];
  keepAgain: () => Promise<void>;
  logs: LogRecord[];
  requests: RequestRecord[];
  waiting: number;
  /** Punches somebody added without signing in, which the worker has not answered for yet. Empty without a sign-in. */
  toConfirm: Punch[];
  /** The worker's answer about those punches. It goes to the office with them. */
  claim: (answer: Claim) => Promise<void>;
  /** Punches the worker said were not theirs, kept here and not sent. Empty without a sign-in. */
  held: Punch[];
  /** The office's last answer about this worker's clock. Null until it gives one. */
  office: ClockStatus | null;
  /** Logs and photos that are only on this device, and punches, but not the log being written. */
  onlyHere: number;
  /** Whether the browser agreed never to clear this device's records by itself. Null until it answers. */
  lasting: boolean | null;
  sending: boolean;
  locating: boolean;
  /** Why the last sending run stopped. */
  stoppedBy: Problem | null;
  notice: Notice | null;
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

/** Everything the worker records on this device, and its way to the office. */
export function useField(person: Person, getToken: Auth['getToken'], online: boolean, visit: string | null): Field {
  const signedIn = visit === null;
  const punchList = useMemo(() => recordList<Punch>(localStorage, `phoenix-punches:${person.id}`), [person.id]);
  const logList = useMemo(() => recordList<LogRecord>(localStorage, `phoenix-logs:${person.id}`), [person.id]);
  const requestList = useMemo(() => recordList<RequestRecord>(localStorage, `phoenix-requests:${person.id}`), [person.id]);
  const [requests, setRequests] = useState<RequestRecord[]>(() => requestList.read());
  const [office, setOffice] = useState<ClockStatus | null>(null);
  const officeNow = useRef(office);
  officeNow.current = office;
  /** When this window first saw the worker signed in. Punches added without a sign-in wait this long for an answer. */
  const signedInAt = useRef(0);
  if (signedIn && signedInAt.current === 0) signedInAt.current = Date.now();
  if (!signedIn) signedInAt.current = 0;

  const [keptPunches, setPunches] = useState<Punch[]>(() => punchList.read());
  const [unkept, setUnkept] = useState<Punch[]>([]);
  const unkeptNow = useRef(unkept);
  const holdUnkept = useCallback((list: Punch[]) => {
    unkeptNow.current = list;
    setUnkept(list);
  }, []);
  const watch = useMemo(() => clockWatch(localStorage), []);
  /** The app has been on the screen since the last look at the clock. */
  const inView = useRef(document.visibilityState === 'visible');
  const [logs, setLogs] = useState<LogRecord[]>(() => logList.read());
  const [sending, setSending] = useState(false);
  const [locating, setLocating] = useState(false);
  const locatingNow = useRef(false);
  const [stoppedBy, setStoppedBy] = useState<Problem | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const [older, setOlder] = useState<Older[]>([]);
  const { id } = person;

  const reload = useCallback(() => {
    setPunches(punchList.read());
    setLogs(logList.read());
    setRequests(requestList.read());
    setOlder(signedIn ? olderRecords(localStorage) : []);
  }, [punchList, logList, requestList, signedIn]);

  const tokenRef = useRef(getToken);
  tokenRef.current = getToken;

  const asking = useRef(false);
  const sender = useMemo(() => {
    const getToken = () => tokenRef.current({ ask: asking.current, owner: id });
    const common = { lock: deviceLock, getToken };
    const onAnswer = async (record: Sendable, { receivedAt }: WriteReceipt, asked: number, answered: number) => {
      if (!receivedAt || !watch.office(receivedAt, asked, answered)) return;
      await punchList.update((all) => all.map((punch) => (
        !punch.look && (punch.id === record.id || isWaiting(punch)) ? { ...punch, look: 'clock' } : punch
      )));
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
      punches: () => sendWaiting({
        ...common, onAnswer, list: punchList, send: gateway.sendPunch, momentOf: (punch) => punch.at, freeze: freezePunch, thaw: THAWED,
        routeOf: (punch) => (punch.action === 'switch' ? 'switch' : 'punch'),
        stopAt: (punch) => Boolean(punch.unsigned && !punch.claim) && Date.now() - signedInAt.current < CLAIM_WAIT_MS,
      }),
      logs: () => sendWaiting({ ...common, onAnswer, list: logList, send: gateway.sendLog }),
      requests: () => sendWaiting({ ...common, list: requestList, send: gateway.sendRequest }),
      media,
    });
  }, [punchList, logList, requestList, id, watch]);

  const sendRef = useRef<() => Promise<void>>(async () => undefined);

  /**
   * Whether the office has shown that it keeps the mark of a punch added without a sign-in. Asked only while it
   * matters: a punch is held, or one waits for the worker's answer.
   */
  const marksKept = useRef<boolean | null>(null);
  const learnMark = useCallback(async (): Promise<boolean> => {
    const punches = [...punchList.read(), ...unkeptNow.current];
    if (officeKeepsMark(punches, marksKept.current)) return true;
    if (!signedIn || !punches.some((punch) => punch.state === 'held' || (punch.unsigned && !punch.claim))) return false;
    try {
      marksKept.current = await gateway.keepsSignInMark(await tokenRef.current({ ask: false, owner: id }));
    } catch {
      // No such route, or no signal: nothing is known, and a "not mine" punch stays on the phone.
    }
    return officeKeepsMark(punches, marksKept.current);
  }, [punchList, signedIn, id]);

  /** What the office says about this worker: the clock, and its answers to requests. Each is kept only from a live answer. */
  const readOffice = useCallback(async () => {
    if (!signedIn) return;
    const getToken = () => tokenRef.current({ ask: false, owner: id });
    try {
      const status = await gateway.clockStatus(await getToken());
      if (status.known) setOffice(status);
    } catch {
      // No such route yet, or no signal: the phone goes by its own punches, as the screen says.
    }
    if (await learnMark() && heldPunches(punchList.read()).length > 0) {
      await punchList.update(releaseHeld).catch(() => undefined); // A full phone says so at the next punch.
      void sendRef.current();
    }
    if (!requestList.read().some((request) => request.state === 'stored' && request.answer?.progress !== 'done')) return;
    try {
      const { known, answers } = await gateway.myAnswers(await getToken());
      if (!known) return;
      await requestList.update((all) => withAnswers(all, answers));
      setRequests(requestList.read());
    } catch {
      // The same.
    }
  }, [signedIn, id, requestList, punchList, learnMark]);

  /** Punches the phone had no room for: kept after all if there is room by now, otherwise sent straight to the office. */
  const unkeptBusy = useRef(false);
  const sendLost = useCallback(async () => {
    if (unkeptBusy.current || unkeptNow.current.length === 0) return;
    unkeptBusy.current = true;
    try {
      const lost = unkeptNow.current;
      try {
        await punchList.update((all) => [...all, ...lost.filter((punch) => !all.some((each) => each.id === punch.id))]);
        holdUnkept(unkeptNow.current.filter((punch) => !lost.includes(punch)));
        return;
      } catch (error) {
        if (!(error instanceof DeviceFullError)) throw error;
      }
      if (!signedIn) return;
      const after = await sendUnkept({
        punches: lost,
        kept: punchList.read(),
        send: gateway.sendPunch,
        getToken: () => tokenRef.current({ ask: false, owner: id }),
        stopAt: (punch) => Boolean(punch.unsigned && !punch.claim) && Date.now() - signedInAt.current < CLAIM_WAIT_MS,
      });
      // Only what is still unkept: a punch kept meanwhile is in the list now, and one pressed meanwhile stays as it is.
      holdUnkept(unkeptNow.current.map((punch) => after.find((each) => each.id === punch.id && lost.includes(punch)) ?? punch));
    } finally {
      unkeptBusy.current = false;
    }
  }, [punchList, holdUnkept, signedIn, id]);

  const send = useCallback(async ({ ask = false }: { ask?: boolean } = {}) => {
    try {
      // Only the window that is reading the location right now may hold a punch for it, and place.ts says how long.
      if (!locatingNow.current && punchList.read().some((punch) => punch.state === 'needs_place')) {
        await punchList.update((all) => givenUpOnPlace(all, new Date(), 'unavailable'));
      }
      const waits = punchList.read().some((punch) => punch.state === 'waiting')
        || [...logList.read(), ...requestList.read()].some((record) => record.state === 'waiting');
      asking.current = ask;
      if (waits) {
        setSending(true);
        const result = await sender.hours();
        setStoppedBy(result.stoppedBy);
      }
      await sendLost();
      void sender.media().then(reload, () => undefined);
      void readOffice();
    } catch (error) {
      if (!(error instanceof DeviceFullError)) throw error;
      setNotice('device_full');
    } finally {
      asking.current = false;
      reload();
      setSending(false);
    }
  }, [punchList, logList, requestList, reload, sender, readOffice, sendLost]);

  sendRef.current = send;

  const locate = useCallback(async () => {
    if (locatingNow.current) return;
    locatingNow.current = true;
    setLocating(true);
    const screen = leftScreen();
    try {
      const result = await quickPlace(navigator.geolocation, { left: screen.left });
      if ('failed' in result) {
        // The punch goes anyway, marked "no location". The notice only says so.
        setNotice(result.failed === 'denied' ? 'place_denied' : 'place_failed');
        await punchList.update((all) => givenUpOnPlace(all, new Date(), result.failed === 'denied' ? 'denied' : 'unavailable'));
      } else {
        await punchList.update((all) => all.map((punch) => (
          punch.state === 'needs_place' ? { ...punch, place: result.place, state: 'waiting' } : punch
        )));
        setNotice((current) => (current === 'place_denied' || current === 'place_failed' ? null : current));
      }
      reload();
    } catch (error) {
      if (!(error instanceof DeviceFullError)) throw error;
      setNotice('device_full');
    } finally {
      screen.stop();
      locatingNow.current = false;
      setLocating(false);
    }
    await send();
  }, [punchList, reload, send]);

  const press = useCallback(async (action: ClockAction, job: JobRef | null = null) => {
    setNotice(null);
    // Read here, so waiting for a lock or the satellites never moves the time.
    const now = new Date();
    const clockMoved = watch.check({ inView: inView.current });
    let made: Punch | null = null;
    try {
      await punchList.update((all) => {
        const before = [...all, ...unkeptNow.current];
        made = punchFor(before, { action, now, job, clockMoved, office: visit === null ? officeNow.current : null, newId: () => crypto.randomUUID() });
        if (visit !== null) made.unsigned = visit;
        return [...before, made];
      });
      holdUnkept([]);
    } catch (error) {
      if (error instanceof ClockRuleError) {
        setNotice(error.code);
        reload();
        return false;
      }
      if (!(error instanceof DeviceFullError) || !made) throw error;
      // Still on the clock in this window, and the bar says what to do about it.
      holdUnkept([...unkeptNow.current, made]);
    }
    if (clockMoved) watch.settle();
    reload();
    if (punchList.read().some((punch) => punch.state === 'needs_place')) void locate();
    else if (unkeptNow.current.length > 0) void send();
    return true;
  }, [punchList, reload, locate, send, watch, holdUnkept, visit]);

  const keepAgain = useCallback(async () => {
    try {
      await punchList.update((all) => [...all, ...unkeptNow.current]);
    } catch (error) {
      if (!(error instanceof DeviceFullError)) throw error;
      setNotice('device_full');
      return;
    }
    holdUnkept([]);
    setNotice(null);
    reload();
    await locate();
  }, [punchList, reload, locate, holdUnkept]);

  const addLog = useCallback(async (form: LogForm) => {
    try {
      const record = { ...logRecordFrom(form, crypto.randomUUID(), new Date()), ...(visit === null ? {} : { unsigned: visit }) };
      await logList.update((all) => [...all, record]);
    } catch (error) {
      if (!(error instanceof DeviceFullError)) throw error;
      setNotice('device_full');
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
      setNotice('device_full');
      return false;
    }
    reload();
    void send();
    return true;
  }, [requestList, reload, send]);

  const claim = useCallback(async (answer: Claim) => {
    try {
      const officeHolds = answer === 'not_mine' && await learnMark();
      holdUnkept(answerPunches(unkeptNow.current, answer, officeHolds));
      await punchList.update((all) => answerPunches(all, answer, officeHolds));
      await logList.update((all) => answerClaim(all, answer));
    } catch (error) {
      if (!(error instanceof DeviceFullError)) throw error;
      setNotice('device_full');
      return;
    }
    reload();
    await send();
  }, [punchList, logList, reload, send, holdUnkept, learnMark]);

  const sendAgain = useCallback(async (id: string) => {
    const reset = <T extends Sendable>(all: T[]) => all.map((record) => (
      record.id === id && record.state === 'refused' ? { ...record, state: 'waiting' as const, problem: null } : record
    ));
    await punchList.update(reset);
    // The photos and the voice notes of that record go again too.
    const files = <T extends { id: string; photoSends?: Record<string, PhotoSend>; voiceSends?: Record<string, PhotoSend> }>(record: T): T => (
      record.id === id ? { ...record, photoSends: sendsToRetry(record.photoSends), voiceSends: sendsToRetry(record.voiceSends) } : record
    );
    await requestList.update((all) => reset(all).map(files));
    await logList.update((all) => reset(all).map(files));
    reload();
    await send({ ask: true });
  }, [punchList, logList, requestList, reload, send]);

  const sendUnstored = useCallback(async (kind: 'punches' | 'logs') => {
    const again = <T extends Sendable>(all: T[]) => all.map((record) => (
      record.state === 'received' ? { ...record, state: 'waiting' as const } : record
    ));
    if (kind === 'punches') await punchList.update(again);
    else await logList.update(again);
    reload();
    await send({ ask: true });
  }, [punchList, logList, reload, send]);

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
      await punchList.update((all) => markAhead(all, new Date()));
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
  const used = keptPunches.length + logs.length > 0;
  useEffect(() => {
    if (lasting) return;
    void (async () => {
      const { storage } = navigator;
      setLasting(Boolean(await storage?.persisted?.() || await storage?.persist?.()));
    })().catch(() => setLasting(false));
  }, [used, lasting]);

  const all = useMemo(() => [...keptPunches, ...unkept], [keptPunches, unkept]);
  const punches = useMemo(() => shownPunches(all, visit), [all, visit]);
  const shown = useMemo(() => shownLogs(logs, visit), [logs, visit]);
  const mine = useMemo(() => (visit === null ? requests : []), [requests, visit]);

  return {
    visit,
    state: shownState(all, visit, office),
    punches,
    unkept,
    keepAgain,
    logs: shown,
    requests: mine,
    waiting: [...punches, ...shown, ...mine].filter(isWaiting).length,
    toConfirm: visit === null ? toConfirm(all) : [],
    claim,
    held: visit === null ? heldPunches(all) : [],
    office: visit === null ? office : null,
    onlyHere: onlyHere(leaving(punches, shown, null, mine)) + olderCount(older),
    lasting,
    sending,
    locating,
    stoppedBy,
    notice,
    clearNotice: () => setNotice(null),
    press,
    addLog,
    addRequest,
    sendAgain,
    sendUnstored,
    send,
    older,
  };
}
