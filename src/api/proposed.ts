/**
 * Routes the gateway does NOT have yet, as far as this repository knows
 * (2026-12-25). They are written down here so the screens that need them have
 * one clear shape to ask for, and the gateway has one clear shape to answer.
 *
 * Until the gateway answers one of these with `_readiness: "live"`, the screen
 * that asks says "not connected" and shows nothing. A 404, a scaffold or a
 * mock answer never reaches a screen as if it were real.
 *
 * The only thing that answers these today is the stand-in under
 * tests/browser/, which no production build can contain.
 */
import type { ReadResult } from './contracts.ts';
import type { Idea } from '../me/ideas.ts';
import type { Lesson, LessonKind } from '../learn/types.ts';

export const PROPOSED_ROUTES = {
  lessonToday: '/v1/learn/today',
  lessons: '/v1/learn/lessons',
  weather: '/v1/weather/today',
  review: '/v1/me/review',
  billing: '/v1/office/billing',
  performance: '/v1/office/performance',
  ideas: '/v1/improvements',
} as const;

type Row = Record<string, unknown>;

const isLive = (body: Row): boolean => body._readiness === 'live' && body._scaffold !== true && body._mock !== true;
const gapsOf = (body: Row): string[] => (Array.isArray(body._gaps) ? body._gaps.map(String) : []);
const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.filter((row): row is Row => Boolean(row) && typeof row === 'object') : []);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (value: unknown): string => (typeof value === 'string' && DAY.test(value) ? value : '');

/** A web address is passed on only when it is a plain https one. Anything else could run code or leave the phone open. */
export function safeLink(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

const KINDS: readonly LessonKind[] = ['code', 'safety', 'construction'];

function lessonOf(row: Row): Lesson | null {
  const id = text(row.id);
  const title = text(row.title);
  const body = text(row.body);
  if (!id || !title || !body) return null;
  const choices = Array.isArray(row.choices) ? row.choices.map(text).filter(Boolean) : [];
  const answer = count(row.answer);
  const asked = text(row.question) !== '' && choices.length >= 2 && answer !== null && Number.isInteger(answer) && answer >= 0 && answer < choices.length;
  return {
    id,
    day: day(row.day),
    kind: KINDS.includes(row.kind as LessonKind) ? (row.kind as LessonKind) : 'code',
    title,
    body,
    source: text(row.source),
    link: safeLink(row.link),
    // A question that cannot be marked is not asked.
    question: asked ? text(row.question) : '',
    choices: asked ? choices : [],
    answer: asked ? answer : null,
    explanation: asked ? text(row.explanation) : '',
    fieldNote: text(row.field_note),
  };
}

/** `GET /v1/learn/today?day=` answers `{ lesson: {...} | null }`. */
export function readLesson(payload: unknown): ReadResult<Lesson> {
  const body = (payload ?? {}) as Row;
  const lesson = body.lesson && typeof body.lesson === 'object' ? lessonOf(body.lesson as Row) : null;
  const items = lesson ? [lesson] : [];
  return { known: isLive(body), items, total: items.length, gaps: gapsOf(body) };
}

/** `GET /v1/learn/lessons` answers `{ items: [...] }`, newest first. */
export function readLessons(payload: unknown): ReadResult<Lesson> {
  const body = (payload ?? {}) as Row;
  const items = rows(body.items).map(lessonOf).filter((lesson): lesson is Lesson => lesson !== null);
  const total = count((body._meta as Row | undefined)?.totalCount);
  return { known: isLive(body), items, total: total === null ? items.length : Math.max(total, items.length), gaps: gapsOf(body) };
}

export interface Weather {
  /** Where the forecast is for, in the office's words. */
  place: string;
  summary: string;
  /** Degrees Fahrenheit. Null when the office did not say. */
  high: number | null;
  low: number | null;
  atStart: number | null;
  alerts: string[];
  /** When the office read the forecast. */
  readAt: string;
}

/** `GET /v1/weather/today?day=` answers `{ weather: {...} | null }`. */
export function readWeather(payload: unknown): ReadResult<Weather> {
  const body = (payload ?? {}) as Row;
  const row = body.weather && typeof body.weather === 'object' ? (body.weather as Row) : null;
  const summary = row ? text(row.summary) : '';
  const items = row && summary ? [{
    place: text(row.place),
    summary,
    high: count(row.high_f),
    low: count(row.low_f),
    atStart: count(row.at_start_f),
    alerts: Array.isArray(row.alerts) ? row.alerts.map(text).filter(Boolean) : [],
    readAt: typeof row.read_at === 'string' && !Number.isNaN(Date.parse(row.read_at)) ? row.read_at : '',
  }] : [];
  return { known: isLive(body), items, total: items.length, gaps: gapsOf(body) };
}

/** What the office holds toward one worker's own review. Only that worker's sign-in can ask for it. */
export interface Review {
  kind: 'apprentice' | 'licensed';
  /** The day of the next review, as YYYY-MM-DD. Empty when none is set. */
  next: string;
  since: string;
  daysWorked: number | null;
  logs: number | null;
  goalsSet: number | null;
  goalsMet: number | null;
  /** What the office has written down for the review, in its own words. */
  notes: { tone: 'good' | 'improve'; text: string }[];
}

/** `GET /v1/me/review` answers `{ review: {...} | null }`. */
export function readReview(payload: unknown): ReadResult<Review> {
  const body = (payload ?? {}) as Row;
  const row = body.review && typeof body.review === 'object' ? (body.review as Row) : null;
  const items = row ? [{
    kind: row.kind === 'apprentice' ? 'apprentice' as const : 'licensed' as const,
    next: day(row.next_review),
    since: day(row.since),
    daysWorked: count(row.days_worked),
    logs: count(row.logs),
    goalsSet: count(row.goals_set),
    goalsMet: count(row.goals_met),
    notes: rows(row.notes)
      .map((note) => ({ tone: note.tone === 'improve' ? 'improve' as const : 'good' as const, text: text(note.text) }))
      .filter((note) => note.text),
  }] : [];
  return { known: isLive(body), items, total: items.length, gaps: gapsOf(body) };
}

/** One kind of work on one job: what was billed and what the crew's logs add up to. */
export interface BillingLine {
  task: string;
  billed: number | null;
  logged: number | null;
  /** Who logged how many, as the office's stored logs say. */
  by: { name: string; qty: number }[];
}

export interface BillingJob {
  id: string;
  title: string;
  lines: BillingLine[];
}

/** `GET /v1/office/billing?from=&to=` answers `{ jobs: [...] }`. */
export function readBilling(payload: unknown): ReadResult<BillingJob> {
  const body = (payload ?? {}) as Row;
  const items = rows(body.jobs).map((job) => {
    const id = text(job.job_id) || text(job.id);
    return {
      id,
      title: text(job.title) || id,
      lines: rows(job.items).map((line) => ({
        task: text(line.task),
        billed: count(line.billed),
        logged: count(line.logged),
        by: rows(line.logged_by)
          // A row without its number is left out. It is never read as zero.
          .flatMap((who) => {
            const name = text(who.name);
            const qty = count(who.qty);
            return name && qty !== null ? [{ name, qty }] : [];
          }),
      })).filter((line) => line.task),
    };
  }).filter((job) => job.id);
  return { known: isLive(body), items, total: items.length, gaps: gapsOf(body) };
}

/** One worker's counts for the office's view. Counts only: no conversations, no journal, no ideas. */
export interface CrewCount {
  name: string;
  daysWorked: number | null;
  logs: number | null;
  hours: number | null;
  /** Punches a person still has to look at. */
  looks: number | null;
}

/** `GET /v1/office/performance?from=&to=` answers `{ people: [...] }`. */
export function readPerformance(payload: unknown): ReadResult<CrewCount> {
  const body = (payload ?? {}) as Row;
  const items = rows(body.people).map((person) => ({
    name: text(person.name),
    daysWorked: count(person.days_worked),
    logs: count(person.logs),
    hours: count(person.hours),
    looks: count(person.looks),
  })).filter((person) => person.name);
  return { known: isLive(body), items, total: items.length, gaps: gapsOf(body) };
}

export interface IdeaBody {
  /** The same on every try, so the office keeps one. */
  client_id: string;
  issue: string;
  solution: string;
}

/** An idea carries no name, no job and no time of day. It is sent without a sign-in so none can be added on the way. */
export function buildIdea(idea: Idea): IdeaBody {
  const issue = idea.issue.trim();
  const solution = idea.solution.trim();
  if (!issue || !solution) throw new Error('An idea needs the problem and a way to fix it');
  return { client_id: idea.id, issue, solution };
}

/** `POST /v1/improvements` answers `{ stored: true, idea_id }`. */
export function readIdeaReceipt(payload: unknown): { stored: boolean; officeId: string } {
  const body = (payload ?? {}) as Row;
  const officeId = text(body.idea_id);
  return { stored: isLive(body) && body.stored === true && officeId !== '', officeId };
}
