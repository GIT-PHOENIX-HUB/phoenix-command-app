/**
 * Logs that were started away from the worker's own draft: without a sign-in,
 * or under an old username. They wait until the signed-in worker opens them.
 */
import { draftKey, readDraft, saveDraft } from './draft.ts';
import { emptyLog, isStarted } from './log.ts';
import type { DraftSave } from './draft.ts';
import { DeviceFullError } from './store.ts';
import type { KeyValue } from './store.ts';
import type { LogForm } from './types.ts';

export interface Parked {
  slot: string;
  form: LogForm;
}

interface Place {
  slot: string;
  /** The worker has it in their own draft now. */
  opened: boolean;
}

const placesKey = (person: string) => `phoenix-parked:${person}`;
/** Used where a worker's id goes, so every parked log has a draft of its own. */
export const parkedOwner = (person: string, slot: string) => `${person}#${slot}`;
export const isParkedKey = (key: string | null, person: string) => (
  key === placesKey(person) || Boolean(key?.startsWith(draftKey(parkedOwner(person, ''))))
);

function places(storage: KeyValue, person: string): Place[] {
  try {
    const saved = JSON.parse(storage.getItem(placesKey(person)) ?? '[]');
    return Array.isArray(saved) ? saved.filter((place) => typeof place?.slot === 'string') : [];
  } catch {
    return [];
  }
}

function keepPlaces(storage: KeyValue, person: string, list: Place[]): void {
  try {
    storage.setItem(placesKey(person), JSON.stringify(list));
  } catch {
    throw new DeviceFullError();
  }
}

export const hasPlace = (storage: KeyValue, person: string, slot: string) => places(storage, person).some((place) => place.slot === slot);

/** Says where a log is going to be written, before its first word. */
export function openPlace(storage: KeyValue, person: string, slot: string): void {
  if (!hasPlace(storage, person, slot)) keepPlaces(storage, person, [...places(storage, person), { slot, opened: false }]);
}

export function park(storage: KeyValue, person: string, slot: string, form: LogForm): void {
  const owner = parkedOwner(person, slot);
  saveDraft(storage, owner, form, readDraft(storage, owner, form).version);
  openPlace(storage, person, slot);
}

const blank = () => emptyLog({ name: '', job: null, now: new Date() });

export function parkedLogs(storage: KeyValue, person: string): Parked[] {
  return places(storage, person)
    .filter((place) => !place.opened)
    .map(({ slot }) => ({ slot, form: readDraft(storage, parkedOwner(person, slot), blank()).form }))
    .filter(({ form }) => isStarted(form));
}

/** Puts a parked log in the worker's own draft. Null when that draft already holds another log. */
export function openParked(storage: KeyValue, person: string, slot: string): DraftSave | null {
  const own = readDraft(storage, person, blank());
  const parked = parkedLogs(storage, person).find((each) => each.slot === slot);
  if (!parked || isStarted(own.form)) return null;
  const save = saveDraft(storage, person, parked.form, own.version);
  if (save.kept) keepPlaces(storage, person, places(storage, person).map((place) => (place.slot === slot ? { ...place, opened: true } : place)));
  return save;
}
