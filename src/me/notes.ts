/**
 * Notes a worker takes on a job: "unit 3 panel has a bad bus bar". The gateway
 * has no route for notes, so they stay on this device and the worker hands
 * them on by copying them or by putting them in the daily log.
 */
import type { KeyValue } from '../field/store.ts';
import type { JobRef } from '../field/types.ts';
import { readKept, writeKept } from './kept.ts';

export interface Note {
  id: string;
  at: string;
  job: JobRef | null;
  text: string;
  /** The worker wants whoever comes to this job next to know. */
  forNextCrew: boolean;
}

export const NOTES_KEY = 'phoenix-notes:';
export const MAX_NOTE_LENGTH = 1000;
const KEEP = 500;

export const readNotes = (storage: KeyValue, person: string): Note[] => (
  readKept<Note>(storage, NOTES_KEY + person, (row) => typeof row.id === 'string' && typeof row.text === 'string' && typeof row.at === 'string')
);

export const saveNotes = (storage: KeyValue, person: string, notes: Note[]): boolean => (
  writeKept(storage, NOTES_KEY + person, notes.slice(-KEEP))
);

/** The same list when there is nothing written. */
export function addNote(
  notes: Note[], { id, text, job, forNextCrew, now }: { id: string; text: string; job: JobRef | null; forNextCrew: boolean; now: Date },
): Note[] {
  const clean = text.trim().slice(0, MAX_NOTE_LENGTH);
  if (!clean) return notes;
  return [...notes, { id, at: now.toISOString(), job, text: clean, forNextCrew }];
}

export const dropNote = (notes: Note[], id: string): Note[] => notes.filter((note) => note.id !== id);

/** Newest first. */
export const newestFirst = (notes: Note[]): Note[] => [...notes].sort((a, b) => b.at.localeCompare(a.at));

/** The notes for a job that are meant for the next crew, oldest first, one to a line. */
export function handoffText(notes: Note[], job: JobRef | null): string {
  return notes
    .filter((note) => note.forNextCrew && (note.job?.id ?? '') === (job?.id ?? ''))
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((note) => note.text)
    .join('\n');
}
