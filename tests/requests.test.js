import assert from 'node:assert/strict';
import test from 'node:test';

import { GatewayProblem } from '../src/api/errors.ts';
import {
  buildAnswer, buildRequest, readAnswerReceipt, readBrief, readInbox, readLogsToSign, readMe, readMyAnswers, readRequestReceipt, readSignReceipt,
} from '../src/api/proposed-requests.ts';
import { fileCount, sendAttachments, sendsToRetry } from '../src/field/attachments.ts';
import { sendWaiting } from '../src/field/outbox.ts';
import { emptyRequest, requestFrom, requestNeeds, requestRoute, routeAsked, stepOf, unreadAnswers, withAnswers } from '../src/field/requests.ts';
import { translate } from '../src/i18n/text.ts';
import { briefToSpeech, composeBrief, inboxOrder } from '../src/office/brief.ts';
import { JOB_A, chainLock, listOf } from './helpers.js';

const NOW = new Date('2026-12-14T21:00:00Z');
const form = (change = {}) => ({ ...emptyRequest('material', JOB_A), category: 'wire', qty: 2, text: ' Two rolls of 12/2 ', ...change });
const record = (change = {}, formChange = {}) => ({ ...requestFrom(form(formChange), 'req-1', NOW, 'es'), ...change });
const live = (body) => ({ _readiness: 'live', ...body });
const answer = (change = {}) => ({ progress: 'working', reply: 'On the truck', by: 'Sample Office', decision: null, at: '2026-12-14T21:30:00Z', ...change });

test('a request says what it needs before it can be sent', () => {
  assert.deepEqual(requestNeeds(emptyRequest('help', null)), ['category']);
  assert.deepEqual(requestNeeds(form({ category: 'boxes', text: '' })), [], 'a button is enough');
  assert.deepEqual(requestNeeds(form({ category: 'other', text: ' ' })), ['words'], '"something else" needs a word, a photo or a voice note');
  assert.deepEqual(requestNeeds(form({ category: 'other', text: '', voice: [{ id: 'v', seconds: 4, lang: 'es' }] })), []);
  assert.deepEqual(requestNeeds(form({ category: 'made-up' })), ['category']);
});

test('a request is built for the office once, with its own id and the language it was said in', () => {
  const body = buildRequest(record());
  assert.deepEqual(body, {
    client_id: 'req-1', kind: 'material', category: 'wire', urgency: 'today', job_id: 'TEST-1001', qty: 2, text: 'Two rolls of 12/2',
    lang: 'es', needs_decision: false, created_at: NOW.toISOString(), photos: 0, voice_notes: 0,
  });
  const told = buildRequest(requestFrom({ ...emptyRequest('office', null), category: 'extra', needsDecision: true, qty: 7 }, 'req-2', NOW, 'en'));
  assert.deepEqual([told.needs_decision, 'qty' in told, 'job_id' in told], [true, false, false]);
  assert.equal(buildRequest(record({}, { needsDecision: true })).needs_decision, false, 'only "tell the office" can ask for a decision');
});

test('a request is stored only when a live answer says so and names it', () => {
  assert.equal(readRequestReceipt(live({ stored: true, request_id: 'request_1' })).stored, true);
  assert.equal(readRequestReceipt(live({ stored: true })).stored, false);
  assert.equal(readRequestReceipt({ stored: true, request_id: 'request_1' }).stored, false);
  assert.equal(readRequestReceipt({ _readiness: 'scaffold', stored: true, request_id: 'request_1' }).stored, false);
});

test('the five steps: on this phone, sent, seen, being handled, done', () => {
  assert.equal(stepOf(record()), 'here');
  assert.equal(stepOf(record({ state: 'received' })), 'not_stored', 'an answer that stored nothing is never shown as sent');
  assert.equal(stepOf(record({ state: 'refused' })), 'refused');
  const stored = record({ state: 'stored', officeId: 'request_1' });
  assert.equal(stepOf(stored), 'sent');
  assert.equal(stepOf(withAnswers([stored], new Map([['req-1', answer({ progress: 'seen' })]]))[0]), 'seen');
  assert.equal(stepOf({ ...stored, answer: answer({ progress: 'done' }) }), 'done');
});

test('the office\'s answer goes on the request it belongs to and never moves it backward', () => {
  const stored = record({ state: 'stored', officeId: 'request_1' });
  const { known, answers } = readMyAnswers(live({ items: [
    { client_id: 'req-1', status: 'working', reply: 'On the truck', replied_by: 'Sample Office', updated_at: '2026-12-14T21:30:00Z' },
    { client_id: 'someone-else', status: 'done', updated_at: '2026-12-14T21:30:00Z' },
    { client_id: 'req-9', status: 'made-up', updated_at: '2026-12-14T21:30:00Z' },
  ] }));
  assert.equal(known, true);
  assert.equal(answers.size, 2);
  const [answered] = withAnswers([stored], answers);
  assert.deepEqual([answered.answer.progress, answered.answer.reply, answered.answer.by], ['working', 'On the truck', 'Sample Office']);
  const late = new Map([['req-1', answer({ progress: 'seen', at: '2026-12-14T21:10:00Z' })]]);
  assert.equal(withAnswers([answered], late)[0].answer.progress, 'working');
  assert.equal(withAnswers([record()], answers)[0].answer, undefined, 'no answer is shown for a request the office never stored');
  assert.equal(readMyAnswers({ items: [{ client_id: 'req-1', status: 'done', updated_at: '2026-12-14T21:30:00Z' }] }).known, false);
  assert.equal(unreadAnswers([answered], ''), 1);
  assert.equal(unreadAnswers([answered], '2026-12-14T21:30:00Z'), 0);
});

test('a request the office refuses is kept with the reason and blocks nothing', async () => {
  const lock = chainLock();
  const list = listOf([record({ id: 'a' }), record({ id: 'b' })], lock);
  await sendWaiting({
    list, lock, getToken: async () => 't',
    send: async (each) => {
      if (each.id === 'a') throw new GatewayProblem({ kind: 'invalid', detail: 'category' });
      return readRequestReceipt(live({ stored: true, request_id: 'request_2' }));
    },
  });
  assert.deepEqual(list.read().map((each) => stepOf(each)), ['refused', 'sent']);
});

const sending = (records, send) => {
  const lock = chainLock();
  const list = listOf(records, lock);
  const read = [];
  const run = () => sendAttachments({
    list, lock, kind: 'voice', files: (each) => each.form.voice, sends: (each) => each.voiceSends,
    withSends: (each, voiceSends) => ({ ...each, voiceSends }),
    read: async (id) => { read.push(id); return id === 'gone' ? null : new Blob(['sound'], { type: 'audio/webm' }); },
    send, getToken: async () => 't',
  });
  return { list, read, run };
};
const voiced = (ids, change = {}) => record({ state: 'stored', officeId: 'request_1', ...change }, { voice: ids.map((id) => ({ id, seconds: 5, lang: 'es' })) });

test('voice notes go only after the office has stored what they belong to', async () => {
  const { read, run } = sending([voiced(['v1'], { state: 'waiting', officeId: '' })], async () => { throw new Error('not reached'); });
  assert.deepEqual(await run(), { sent: 0, stoppedBy: null });
  assert.deepEqual(read, []);
});

test('with no route for voice notes each stays on the phone, is asked once, and says why', async () => {
  let asked = 0;
  const { list, run } = sending([voiced(['v1', 'v2'])], async () => { asked += 1; throw new GatewayProblem({ kind: 'missing', status: 404 }); });
  const result = await run();
  assert.equal(asked, 1);
  assert.equal(result.stoppedBy.kind, 'missing');
  const [kept] = list.read();
  assert.deepEqual(fileCount(kept.form.voice, kept.voiceSends), { atOffice: 0, total: 2, stuck: 0, noRoute: 1 });
});

test('a voice note counts as at the office only when the office says it stored it', async () => {
  const answers = [{ stored: true, officeId: 'voice_1' }, { stored: false, officeId: '' }];
  const { list, run } = sending([voiced(['v1', 'v2', 'gone'])], async () => answers.shift());
  await run();
  const [kept] = list.read();
  assert.deepEqual(Object.values(kept.voiceSends).map((each) => each.state), ['stored', 'received', 'refused']);
  assert.deepEqual(fileCount(kept.form.voice, kept.voiceSends), { atOffice: 1, total: 3, stuck: 2, noRoute: 0 });
});

// ── the office's side ────────────────────────────────────────────────────────

const row = (change = {}) => ({
  request_id: 'request_1', kind: 'material', category: 'wire', urgency: 'now', job_title: 'Test Customer Alpha', qty: 2,
  text: 'Dos rollos de 12/2', lang: 'es', needs_decision: false, created_at: '2026-12-14T20:10:00Z', by_name: 'Sample Tech', ...change,
});

test('the inbox reads only what a live answer holds, and an unknown code is "something else"', () => {
  const inbox = readInbox(live({ items: [row(), row({ request_id: 'request_2', category: 'made-up' }), row({ request_id: '' }), row({ request_id: 'request_3', kind: 'made-up' })] }));
  assert.deepEqual([inbox.known, inbox.items.length, inbox.items[1].category], [true, 2, 'other']);
  assert.equal(readInbox({ items: [row()] }).known, false);
});

test('the inbox is worked in order: decisions, then the most urgent, then the oldest', () => {
  const { items } = readInbox(live({ items: [
    row({ request_id: 'tomorrow', urgency: 'tomorrow' }),
    row({ request_id: 'now-late', created_at: '2026-12-14T20:40:00Z' }),
    row({ request_id: 'now-early' }),
    row({ request_id: 'decide', kind: 'office', category: 'extra', urgency: 'today', needs_decision: true }),
    row({ request_id: 'decided', kind: 'office', category: 'extra', urgency: 'tomorrow', needs_decision: true, status: 'seen', decision: 'yes', updated_at: '2026-12-14T20:50:00Z' }),
  ] }));
  assert.deepEqual(inboxOrder(items).map((item) => item.id), ['decide', 'now-early', 'now-late', 'tomorrow', 'decided']);
});

test('an answer says who only through the sign-in, and counts only when the office stored it', () => {
  assert.deepEqual(buildAnswer('answer-1', { progress: 'working', reply: ' On the truck ' }), { client_id: 'answer-1', status: 'working', reply: 'On the truck' });
  assert.deepEqual(buildAnswer('answer-2', { decision: 'call' }), { client_id: 'answer-2', decision: 'call' });
  assert.throws(() => buildAnswer('answer-3', { reply: '  ' }));
  assert.equal(readAnswerReceipt(live({ stored: true })), true);
  assert.equal(readAnswerReceipt(live({ stored: false })), false);
  assert.equal(readAnswerReceipt({ stored: true }), false);
});

test('a log is signed only when the office says it is approved, which the gateway does not do yet', () => {
  assert.equal(readSignReceipt({ log_id: 'log_1', approved: false, _readiness: 'scaffold', _scaffold: true }), false, 'the answer the gateway gives today');
  assert.equal(readSignReceipt({ log_id: 'log_1', approved: true, _readiness: 'scaffold', _scaffold: true }), false);
  assert.equal(readSignReceipt(live({ log_id: 'log_1', approved: true })), true);
  const logs = readLogsToSign(live({ logs: [{ log_id: 'log_1', worker_name: 'Sample Tech', job_id: 'TEST-1001', log_date: '2026-12-14', hours: 7.5, work_performed: 'Sample work' }, { worker_name: 'no id' }] }));
  assert.deepEqual([logs.items.length, logs.items[0].signedBy], [1, '']);
});

test('the role comes from the office or not at all', () => {
  assert.deepEqual(readMe(live({ name: 'Sample Lead', role: 'lead' })).items, [{ name: 'Sample Lead', role: 'lead' }]);
  assert.equal(readMe(live({ name: 'Sample', role: 'boss' })).known, false);
  assert.equal(readMe({ name: 'Sample', role: 'owner' }).known, false);
});

const facts = (change = {}) => readBrief(live({
  as_of: NOW.toISOString(),
  crew: [
    { name: 'Sample Tech', status: 'in', since: '2026-12-14T14:00:00Z', minutes_today: 420, job_title: 'Test Customer Alpha', log_in: true },
    { name: 'Sample Helper', status: 'out', minutes_today: 480, log_in: false },
    { name: 'Sample Apprentice', status: 'none', minutes_today: 0, log_in: false },
  ],
  photos: 2, voice_notes: 1,
  finished: [{ task: 'Can lights', qty: 8 }, { task: 'can lights', qty: 4 }, { task: 'Panel make-up', qty: 0 }],
  requests: [
    row(),
    row({ request_id: 'decide', kind: 'office', category: 'extra', urgency: 'today', needs_decision: true, text: 'Two more outlets?' }),
    row({ request_id: 'done', status: 'done', updated_at: '2026-12-14T20:30:00Z' }),
  ],
  ...change,
})).items[0];
const t = (key, values) => translate('en', key, values);

test('the brief is sentences made from the counts, and nothing else', () => {
  const brief = composeBrief(facts(), t, NOW);
  assert.deepEqual(brief.today, [
    '2 of 3 people clocked in today. 1 is still on the clock.',
    '1 daily log is in.',
    'Finished work logged: 12 can lights and panel make-up.',
    'Photos in: 2. Voice notes in: 1.',
    '1 request was handled.',
  ]);
  assert.deepEqual(brief.stuck, [
    'Sample Tech at Test Customer Alpha needs: Wire or cable. Waiting 50 minutes and nobody has seen it.',
    'Sample Helper clocked out without a daily log.',
  ]);
  assert.deepEqual(brief.decide.map((each) => each.text), ['Sample Tech at Test Customer Alpha: Customer wants extra work.']);
  assert.match(briefToSpeech(brief, t), /^Today\. 2 of 3 people.*Needs your decision\. Sample Tech at Test Customer Alpha: Customer wants extra work\. Two more outlets\?$/);
});

test('a quiet day reads as a quiet day, in Spanish too', () => {
  const quiet = composeBrief(facts({ crew: [], finished: [], photos: 0, voice_notes: 0, requests: [] }), (key, values) => translate('es', key, values), NOW);
  assert.deepEqual(quiet, { today: ['Nadie ha marcado entrada hoy.', 'Llegaron 0 reportes diarios.'], stuck: [], decide: [] });
  assert.equal(readBrief({ as_of: NOW.toISOString(), crew: [] }).known, false);
  assert.equal(readBrief(live({ crew: [] })).items.length, 0, 'facts without their time are not shown');
});

test('a long shift and an open request are called out', () => {
  const brief = composeBrief(facts({
    crew: [{ name: 'Sample Tech', status: 'in', minutes_today: 13 * 60, log_in: false }],
    requests: [row({ urgency: 'now', status: 'working', updated_at: '2026-12-14T20:20:00Z', created_at: '2026-12-14T19:00:00Z' })],
  }), t, NOW);
  assert.deepEqual(brief.stuck, [
    'Sample Tech at Test Customer Alpha needs: Wire or cable. Open for 2 hours.',
    'Sample Tech has been on the clock more than 13 hours.',
  ]);
});

test('"try again" sends every file that is not at the office, voice notes too, and leaves a stored one alone', () => {
  const problem = { kind: 'invalid' };
  const again = sendsToRetry({
    a: { state: 'stored', officeId: 'voice_1', problem: null },
    b: { state: 'refused', officeId: '', problem },
    c: { state: 'received', officeId: '', problem: null },
  });
  assert.deepEqual(Object.values(again).map((each) => [each.state, each.problem]), [['stored', null], ['waiting', null], ['waiting', null]]);
  assert.equal(sendsToRetry(undefined), undefined);
});

test('whether the office can take a request is known before the form is filled in', () => {
  const noRoute = new GatewayProblem({ kind: 'missing', status: 404 }).problem;
  assert.equal(requestRoute([], noRoute), 'none', 'the office answered that it has no such route');
  assert.equal(requestRoute([], 'answered'), 'open');
  assert.equal(requestRoute([], null), 'unknown', 'nothing asked yet, so nothing is claimed');
  assert.equal(requestRoute([], new GatewayProblem({ kind: 'offline' }).problem), 'unknown', 'no signal says nothing about the office');
  assert.equal(requestRoute([record({ state: 'waiting', problem: noRoute })], null), 'none', 'an earlier request already met the missing route');
  assert.equal(requestRoute([record({ state: 'stored', officeId: 'request_1' })], noRoute), 'none', 'the newest answer counts');
  assert.equal(requestRoute([record({ state: 'stored', officeId: 'request_1' })], null), 'open');
});

test('an answer on the requests route that is not live opens nothing', () => {
  assert.equal(routeAsked({ status: 'ready', data: { known: false }, problem: null }), null, 'answered without live data: nothing is claimed');
  assert.equal(routeAsked({ status: 'ready', data: { known: true }, problem: null }), 'answered');
  assert.equal(routeAsked({ status: 'loading', data: null, problem: null }), null);
  const noRoute = new GatewayProblem({ kind: 'missing', status: 404 }).problem;
  assert.equal(routeAsked({ status: 'problem', data: null, problem: noRoute }), noRoute);
});
