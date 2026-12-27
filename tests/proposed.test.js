import assert from 'node:assert/strict';
import test from 'node:test';

import { createGatewayClient } from '../src/api/client.ts';
import {
  PROPOSED_ROUTES, buildIdea, readBilling, readIdeaReceipt, readLesson, readLessons, readPerformance, readReview, readWeather, safeLink,
} from '../src/api/proposed.ts';

function client(answer) {
  const calls = [];
  const gateway = createGatewayClient({
    base: 'http://127.0.0.1:1',
    isOnline: () => true,
    fetch: async (url, init) => {
      calls.push({ url, ...init, body: init.body ? JSON.parse(init.body) : undefined });
      return typeof answer === 'function' ? answer(url, init) : answer;
    },
  });
  return { gateway, calls };
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const live = (body) => ({ _readiness: 'live', ...body });

// Made-up text. It teaches nothing and is never shown by the app.
const LESSON = {
  id: 'lesson-1', day: '2026-12-15', kind: 'safety', title: 'Sample lesson title', body: 'Sample lesson body.',
  source: 'Sample source', link: 'https://example.com/source', question: 'Sample question?',
  choices: ['First', 'Second', 'Third'], answer: 1, explanation: 'Sample explanation.', field_note: 'Sample note.',
};

test('a lesson is shown only when the gateway says it is live', () => {
  assert.equal(readLesson(live({ lesson: LESSON })).known, true);
  for (const body of [{ lesson: LESSON }, { _readiness: 'scaffold', lesson: LESSON }, live({ _mock: true, lesson: LESSON }), live({ _scaffold: true, lesson: LESSON }), null]) {
    assert.equal(readLesson(body).known, false);
  }
  assert.deepEqual(readLesson(live({ lesson: null })), { known: true, items: [], total: 0, gaps: [] });
});

test('a lesson is read field by field, and its question only when it can be marked', () => {
  const [lesson] = readLesson(live({ lesson: LESSON })).items;
  assert.deepEqual(lesson, {
    id: 'lesson-1', day: '2026-12-15', kind: 'safety', title: 'Sample lesson title', body: 'Sample lesson body.',
    source: 'Sample source', link: 'https://example.com/source', question: 'Sample question?',
    choices: ['First', 'Second', 'Third'], answer: 1, explanation: 'Sample explanation.', fieldNote: 'Sample note.',
  });
  for (const broken of [{ answer: 3 }, { answer: -1 }, { answer: 1.5 }, { answer: '1' }, { choices: ['Only one'] }, { question: ' ' }]) {
    const [unasked] = readLesson(live({ lesson: { ...LESSON, ...broken } })).items;
    assert.deepEqual([unasked.question, unasked.choices, unasked.answer, unasked.explanation], ['', [], null, '']);
  }
  assert.equal(readLesson(live({ lesson: { ...LESSON, kind: 'gossip' } })).items[0].kind, 'code');
  assert.equal(readLesson(live({ lesson: { ...LESSON, day: 'tomorrow' } })).items[0].day, '');
  for (const empty of [{ id: '' }, { title: ' ' }, { body: null }]) {
    assert.deepEqual(readLesson(live({ lesson: { ...LESSON, ...empty } })).items, []);
  }
});

test('only a plain https address is passed on as a link', () => {
  assert.equal(safeLink('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  for (const bad of ['javascript:alert(1)', 'http://example.com', 'data:text/html,x', '//example.com', 'example.com', 'https://user:pass@example.com', '', null, 7]) {
    assert.equal(safeLink(bad), null, String(bad));
  }
  assert.equal(readLesson(live({ lesson: { ...LESSON, link: 'javascript:alert(1)' } })).items[0].link, null);
});

test('earlier lessons leave out the ones that cannot be read, and say how many there are', () => {
  const result = readLessons(live({ items: [LESSON, { id: 'x' }, 'text', null, { ...LESSON, id: 'lesson-2' }], _meta: { totalCount: 40 } }));
  assert.deepEqual(result.items.map((lesson) => lesson.id), ['lesson-1', 'lesson-2']);
  assert.equal(result.total, 40);
  assert.equal(readLessons({ items: [LESSON] }).known, false);
});

test('the weather is read as the office sent it, and a missing number stays missing', () => {
  const [weather] = readWeather(live({ weather: {
    place: 'Sample Town', summary: 'Cold and clear', high_f: 41, low_f: 20, at_start_f: 28, alerts: ['Ice early', ''], read_at: '2026-12-15T12:00:00Z',
  } })).items;
  assert.deepEqual(weather, {
    place: 'Sample Town', summary: 'Cold and clear', high: 41, low: 20, atStart: 28, alerts: ['Ice early'], readAt: '2026-12-15T12:00:00Z',
  });
  const [bare] = readWeather(live({ weather: { summary: 'Windy', high_f: 'hot', read_at: 'soon' } })).items;
  assert.deepEqual([bare.high, bare.low, bare.atStart, bare.readAt], [null, null, null, '']);
  assert.deepEqual(readWeather(live({ weather: { high_f: 50 } })).items, []);
  assert.equal(readWeather({ weather: { summary: 'Windy' } }).known, false);
});

test('a review record keeps what the office wrote, and counts it did not send stay unknown', () => {
  const [review] = readReview(live({ review: {
    kind: 'apprentice', next_review: '2027-03-01', since: '2026-09-01', days_worked: 60, logs: 58,
    notes: [{ tone: 'improve', text: 'Sample thing to work on' }, { tone: 'good', text: 'Sample good thing' }, { tone: 'good', text: ' ' }],
  } })).items;
  assert.deepEqual(review, {
    kind: 'apprentice', next: '2027-03-01', since: '2026-09-01', daysWorked: 60, logs: 58, goalsSet: null, goalsMet: null,
    notes: [{ tone: 'improve', text: 'Sample thing to work on' }, { tone: 'good', text: 'Sample good thing' }],
  });
  assert.equal(readReview(live({ review: { kind: 'other', next_review: 'soon' } })).items[0].kind, 'licensed');
  assert.deepEqual(readReview(live({ review: null })).items, []);
  assert.equal(readReview({ review: {} }).known, false);
});

test('billing lines and crew counts are read without inventing a number', () => {
  const billing = readBilling(live({ jobs: [
    { job_id: 'TEST-1001', title: 'Test Customer Alpha', items: [
      { task: 'Can lights', billed: 100, logged: 120, logged_by: [{ name: 'Sample Tech', qty: 70 }, { name: 'Sample Helper', qty: 50 }, { qty: 3 }, { name: 'Sample Lead' }, { name: 'Sample Lead', qty: 'many' }] },
      { task: 'Switch legs', billed: 12 },
      { billed: 1, logged: 1 },
    ] },
    { title: 'No number' },
  ] }));
  assert.deepEqual(billing.items, [{ id: 'TEST-1001', title: 'Test Customer Alpha', lines: [
    { task: 'Can lights', billed: 100, logged: 120, by: [{ name: 'Sample Tech', qty: 70 }, { name: 'Sample Helper', qty: 50 }] },
    { task: 'Switch legs', billed: 12, logged: null, by: [] },
  ] }]);
  assert.equal(readBilling({ jobs: [] }).known, false);

  const crew = readPerformance(live({ people: [{ name: 'Sample Tech', days_worked: 5, logs: 4, hours: 41.5, looks: 1 }, { name: 'Sample Helper' }, { logs: 2 }] }));
  assert.deepEqual(crew.items, [
    { name: 'Sample Tech', daysWorked: 5, logs: 4, hours: 41.5, looks: 1 },
    { name: 'Sample Helper', daysWorked: null, logs: null, hours: null, looks: null },
  ]);
});

test('an idea carries the problem, the fix and nothing that says who wrote it', async () => {
  const idea = { id: 'idea-1', issue: ' Material is not staged ', solution: ' Pull it the night before ', state: 'waiting' };
  assert.deepEqual(buildIdea(idea), { client_id: 'idea-1', issue: 'Material is not staged', solution: 'Pull it the night before' });
  assert.throws(() => buildIdea({ ...idea, solution: '  ' }), /way to fix/);
  assert.throws(() => buildIdea({ ...idea, issue: '' }), /way to fix/);

  const { gateway, calls } = client(json(live({ stored: true, idea_id: 'office-9' })));
  assert.deepEqual(await gateway.sendIdea(idea), { stored: true, officeId: 'office-9' });
  assert.equal(calls[0].url, `http://127.0.0.1:1${PROPOSED_ROUTES.ideas}`);
  assert.equal(calls[0].method, 'POST');
  assert.equal('Authorization' in calls[0].headers, false, 'an idea is sent without the sign-in');
  assert.deepEqual(Object.keys(calls[0].body).sort(), ['client_id', 'issue', 'solution']);

  assert.equal(readIdeaReceipt({ stored: true, idea_id: 'x' }).stored, false, 'not live is not stored');
  assert.equal(readIdeaReceipt(live({ stored: true })).stored, false, 'no number is not stored');
});

test('each read asks its own route with the sign-in, and a gateway without the route is a "missing" problem', async () => {
  const { gateway, calls } = client(() => json(live({})));
  await gateway.lesson('2026-12-15', 'test-token');
  await gateway.lessons('test-token');
  await gateway.weather('2026-12-15', 'test-token');
  await gateway.review('test-token');
  await gateway.billing('2026-12-14', '2026-12-20', 'test-token');
  await gateway.performance('2026-12-14', '2026-12-20', 'test-token');
  assert.deepEqual(calls.map((call) => call.url.replace('http://127.0.0.1:1', '')), [
    '/v1/learn/today?day=2026-12-15',
    '/v1/learn/lessons',
    '/v1/weather/today?day=2026-12-15',
    '/v1/me/review',
    '/v1/office/billing?from=2026-12-14&to=2026-12-20',
    '/v1/office/performance?from=2026-12-14&to=2026-12-20',
  ]);
  for (const call of calls) {
    assert.equal(call.method, 'GET');
    assert.equal(call.headers.Authorization, 'Bearer test-token');
  }

  const missing = client(json({ error: { code: 'NOT_FOUND', message: 'Not Found' } }, 404)).gateway;
  for (const ask of [() => missing.lesson('2026-12-15', 't'), () => missing.review('t'), () => missing.billing('a', 'b', 't'), () => missing.sendIdea({ id: 'i', issue: 'a', solution: 'b', state: 'waiting' })]) {
    await assert.rejects(ask, ({ problem }) => problem.kind === 'missing' && problem.status === 404);
  }
  const refused = client(json({ error: { code: 'FORBIDDEN' } }, 403)).gateway;
  await assert.rejects(refused.billing('a', 'b', 't'), ({ problem }) => problem.kind === 'refused');
});
