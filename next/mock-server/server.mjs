// Stand-in for the Phoenix gateway. SAMPLE DATA ONLY.
//
// What it is for:
//   - trying the app with no live service (npm run demo)
//   - the browser walk-through tests (lost signal, repeated sends, expired sign-in)
//
// What it is not: a backend. Everything lives in memory and is gone on restart.
// Every person, job and entry in here is invented. /v1/meta says { sample: true }
// and the app shows a SAMPLE DATA banner whenever it talks to this server.
//
// It implements the contract in ../docs/API.md, including the one rule the real
// gateway must also keep: one record per Idempotency-Key, however often it arrives.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(HERE, '../dist');
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '127.0.0.1';
const TOKEN_HOURS = 8;

// MOCK_NOW=2026-01-15T14:10:00 pins "now" (used for repeatable screenshots).
const offsetMs = process.env.MOCK_NOW ? new Date(process.env.MOCK_NOW).getTime() - Date.now() : 0;
const nowMs = () => Date.now() + offsetMs;
const iso = (ms = nowMs()) => new Date(ms).toISOString();
// Sample entries are placed "m minutes ago", squeezed to fit after midnight so the
// sample day still makes sense if you try the app very early in the morning.
const minsAgo = (m) => {
  const sinceMidnight = (nowMs() - startOfToday()) / 60000;
  return iso(nowMs() - m * 60000 * Math.min(1, (sinceMidnight - 1) / 420));
};

const PEOPLE = [
  { id: 'alex', displayName: 'Alex', role: 'tech', lang: 'en' },
  { id: 'rosa', displayName: 'Rosa', role: 'tech', lang: 'es' },
  { id: 'sam', displayName: 'Sam', role: 'lead', lang: 'en' },
  { id: 'lee', displayName: 'Lee', role: 'tech', lang: 'en' },
  { id: 'dana', displayName: 'Dana', role: 'office', lang: 'en' },
  { id: 'owner', displayName: 'Owner', role: 'owner', lang: 'en' },
];
const FIELD_ROLES = new Set(['tech', 'lead']);
const STAFF_ROLES = new Set(['lead', 'office', 'owner']);

const JOBS = [
  { id: 'job-a', name: 'Sample job A', address: '100 Example Street', phase: 'rough-in', start: '07:00', note: 'Second floor boxes, then home runs.', crew: ['alex', 'sam'] },
  { id: 'job-b', name: 'Sample job B', address: '200 Sample Avenue', phase: 'trim-out', start: '12:30', note: 'Devices and plates in units 1 to 3.', crew: ['alex', 'rosa'] },
  { id: 'job-c', name: 'Sample job C', address: '300 Demo Road', phase: 'rough-in', start: '07:00', note: 'Garage sub-panel feed.', crew: ['rosa', 'lee'] },
];

let db;
let faults;
let expireBefore;

function seed() {
  db = { punches: [], logs: [], attachments: new Map(), items: [], idem: new Map(), replays: 0 };
  faults = [];
  expireBefore = 0;
  const punch = (userId, action, mAgo, jobId) =>
    db.punches.push({ id: `seed-${userId}-${action}-${mAgo}`, userId, action, timestamp: minsAgo(mAgo), jobId, location: null, receivedAt: minsAgo(mAgo) });
  punch('sam', 'clock_in', 400, 'job-a');
  punch('rosa', 'clock_in', 390, 'job-c');
  punch('lee', 'clock_in', 395, 'job-c');
  punch('lee', 'clock_out', 20, 'job-c');
  const item = (o) =>
    db.items.push({
      attachmentIds: [], needsDecision: false, text: '', status: 'sent', updatedAt: o.createdAt,
      by: { id: o.userId, name: person(o.userId).displayName }, jobName: JOBS.find((j) => j.id === o.jobId)?.name, ...o,
    });
  item({ id: 'seed-item-1', userId: 'rosa', type: 'material', category: 'wire', urgency: 'now', jobId: 'job-c', qty: 2, lang: 'es', text: 'Dos rollos de 12/2, se acabó el cable.', createdAt: minsAgo(50) });
  item({ id: 'seed-item-2', userId: 'sam', type: 'handoff', category: 'extra', urgency: 'today', jobId: 'job-a', lang: 'en', text: 'Wants two more outlets in the pantry. OK to add?', needsDecision: true, createdAt: minsAgo(95), status: 'seen' });
  item({ id: 'seed-item-3', userId: 'lee', type: 'help', category: 'tool', urgency: 'today', jobId: 'job-c', lang: 'en', text: 'Need the long fish tape.', createdAt: minsAgo(300), status: 'done', reply: 'Dropped off at 10.', replyBy: 'Dana' });
  db.logs.push({
    id: 'seed-log-1', userId: 'sam', by: { id: 'sam', name: 'Sam' }, receivedAt: minsAgo(30),
    date: new Date(nowMs()).toLocaleDateString('en-US', { year: 'numeric', month: '2-digit', day: '2-digit' }),
    technicianName: 'Sam', jobAddress: 'Sample job A — 100 Example Street', jobId: 'job-a', phase: 'rough-in',
    completedWork: [
      { taskItem: 'Can lights', qty: 24, estTime: '2 hours', description: 'Installed 24 can lights took about 2 hours' },
      { taskItem: 'Switch legs', qty: 12, estTime: 'an hour and a half', description: 'Ran 12 switch legs about an hour and a half' },
    ],
    incompleteWork: [{ taskItem: 'Panel make-up', qty: 0, estTime: '', description: 'Panel make-up, waiting on breakers' }],
    notes: 'Panel make-up, waiting on breakers', materialNeeded: 'Two 20 amp breakers', techSignature: 'signed', leadSignature: '',
    photos: [], voiceNoteIds: [], lang: 'en',
  });
}

const person = (id) => PEOPLE.find((p) => p.id === id);
const startOfToday = () => {
  const d = new Date(nowMs());
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
const isToday = (isoStr) => new Date(isoStr).getTime() >= startOfToday();

// ---- helpers ---------------------------------------------------------------
function send(res, status, body, headers = {}) {
  const data = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(data);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('too large'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function auth(req) {
  const m = /^Bearer demo\.([a-z]+)\.(\d+)\.(\d+)$/.exec(req.headers.authorization || '');
  if (!m) return null;
  const [, userId, issued, exp] = m;
  if (Number(exp) <= nowMs() || Number(issued) < expireBefore) return null;
  return person(userId) || null;
}

function crewFacts() {
  return PEOPLE.filter((p) => FIELD_ROLES.has(p.role)).map((p) => {
    const mine = db.punches.filter((x) => x.userId === p.id).sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    let open = null, ms = 0, jobId, any = false;
    const day = startOfToday();
    for (const x of mine) {
      const t = new Date(x.timestamp).getTime();
      if (x.action === 'clock_in') {
        if (open === null) { open = t; jobId = x.jobId; }
      } else if (open !== null) {
        if (t > day) { ms += t - Math.max(open, day); any = true; }
        open = null;
      }
    }
    if (open !== null) { ms += Math.max(0, nowMs() - Math.max(open, day)); any = true; }
    return {
      id: p.id, name: p.displayName,
      status: open !== null ? 'in' : any ? 'out' : 'none',
      since: open !== null ? iso(open) : undefined,
      minutesToday: Math.floor(ms / 60000),
      jobName: open !== null ? JOBS.find((j) => j.id === jobId)?.name : undefined,
      logIn: db.logs.some((l) => l.userId === p.id && isToday(l.receivedAt)),
    };
  });
}

// ---- API -------------------------------------------------------------------
async function api(req, res, url) {
  const p = url.pathname;
  const method = req.method;

  if (p === '/v1/meta' && method === 'GET') return send(res, 200, { sample: true, serverTime: iso() });
  if (p === '/demo/people' && method === 'GET') return send(res, 200, PEOPLE);
  if (p === '/demo/login' && method === 'POST') {
    const body = JSON.parse((await readBody(req, 1e4)).toString() || '{}');
    const me = person(body.userId);
    if (!me) return send(res, 404, { error: 'no such sample person' });
    const exp = nowMs() + TOKEN_HOURS * 3600_000;
    return send(res, 200, { token: `demo.${me.id}.${nowMs()}.${exp}`, expiresAt: iso(exp), me });
  }

  const me = auth(req);
  if (!me) return send(res, 401, { error: 'sign-in expired or missing' });

  if (method === 'GET') {
    if (p === '/v1/me') return send(res, 200, me);
    if (p === '/v1/jobs/today') {
      const jobs = JOBS.filter((j) => STAFF_ROLES.has(me.role) || j.crew.includes(me.id)).map(({ crew, ...j }) => j);
      return send(res, 200, { asOf: iso(), jobs });
    }
    if (p === '/v1/me/record') {
      return send(res, 200, {
        asOf: iso(),
        punches: db.punches.filter((x) => x.userId === me.id && isToday(x.timestamp)).map(({ userId, receivedAt, ...x }) => x),
        logs: db.logs.filter((l) => l.userId === me.id && isToday(l.receivedAt)),
        attachments: [...db.attachments.values()].filter((a) => a.userId === me.id && isToday(a.receivedAt)).map((a) => a.meta),
        items: db.items.filter((i) => i.userId === me.id && isToday(i.createdAt)),
      });
    }
    const att = /^\/v1\/attachments\/([\w-]+)$/.exec(p);
    if (att) {
      const a = db.attachments.get(att[1]);
      if (!a) return send(res, 404, { error: 'not found' });
      if (a.userId !== me.id && !STAFF_ROLES.has(me.role)) return send(res, 403, { error: 'not yours' });
      res.writeHead(200, { 'Content-Type': a.meta.mime || 'application/octet-stream', 'Cache-Control': 'no-store' });
      return res.end(a.bytes);
    }
    if (!STAFF_ROLES.has(me.role)) return send(res, 403, { error: 'office only' });
    if (p === '/v1/office/inbox') return send(res, 200, { asOf: iso(), items: db.items.filter((i) => isToday(i.createdAt)), crew: crewFacts() });
    if (p === '/v1/office/logs') return send(res, 200, { asOf: iso(), logs: db.logs.filter((l) => isToday(l.receivedAt)) });
    if (p === '/v1/brief/today') {
      if (me.role === 'lead') return send(res, 403, { error: 'owner or office only' });
      const logs = db.logs.filter((l) => isToday(l.receivedAt));
      const atts = [...db.attachments.values()].filter((a) => isToday(a.receivedAt));
      return send(res, 200, {
        asOf: iso(),
        crew: crewFacts(),
        jobsToday: JOBS.length,
        photos: atts.filter((a) => a.meta.type === 'photo').length,
        voiceNotes: atts.filter((a) => a.meta.type === 'voice').length,
        finished: logs.flatMap((l) => l.completedWork).filter((r) => r.taskItem).map((r) => ({ task: r.taskItem, qty: r.qty })),
        items: db.items.filter((i) => isToday(i.createdAt)),
      });
    }
    return send(res, 404, { error: 'unknown path' });
  }

  if (method !== 'POST') return send(res, 405, { error: 'method' });

  // ---- writes: exactly one record per Idempotency-Key ----
  const key = req.headers['idempotency-key'];
  if (!key || key.length > 100) return send(res, 400, { error: 'Idempotency-Key header required' });
  const idemKey = `${me.id}:${key}`;
  const isBinary = p === '/v1/attachments';
  const raw = await readBody(req, isBinary ? 15e6 : 2e5);

  const replay = db.idem.get(idemKey);
  if (replay) db.replays++;
  if (replay) return send(res, replay.status, { ...replay.body, duplicate: true }, { 'Idempotent-Replay': 'true' });

  const fault = faults.find((f) => f.count > 0 && (!f.path || p.startsWith(f.path)));
  if (fault && fault.mode === 'error503') {
    fault.count--;
    return send(res, 503, { error: 'stand-in told to fail' });
  }
  if (fault && fault.mode === 'reject') {
    fault.count--;
    return send(res, 422, { error: 'stand-in told to reject' });
  }

  let out;
  try {
    out = write(me, p, isBinary ? raw : JSON.parse(raw.toString() || '{}'), key, req);
  } catch (err) {
    return send(res, err.status || 400, { error: err.message });
  }
  db.idem.set(idemKey, out);

  if (fault && fault.mode === 'dropResponse') {
    // The record is stored, but the phone never hears back: the worst case for duplicates.
    fault.count--;
    return res.destroy();
  }
  return send(res, out.status, out.body);
}

function bad(status, message) {
  return Object.assign(new Error(message), { status });
}

function write(me, p, body, key, req) {
  if (p === '/v1/timeclock') {
    if (body.action !== 'clock_in' && body.action !== 'clock_out') throw bad(422, 'action must be clock_in or clock_out');
    if (!body.timestamp || Number.isNaN(new Date(body.timestamp).getTime())) throw bad(422, 'timestamp required');
    if (body.note && body.note.length > 500) throw bad(422, 'note too long');
    const id = body.clientId || key;
    db.punches.push({ id, userId: me.id, action: body.action, timestamp: body.timestamp, jobId: body.jobId, location: body.location ?? null, note: body.note, receivedAt: iso() });
    return { status: 200, body: { ok: true, id } };
  }
  if (p === '/v1/dailylog') {
    for (const f of ['notes', 'materialNeeded']) if ((body[f] || '').length > 10000) throw bad(422, `${f} too long`);
    if (!Array.isArray(body.completedWork) || !Array.isArray(body.incompleteWork)) throw bad(422, 'work rows required');
    const id = body.clientId || key;
    const { clientId, timestamp, ...log } = body;
    db.logs.push({ ...log, voiceNoteIds: log.voiceNoteIds || [], id, userId: me.id, by: { id: me.id, name: me.displayName }, receivedAt: iso() });
    return { status: 200, body: { ok: true, id } };
  }
  if (p === '/v1/attachments') {
    let meta;
    try {
      meta = JSON.parse(decodeURIComponent(req.headers['x-phoenix-meta'] || ''));
    } catch {
      throw bad(422, 'X-Phoenix-Meta header required');
    }
    if (!meta.id || !['photo', 'voice'].includes(meta.type)) throw bad(422, 'bad attachment meta');
    if (!body.length) throw bad(422, 'empty file');
    db.attachments.set(meta.id, { userId: me.id, meta, bytes: body, receivedAt: iso() });
    return { status: 200, body: { ok: true, id: meta.id, bytes: body.length } };
  }
  if (p === '/v1/items') {
    if (!['help', 'material', 'handoff'].includes(body.type) || !body.category) throw bad(422, 'type and category required');
    if (!['now', 'today', 'tomorrow'].includes(body.urgency)) throw bad(422, 'urgency required');
    if ((body.text || '').length > 4000) throw bad(422, 'text too long');
    const id = body.id || key;
    const createdAt = body.createdAt || iso();
    db.items.push({
      id, userId: me.id, by: { id: me.id, name: me.displayName }, type: body.type, category: String(body.category).slice(0, 40),
      urgency: body.urgency, jobId: body.jobId, jobName: JOBS.find((j) => j.id === body.jobId)?.name, qty: body.qty,
      text: body.text || '', lang: body.lang === 'es' ? 'es' : 'en', attachmentIds: body.attachmentIds || [],
      needsDecision: !!body.needsDecision, status: 'sent', createdAt, updatedAt: iso(),
    });
    return { status: 200, body: { ok: true, id } };
  }
  const st = /^\/v1\/items\/([\w-]+)\/status$/.exec(p);
  if (st) {
    if (!STAFF_ROLES.has(me.role)) throw bad(403, 'office only');
    const item = db.items.find((i) => i.id === st[1]);
    if (!item) throw bad(404, 'no such item');
    const order = ['sent', 'seen', 'working', 'done'];
    if (body.status && order.indexOf(body.status) > order.indexOf(item.status)) item.status = body.status;
    if (body.reply) { item.reply = String(body.reply).slice(0, 2000); item.replyBy = me.displayName; }
    if (body.decision && ['yes', 'no', 'call'].includes(body.decision)) { item.decision = body.decision; item.decidedBy = me.displayName; }
    item.updatedAt = iso();
    return { status: 200, body: { ok: true, id: item.id, status: item.status } };
  }
  const sign = /^\/v1\/dailylog\/([\w-]+)\/sign$/.exec(p);
  if (sign) {
    if (!STAFF_ROLES.has(me.role)) throw bad(403, 'lead or office only');
    const log = db.logs.find((l) => l.id === sign[1]);
    if (!log) throw bad(404, 'no such log');
    if (!log.leadSignature) { log.leadSignature = 'signed'; log.leadSignedBy = me.displayName; }
    return { status: 200, body: { ok: true, id: log.id } };
  }
  throw bad(404, 'unknown path');
}

// ---- test hooks (the stand-in only; the real gateway has none of this) ------
async function testHooks(req, res, url) {
  const p = url.pathname;
  if (p === '/__test/reset') { seed(); return send(res, 200, { ok: true }); }
  if (p === '/__test/fault') {
    const f = JSON.parse((await readBody(req, 1e4)).toString());
    faults.push({ mode: f.mode, count: f.count ?? 1, path: f.path });
    return send(res, 200, { ok: true });
  }
  if (p === '/__test/expire') { expireBefore = nowMs() + 1; return send(res, 200, { ok: true }); }
  if (p === '/__test/state') {
    return send(res, 200, {
      punches: db.punches, logs: db.logs, items: db.items,
      attachments: [...db.attachments.values()].map((a) => ({ ...a.meta, userId: a.userId, bytes: a.bytes.length })),
      writes: db.idem.size,
      replays: db.replays,
    });
  }
  return send(res, 404, { error: 'unknown test hook' });
}

// ---- static files (the built app) -------------------------------------------
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};
// Same policy as public/staticwebapp.config.json, so the walk-throughs run under the real rules.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  let file = path.join(DIST, rel);
  const inside = path.relative(DIST, file);
  if (inside.startsWith('..') || path.isAbsolute(inside)) return send(res, 403, { error: 'no' });
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    if (path.extname(rel)) return send(res, 404, { error: 'not found' });
    file = path.join(DIST, 'index.html');
    if (!fs.existsSync(file)) {
      res.writeHead(503, { 'Content-Type': 'text/plain' });
      return res.end('The app is not built yet. Run: npm run demo');
    }
  }
  const ext = path.extname(file);
  const immutable = file.includes(`${path.sep}assets${path.sep}`);
  res.writeHead(200, {
    'Content-Type': TYPES[ext] || 'application/octet-stream',
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  fs.createReadStream(file).pipe(res);
}

seed();
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith('/__test/')) return await testHooks(req, res, url);
    if (url.pathname.startsWith('/v1/') || url.pathname.startsWith('/demo/')) return await api(req, res, url);
    return serveStatic(req, res, url);
  } catch (err) {
    if (!res.headersSent) send(res, err.status || 500, { error: err.message });
    else res.destroy();
  }
});
server.listen(PORT, HOST, () => {
  console.log(`Phoenix Command (next) stand-in server with SAMPLE DATA: http://${HOST}:${PORT}`);
});
