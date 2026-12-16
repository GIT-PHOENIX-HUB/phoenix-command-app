/** The log being written. Every save names the version it changed, so a window left open cannot undo a newer one. */
import { DeviceFullError, setAside } from './store.ts';
import type { KeyValue } from './store.ts';
import type { LogForm } from './types.ts';

export interface Draft {
  /** 0 until something is kept. */
  version: number;
  form: LogForm;
}

export type DraftSave = { kept: true; draft: Draft } | { kept: false; newer: Draft };

export const draftKey = (person: string) => `phoenix-log-draft:${person}`;

function readKept(storage: KeyValue, person: string, empty: LogForm): Draft | null {
  try {
    const saved = JSON.parse(storage.getItem(draftKey(person)) || '{"version":0,"form":{}}');
    if (!Number.isInteger(saved?.version) || !saved.form || typeof saved.form !== 'object') return null;
    const form: LogForm = { ...empty, ...saved.form };
    return {
      version: saved.version,
      form: {
        ...form,
        items: Array.isArray(form.items) ? form.items : [],
        photos: Array.isArray(form.photos) ? form.photos : [],
      },
    };
  } catch {
    return null;
  }
}

export function readDraft(storage: KeyValue, person: string, empty: LogForm): Draft {
  return readKept(storage, person, empty) ?? { version: 0, form: empty };
}

/** Keeps `form`, unless another window has kept something newer than version `basedOn`. */
export function saveDraft(storage: KeyValue, person: string, form: LogForm, basedOn: number): DraftSave {
  const key = draftKey(person);
  const kept = readKept(storage, person, form);
  if (kept && kept.version > basedOn) return { kept: false, newer: kept };
  if (!kept) setAside(storage, key);
  const draft = { version: basedOn + 1, form };
  try {
    storage.setItem(key, JSON.stringify(draft));
  } catch {
    throw new DeviceFullError();
  }
  return { kept: true, draft };
}
