// One real request per feature, through the app's own client, to a gateway that
// is running on this machine. See tests/live/serve_gateway.py.
// LIVE_GATEWAY=http://127.0.0.1:9351 LIVE_GATEWAY_SECURED=http://127.0.0.1:9353 node --test tests/live/gateway.live.js
import assert from 'node:assert/strict';
import test from 'node:test';

import { createGatewayClient } from '../../src/api/client.ts';
import { dayKey } from '../../src/field/worktime.ts';
import { testToken } from '../browser/identity.js';
import { JOB_A, JOB_B, logRecord, punch } from '../helpers.js';

const here = (name) => {
  const address = process.env[name];
  assert.match(address ?? '', /^http:\/\/127\.0\.0\.1:\d+$/, `${name} must be a gateway on this machine`);
  return address;
};
const gateway = createGatewayClient({ base: here('LIVE_GATEWAY') });
const secured = createGatewayClient({ base: here('LIVE_GATEWAY_SECURED') });
const problem = (kind, status) => ({ problem: found }) => {
  assert.deepEqual([found.kind, found.status], [kind, status], JSON.stringify(found));
  return true;
};

test('clock in and clock out are accepted, and the gateway says it stores neither', async () => {
  for (const action of ['in', 'out']) {
    assert.equal((await gateway.sendPunch(punch({ action }), testToken())).stored, false);
  }
});

test('a job switch is accepted as one request', async () => {
  const change = punch({ action: 'switch', reason: 'switch', fromJob: JOB_A, job: JOB_B });
  assert.equal((await gateway.sendPunch(change, testToken())).stored, false);
  await assert.rejects(gateway.sendPunch(change, 'not-a-token'), problem('signin', 401));
});

test('a daily log is accepted, and the gateway says it does not store it', async () => {
  assert.equal((await gateway.sendLog(logRecord(), testToken())).stored, false);
});

test('a clock request without a good sign-in is refused', async () => {
  await assert.rejects(gateway.sendPunch(punch(), 'not-a-token'), problem('signin', 401));
  await assert.rejects(gateway.sendPunch(punch(), testToken(Date.now() - 3 * 3_600_000)), problem('signin', 401));
});

test('chat answers the last question of a whole conversation', async () => {
  const answer = await gateway.chat([
    { role: 'user', content: 'first question' },
    { role: 'assistant', content: 'first answer' },
    { role: 'user', content: 'second question' },
  ]);
  assert.match(answer, /second question/);
});

test('a model failure comes back as a problem with the gateway words', async () => {
  await assert.rejects(gateway.chat([{ role: 'user', content: 'force upstream error' }]), ({ problem: found }) => {
    assert.ok(['down', 'timeout'].includes(found.kind), JSON.stringify(found));
    assert.ok(found.detail && found.code && found.requestId, JSON.stringify(found));
    return true;
  });
});

test('today\'s jobs are read, and another day is truly empty', async () => {
  const today = await gateway.jobs(dayKey(new Date()), testToken());
  assert.equal(today.known, true);
  assert.deepEqual(today.items.map((job) => job.id), ['FAKE-1001', 'FAKE-1002']);
  assert.deepEqual(await gateway.jobs('2001-01-01', testToken()).then(({ known, items }) => [known, items.length]), [true, 0]);
});

test('folders and files are read, and a way out of the folder is refused', async () => {
  const start = await gateway.files('phoenix_home', '', testToken());
  assert.ok(start.some((entry) => entry.folder && entry.name === 'shop'));
  assert.deepEqual((await gateway.files('phoenix_home', 'shop', testToken())).map((entry) => entry.path), ['shop/torque-values.md']);
  assert.match((await gateway.file('phoenix_home', 'shop/torque-values.md', testToken())).content, /^# Torque values/);
  await assert.rejects(gateway.files('phoenix_home', '../..', testToken()), ({ problem: found }) => found.kind === 'invalid' && found.status >= 400);
});

test('who is where is not known yet', async () => {
  assert.equal((await gateway.crew(testToken())).known, false);
});

test('a secured gateway takes the worker\'s punches and logs but not the reads', async () => {
  assert.equal((await secured.sendPunch(punch(), testToken())).stored, false);
  assert.equal((await secured.sendLog(logRecord(), testToken())).stored, false);
  await assert.rejects(secured.jobs(dayKey(new Date()), testToken()), problem('signin', 401));
  await assert.rejects(secured.files('memory', '', testToken()), problem('signin', 401));
  await assert.rejects(secured.crew(testToken()), problem('signin', 401));
});
