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

export const DRAFT_KEY = 'phoenix-log-draft:';
export const draftKey = (person: string) => `${DRAFT_KEY}${person}`;

const isObject = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

/** Null when something is kept that this app cannot read. */
function readKept(storage: KeyValue, person: string, empty: LogForm): Draft | null {
  const raw = storage.getItem(draftKey(person));
  if (!raw) return { version: 0, form: empty };
  let saved: unknown;
  try {
    saved = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(saved)) return null;
  const versioned = Number.isInteger(saved.version) && isObject(saved.form);
  // The first drafts were the form itself, with no version beside it.
  if (!versioned && !(typeof saved.work === 'string' && typeof saved.date === 'string')) return null;
  const own = versioned ? saved.form as Record<string, unknown> : saved;
  const form = { ...empty, ...own } as LogForm;
  return {
    version: versioned ? saved.version as number : 0,
    form: {
      ...form,
      items: Array.isArray(form.items) ? form.items : [],
      photos: Array.isArray(form.photos) ? form.photos : [],
      // Before there were marks nobody can say who put these in, so they are taken for the worker's.
      byHand: isObject(own.byHand) ? own.byHand : { date: true, ...(own.job ? { job: true } : {}) },
    },
  };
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
