import assert from 'node:assert/strict';
import test from 'node:test';

import { createGatewayClient } from '../src/api/client.ts';
import { buildChat, buildDailyLog, buildJobSwitch, buildTimePunch, readCrew, readJobs, readLogReceipt, readPunchReceipt, readTree } from '../src/api/contracts.ts';
import { JOB_A, JOB_B, logForm, logRecord, punch } from './helpers.js';

function client(answer, options = {}) {
  const calls = [];
  const gateway = createGatewayClient({
    base: 'http://127.0.0.1:1',
    isOnline: () => true,
    fetch: async (url, init) => {
      calls.push({ url, ...init, body: init.body ? JSON.parse(init.body) : undefined });
      return typeof answer === 'function' ? answer(url, init) : answer;
    },
    ...options,
  });
  return { gateway, calls };
}
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });

test('a punch carries what the gateway requires at the top level', async () => {
  const { gateway, calls } = client(json({ action: 'in', _readiness: 'scaffold', _scaffold: true }));
  const receipt = await gateway.sendPunch(punch(), 'test-token');
  assert.equal(calls[0].url, 'http://127.0.0.1:1/v1/timeclock');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers.Authorization, 'Bearer test-token');
  assert.deepEqual(calls[0].body, {
    action: 'in',
    lat: 33.45,
    lng: -112.07,
    accuracy_m: 12,
    job_id: 'TEST-1001',
    client_id: 'p-1',
    punched_at: '2026-12-14T15:00:00.000Z',
    located_at: '2026-12-14T15:00:00.000Z',
    reason: 'shift_start',
  });
  assert.equal('location' in calls[0].body, false);
  assert.equal(receipt.stored, false);
});

test('a job switch is one request that names both jobs', async () => {
  const { gateway, calls } = client(json({ stored: false }));
  const change = punch({ action: 'switch', reason: 'switch', job: JOB_B, fromJob: JOB_A });
  await gateway.sendPunch(change, 'test-token');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://127.0.0.1:1/v1/timeclock/switch');
  assert.deepEqual(calls[0].body, {
    client_id: 'p-1',
    punched_at: '2026-12-14T15:00:00.000Z',
    from_job_id: 'TEST-1001',
    to_job_id: 'TEST-1002',
    lat: 33.45,
    lng: -112.07,
    accuracy_m: 12,
    located_at: '2026-12-14T15:00:00.000Z',
  });
  assert.equal('from_job_id' in buildJobSwitch({ ...change, fromJob: null }), false);
  assert.throws(() => buildJobSwitch({ ...change, job: null }), /a job to go to/);
  assert.equal('lat' in buildJobSwitch({ ...change, place: null }), false);
  assert.throws(() => buildTimePunch(change), /sent as a switch/);
});

test('a punch made after the phone clock changed says so to the office', () => {
  assert.equal(buildTimePunch(punch({ look: 'clock' })).needs_look, 'clock');
  assert.equal('needs_look' in buildTimePunch(punch()), false);
});

test('a punch is never sent with a made-up location', () => {
  for (const place of [null, { lat: NaN, lng: 1, accuracy: null, at: '' }]) {
    const body = buildTimePunch(punch({ place }));
    assert.deepEqual(['lat' in body, 'lng' in body, 'located_at' in body, 'accuracy_m' in body], [false, false, false, false]);
  }
});

test('a daily log fits the gateway fields and keeps everything the crew wrote', () => {
  const body = buildDailyLog(logRecord());
  assert.deepEqual(Object.keys(body).sort(), [
    'client_id', 'crew', 'flags', 'hours', 'job_id', 'log_date', 'materials_used', 'work_performed',
  ]);
  assert.equal(body.job_id, 'TEST-1001');
  assert.equal(body.hours, 7.5);
  assert.equal(body.log_date, '2026-12-14', 'the day the log is about, not the day it arrives');
  assert.equal(body.crew, 'Sample Tech, Sample Helper');
  assert.equal(body.materials_used, '250 ft 12/2');
  assert.equal(body.work_performed, [
    'Phase: Rough-in',
    'Pulled wire on the second floor',
    '- Can lights, qty 8, time 1 hr',
    '- Panel make-up, qty 1, NOT FINISHED',
  ].join('\n'));
  assert.equal(body.flags, [
    'Date: 2026-12-14',
    'Not finished: Panel waits on breakers',
    'Needed next: Two 20 A breakers',
    'Photos: 1',
    'Signed by technician: Sample Tech',
    'Lead has not signed',
  ].join('\n'));
  const old = buildDailyLog(logRecord({ form: logForm({ leadName: 'Sample Lead', leadSigned: true }) }));
  assert.match(old.flags, /Signed by lead: Sample Lead$/, 'a log kept by the older app goes as it was written');
});

test('no material used is said in words, because the gateway requires the field', () => {
  assert.equal(buildDailyLog(logRecord({ form: logForm({ materials: ' ' }) })).materials_used, 'None');
});

test('stored means a live answer that names the record', () => {
  const live = { _readiness: 'live' };
  assert.equal(readPunchReceipt({ action: 'in', _readiness: 'scaffold', _scaffold: true }).stored, false);
  assert.equal(readPunchReceipt({ ...live, stored: true }).stored, false, 'no record id');
  assert.equal(readPunchReceipt({ ...live, punch_id: 'punch_1' }).stored, false, 'stored was not said');
  for (const stored of ['true', 1, null]) assert.equal(readPunchReceipt({ ...live, punch_id: 'punch_1', stored }).stored, false);
  assert.equal(readPunchReceipt({ ...live, punch_id: 'punch_1', stored: false }).stored, false);
  assert.equal(readPunchReceipt({ punch_id: 'punch_1', stored: true }).stored, false, 'no readiness');
  assert.equal(readPunchReceipt(null).stored, false);
  assert.deepEqual(readPunchReceipt({ ...live, stored: true, punch_id: 'punch_1', ts: '2026-12-14T15:00:00Z' }), {
    stored: true, officeId: 'punch_1', keptAt: '2026-12-14T15:00:00Z', receivedAt: null, officeLook: false, flags: [], leftOpen: null,
  });
  assert.equal(readLogReceipt({ stored: false, job_id: 'x', _readiness: 'scaffold', _scaffold: true }).stored, false);
  assert.equal(readLogReceipt({ ...live, log_id: 'log_1' }).stored, false, 'stored was not said');
  assert.equal(readLogReceipt({ ...live, log_id: 'log_1', stored: true }).stored, true);
});

test('an answer gives the office time once, and says when a person there has to settle the record', () => {
  const body = { _readiness: 'live', stored: true, punch_id: 'punch_1', ts: '2026-12-14T15:00:00Z', received_at: '2026-12-14T15:00:02Z' };
  assert.deepEqual([readPunchReceipt(body).receivedAt, readPunchReceipt(body).officeLook], ['2026-12-14T15:00:02Z', false]);
  assert.equal(readPunchReceipt({ ...body, repeat: true }).receivedAt, null, 'a repeat gives the time of the first arrival');
  assert.equal(readPunchReceipt({ ...body, on_hold: true }).officeLook, true);
  assert.equal(readLogReceipt({ ...body, log_id: 'log_1', on_hold: true }).officeLook, true);
});

test('chat sends the whole conversation, starting and ending with the person', async () => {
  const { gateway, calls } = client(json({ text: 'Answer', _readiness: 'live' }));
  const reply = await gateway.chat([
    { role: 'assistant', content: 'Hello' },
    { role: 'user', content: 'First' },
    { role: 'assistant', content: 'Second' },
    { role: 'user', content: ' Third ' },
  ]);
  assert.equal(reply, 'Answer');
  assert.deepEqual(calls[0].body, {
    messages: [
      { role: 'user', content: 'First' },
      { role: 'assistant', content: 'Second' },
      { role: 'user', content: 'Third' },
    ],
  });
  assert.equal('Authorization' in calls[0].headers, false, 'chat needs no token');
});

test('chat refuses an empty, unfinished or oversized question before any request', () => {
  assert.throws(() => buildChat([]), /must end with a question/);
  assert.throws(() => buildChat([{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }]), /must end with a question/);
  assert.throws(() => buildChat([{ role: 'user', content: 'x'.repeat(4001) }]), /too long/);
});

test('a long conversation is cut to the gateway limit', () => {
  const turns = Array.from({ length: 301 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `t${i}` }));
  const { messages } = buildChat(turns);
  assert.ok(messages.length <= 200);
  assert.equal(messages[0].role, 'user');
  assert.equal(messages.at(-1).content, 't300');
});

test('an empty job list from an unreachable source is not "no jobs"', () => {
  assert.equal(readJobs({ items: [], _readiness: 'half', _gaps: ['credentials not set'] }).known, false);
  assert.equal(readJobs({ items: [], _readiness: 'live' }).known, true);
  assert.deepEqual(readJobs({
    _readiness: 'live',
    items: [{ id: 5, number: 'TEST-1', customer_name: 'Test Customer', description: 'Panel', status: 'Scheduled' }, {}],
  }).items, [{ id: 'TEST-1', title: 'Test Customer', detail: 'Panel', status: 'Scheduled' }]);
});

test('a placeholder crew answer is unknown, not an empty crew', () => {
  assert.equal(readCrew({ crew: [], _readiness: 'scaffold', _scaffold: true }).known, false);
});

test('folders come before files', () => {
  assert.deepEqual(readTree({ entries: [
    { name: 'b.txt', type: 'file', size: 3, path: 'b.txt' },
    { name: 'a', type: 'dir', size: null, path: 'a' },
  ] }).map((entry) => entry.name), ['a', 'b.txt']);
});

test('the gateway reason reaches the screen', async () => {
  const { gateway } = client(json({ error: {
    type: 'phoenix_error', code: 'MISSING_FIELD', message: 'lat is required', request_id: 'req_1', retry_after: null,
  } }, 400));
  await assert.rejects(gateway.sendPunch(punch(), 't'), ({ problem }) => {
    assert.deepEqual([problem.kind, problem.code, problem.detail, problem.requestId], ['invalid', 'MISSING_FIELD', 'lat is required', 'req_1']);
    return true;
  });
});

test('each failure is told apart', async () => {
  const kinds = { 401: 'signin', 403: 'refused', 404: 'missing', 409: 'conflict', 429: 'busy', 500: 'down', 503: 'down', 504: 'timeout' };
  for (const [status, kind] of Object.entries(kinds)) {
    const { gateway } = client(json({}, Number(status), { 'Retry-After': '7' }));
    await assert.rejects(gateway.jobs('2026-12-14', 't'), ({ problem }) => problem.kind === kind && problem.retryAfter === 7, status);
  }
  const broken = client(new Response('<html>', { status: 200 }));
  await assert.rejects(broken.gateway.jobs('2026-12-14', 't'), ({ problem }) => problem.kind === 'unreadable');
  const cut = client(() => { throw new TypeError('network'); });
  await assert.rejects(cut.gateway.jobs('2026-12-14', 't'), ({ problem }) => problem.kind === 'offline');
});

test('with no signal nothing is sent', async () => {
  const { gateway, calls } = client(json({}), { isOnline: () => false });
  await assert.rejects(gateway.sendPunch(punch(), 't'), ({ problem }) => problem.kind === 'offline');
  assert.equal(calls.length, 0);
});

test('file paths are encoded', async () => {
  const { gateway, calls } = client(json({ entries: [] }));
  await gateway.files('memory', 'a b/c&d', 't');
  assert.equal(calls[0].url, 'http://127.0.0.1:1/v1/files/tree?root=memory&path=a+b%2Fc%26d');
});
