import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { gateway } from '../api/gateway.ts';
import type { Problem } from '../api/errors.ts';
import { clockWatch } from '../field/clockwatch.ts';
import { logRecordFrom } from '../field/log.ts';
import { sendWaiting } from '../field/outbox.ts';
import { findPlace } from '../field/place.ts';
import { DeviceFullError, deviceLock, recordList } from '../field/store.ts';
import { ClockRuleError, punchFor } from '../field/timeclock.ts';
import type { ClockAction } from '../field/timeclock.ts';
import type { JobRef, LogForm, LogRecord, Punch, Sendable } from '../field/types.ts';
import type { Auth, Person } from '../hooks/useAuth';

const RETRY_MS = 60_000;
const CLOCK_CHECK_MS = 15_000;

export type Notice = ClockRuleError['code'] | 'device_full' | 'place_denied' | 'place_failed';

export interface Field {
  /** Every punch, with the ones in `unkept` at the end. */
  punches: Punch[];
  /** Punches this device had no room for. They are gone when the app closes. */
  unkept: Punch[];
  keepAgain: () => Promise<void>;
  logs: LogRecord[];
  waiting: number;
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
  sendAgain: (id: string) => Promise<void>;
  send: (options?: { ask?: boolean }) => Promise<void>;
}

const isWaiting = (record: Sendable) => record.state === 'waiting' || record.state === 'needs_place';

/** Everything the worker records on this device, and its way to the office. */
export function useField(person: Person, getToken: Auth['getToken'], online: boolean, signedIn: boolean): Field {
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
  const [logs, setLogs] = useState<LogRecord[]>(() => logList.read());
  const [sending, setSending] = useState(false);
  const [locating, setLocating] = useState(false);
  const [stoppedBy, setStoppedBy] = useState<Problem | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const reload = useCallback(() => {
    setPunches(punchList.read());
    setLogs(logList.read());
  }, [punchList, logList]);

  const tokenRef = useRef(getToken);
  tokenRef.current = getToken;

  const send = useCallback(async ({ ask = false }: { ask?: boolean } = {}) => {
    if (![...punchList.read(), ...logList.read()].some((record) => record.state === 'waiting')) return;
    setSending(true);
    try {
      const common = { lock: deviceLock, getToken: () => tokenRef.current({ ask }) };
      const clock = await sendWaiting({
        ...common, list: punchList, send: gateway.sendPunch, momentOf: (punch) => punch.at,
      });
      setPunches(punchList.read());
      const daily = clock.stoppedBy
        ? clock
        : await sendWaiting({ ...common, list: logList, send: gateway.sendLog });
      setStoppedBy(daily.stoppedBy);
    } catch (error) {
      if (!(error instanceof DeviceFullError)) throw error;
      setNotice('device_full');
    } finally {
      reload();
      setSending(false);
    }
  }, [punchList, logList, reload]);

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
    const clockMoved = watch.check();
    let made: Punch | null = null;
    try {
      await punchList.update((all) => {
        const before = [...all, ...unkeptNow.current];
        made = punchFor(before, { action, now, job, clockMoved, newId: () => crypto.randomUUID() });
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
  }, [punchList, reload, locate, watch, holdUnkept]);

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
      const record = logRecordFrom(form, crypto.randomUUID(), new Date());
      await logList.update((all) => [...all, record]);
    } catch (error) {
      if (!(error instanceof DeviceFullError)) throw error;
      setNotice('device_full');
      return false;
    }
    reload();
    void send();
    return true;
  }, [logList, reload, send]);

  const sendAgain = useCallback(async (id: string) => {
    const reset = <T extends Sendable>(all: T[]) => all.map((record) => (
      record.id === id && record.state === 'refused' ? { ...record, state: 'waiting' as const, problem: null } : record
    ));
    await punchList.update(reset);
    await logList.update(reset);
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

  // Another open tab changed a list.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === punchList.key || event.key === logList.key) reload();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [punchList, logList, reload]);

  useEffect(() => {
    const look = () => { watch.check(); };
    look();
    const timer = setInterval(look, CLOCK_CHECK_MS);
    document.addEventListener('visibilitychange', look);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [watch]);

  // Asks the browser not to clear this device's records when space runs low.
  useEffect(() => { void navigator.storage?.persist?.(); }, []);

  const punches = useMemo(() => [...keptPunches, ...unkept], [keptPunches, unkept]);

  return {
    punches,
    unkept,
    keepAgain,
    logs,
    waiting: [...keptPunches, ...logs].filter(isWaiting).length,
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
    send,
  };
}
