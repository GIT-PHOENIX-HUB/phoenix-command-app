/** The daily log form: its empty state, its draft and what it still needs. */
import { dayKey } from './timeclock.ts';
import type { KeyValue } from './store.ts';
import type { JobRef, LogForm, LogRecord } from './types.ts';

export function emptyLog({ name, job, now }: { name: string; job: JobRef | null; now: Date }): LogForm {
  return {
    date: dayKey(now),
    job,
    phase: 'rough',
    crew: name,
    hours: '',
    work: '',
    items: [],
    unfinished: '',
    materials: '',
    needed: '',
    photos: [],
    techName: name,
    techSigned: false,
    leadName: '',
    leadSigned: false,
  };
}

/** True once the worker has put something in that is worth coming back to. */
export function isStarted(form: LogForm): boolean {
  return Boolean(
    form.hours.trim() || form.work.trim() || form.unfinished.trim() || form.materials.trim()
    || form.needed.trim() || form.photos.length || form.leadName.trim()
    || form.techSigned || form.leadSigned || form.items.some((item) => item.task.trim()),
  );
}

export type LogNeed = 'date' | 'job' | 'hours' | 'crew' | 'work' | 'signs';

export function stillNeeded(form: LogForm): LogNeed[] {
  const hours = Number(form.hours);
  const needs: [LogNeed, boolean][] = [
    ['date', !/^\d{4}-\d{2}-\d{2}$/.test(form.date)],
    ['job', !form.job?.id.trim()],
    ['crew', !form.crew.trim()],
    ['hours', !form.hours.trim() || !Number.isFinite(hours) || hours < 0.25 || hours > 24],
    ['work', !form.work.trim() && !form.items.some((item) => item.task.trim())],
    ['signs', !form.techSigned || !form.leadSigned || !form.techName.trim() || !form.leadName.trim()],
  ];
  return needs.filter(([, missing]) => missing).map(([need]) => need);
}

const draftKey = (person: string) => `phoenix-log-draft:${person}`;

export function readDraft(storage: KeyValue, person: string, empty: LogForm): LogForm {
  try {
    const saved = JSON.parse(storage.getItem(draftKey(person)) ?? 'null');
    if (saved && typeof saved === 'object') {
      return {
        ...empty,
        ...saved,
        items: Array.isArray(saved.items) ? saved.items : [],
        photos: Array.isArray(saved.photos) ? saved.photos : [],
      };
    }
  } catch {
    // An unreadable draft starts a new one.
  }
  return empty;
}

export function keepDraft(storage: KeyValue, person: string, form: LogForm): void {
  storage.setItem(draftKey(person), JSON.stringify(form));
}

export function logRecordFrom(form: LogForm, id: string, now: Date): LogRecord {
  return {
    id,
    writtenAt: now.toISOString(),
    form,
    state: 'waiting',
    tries: 0,
    lastTryAt: null,
    sentAt: null,
    officeId: '',
    officeTime: null,
    problem: null,
  };
}

/** Jobs used on this device, newest first. */
export function recentJobs(used: (JobRef | null)[], limit = 6): JobRef[] {
  const seen = new Map<string, JobRef>();
  for (let index = used.length - 1; index >= 0 && seen.size < limit; index -= 1) {
    const job = used[index];
    if (job && !seen.has(job.id)) seen.set(job.id, job);
  }
  return [...seen.values()];
}
