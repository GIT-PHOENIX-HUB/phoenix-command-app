// A stand-in for the Phoenix gateway, for looking at the screens on this machine.
// Every name, job and number here is made up. It keeps nothing after it stops.
//
// It is not the gateway's own code and proves nothing about it: tests/live/ does
// that against the real one. It exists so that every screen can be opened, in
// both states, without the office's services:
//   - "not connected": the routes in src/api/proposed.ts answer 404, as they do today.
//   - "connected": they answer with made-up records marked live.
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

const JOBS = [
  { number: 'TEST-1001', customer_name: 'Test Customer Alpha', description: 'Sample rough-in', status: 'Scheduled' },
  { number: 'TEST-1002', customer_name: 'Test Customer Beta', description: 'Sample trim-out', status: 'Scheduled' },
];
const FILES = { '': [{ name: 'shop', path: 'shop', type: 'dir' }, { name: 'sample-sheet.md', path: 'sample-sheet.md', type: 'file', size: 42 }], shop: [] };

export function createStandIn({ connected = false } = {}) {
  const state = { connected, writes: [], count: 0 };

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

    // Chat and the idea box take no sign-in.
    if (path === '/v3/chat' && request.method === 'POST') {
      const question = sent?.messages?.at(-1)?.content ?? '';
      return answer(200, { text: `Stand-in answer. ${SAMPLE} You asked: ${question}` });
    }
    if (path === '/v1/improvements' && request.method === 'POST') {
      if (!state.connected) return problem(404, 'NOT_FOUND', 'Not Found');
      if (!sent?.issue || !sent?.solution) return problem(422, 'VALIDATION_ERROR', 'issue and solution are required');
      return answer(200, live({ stored: true, idea_id: next('idea') }));
    }

    if (!signedIn) return problem(401, 'UNAUTHORIZED', 'Sign in');
    const now = new Date().toISOString();
    if ((path === '/v1/timeclock' || path === '/v1/timeclock/switch') && request.method === 'POST') {
      if (!sent?.client_id || typeof sent.lat !== 'number') return problem(422, 'VALIDATION_ERROR', 'client_id and a location are required');
      return answer(200, live({ stored: true, punch_id: next('punch'), punched_at: sent.punched_at, received_at: now }));
    }
    if (path === '/v1/dailylog' && request.method === 'POST') {
      if (!sent?.client_id || !sent.job_id) return problem(422, 'VALIDATION_ERROR', 'client_id and job_id are required');
      return answer(200, live({ stored: true, log_id: next('log'), received_at: now }));
    }
    if (/^\/v1\/dailylog\/[^/]+\/photos$/.test(path) && request.method === 'POST') {
      return answer(200, live({ stored: true, photo_id: next('photo'), received_at: now }));
    }
    if (request.method !== 'GET') return problem(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
    if (path === '/v1/sf/jobs') return answer(200, live({ items: JOBS, _meta: { totalCount: JOBS.length } }));
    if (path === '/v1/sf/crew/live') return answer(200, live({ crew: [{ name: 'Sample Tech', job_id: 'TEST-1001' }, { name: 'Sample Helper', job_id: 'TEST-1002' }] }));
    if (path === '/v1/files/tree') {
      const entries = FILES[url.searchParams.get('path') ?? ''];
      return entries ? answer(200, { entries }) : problem(404, 'NOT_FOUND', 'No such folder');
    }
    if (path === '/v1/files/file') return answer(200, { content: `# Sample sheet\n\n${SAMPLE}`, size: 42 });

    const proposed = proposedAnswers(url.searchParams.get('day') ?? now.slice(0, 10));
    if (state.connected && Object.hasOwn(proposed, path)) return answer(200, proposed[path]);
    return problem(404, 'NOT_FOUND', 'Not Found');
  });

  return {
    state,
    listen: (port) => new Promise((resolve) => { server.listen(port, '127.0.0.1', () => resolve(server.address().port)); }),
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [port, flag] = process.argv.slice(2);
  const standIn = createStandIn({ connected: flag === '--connected' });
  console.log(`stand-in gateway on ${await standIn.listen(Number(port) || 9361)}, ${standIn.state.connected ? 'connected' : 'not connected'}. All of its data is made up.`);
}
