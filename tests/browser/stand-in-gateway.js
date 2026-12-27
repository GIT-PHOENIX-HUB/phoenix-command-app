// A stand-in for the Phoenix gateway, for looking at the screens on this machine.
// Every name, job and number here is made up. It keeps nothing after it stops.
//
// It is not the gateway's own code and proves nothing about it: tests/live/ does
// that against the real one. It exists so that every screen can be opened, in
// both states, without the office's services:
//   - "not connected": it answers the way the gateway's main code does today.
//     A clock punch and a daily log get an answer that stores nothing, a job
//     switch, a photo and every route in src/api/proposed*.ts answer 404, and
//     signing a log answers "not approved".
//   - "connected": every route answers with made-up records marked live, keeps
//     a punch without a location and names `no_place`, keeps the mark of a
//     punch added without a sign-in, holds one the worker says is not theirs
//     or was not asked about, and reads punches back, as the gateway's
//     field-records work does.
//
// node tests/browser/stand-in-gateway.js <port> [--connected]
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

export const STAND_IN_MARK = 'phoenix-stand-in';
export const STAND_IN_WORKER = { id: '99999999-8888-7777-6666-555555555555', token: 'stand-in-token' };

const live = (body) => ({ _readiness: 'live', [STAND_IN_MARK]: true, ...body });
const SAMPLE = 'Made up for testing.';

/** What the connected stand-in answers on the routes the real gateway does not have yet. */
export function proposedAnswers(day) {
  const lesson = (id, dayOf, kind, answer) => ({
    id,
    day: dayOf,
    kind,
    title: `Sample lesson ${id}`,
    body: `${SAMPLE} This text stands in for a lesson and teaches nothing.`,
    source: 'Sample source',
    link: 'https://example.com/sample-source',
    question: 'Which of these is the sample answer?',
    choices: ['The first sample choice', 'The second sample choice', 'The third sample choice'],
    answer,
    explanation: `${SAMPLE} The second choice is marked right so the screen can be checked.`,
    field_note: `${SAMPLE} A sample note for the job.`,
  });
  return {
    '/v1/learn/today': live({ lesson: lesson('A', day, 'code', 1) }),
    '/v1/learn/lessons': live({ items: [lesson('A', day, 'code', 1), lesson('B', '2026-01-02', 'safety', 0), lesson('C', '2026-01-01', 'construction', 2)], _meta: { totalCount: 3 } }),
    '/v1/weather/today': live({ weather: {
      place: 'Sample Town', summary: 'Sample forecast: cold and clear', high_f: 41, low_f: 20, at_start_f: 28,
      alerts: ['Sample alert: ice early'], read_at: `${day}T12:00:00Z`,
    } }),
    '/v1/me/review': live({ review: {
      kind: 'apprentice', next_review: '2027-06-01', since: '2026-12-01', days_worked: 12, logs: 11, goals_set: 9, goals_met: 7,
      notes: [{ tone: 'improve', text: 'Sample note: one thing to work on.' }, { tone: 'good', text: 'Sample note: something going well.' }],
    } }),
    '/v1/office/billing': live({ jobs: [
      { job_id: 'TEST-1001', title: 'Test Customer Alpha', items: [
        { task: 'Sample task one', billed: 100, logged: 120, logged_by: [{ name: 'Sample Tech', qty: 70 }, { name: 'Sample Helper', qty: 50 }] },
        { task: 'Sample task two', billed: 12, logged: 12, logged_by: [{ name: 'Sample Tech', qty: 12 }] },
      ] },
      { job_id: 'TEST-1002', title: 'Test Customer Beta', items: [{ task: 'Sample task three', billed: 8, logged: 6, logged_by: [] }] },
    ] }),
    '/v1/office/performance': live({ people: [
      { name: 'Sample Tech', days_worked: 5, logs: 5, hours: 41.5, looks: 0 },
      { name: 'Sample Helper', days_worked: 4, logs: 3, hours: 30, looks: 2 },
    ] }),
  };
}

/** Today as the crew counts days, whatever this machine is set to. */
const workDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(new Date());
const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

/** Made-up requests from a made-up crew, so the inbox and the brief have something to show. */
const sampleRequests = () => [
  { request_id: 'request-sample-1', kind: 'office', category: 'extra', urgency: 'today', job_id: 'TEST-1001', job_title: 'Test Customer Alpha', text: 'Sample request: two more outlets in the pantry. OK to add?', lang: 'en', needs_decision: true, created_at: minutesAgo(120), by_name: 'Sample Helper', photos: 1, voice_notes: 0 },
  { request_id: 'request-sample-2', kind: 'material', category: 'wire', urgency: 'now', job_id: 'TEST-1002', job_title: 'Test Customer Beta', qty: 2, text: 'Pedido de muestra: dos rollos de 12/2.', lang: 'es', needs_decision: false, created_at: minutesAgo(50), by_name: 'Sample Apprentice', photos: 0, voice_notes: 1 },
  { request_id: 'request-sample-3', kind: 'material', category: 'breakers', urgency: 'now', job_id: 'TEST-1001', job_title: 'Test Customer Alpha', qty: 3, text: '', lang: 'en', needs_decision: false, created_at: minutesAgo(35), by_name: 'Sample Helper', photos: 0, voice_notes: 0, status: 'working', reply: 'Sample answer: on the truck, there by 3.', replied_by: 'Sample Office', updated_at: minutesAgo(20) },
  { request_id: 'request-sample-4', kind: 'help', category: 'plans', urgency: 'tomorrow', job_id: 'TEST-1002', job_title: 'Test Customer Beta', text: 'Sample question about the panel schedule.', lang: 'en', needs_decision: false, created_at: minutesAgo(300), by_name: 'Sample Apprentice', photos: 0, voice_notes: 0, status: 'done', reply: 'Sample answer: sheet E-2 is right.', replied_by: 'Sample Office', updated_at: minutesAgo(200) },
];
const sampleLogs = () => [
  { log_id: 'log-sample-1', worker_name: 'Sample Helper', job_id: 'TEST-1001', job_title: 'Test Customer Alpha', log_date: workDay(), hours: 7.5, work_performed: 'Sample log: pulled wire on the second floor.' },
  { log_id: 'log-sample-2', worker_name: 'Sample Apprentice', job_id: 'TEST-1002', job_title: 'Test Customer Beta', log_date: workDay(), hours: 8, work_performed: 'Sample log: trim-out, kitchen and hall.', signed_by: 'Sample Lead' },
];

const JOBS = [
  { number: 'TEST-1001', customer_name: 'Test Customer Alpha', description: 'Sample rough-in', status: 'Scheduled' },
  { number: 'TEST-1002', customer_name: 'Test Customer Beta', description: 'Sample trim-out', status: 'Scheduled' },
];
const FILES = { '': [{ name: 'shop', path: 'shop', type: 'dir' }, { name: 'sample-sheet.md', path: 'sample-sheet.md', type: 'file', size: 42 }], shop: [] };

/** What the office's list says a phone sent with a punch. */
const sentRow = (sent) => ({
  client_id: sent.client_id, punched_at: sent.punched_at, without_sign_in: sent.without_sign_in ?? null,
  in_client_id: sent.in_client_id ?? null, needs_look: sent.needs_look ?? null,
});

export function createStandIn({ connected = false } = {}) {
  const state = {
    connected, writes: [], punches: [], count: 0,
    /** The role the connected stand-in gives the made-up worker. */
    role: 'owner',
    requests: sampleRequests(), logs: sampleLogs(),
    /** The made-up worker's last punch, for reading the clock back. */
    lastPunch: null,
    /** By path: how many milliseconds an answer takes, or a function that says so each time. */
    slow: {},
    /** What the office says of the worker's clock, when it is not what the last punch here says: a shift from another phone. */
    clock: null,
    /** The punch the office has last, when it refuses the next one because of it. */
    refuses: null,
    /** How far the office's clock is from this machine's, for a browser that is given another time. */
    clockOff: 0,
  };

  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const cors = {
      'Access-Control-Allow-Origin': request.headers.origin ?? '*',
      'Access-Control-Allow-Headers': 'authorization, content-type, accept',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
    };
    const answer = (status, body) => {
      response.writeHead(status, { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(body));
    };
    const problem = (status, code, message) => answer(status, { error: { code, message, request_id: `stand-in-${state.count += 1}` } });
    if (request.method === 'OPTIONS') return answer(204, {});

    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const path = url.pathname;
    const signedIn = request.headers.authorization === `Bearer ${STAND_IN_WORKER.token}`;
    const next = (prefix) => `${prefix}-${state.count += 1}`;
    let sent = null;
    if (request.method === 'POST' && request.headers['content-type'] === 'application/json') {
      try { sent = JSON.parse(raw.toString('utf8')); } catch { return problem(422, 'INVALID_JSON', 'The body is not JSON'); }
    }
    if (request.method === 'POST') state.writes.push({ path, sent, signedIn: 'authorization' in request.headers });

    const wait = state.slow[path];
    if (wait) await new Promise((done) => { setTimeout(done, typeof wait === 'function' ? wait() : wait); });

    // Chat and the idea box take no sign-in.
    if (path === '/v3/chat' && request.method === 'POST') {
      const question = sent?.messages?.at(-1)?.content ?? '';
      if (question === 'force upstream error') return problem(502, 'UPSTREAM', 'Made-up failure for the test');
      return answer(200, { text: `Stand-in answer. ${SAMPLE} You asked: ${question}` });
    }
    if (path === '/v1/improvements' && request.method === 'POST') {
      if (!state.connected) return problem(404, 'NOT_FOUND', 'Not Found');
      if (!sent?.issue || !sent?.solution) return problem(422, 'VALIDATION_ERROR', 'issue and solution are required');
      return answer(200, live({ stored: true, idea_id: next('idea') }));
    }

    if (!signedIn) return problem(401, 'UNAUTHORIZED', 'Sign in');
    const now = new Date(Date.now() + state.clockOff).toISOString();
    const scaffold = (body) => ({ _readiness: 'scaffold', _scaffold: true, ...body });
    const { connected: all } = state;
    if (path === '/v1/timeclock' && request.method === 'POST') {
      if (!sent?.client_id) return problem(422, 'VALIDATION_ERROR', 'client_id is required');
      if (typeof sent.lat !== 'number' && !all) return problem(422, 'VALIDATION_ERROR', 'lat: Field required');
      if (!all) return answer(200, scaffold({ action: sent.action, user: 'sample.tech@example.test' }));
      const had = state.punches.find((each) => each.client_id === sent.client_id);
      if (had) return answer(200, live({ ...had.answer, repeat: true }));
      if (state.refuses) return answer(409, { error: { code: 'STATE_MISMATCH', message: 'Made-up refusal', request_id: next('stand-in'), context: { last: state.refuses } } });
      const held = sent.without_sign_in === 'not_mine' || sent.without_sign_in === 'not_asked';
      // A clock-out that names no clock-in and only says that something is missing ends no shift, as at the gateway.
      const note = sent.action === 'out' && !sent.in_client_id && Boolean(sent.needs_look);
      if (!held && !note) state.lastPunch = sent;
      const flags = [typeof sent.lat === 'number' ? '' : 'no_place', sent.without_sign_in ? 'without_sign_in' : '', held ? sent.without_sign_in : ''].filter(Boolean);
      const kept = { stored: true, punch_id: next('punch'), punched_at: sent.punched_at, received_at: now, flags, on_hold: held };
      state.punches.push({ client_id: sent.client_id, answer: kept, sent: sentRow(sent), action: sent.action, reason: sent.reason ?? null, job_id: sent.job_id ?? null });
      return answer(200, live(kept));
    }
    if (path === '/v1/timeclock/switch' && request.method === 'POST') {
      if (!all) return problem(404, 'NOT_FOUND', 'Not Found');
      state.lastPunch = { ...sent, action: 'in', job_id: sent.to_job_id };
      return answer(200, live({ stored: true, punch_id: next('punch'), punched_at: sent.punched_at, received_at: now, flags: typeof sent.lat === 'number' ? [] : ['no_place'] }));
    }
    if (path === '/v1/dailylog' && request.method === 'POST') {
      if (!sent?.client_id || !sent.job_id) return problem(422, 'VALIDATION_ERROR', 'client_id and job_id are required');
      return answer(200, all ? live({ stored: true, log_id: next('log'), received_at: now }) : scaffold({ stored: false, job_id: sent.job_id }));
    }
    const approve = /^\/v1\/dailylog\/([^/]+)\/approve$/.exec(path);
    if (approve && request.method === 'POST') {
      const log = state.logs.find((each) => each.log_id === approve[1]);
      if (!all || !log) return answer(200, scaffold({ log_id: approve[1], approved: false }));
      log.signed_by = 'Sample Tech';
      return answer(200, live({ log_id: log.log_id, approved: true }));
    }
    if (!all && request.method === 'POST') return problem(404, 'NOT_FOUND', 'Not Found');
    if (/^\/v1\/dailylog\/[^/]+\/photos$/.test(path) && request.method === 'POST') {
      return answer(200, live({ stored: true, photo_id: next('photo'), received_at: now }));
    }
    if (/^\/v1\/(dailylog|requests)\/[^/]+\/voice$/.test(path) && request.method === 'POST') {
      return answer(200, live({ stored: true, voice_id: next('voice'), received_at: now }));
    }
    if (/^\/v1\/requests\/[^/]+\/photos$/.test(path) && request.method === 'POST') {
      return answer(200, live({ stored: true, photo_id: next('photo'), received_at: now }));
    }
    if (path === '/v1/requests' && request.method === 'POST') {
      if (!sent?.client_id || !sent.category) return problem(422, 'VALIDATION_ERROR', 'client_id and category are required');
      const had = state.requests.find((each) => each.client_id === sent.client_id);
      const kept = had ?? { ...sent, request_id: next('request'), by_name: 'Sample Tech', job_title: JOBS.find((job) => job.number === sent.job_id)?.customer_name };
      if (!had) state.requests.push(kept);
      return answer(200, live({ stored: true, request_id: kept.request_id, received_at: now }));
    }
    const answered = /^\/v1\/requests\/([^/]+)\/answer$/.exec(path);
    if (answered && request.method === 'POST') {
      const found = state.requests.find((each) => each.request_id === answered[1]);
      if (!found) return problem(404, 'NOT_FOUND', 'No such request');
      Object.assign(found, {
        status: sent.status ?? found.status ?? 'seen', reply: sent.reply ?? found.reply, decision: sent.decision ?? found.decision,
        replied_by: 'Sample Office', updated_at: now,
      });
      return answer(200, live({ stored: true }));
    }
    if (request.method !== 'GET') return problem(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
    if (path === '/v1/sf/jobs') return answer(200, live({ items: JOBS, _meta: { totalCount: JOBS.length } }));
    if (path === '/v1/sf/crew/live') return answer(200, live({ crew: [{ name: 'Sample Tech', job_id: 'TEST-1001' }, { name: 'Sample Helper', job_id: 'TEST-1002' }] }));
    if (path === '/v1/files/tree') {
      const entries = FILES[url.searchParams.get('path') ?? ''];
      return entries ? answer(200, { entries }) : problem(404, 'NOT_FOUND', 'No such folder');
    }
    if (path === '/v1/files/file') return answer(200, { content: `# Sample sheet\n\n${SAMPLE}`, size: 42 });

    if (all && path === '/v1/timeclock/status' && state.clock) return answer(200, live({ today_hours: 0, week_hours: 0, on_hold: 0, left_open: [], ...state.clock }));
    if (all && path === '/v1/timeclock/status') {
      const last = state.lastPunch;
      const on = last?.action === 'in';
      return answer(200, live({ status: on ? 'in' : 'out', since: last?.punched_at ?? null, job_id: on ? last.job_id ?? null : null, in_client_id: on ? last.client_id : null, today_hours: 0, week_hours: 0, on_hold: 0 }));
    }
    if (all && path === '/v1/timeclock/punches') {
      return answer(200, live({ from: url.searchParams.get('from') ?? workDay(), punches: state.punches.map((each) => ({
        punch_id: each.answer.punch_id, action: each.action, reason: each.reason, punched_at: each.answer.punched_at, job_id: each.job_id,
        flags: each.answer.flags, on_hold: each.answer.on_hold, counts: !each.answer.on_hold, sent: each.sent,
      })) }));
    }
    if (all && path === '/v1/me') return answer(200, live({ id: STAND_IN_WORKER.id, name: 'Sample Tech', role: state.role }));
    if (all && path === '/v1/requests/mine') return answer(200, live({ items: state.requests.filter((each) => each.client_id) }));
    if (all && path === '/v1/office/inbox') return answer(200, live({ items: state.requests }));
    if (all && path === '/v1/office/logs') return answer(200, live({ logs: state.logs }));
    if (all && path === '/v1/office/brief') {
      return answer(200, live({
        as_of: now,
        crew: [
          { name: 'Sample Tech', status: state.lastPunch?.action === 'in' ? 'in' : 'none', since: state.lastPunch?.punched_at, minutes_today: 0, job_title: 'Test Customer Alpha', log_in: false },
          { name: 'Sample Helper', status: 'in', since: minutesAgo(400), minutes_today: 400, job_title: 'Test Customer Alpha', log_in: true },
          { name: 'Sample Apprentice', status: 'out', minutes_today: 465, job_title: 'Test Customer Beta', log_in: false },
        ],
        photos: 3, voice_notes: 1,
        finished: [{ task: 'Can lights', qty: 8 }, { task: 'Switch legs', qty: 6 }],
        requests: state.requests,
      }));
    }
    const proposed = proposedAnswers(url.searchParams.get('day') ?? now.slice(0, 10));
    if (state.connected && Object.hasOwn(proposed, path)) return answer(200, proposed[path]);
    return problem(404, 'NOT_FOUND', 'Not Found');
  });

  return {
    state,
    /** Puts a punch in the office's list as if a phone had sent it before. */
    keep: ({ id, at, action, reason, job, officeId, officeFlags = [], inId }) => state.punches.push({
      client_id: id, action, reason, job_id: job?.id ?? null, sent: sentRow({ client_id: id, punched_at: at, in_client_id: inId }),
      answer: { stored: true, punch_id: officeId, punched_at: at, received_at: at, flags: officeFlags, on_hold: false },
    }),
    /** Forgets what earlier walks sent. */
    reset: () => Object.assign(state, { writes: [], punches: [], requests: sampleRequests(), logs: sampleLogs(), lastPunch: null, role: 'owner', slow: {}, clock: null, refuses: null, clockOff: 0 }),
    listen: (port) => new Promise((resolve) => { server.listen(port, '127.0.0.1', () => resolve(server.address().port)); }),
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [port, flag] = process.argv.slice(2);
  const standIn = createStandIn({ connected: flag === '--connected' });
  console.log(`stand-in gateway on ${await standIn.listen(Number(port) || 9361)}, ${standIn.state.connected ? 'connected' : 'not connected'}. All of its data is made up.`);
}
