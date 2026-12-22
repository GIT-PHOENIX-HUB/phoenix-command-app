// One real request per feature, through the app's own client, to a gateway that
// is running on this machine. See tests/live/serve_gateway.py.
// LIVE_GATEWAY=http://127.0.0.1:9351 LIVE_GATEWAY_SECURED=http://127.0.0.1:9353
// LIVE_DATA=<data folder> LIVE_DATA_SECURED=<data folder of the secured one> node --test tests/live/gateway.live.js
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { createGatewayClient } from '../../src/api/client.ts';
import { dayKey } from '../../src/field/worktime.ts';
import { JOB_A, JOB_B, logRecord, punch } from '../helpers.js';

const here = (name) => {
  const address = process.env[name];
  assert.match(address ?? '', /^http:\/\/127\.0\.0\.1:\d+$/, `${name} must be a gateway on this machine`);
  return address;
};
const gateway = createGatewayClient({ base: here('LIVE_GATEWAY') });
const secured = createGatewayClient({ base: here('LIVE_GATEWAY_SECURED') });
const tokens = async (name) => JSON.parse(await readFile(`${process.env[name]}/tokens.json`, 'utf8'));
const { worker, expired } = await tokens('LIVE_DATA');
const { worker: securedWorker } = await tokens('LIVE_DATA_SECURED');
const problem = (kind, status) => ({ problem: found }) => {
  assert.deepEqual([found.kind, found.status], [kind, status], JSON.stringify(found));
  return true;
};

// The office keeps these, so each run needs a new data folder.
const day = [
  punch({ id: 'day-1' }),
  punch({ id: 'day-2', action: 'switch', reason: 'switch', fromJob: JOB_A, job: JOB_B, at: '2026-12-14T18:00:00.000Z' }),
  punch({ id: 'day-3', action: 'out', reason: 'shift_end', job: JOB_B, at: '2026-12-14T23:00:00.000Z' }),
];

test('clock in, a job switch and clock out are stored, with the time they were pressed', async () => {
  for (const record of day) {
    const receipt = await gateway.sendPunch(record, worker);
    assert.deepEqual([receipt.stored, receipt.keptAt], [true, record.at]);
  }
});

test('sent again after a lost answer, a record is the same record', async () => {
  for (const record of day) {
    const [first, again] = [await gateway.sendPunch(record, worker), await gateway.sendPunch(record, worker)];
    assert.ok(first.officeId);
    assert.deepEqual(again, first);
  }
});

test('a punch that does not fit, and another punch under a used number, are refused', async () => {
  await assert.rejects(gateway.sendPunch(punch({ id: 'day-4', action: 'out', reason: 'shift_end', at: '2026-12-14T23:30:00.000Z' }), worker), problem('conflict', 409));
  await assert.rejects(gateway.sendPunch(punch({ id: 'day-1', at: '2026-12-14T15:01:00.000Z' }), worker), problem('conflict', 409));
});

test('a daily log is stored once', async () => {
  const first = await gateway.sendLog(logRecord(), worker);
  assert.equal(first.stored, true);
  assert.deepEqual(await gateway.sendLog(logRecord(), worker), first);
});

test('a clock request without a good sign-in is refused', async () => {
  await assert.rejects(gateway.sendPunch(punch(), 'not-a-token'), problem('signin', 401));
  await assert.rejects(gateway.sendPunch(punch(), expired), problem('signin', 401));
  await assert.rejects(gateway.sendPunch(punch(), `${worker.slice(0, -8)}AAAAAAAA`), problem('signin', 401));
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
  const today = await gateway.jobs(dayKey(new Date()), worker);
  assert.equal(today.known, true);
  assert.deepEqual(today.items.map((job) => job.id), ['FAKE-1001', 'FAKE-1002']);
  assert.deepEqual(await gateway.jobs('2001-01-01', worker).then(({ known, items }) => [known, items.length]), [true, 0]);
});

test('folders and files are read, and a way out of the folder is refused', async () => {
  const start = await gateway.files('phoenix_home', '', worker);
  assert.ok(start.some((entry) => entry.folder && entry.name === 'shop'));
  assert.deepEqual((await gateway.files('phoenix_home', 'shop', worker)).map((entry) => entry.path), ['shop/torque-values.md']);
  assert.match((await gateway.file('phoenix_home', 'shop/torque-values.md', worker)).content, /^# Torque values/);
  await assert.rejects(gateway.files('phoenix_home', '../..', worker), ({ problem: found }) => found.kind === 'invalid' && found.status >= 400);
});

test('who is where is not known yet', async () => {
  assert.equal((await gateway.crew(worker)).known, false);
});

test('a secured gateway takes the worker\'s punches and logs but not the reads', async () => {
  assert.equal((await secured.sendPunch(punch(), securedWorker)).stored, true);
  assert.equal((await secured.sendLog(logRecord(), securedWorker)).stored, true);
  await assert.rejects(secured.jobs(dayKey(new Date()), securedWorker), problem('signin', 401));
  await assert.rejects(secured.files('memory', '', securedWorker), problem('signin', 401));
  await assert.rejects(secured.crew(securedWorker), problem('signin', 401));
});
