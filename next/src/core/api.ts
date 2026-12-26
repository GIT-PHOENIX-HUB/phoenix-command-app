// HTTP client for the Phoenix gateway.
//
// Reused from the existing app (src/api/phoenix-api.js), unchanged:
//   POST /v1/timeclock  { action, timestamp, location, note? }
//   POST /v1/dailylog   { ...paper-form fields, timestamp }
// Added to those two calls: an Idempotency-Key header and optional extra fields.
// Everything else here is a PROPOSED contract (see docs/API.md) served today
// only by the stand-in server in mock-server/.
//
// No key or secret is ever sent from the browser: only the person's own
// sign-in token, which the gateway must verify.

import type { OutboxEntry, SendResult, AttachmentMeta, ItemUpdatePayload, LogSignPayload } from './types';

export const MAX_DAILY_LOG_LENGTH = 10000; // same limits as the existing client
export const MAX_CLOCK_NOTE_LENGTH = 500;

export class ApiError extends Error {
  constructor(public kind: 'network' | 'auth' | 'server' | 'http', message: string, public status = 0) {
    super(message);
  }
}

export interface ApiDeps {
  base: string;
  getToken: () => Promise<string | null>;
  fetch?: typeof fetch;
  onAuthFailed?: () => void;
  /** Who is signed in right now. When given, an entry is only sent while its owner is. */
  currentOwner?: () => string | null;
  timeoutMs?: number;
}

export function normalizeBase(raw: string | undefined): string {
  return String(raw ?? '').trim().replace(/\/+$/, '');
}

function classify(status: number): 'auth' | 'server' | 'rejected' {
  if (status === 401) return 'auth';
  if (status === 408 || status === 425 || status === 429 || status >= 500) return 'server';
  return 'rejected';
}

export function createApi(deps: ApiDeps) {
  const f = deps.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const base = normalizeBase(deps.base);

  async function call(path: string, init: RequestInit, timeoutMs = deps.timeoutMs ?? 30_000): Promise<Response> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      return await f(`${base}${path}`, { ...init, signal: ctl.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  function requestFor(entry: OutboxEntry, blob: Blob | undefined): { path: string; body: BodyInit; headers: Record<string, string> } {
    const json = (path: string, body: unknown) => ({
      path,
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    });
    switch (entry.kind) {
      case 'clock':
        return json('/v1/timeclock', { ...(entry.payload as object), clientId: entry.id });
      case 'dailylog':
        return json('/v1/dailylog', { ...(entry.payload as object), timestamp: entry.createdAt, clientId: entry.id });
      case 'item':
        return json('/v1/items', { ...(entry.payload as object), createdAt: entry.createdAt });
      case 'itemUpdate': {
        const p = entry.payload as ItemUpdatePayload;
        return json(`/v1/items/${encodeURIComponent(p.itemId)}/status`, { ...p, at: entry.createdAt });
      }
      case 'logSign': {
        const p = entry.payload as LogSignPayload;
        return json(`/v1/dailylog/${encodeURIComponent(p.logId)}/sign`, { ...p, at: entry.createdAt });
      }
      case 'attachment': {
        const meta = entry.payload as AttachmentMeta;
        if (!blob) throw new ApiError('http', 'file missing on this phone');
        return {
          path: '/v1/attachments',
          body: blob,
          headers: {
            'Content-Type': meta.mime || 'application/octet-stream',
            'X-Phoenix-Meta': encodeURIComponent(JSON.stringify(meta)),
          },
        };
      }
    }
  }

  /** Send one outbox entry. Never throws: the outbox decides what to do with the result. */
  async function send(entry: OutboxEntry, blob: Blob | undefined): Promise<SendResult> {
    const token = await deps.getToken();
    if (!token) return { ok: false, reason: 'auth', message: 'sign-in needed' };
    // Getting the token can take a moment. If the person signed out or someone else signed in
    // meanwhile, this token is not this entry's owner's: do not send.
    if (deps.currentOwner && deps.currentOwner() !== entry.ownerId) {
      return { ok: false, reason: 'auth', message: 'signed-in person changed' };
    }
    let req;
    try {
      req = requestFor(entry, blob);
    } catch (err) {
      return { ok: false, reason: 'rejected', message: (err as Error).message };
    }
    let res: Response;
    try {
      res = await call(
        req.path,
        {
          method: 'POST',
          headers: { ...req.headers, Authorization: `Bearer ${token}`, 'Idempotency-Key': entry.id },
          body: req.body,
        },
        entry.kind === 'attachment' ? 120_000 : undefined,
      );
    } catch (err) {
      return { ok: false, reason: 'network', message: (err as Error).message };
    }
    if (res.ok) {
      let duplicate = res.headers.get('Idempotent-Replay') === 'true';
      try {
        const body = (await res.json()) as { duplicate?: boolean };
        duplicate = duplicate || body?.duplicate === true;
      } catch {
        /* an empty answer is still a yes */
      }
      return { ok: true, duplicate };
    }
    const reason = classify(res.status);
    if (reason === 'auth') deps.onAuthFailed?.();
    let message = `${res.status}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body?.error) message = `${res.status} ${body.error}`;
    } catch {
      /* no body */
    }
    return { ok: false, reason, message };
  }

  async function authed(path: string): Promise<Response> {
    const asked = deps.currentOwner?.();
    const token = await deps.getToken();
    if (!token) throw new ApiError('auth', 'sign-in needed', 401);
    // Same rule as for writes: if the signed-in person changed while waiting for the token,
    // this request belongs to a screen that is gone. Do not ask with someone else's sign-in.
    if (deps.currentOwner && deps.currentOwner() !== asked) throw new ApiError('http', 'signed-in person changed');
    let res: Response;
    try {
      res = await call(path, { headers: { Authorization: `Bearer ${token}` } });
    } catch (err) {
      throw new ApiError('network', (err as Error).message);
    }
    if (!res.ok) {
      const kind = classify(res.status);
      if (kind === 'auth') deps.onAuthFailed?.();
      throw new ApiError(kind === 'rejected' ? 'http' : kind, `${res.status}`, res.status);
    }
    return res;
  }

  async function get<T>(path: string): Promise<T> {
    return (await (await authed(path)).json()) as T;
  }

  async function getBlob(path: string): Promise<Blob> {
    return (await authed(path)).blob();
  }

  /** No sign-in needed. Used once at start to learn whether this server is the stand-in. */
  async function meta(): Promise<{ sample: boolean }> {
    try {
      const res = await call('/v1/meta', {}, 8000);
      if (!res.ok) return { sample: false };
      const body = (await res.json()) as { sample?: boolean };
      return { sample: body.sample === true };
    } catch {
      return { sample: false };
    }
  }

  return { send, get, getBlob, meta, base };
}

export type Api = ReturnType<typeof createApi>;
