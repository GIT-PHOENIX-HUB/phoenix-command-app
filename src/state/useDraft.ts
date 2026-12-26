import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { draftKey, readDraft, saveDraft } from '../field/draft.ts';
import { isStarted, renewed } from '../field/log.ts';
import { hiddenLog, isParkedKey, openParked, openPlace, parkedLogs, parkedOwner } from '../field/parked.ts';
import type { Parked } from '../field/parked.ts';
import type { JobRef, LogForm } from '../field/types.ts';

export interface DraftState {
  form: LogForm;
  change: (edit: (form: LogForm) => LogForm) => void;
  /** Gives a log nobody has started today's date and job, see `renewed`. Shown, not kept: opening the screen writes no draft. */
  renew: (date: string, job: JobRef | null, open: boolean) => void;
  /** False when this device could not keep the last change. */
  kept: boolean;
  /** What was on this screen when a newer draft from another window took its place. */
  replaced: LogForm | null;
  clearReplaced: () => void;
  /** Takes over a newer draft from another window. True when there was one. */
  catchUp: () => boolean;
  /** Unfinished logs of this worker that are not the one on the screen. */
  parked: Parked[];
  /** Without a sign-in: a log this worker started is on this phone and not shown. */
  hidden: boolean;
  /** Puts one of them on the screen. Nothing happens while another log is being written. */
  openParked: (slot: string) => void;
}

/**
 * The log being written, kept on every change so a closed tab loses nothing.
 * Without a sign-in (`visit` is not null) it is a log of its own: the worker's
 * draft is neither shown nor written over.
 */
export function useDraft(person: string, visit: string | null, empty: () => LogForm): DraftState {
  const owner = visit === null ? person : parkedOwner(person, visit);
  const read = () => ({ ...readDraft(localStorage, owner, empty()), kept: true });
  // The newest state, for changes that arrive before the screen is drawn again.
  const latest = useRef<{ version: number; form: LogForm; kept: boolean } | null>(null);
  latest.current ??= read();
  const [form, setForm] = useState(latest.current.form);
  const [kept, setKept] = useState(true);
  const [replaced, setReplaced] = useState<LogForm | null>(null);
  const [opened, setOpened] = useState(owner);
  if (opened !== owner) {
    const { form: before, kept: wasKept } = latest.current;
    latest.current = read();
    setOpened(owner);
    setForm(latest.current.form);
    setKept(true);
    setReplaced(!wasKept && isStarted(before) ? before : null);
  }

  const show = useCallback((version: number, next: LogForm, isKept: boolean) => {
    latest.current = { version, form: next, kept: isKept };
    setForm(next);
    setKept(isKept);
  }, []);

  const change = useCallback((edit: (form: LogForm) => LogForm) => {
    const { version, form: current } = latest.current!;
    const next = edit(current);
    try {
      if (visit !== null) openPlace(localStorage, person, visit);
      const result = saveDraft(localStorage, owner, next, version);
      if (result.kept) {
        show(result.draft.version, next, true);
      } else {
        show(result.newer.version, result.newer.form, true);
        if (isStarted(next)) setReplaced(next);
      }
    } catch {
      show(version, next, false);
    }
  }, [person, visit, owner, show]);

  const renew = useCallback((date: string, job: JobRef | null, open: boolean) => {
    const { version, form: current, kept: wasKept } = latest.current!;
    const next = renewed(current, date, job, open);
    if (next !== current) show(version, next, wasKept);
  }, [show]);

  const catchUp = useCallback(() => {
    const { version, form: current, kept: wasKept } = latest.current!;
    const newest = readDraft(localStorage, owner, current);
    if (newest.version <= version) return false;
    show(newest.version, newest.form, true);
    if (!wasKept && isStarted(current)) setReplaced(current);
    return true;
  }, [owner, show]);

  const hidden = useMemo(() => visit !== null && hiddenLog(localStorage, person, visit), [person, visit]);
  const [parked, setParked] = useState<Parked[]>([]);
  const lookForParked = useCallback(() => setParked(visit === null ? parkedLogs(localStorage, person) : []), [person, visit]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === draftKey(owner)) catchUp();
      if (isParkedKey(event.key, person)) lookForParked();
    };
    const onVisible = () => { if (document.visibilityState === 'visible') { catchUp(); lookForParked(); } };
    lookForParked();
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [person, owner, catchUp, lookForParked]);

  return {
    form,
    change,
    renew,
    kept,
    replaced,
    clearReplaced: () => setReplaced(null),
    catchUp,
    parked,
    hidden,
    openParked: (slot) => {
      const save = openParked(localStorage, person, slot);
      if (save?.kept) show(save.draft.version, save.draft.form, true);
      lookForParked();
    },
  };
}
