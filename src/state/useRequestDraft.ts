import { useCallback, useEffect, useState } from 'react';
import { CATEGORIES, emptyRequest } from '../field/requests.ts';
import type { RequestForm, RequestKind } from '../field/requests.ts';

const keyOf = (person: string) => `phoenix-request-draft:${person}`;

function read(person: string): RequestForm | null {
  try {
    const kept = JSON.parse(localStorage.getItem(keyOf(person)) ?? 'null');
    return kept && typeof kept === 'object' && kept.kind in CATEGORIES && Array.isArray(kept.voice) && Array.isArray(kept.photos) ? kept : null;
  } catch {
    return null;
  }
}

export interface RequestDraft {
  form: RequestForm;
  change: (edit: (form: RequestForm) => RequestForm) => void;
  /** Starts over, as "I need" or as "tell the office". */
  begin: (kind: RequestKind) => void;
  /** False when this phone could not keep the last change. */
  kept: boolean;
}

/** The request being written, kept on every change so closing the app or going back loses nothing. */
export function useRequestDraft(person: string): RequestDraft {
  const [form, setForm] = useState<RequestForm>(() => read(person) ?? emptyRequest('material', null));
  const [kept, setKept] = useState(true);

  const keep = useCallback((next: RequestForm) => {
    setForm(next);
    try {
      localStorage.setItem(keyOf(person), JSON.stringify(next));
      setKept(true);
    } catch {
      setKept(false);
    }
  }, [person]);

  useEffect(() => { setForm(read(person) ?? emptyRequest('material', null)); }, [person]);

  const change = useCallback((edit: (form: RequestForm) => RequestForm) => {
    keep(edit(read(person) ?? form));
  }, [person, form, keep]);

  return { form, change, begin: (kind) => keep(emptyRequest(kind, null)), kept };
}
