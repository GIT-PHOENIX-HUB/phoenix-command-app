/**
 * More routes the gateway does NOT have yet: requests with the office's
 * answer, voice notes, the lead's signature, the office inbox and the owner's
 * brief. Like the routes in proposed.ts, each screen that needs one says "not
 * connected" until the gateway answers it with `_readiness: "live"`.
 *
 * The one route here that exists is `POST /v1/dailylog/{log_id}/approve`. The
 * gateway answers it without changing anything, and the app says a log is
 * signed only when the answer is live and says `approved: true`.
 *
 * The gateway decides who may read or write each of these from the verified
 * sign-in. The app hiding a screen protects nothing.
 */
import type { ReadResult, WriteReceipt } from './contracts.ts';
import type { Answer, Decision, Progress, RequestKind, RequestRecord, Urgency } from '../field/requests.ts';
import { CATEGORIES, URGENCIES } from '../field/requests.ts';

export const REQUEST_ROUTES = {
  me: '/v1/me',
  requests: '/v1/requests',
  myRequests: '/v1/requests/mine',
  requestPhotos: (requestId: string) => `/v1/requests/${encodeURIComponent(requestId)}/photos`,
  requestVoice: (requestId: string) => `/v1/requests/${encodeURIComponent(requestId)}/voice`,
  requestAnswer: (requestId: string) => `/v1/requests/${encodeURIComponent(requestId)}/answer`,
  logVoice: (logId: string) => `/v1/dailylog/${encodeURIComponent(logId)}/voice`,
  logSign: (logId: string) => `/v1/dailylog/${encodeURIComponent(logId)}/approve`,
  inbox: '/v1/office/inbox',
  logsToSign: '/v1/office/logs',
  brief: '/v1/office/brief',
} as const;

type Row = Record<string, unknown>;
const isLive = (body: Row): boolean => body._readiness === 'live' && body._scaffold !== true && body._mock !== true;
const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.filter((row): row is Row => Boolean(row) && typeof row === 'object') : []);
const moment = (value: unknown): string => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : '');
const one = <T extends string>(value: unknown, allowed: readonly T[]): T | null => (allowed.includes(value as T) ? (value as T) : null);

const KINDS: readonly RequestKind[] = ['material', 'help', 'office'];
const PROGRESS: readonly Progress[] = ['seen', 'working', 'done'];
const DECISIONS: readonly Decision[] = ['yes', 'no', 'call'];

export type Role = 'tech' | 'lead' | 'office' | 'owner';

/** `GET /v1/me` answers `{ id, name, role }` for the verified sign-in. The gateway decides the role. */
export function readMe(payload: unknown): ReadResult<{ name: string; role: Role }> {
  const body = (payload ?? {}) as Row;
  const role = one<Role>(body.role, ['tech', 'lead', 'office', 'owner']);
  const items = role ? [{ name: text(body.name), role }] : [];
  return { known: isLive(body) && role !== null, items, total: items.length, gaps: [] };
}

export interface RequestBody {
  /** The same on every try, so the office keeps one. */
  client_id: string;
  kind: RequestKind;
  category: string;
  urgency: Urgency;
  job_id?: string;
  qty?: number;
  text: string;
  /** The language of `text` and of any voice note. */
  lang: string;
  needs_decision: boolean;
  created_at: string;
  /** How many files follow, so the office knows when it has them all. */
  photos: number;
  voice_notes: number;
}

/** `POST /v1/requests`, answered `{ stored: true, request_id }`. */
export function buildRequest({ id, writtenAt, lang, form }: RequestRecord): RequestBody {
  if (!CATEGORIES[form.kind].includes(form.category)) throw new Error('A request needs what it is about');
  return {
    client_id: id,
    kind: form.kind,
    category: form.category,
    urgency: form.urgency,
    ...(form.job?.id ? { job_id: form.job.id } : {}),
    ...(form.kind === 'material' ? { qty: form.qty } : {}),
    text: form.text,
    lang,
    needs_decision: form.needsDecision,
    created_at: writtenAt,
    photos: form.photos.length,
    voice_notes: form.voice.length,
  };
}

const receipt = (name: string) => (payload: unknown): WriteReceipt => {
  const body = (payload ?? {}) as Row;
  const officeId = text(body[name]);
  return { stored: isLive(body) && body.stored === true && officeId !== '', officeId, keptAt: null, receivedAt: null, officeLook: false, flags: [] };
};
export const readRequestReceipt = receipt('request_id');
export const readVoiceReceipt = receipt('voice_id');
export const readFileReceipt = receipt('photo_id');

function answerOf(row: Row): Answer | null {
  const progress = one(row.status, PROGRESS);
  const at = moment(row.updated_at);
  if (!progress || !at) return null;
  return { progress, reply: text(row.reply), by: text(row.replied_by), decision: one(row.decision, DECISIONS), at };
}

/** `GET /v1/requests/mine` answers `{ items: [{ client_id, status, reply, replied_by, decision, updated_at }] }`. */
export function readMyAnswers(payload: unknown): { known: boolean; answers: Map<string, Answer> } {
  const body = (payload ?? {}) as Row;
  const answers = new Map<string, Answer>();
  for (const row of rows(body.items)) {
    const answer = answerOf(row);
    const id = text(row.client_id);
    if (answer && id) answers.set(id, answer);
  }
  return { known: isLive(body), answers };
}

/** A request as the office sees it. */
export interface InboxItem {
  id: string;
  kind: RequestKind;
  category: string;
  urgency: Urgency;
  job: string;
  qty: number | null;
  text: string;
  lang: string;
  needsDecision: boolean;
  at: string;
  by: string;
  photos: number;
  voiceNotes: number;
  answer: Answer | null;
}

function inboxItem(row: Row): InboxItem | null {
  const id = text(row.request_id);
  const kind = one(row.kind, KINDS);
  const at = moment(row.created_at);
  if (!id || !kind || !at) return null;
  const category = text(row.category);
  return {
    id,
    kind,
    category: CATEGORIES[kind].includes(category) ? category : 'other',
    urgency: one(row.urgency, URGENCIES) ?? 'today',
    job: text(row.job_title) || text(row.job_id),
    qty: count(row.qty),
    text: text(row.text),
    lang: text(row.lang),
    needsDecision: row.needs_decision === true,
    at,
    by: text(row.by_name),
    photos: count(row.photos) ?? 0,
    voiceNotes: count(row.voice_notes) ?? 0,
    answer: answerOf(row),
  };
}

/** `GET /v1/office/inbox` answers `{ items: [...] }`. */
export function readInbox(payload: unknown): ReadResult<InboxItem> {
  const body = (payload ?? {}) as Row;
  const items = rows(body.items).map(inboxItem).filter((item): item is InboxItem => item !== null);
  return { known: isLive(body), items, total: items.length, gaps: [] };
}

export interface AnswerBody {
  client_id: string;
  status?: Progress;
  reply?: string;
  decision?: Decision;
}

/** `POST /v1/requests/{request_id}/answer`. Who answered is the sign-in, never a name in the body. */
export function buildAnswer(id: string, { progress, reply = '', decision }: { progress?: Progress; reply?: string; decision?: Decision }): AnswerBody {
  const words = reply.trim();
  if (!progress && !words && !decision) throw new Error('An answer needs a step, words or a decision');
  return { client_id: id, ...(progress ? { status: progress } : {}), ...(words ? { reply: words } : {}), ...(decision ? { decision } : {}) };
}

/** True only when the office says it stored the answer. */
export function readAnswerReceipt(payload: unknown): boolean {
  const body = (payload ?? {}) as Row;
  return isLive(body) && body.stored === true;
}

/** A daily log waiting for its lead. */
export interface LogToSign {
  id: string;
  worker: string;
  job: string;
  day: string;
  hours: number | null;
  work: string;
  /** Who signed it, when somebody has. */
  signedBy: string;
}

/** `GET /v1/office/logs?day=` answers `{ logs: [...] }`: the logs this sign-in may sign. */
export function readLogsToSign(payload: unknown): ReadResult<LogToSign> {
  const body = (payload ?? {}) as Row;
  const items = rows(body.logs).map((row) => ({
    id: text(row.log_id),
    worker: text(row.worker_name),
    job: text(row.job_title) || text(row.job_id),
    day: text(row.log_date),
    hours: count(row.hours),
    work: text(row.work_performed),
    signedBy: text(row.signed_by),
  })).filter((log) => log.id);
  return { known: isLive(body), items, total: items.length, gaps: [] };
}

/** The lead's signature is their own sign-in on this request. True only when the office says the log is approved. */
export function readSignReceipt(payload: unknown): boolean {
  const body = (payload ?? {}) as Row;
  return isLive(body) && body.approved === true;
}

export interface CrewFact {
  name: string;
  status: 'in' | 'out' | 'none';
  since: string;
  minutesToday: number;
  job: string;
  logIn: boolean;
}

/** Counted facts for the brief. The app turns them into sentences; it adds nothing of its own. */
export interface BriefFacts {
  asOf: string;
  crew: CrewFact[];
  photos: number;
  voiceNotes: number;
  finished: { task: string; qty: number }[];
  requests: InboxItem[];
}

/** `GET /v1/office/brief?day=` answers `{ as_of, crew, photos, voice_notes, finished, requests }`. */
export function readBrief(payload: unknown): ReadResult<BriefFacts> {
  const body = (payload ?? {}) as Row;
  const asOf = moment(body.as_of);
  const items = asOf ? [{
    asOf,
    crew: rows(body.crew).map((row) => ({
      name: text(row.name),
      status: one(row.status, ['in', 'out', 'none'] as const) ?? 'none',
      since: moment(row.since),
      minutesToday: count(row.minutes_today) ?? 0,
      job: text(row.job_title) || text(row.job_id),
      logIn: row.log_in === true,
    })).filter((person) => person.name),
    photos: count(body.photos) ?? 0,
    voiceNotes: count(body.voice_notes) ?? 0,
    finished: rows(body.finished).flatMap((row) => {
      const task = text(row.task);
      return task ? [{ task, qty: count(row.qty) ?? 0 }] : [];
    }),
    requests: rows(body.requests).map(inboxItem).filter((item): item is InboxItem => item !== null),
  }] : [];
  return { known: isLive(body), items, total: items.length, gaps: [] };
}
