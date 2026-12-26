/** Why a request did not work, in terms the screens can explain. */
export type ProblemKind =
  | 'offline'
  | 'timeout'
  | 'signin'
  | 'refused'
  | 'invalid'
  | 'conflict'
  | 'busy'
  | 'down'
  | 'missing'
  | 'unreadable';

/** A punch as the office has it. */
export interface OfficePunch {
  action: 'in' | 'out';
  at: string;
  job: string;
  /** The id the phone sent it with. Null when the office does not say. */
  id: string | null;
}

export interface Problem {
  kind: ProblemKind;
  status: number;
  code: string;
  /** The gateway's own words, in English, shown as a detail. */
  detail: string;
  retryAfter: number | null;
  requestId: string;
  /** The phone had no signal, so the request never left it and cannot have arrived. */
  neverLeft?: true;
  /** On a conflict, the punch the office has before this one. Null when it has none, left out when it did not say. */
  office?: OfficePunch | null;
}

export class GatewayProblem extends Error {
  problem: Problem;

  constructor(problem: Partial<Problem> & { kind: ProblemKind }) {
    super(problem.detail || problem.code || problem.kind);
    this.name = 'GatewayProblem';
    this.problem = {
      status: 0,
      code: '',
      detail: '',
      retryAfter: null,
      requestId: '',
      ...problem,
    };
  }
}

export function problemFrom(error: unknown): Problem {
  if (error instanceof GatewayProblem) return error.problem;
  return new GatewayProblem({ kind: 'down', detail: String((error as Error)?.message || error) }).problem;
}

function kindForStatus(status: number): ProblemKind {
  if (status === 401) return 'signin';
  if (status === 403) return 'refused';
  if (status === 404 || status === 405) return 'missing';
  if (status === 409) return 'conflict';
  if (status === 429) return 'busy';
  if (status === 408 || status === 504) return 'timeout';
  if (status >= 500) return 'down';
  return 'invalid';
}

function officePunch(error: Record<string, unknown>): OfficePunch | null | undefined {
  const last = (error.context as { last?: unknown } | undefined)?.last;
  if (last === null) return null;
  const { action, punched_at: at, job_id: job, client_id: id } = (last ?? {}) as Record<string, unknown>;
  if ((action !== 'in' && action !== 'out') || typeof at !== 'string' || Number.isNaN(Date.parse(at))) return undefined;
  return { action, at, job: typeof job === 'string' ? job : '', id: typeof id === 'string' ? id : null };
}

/** Reads the gateway's `{error: {code, message, request_id, retry_after, field}}` envelope. */
export function problemFromResponse(status: number, body: unknown, retryAfterHeader: string | null): Problem {
  const envelope = (body as { error?: Record<string, unknown> } | null)?.error;
  const error = envelope && typeof envelope === 'object' ? envelope : {};
  const kind = kindForStatus(status);
  const office = kind === 'conflict' ? officePunch(error) : undefined;
  const retry = Number(error.retry_after ?? retryAfterHeader);
  return new GatewayProblem({
    kind,
    status,
    code: typeof error.code === 'string' ? error.code : `HTTP_${status}`,
    detail: typeof error.message === 'string' ? error.message : '',
    retryAfter: Number.isFinite(retry) && retry > 0 ? retry : null,
    requestId: typeof error.request_id === 'string' ? error.request_id : '',
    ...(office === undefined ? {} : { office }),
  }).problem;
}
