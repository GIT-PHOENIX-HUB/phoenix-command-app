import {
  buildChat,
  buildDailyLog,
  buildJobSwitch,
  buildTimePunch,
  readCrew,
  readJobs,
  readLogReceipt,
  readPhotoReceipt,
  readClockStatus,
  readKeepsMark,
  readPunchAtOffice,
  readPunchesAtOffice,
  readPunchReceipt,
  readTree,
} from './contracts.ts';
import type { ChatTurn, ClockStatus, CrewMember, FileEntry, FileRoot, Job, OfficeRecord, PunchAtOffice, ReadResult, WriteReceipt } from './contracts.ts';
import {
  REQUEST_ROUTES,
  buildAnswer,
  buildRequest,
  readAnswerReceipt,
  readBrief,
  readFileReceipt,
  readInbox,
  readLogsToSign,
  readMe,
  readMyAnswers,
  readRequestReceipt,
  readSignReceipt,
  readVoiceReceipt,
} from './proposed-requests.ts';
import type { BriefFacts, InboxItem, LogToSign, Role } from './proposed-requests.ts';
import type { Answer, Decision, Progress, RequestRecord } from '../field/requests.ts';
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
import { dayKey } from '../field/worktime.ts';
import type { LogRecord, Punch, VoiceRef } from '../field/types.ts';

const REQUEST_TIMEOUT_MS = 20_000;
/** The office may have corrected a punch's time, so its record is looked for some days to either side. */
const READ_BACK_DAYS = 7;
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

  /** Whether the office has this worker clocked in. Only the gateway's field-records work answers it. */
  clockStatus(token: string): Promise<ClockStatus>;
  /** Whether the office keeps the mark of a punch added without a sign-in. Null when its answer cannot tell. See `readKeepsMark`. */
  keepsSignInMark(token: string): Promise<boolean | null>;
  /** The punch as the office holds it, found by the id it was sent with. Null when the office's answer does not hold it. */
  punchAtOffice(punch: Punch, token: string): Promise<OfficeRecord | null>;
  /** The worker's punches of the last two weeks as the office holds them, from every phone. Null when its answer is not live. */
  /** The worker's own punches as the office holds them: from the day `from` on, or the office's own two weeks. */
  punchesAtOffice(token: string, from?: string): Promise<PunchAtOffice[] | null>;

  // The rest ask for routes the gateway does not have yet. See proposed.ts and proposed-requests.ts.
  me(token: string): Promise<ReadResult<{ name: string; role: Role }>>;
  sendRequest(request: RequestRecord, token: string): Promise<WriteReceipt>;
  myAnswers(token: string): Promise<{ known: boolean; answers: Map<string, Answer> }>;
  sendRequestPhoto(requestId: string, photo: { id: string; name: string; blob: Blob }, token: string): Promise<WriteReceipt>;
  sendVoice(to: 'log' | 'request', officeId: string, note: VoiceRef & { blob: Blob }, token: string): Promise<WriteReceipt>;
  inbox(token: string): Promise<ReadResult<InboxItem>>;
  /** True only when the office says it stored the answer. */
  answer(requestId: string, answer: { id: string; progress?: Progress; reply?: string; decision?: Decision }, token: string): Promise<boolean>;
  logsToSign(day: string, token: string): Promise<ReadResult<LogToSign>>;
  /** True only when the office says the log is approved. */
  signLog(logId: string, token: string): Promise<boolean>;
  brief(day: string, token: string): Promise<ReadResult<BriefFacts>>;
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
    { method = 'GET', body, picture, token, timeoutMs = REQUEST_TIMEOUT_MS, outlive = false }: {
      method?: 'GET' | 'POST';
      body?: unknown;
      picture?: { blob: Blob; type: string };
      token?: string;
      timeoutMs?: number;
      /** The request goes on when the app is closed while it is in the air. Only for a small body. */
      outlive?: boolean;
    } = {},
  ): Promise<any> {
    if (!online()) throw new GatewayProblem({ kind: 'offline', neverLeft: true });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response: Response;
      try {
        response = await send(`${base}${path}`, {
          method,
          cache: 'no-store',
          ...(outlive ? { keepalive: true } : {}),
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
        ? await request('/v1/timeclock/switch', { method: 'POST', body: buildJobSwitch(punch), token, outlive: true })
        : await request('/v1/timeclock', { method: 'POST', body: buildTimePunch(punch), token, outlive: true });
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
    async clockStatus(token) {
      return readClockStatus(await request('/v1/timeclock/status', { token }));
    },
    async keepsSignInMark(token) {
      return readKeepsMark(await request('/v1/timeclock/punches', { token }));
    },
    async punchAtOffice(punch, token) {
      const day = (offset: number) => dayKey(new Date(Date.parse(punch.at) + offset * 86_400_000));
      return readPunchAtOffice(await request(`/v1/timeclock/punches${query({ from: day(-READ_BACK_DAYS), to: day(READ_BACK_DAYS) })}`, { token }), punch.id);
    },
    async punchesAtOffice(token, from) {
      return readPunchesAtOffice(await request(`/v1/timeclock/punches${from ? query({ from }) : ''}`, { token }), from);
    },
    async me(token) {
      return readMe(await request(REQUEST_ROUTES.me, { token }));
    },
    async sendRequest(record, token) {
      return readRequestReceipt(await request(REQUEST_ROUTES.requests, { method: 'POST', body: buildRequest(record), token }));
    },
    async myAnswers(token) {
      return readMyAnswers(await request(REQUEST_ROUTES.myRequests, { token }));
    },
    async sendRequestPhoto(requestId, { id, name, blob }, token) {
      return readFileReceipt(await request(`${REQUEST_ROUTES.requestPhotos(requestId)}${query({ client_id: id })}`, {
        method: 'POST', picture: { blob, type: photoType(name, blob.type) }, token, timeoutMs: PHOTO_TIMEOUT_MS,
      }));
    },
    async sendVoice(to, officeId, { id, seconds, lang, blob }, token) {
      const route = to === 'log' ? REQUEST_ROUTES.logVoice(officeId) : REQUEST_ROUTES.requestVoice(officeId);
      return readVoiceReceipt(await request(`${route}${query({ client_id: id, seconds: String(seconds), lang })}`, {
        method: 'POST', picture: { blob, type: blob.type || 'audio/webm' }, token, timeoutMs: PHOTO_TIMEOUT_MS,
      }));
    },
    async inbox(token) {
      return readInbox(await request(REQUEST_ROUTES.inbox, { token }));
    },
    async answer(requestId, { id, ...said }, token) {
      return readAnswerReceipt(await request(REQUEST_ROUTES.requestAnswer(requestId), { method: 'POST', body: buildAnswer(id, said), token }));
    },
    async logsToSign(day, token) {
      return readLogsToSign(await request(`${REQUEST_ROUTES.logsToSign}${query({ day })}`, { token }));
    },
    async signLog(logId, token) {
      return readSignReceipt(await request(REQUEST_ROUTES.logSign(logId), { method: 'POST', body: {}, token }));
    },
    async brief(day, token) {
      return readBrief(await request(`${REQUEST_ROUTES.brief}${query({ day })}`, { token }));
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
