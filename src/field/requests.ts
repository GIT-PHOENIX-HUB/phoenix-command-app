/** "I need…" and "Tell the office": kept on the phone first, sent once, and shown with the office's answer. */
import type { Problem } from '../api/errors.ts';
import type { JobRef, PhotoRef, PhotoSend, Sendable, VoiceRef } from './types.ts';

export type RequestKind = 'material' | 'help' | 'office';
export type Urgency = 'now' | 'today' | 'tomorrow';
export type Decision = 'yes' | 'no' | 'call';
/** How far the office has come with a request. It only moves forward. */
export type Progress = 'seen' | 'working' | 'done';

/** What is picked from a button is a code, so each reader sees it in their own language. */
export const CATEGORIES: Record<RequestKind, readonly string[]> = {
  material: ['wire', 'boxes', 'breakers', 'conduit', 'devices', 'fixtures', 'other'],
  help: ['hands', 'plans', 'safety', 'access', 'tool', 'other'],
  office: ['extra', 'change', 'schedule', 'damage', 'time', 'other'],
};
export const URGENCIES: readonly Urgency[] = ['now', 'today', 'tomorrow'];
export const MAX_QTY = 999;

export interface RequestForm {
  kind: RequestKind;
  category: string;
  urgency: Urgency;
  job: JobRef | null;
  qty: number;
  text: string;
  needsDecision: boolean;
  photos: PhotoRef[];
  voice: VoiceRef[];
}

/** The office's last word on a request, as it was read from the office. */
export interface Answer {
  progress: Progress;
  reply: string;
  by: string;
  decision: Decision | null;
  at: string;
}

export interface RequestRecord extends Sendable {
  writtenAt: string;
  /** The language the worker wrote or spoke in. */
  lang: string;
  form: RequestForm;
  photoSends?: Record<string, PhotoSend>;
  voiceSends?: Record<string, PhotoSend>;
  answer?: Answer;
}

export const emptyRequest = (kind: RequestKind, job: JobRef | null): RequestForm => ({
  kind, category: '', urgency: 'today', job, qty: 1, text: '', needsDecision: false, photos: [], voice: [],
});

export const requestStarted = (form: RequestForm): boolean => Boolean(
  form.category || form.text.trim() || form.photos.length || form.voice.length,
);

export type RequestNeed = 'category' | 'words';

/** "Other" says nothing by itself, so it needs words, a voice note or a photo. */
export function requestNeeds(form: RequestForm): RequestNeed[] {
  if (!CATEGORIES[form.kind].includes(form.category)) return ['category'];
  const said = form.text.trim() || form.voice.length || form.photos.length;
  return form.category === 'other' && !said ? ['words'] : [];
}

export function requestFrom(form: RequestForm, id: string, now: Date, lang: string): RequestRecord {
  return {
    id,
    writtenAt: now.toISOString(),
    lang,
    form: {
      ...form,
      text: form.text.trim(),
      qty: form.kind === 'material' ? Math.min(MAX_QTY, Math.max(1, Math.round(form.qty) || 1)) : 1,
      needsDecision: form.kind === 'office' && form.needsDecision,
    },
    state: 'waiting',
    tries: 0,
    lastTryAt: null,
    sentAt: null,
    officeId: '',
    officeTime: null,
    problem: null,
  };
}

const ORDER: Record<Progress, number> = { seen: 1, working: 2, done: 3 };

/**
 * Puts the office's answers on the requests they belong to. An answer is taken
 * only for a request the office stored, and never moves one backward: an older
 * answer read late changes nothing.
 */
export function withAnswers(requests: RequestRecord[], answers: Map<string, Answer>): RequestRecord[] {
  return requests.map((request) => {
    const answer = request.state === 'stored' ? answers.get(request.id) : undefined;
    if (!answer) return request;
    const had = request.answer;
    if (had && (ORDER[answer.progress] < ORDER[had.progress] || Date.parse(answer.at) < Date.parse(had.at))) return request;
    return { ...request, answer };
  });
}

/** Where a request stands, in the five steps the worker sees. */
export type Step = 'here' | 'not_stored' | 'refused' | 'sent' | Progress;

export function stepOf(request: RequestRecord): Step {
  if (request.state === 'refused') return 'refused';
  if (request.state === 'received') return 'not_stored';
  if (request.state !== 'stored') return 'here';
  return request.answer?.progress ?? 'sent';
}

/** Answers the worker has not opened yet. */
export const unreadAnswers = (requests: RequestRecord[], readUpTo: string): number => (
  requests.filter((request) => request.answer && request.answer.at > readUpTo).length
);

/**
 *  - `open`: the office answered on the requests route, or stored a request from this phone.
 *  - `none`: the office answered that it has no such route. A request written now stays on the phone.
 *  - `unknown`: no answer yet. Nothing is claimed either way.
 */
export type RequestRoute = 'open' | 'none' | 'unknown';

/**
 * Whether the office can take a request, so the worker is told before filling
 * in the form. `asked` is what the office just answered on the requests route:
 * a problem, `'answered'`, or null when it has not answered yet.
 */
export function requestRoute(requests: RequestRecord[], asked: Problem | 'answered' | null): RequestRoute {
  if (asked === 'answered') return 'open';
  if (asked?.kind === 'missing') return 'none';
  if (requests.some((request) => request.state === 'waiting' && request.problem?.kind === 'missing')) return 'none';
  return requests.some((request) => request.state === 'stored') ? 'open' : 'unknown';
}

/**
 * What the office just answered on the requests route, for `requestRoute`. An
 * answer that is not live says nothing about whether a request can go.
 */
export function routeAsked(reading: { status: string; data: { known: boolean } | null; problem: Problem | null }): Problem | 'answered' | null {
  if (reading.status === 'problem') return reading.problem;
  return reading.status === 'ready' && reading.data?.known ? 'answered' : null;
}
