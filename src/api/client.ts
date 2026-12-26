import {
  buildChat,
  buildDailyLog,
  buildJobSwitch,
  buildTimePunch,
  readCrew,
  readJobs,
  readLogReceipt,
  readPhotoReceipt,
  readPunchReceipt,
  readTree,
} from './contracts.ts';
import type { ChatTurn, CrewMember, FileEntry, FileRoot, Job, ReadResult, WriteReceipt } from './contracts.ts';
import { GatewayProblem, problemFromResponse } from './errors.ts';
import {
  PROPOSED_ROUTES,
  buildIdea,
  readBilling,
  readIdeaReceipt,
  readLesson,
  readLessons,
  readPerformance,
  readReview,
  readWeather,
} from './proposed.ts';
import type { BillingJob, CrewCount, Review, Weather } from './proposed.ts';
import type { Lesson } from '../learn/types.ts';
import type { Idea } from '../me/ideas.ts';
import { photoType } from '../field/photosending.ts';
import type { LogRecord, Punch } from '../field/types.ts';

const REQUEST_TIMEOUT_MS = 20_000;
/** The gateway gives the model 60 seconds before it answers with an error itself. */
const CHAT_TIMEOUT_MS = 75_000;
/** The lesson service sleeps between uses and can take half a minute to wake. */
const LESSON_TIMEOUT_MS = 45_000;
/** Up to 20 MB over a weak signal. */
const PHOTO_TIMEOUT_MS = 180_000;

export interface ClientOptions {
  base: string;
  fetch?: typeof fetch;
  isOnline?: () => boolean;
}

export interface GatewayClient {
  sendPunch(punch: Punch, token: string): Promise<WriteReceipt>;
  sendLog(log: LogRecord, token: string): Promise<WriteReceipt>;
  /** One photo of a log the office has stored under `logId`. */
  sendPhoto(logId: string, photo: { id: string; name: string; blob: Blob }, token: string): Promise<WriteReceipt>;
  chat(turns: ChatTurn[]): Promise<string>;
  jobs(day: string, token: string): Promise<ReadResult<Job>>;
  crew(token: string): Promise<ReadResult<CrewMember>>;
  files(root: FileRoot, path: string, token: string): Promise<FileEntry[]>;
  file(root: FileRoot, path: string, token: string): Promise<{ content: string | null; size: number | null }>;

  // The rest ask for routes the gateway does not have yet. See proposed.ts.
  lesson(day: string, token: string): Promise<ReadResult<Lesson>>;
  lessons(token: string): Promise<ReadResult<Lesson>>;
  weather(day: string, token: string): Promise<ReadResult<Weather>>;
  review(token: string): Promise<ReadResult<Review>>;
  billing(from: string, to: string, token: string): Promise<ReadResult<BillingJob>>;
  performance(from: string, to: string, token: string): Promise<ReadResult<CrewCount>>;
  /** Sent without a token, so the idea cannot be tied to the worker who wrote it. */
  sendIdea(idea: Idea): Promise<{ stored: boolean; officeId: string }>;
}

export function createGatewayClient({ base, fetch: fetchImpl, isOnline }: ClientOptions): GatewayClient {
  const send = fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const online = isOnline ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));

  async function request(
    path: string,
    { method = 'GET', body, picture, token, timeoutMs = REQUEST_TIMEOUT_MS }: {
      method?: 'GET' | 'POST';
      body?: unknown;
      picture?: { blob: Blob; type: string };
      token?: string;
      timeoutMs?: number;
    } = {},
  ): Promise<any> {
    if (!online()) throw new GatewayProblem({ kind: 'offline' });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response: Response;
      try {
        response = await send(`${base}${path}`, {
          method,
          cache: 'no-store',
          headers: {
            Accept: 'application/json',
            ...(body === undefined && !picture ? {} : { 'Content-Type': picture?.type ?? 'application/json' }),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          ...(body === undefined && !picture ? {} : { body: picture?.blob ?? JSON.stringify(body) }),
          signal: controller.signal,
        });
      } catch {
        throw new GatewayProblem({ kind: controller.signal.aborted ? 'timeout' : 'offline' });
      }
      let payload: unknown = null;
      let readable = true;
      try {
        payload = await response.json();
      } catch {
        readable = false;
      }
      if (!response.ok) {
        throw new GatewayProblem(problemFromResponse(response.status, payload, response.headers.get('Retry-After')));
      }
      if (!readable) {
        throw new GatewayProblem({
          kind: controller.signal.aborted ? 'timeout' : 'unreadable',
          status: response.status,
        });
      }
      return payload;
    } finally {
      clearTimeout(timer);
    }
  }

  const query = (values: Record<string, string>) => `?${new URLSearchParams(values)}`;

  return {
    async sendPunch(punch, token) {
      const answer = punch.action === 'switch'
        ? await request('/v1/timeclock/switch', { method: 'POST', body: buildJobSwitch(punch), token })
        : await request('/v1/timeclock', { method: 'POST', body: buildTimePunch(punch), token });
      return readPunchReceipt(answer);
    },
    async sendLog(log, token) {
      return readLogReceipt(await request('/v1/dailylog', { method: 'POST', body: buildDailyLog(log), token }));
    },
    async sendPhoto(logId, { id, name, blob }, token) {
      return readPhotoReceipt(await request(`/v1/dailylog/${encodeURIComponent(logId)}/photos${query({ client_id: id })}`, {
        method: 'POST', picture: { blob, type: photoType(name, blob.type) }, token, timeoutMs: PHOTO_TIMEOUT_MS,
      }));
    },
    async chat(turns) {
      const answer = await request('/v3/chat', { method: 'POST', body: buildChat(turns), timeoutMs: CHAT_TIMEOUT_MS });
      if (typeof answer?.text !== 'string' || !answer.text.trim()) {
        throw new GatewayProblem({ kind: 'unreadable', status: 200 });
      }
      return answer.text;
    },
    async jobs(day, token) {
      return readJobs(await request(`/v1/sf/jobs${query({ day })}`, { token }));
    },
    async crew(token) {
      return readCrew(await request('/v1/sf/crew/live', { token }));
    },
    async files(root, path, token) {
      return readTree(await request(`/v1/files/tree${query({ root, path })}`, { token }));
    },
    async file(root, path, token) {
      const answer = await request(`/v1/files/file${query({ root, path })}`, { token });
      return {
        content: typeof answer?.content === 'string' ? answer.content : null,
        size: typeof answer?.size === 'number' ? answer.size : null,
      };
    },
    async lesson(day, token) {
      return readLesson(await request(`${PROPOSED_ROUTES.lessonToday}${query({ day })}`, { token, timeoutMs: LESSON_TIMEOUT_MS }));
    },
    async lessons(token) {
      return readLessons(await request(PROPOSED_ROUTES.lessons, { token, timeoutMs: LESSON_TIMEOUT_MS }));
    },
    async weather(day, token) {
      return readWeather(await request(`${PROPOSED_ROUTES.weather}${query({ day })}`, { token }));
    },
    async review(token) {
      return readReview(await request(PROPOSED_ROUTES.review, { token }));
    },
    async billing(from, to, token) {
      return readBilling(await request(`${PROPOSED_ROUTES.billing}${query({ from, to })}`, { token }));
    },
    async performance(from, to, token) {
      return readPerformance(await request(`${PROPOSED_ROUTES.performance}${query({ from, to })}`, { token }));
    },
    async sendIdea(idea) {
      return readIdeaReceipt(await request(PROPOSED_ROUTES.ideas, { method: 'POST', body: buildIdea(idea) }));
    },
  };
}
