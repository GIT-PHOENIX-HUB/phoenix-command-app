import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { gateway } from '../api/gateway.ts';
import type { Problem } from '../api/errors.ts';
import { clockWatch } from '../field/clockwatch.ts';
import { leaving, onlyHere } from '../field/leaving.ts';
import { logRecordFrom } from '../field/log.ts';
import { sendWaiting } from '../field/outbox.ts';
import { claimOlder, olderRecords, refuseOlder } from '../field/older.ts';
import type { Older } from '../field/older.ts';
import { photosToSend, sendPhotos } from '../field/photosending.ts';
import { readPhoto } from '../field/photos.ts';
import { findPlace } from '../field/place.ts';
import { DeviceFullError, deviceLock, recordList } from '../field/store.ts';
import { ClockRuleError, heldPunches, markAhead, punchFor } from '../field/timeclock.ts';
import type { ClockAction, ClockState } from '../field/timeclock.ts';
import type { JobRef, LogForm, LogRecord, Punch, Sendable } from '../field/types.ts';
import { shownLogs, shownPunches, shownState } from '../field/unsigned.ts';
import type { WriteReceipt } from '../api/contracts.ts';
import type { Auth, Person } from '../hooks/useAuth';

const RETRY_MS = 60_000;
const CLOCK_CHECK_MS = 15_000;

export type Notice = ClockRuleError['code'] | 'device_full' | 'place_denied' | 'place_failed';

export interface Field {
  /** Null for a signed-in worker. Otherwise this visit, and everything here is only what was added in it. */
  visit: string | null;
  state: ClockState;
  /** Punches, with the ones in `unkept` at the end. */
  punches: Punch[];
  /** Punches this device had no room for. They are gone when the app closes. */
  unkept: Punch[];
  keepAgain: () => Promise<void>;
  logs: LogRecord[];
  waiting: number;
  /** Punches that wait for one before them that the office did not take. */
  held: Set<string>;
  /** Logs and photos that are only on this device, and punches, but not the log being written. */
  onlyHere: number;
  /** Whether the browser agreed never to clear this device's records by itself. Null until it answers. */
  lasting: boolean | null;
  needsPlace: boolean;
  sending: boolean;
  locating: boolean;
  /** Why the last sending run stopped. */
  stoppedBy: Problem | null;
  notice: Notice | null;
  clearNotice: () => void;
  press: (action: ClockAction, job?: JobRef | null) => Promise<boolean>;
  addPlace: () => Promise<void>;
  addLog: (form: LogForm) => Promise<boolean>;
  /** Sends one record the office did not take, or the stuck photos of one log. */
  sendAgain: (id: string) => Promise<void>;
  /** Sends every punch, or every log, that the office answered without storing. */
  sendUnstored: (kind: 'punches' | 'logs') => Promise<void>;
  send: (options?: { ask?: boolean }) => Promise<void>;
  /** Records kept under this worker's username alone, until they say whose they are. */
  older: Older | null;
  answerOlder: (mine: boolean) => Promise<void>;
}

const isWaiting = (record: Sendable) => record.state === 'waiting' || record.state === 'needs_place';

/** Everything the worker records on this device, and its way to the office. */
export function useField(person: Person, getToken: Auth['getToken'], online: boolean, visit: string | null): Field {
  const signedIn = visit === null;
  const punchList = useMemo(() => recordList<Punch>(localStorage, `phoenix-punches:${person.id}`), [person.id]);
  const logList = useMemo(() => recordList<LogRecord>(localStorage, `phoenix-logs:${person.id}`), [person.id]);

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
  const [stoppedBy, setStoppedBy] = useState<Problem | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const [older, setOlder] = useState<Older | null>(null);
  const { id, username } = person;

  const reload = useCallback(() => {
    setPunches(punchList.read());
    setLogs(logList.read());
    setOlder(signedIn ? olderRecords(localStorage, { id, name: '', username }) : null);
  }, [punchList, logList, signedIn, id, username]);

  const tokenRef = useRef(getToken);
  tokenRef.current = getToken;

  const send = useCallback(async ({ ask = false }: { ask?: boolean } = {}) => {
    const kept = punchList.read();
    const held = heldPunches(kept);
    if (!kept.some((punch) => punch.state === 'waiting' && !held.has(punch.id))
      && !logList.read().some((log) => log.state === 'waiting' || photosToSend(log).length > 0)) return;
    setSending(true);
    try {
      const common = { lock: deviceLock, getToken: () => tokenRef.current({ ask, owner: id }) };
      const onAnswer = async (record: Sendable, { receivedAt }: WriteReceipt, asked: number, answered: number) => {
        if (!receivedAt || !watch.office(receivedAt, asked, answered)) return;
        await punchList.update((all) => all.map((punch) => (
          !punch.look && (punch.id === record.id || isWaiting(punch)) ? { ...punch, look: 'clock' } : punch
        )));
      };
      const clock = await sendWaiting({
        ...common, onAnswer, list: punchList, send: gateway.sendPunch, momentOf: (punch) => punch.at, holds: heldPunches,
      });
      setPunches(punchList.read());
      const daily = clock.stoppedBy
        ? clock
        : await sendWaiting({ ...common, onAnswer, list: logList, send: gateway.sendLog });
      setLogs(logList.read());
      const photos = daily.stoppedBy
        ? daily
        : await sendPhotos({ ...common, list: logList, read: readPhoto, send: gateway.sendPhoto });
      setStoppedBy(photos.stoppedBy);
    } catch (error) {
      if (!(error instanceof DeviceFullError)) throw error;
      setNotice('device_full');
    } finally {
      reload();
      setSending(false);
    }
  }, [punchList, logList, reload, id, watch]);

  const locate = useCallback(async () => {
    setLocating(true);
    try {
      const result = await findPlace(navigator.geolocation);
      if ('failed' in result) {
        setNotice(result.failed === 'denied' ? 'place_denied' : 'place_failed');
        return;
      }
      await punchList.update((all) => all.map((punch) => (
        punch.state === 'needs_place' ? { ...punch, place: result.place, state: 'waiting' } : punch
      )));
      setNotice((current) => (current === 'place_denied' || current === 'place_failed' ? null : current));
      reload();
    } finally {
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
        made = punchFor(before, { action, now, job, clockMoved, newId: () => crypto.randomUUID() });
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
    return true;
  }, [punchList, reload, locate, watch, holdUnkept, visit]);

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

  const sendAgain = useCallback(async (id: string) => {
    const reset = <T extends Sendable>(all: T[]) => all.map((record) => (
      record.id === id && record.state === 'refused' ? { ...record, state: 'waiting' as const, problem: null } : record
    ));
    await punchList.update(reset);
    await logList.update((all) => reset(all).map((log) => (log.id === id && log.photoSends ? {
      ...log,
      photoSends: Object.fromEntries(Object.entries(log.photoSends).map(([photo, sent]) => (
        [photo, sent.state === 'stored' ? sent : { ...sent, state: 'waiting' as const, problem: null }]
      ))),
    } : log)));
    reload();
    await send({ ask: true });
  }, [punchList, logList, reload, send]);

  const sendUnstored = useCallback(async (kind: 'punches' | 'logs') => {
    const again = <T extends Sendable>(all: T[]) => all.map((record) => (
      record.state === 'received' ? { ...record, state: 'waiting' as const } : record
    ));
    if (kind === 'punches') await punchList.update(again);
    else await logList.update(again);
    reload();
    await send({ ask: true });
  }, [punchList, logList, reload, send]);

  const answerOlder = useCallback(async (mine: boolean) => {
    const owner = { id, name: '', username };
    try {
      if (mine) await claimOlder(localStorage, owner, { punches: punchList, logs: logList });
      else refuseOlder(localStorage, owner);
    } catch (error) {
      if (!(error instanceof DeviceFullError)) throw error;
      setNotice('device_full');
    }
    reload();
    if (mine) await send({ ask: true });
  }, [id, username, punchList, logList, reload, send]);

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

  // Another open tab changed a list.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === punchList.key || event.key === logList.key) reload();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [punchList, logList, reload]);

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
  const held = useMemo(() => heldPunches(all), [all]);

  return {
    visit,
    state: shownState(all, visit),
    punches,
    unkept,
    keepAgain,
    logs: shown,
    waiting: [...punches, ...shown].filter((record) => isWaiting(record) && !held.has(record.id)).length,
    held,
    onlyHere: onlyHere(leaving(punches, shown, null)),
    lasting,
    needsPlace: keptPunches.some((punch) => punch.state === 'needs_place'),
    sending,
    locating,
    stoppedBy,
    notice,
    clearNotice: () => setNotice(null),
    press,
    addPlace: locate,
    addLog,
    sendAgain,
    sendUnstored,
    send,
    older,
    answerOlder,
  };
}
