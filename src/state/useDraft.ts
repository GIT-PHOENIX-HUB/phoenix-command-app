import { useCallback, useEffect, useRef, useState } from 'react';
import { draftKey, readDraft, saveDraft } from '../field/draft.ts';
import { isStarted } from '../field/log.ts';
import type { LogForm } from '../field/types.ts';

export interface DraftState {
  form: LogForm;
  change: (edit: (form: LogForm) => LogForm) => void;
  /** False when this device could not keep the last change. */
  kept: boolean;
  /** What was on this screen when a newer draft from another window took its place. */
  replaced: LogForm | null;
  clearReplaced: () => void;
  /** Takes over a newer draft from another window. True when there was one. */
  catchUp: () => boolean;
}

/** The log being written, kept on every change so a closed tab loses nothing. */
export function useDraft(person: string, empty: () => LogForm): DraftState {
  const [form, setForm] = useState(() => readDraft(localStorage, person, empty()).form);
  const [kept, setKept] = useState(true);
  const [replaced, setReplaced] = useState<LogForm | null>(null);
  // The newest state, for changes that arrive before the screen is drawn again.
  const latest = useRef<{ version: number; form: LogForm; kept: boolean } | null>(null);
  latest.current ??= { version: readDraft(localStorage, person, form).version, form, kept: true };

  const show = useCallback((version: number, next: LogForm, isKept: boolean) => {
    latest.current = { version, form: next, kept: isKept };
    setForm(next);
    setKept(isKept);
  }, []);

  const change = useCallback((edit: (form: LogForm) => LogForm) => {
    const { version, form: current } = latest.current!;
    const next = edit(current);
    try {
      const result = saveDraft(localStorage, person, next, version);
      if (result.kept) {
        show(result.draft.version, next, true);
      } else {
        show(result.newer.version, result.newer.form, true);
        if (isStarted(next)) setReplaced(next);
      }
    } catch {
      show(version, next, false);
    }
  }, [person, show]);

  const catchUp = useCallback(() => {
    const { version, form: current, kept: wasKept } = latest.current!;
    const newest = readDraft(localStorage, person, current);
    if (newest.version <= version) return false;
    show(newest.version, newest.form, true);
    if (!wasKept && isStarted(current)) setReplaced(current);
    return true;
  }, [person, show]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => { if (event.key === draftKey(person)) catchUp(); };
    const onVisible = () => { if (document.visibilityState === 'visible') catchUp(); };
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [person, catchUp]);

  return { form, change, kept, replaced, clearReplaced: () => setReplaced(null), catchUp };
}
