import assert from 'node:assert/strict';
import test from 'node:test';

import { GatewayProblem } from '../src/api/errors.ts';
import { sendWaiting } from '../src/field/outbox.ts';
import { DeviceFullError, recordList } from '../src/field/store.ts';
import { chainLock, listOf, memoryStorage, punch } from './helpers.js';

const STORED = { stored: true, officeId: 'office-1', keptAt: null };
const NOT_STORED = { stored: false, officeId: '', keptAt: null };
const fail = (kind) => new GatewayProblem({ kind });

function outbox(records, send, extra = {}) {
  const lock = chainLock();
  const list = listOf(records, lock);
  const calls = [];
  const run = () => sendWaiting({
    list,
    lock,
    getToken: async () => 'test-token',
    send: async (record, token) => {
      calls.push([record.id, token, record.at]);
      return send(record, calls.length);
    },
    momentOf: (record) => record.at,
    ...extra,
  });
  return { list, calls, run };
}

test('a punch made without signal is sent once when the signal returns, with its original time', async () => {
  let online = false;
  const { list, calls, run } = outbox([punch()], async () => {
    if (!online) throw fail('offline');
    return STORED;
  });
  await run();
  assert.equal(list.read()[0].state, 'waiting');
  assert.equal(list.read()[0].problem.kind, 'offline');

  online = true;
  await Promise.all([run(), run(), run()]);
  await run();
  assert.equal(calls.length, 2, 'one failed try and one send');
  assert.equal(calls[1][2], '2026-12-14T15:00:00.000Z');
  assert.equal(list.read()[0].state, 'stored');
  assert.equal(list.read()[0].at, '2026-12-14T15:00:00.000Z');
});

test('only an answer that says it was stored counts as stored', async () => {
  const { list, run } = outbox([punch()], async () => NOT_STORED);
  await run();
  assert.equal(list.read()[0].state, 'received');
  assert.notEqual(list.read()[0].sentAt, null);
});

test('a received punch is not sent again by itself', async () => {
  const { calls, run } = outbox([punch()], async () => NOT_STORED);
  await run();
  await run();
  assert.equal(calls.length, 1);
});

test('punches go in order and stop at the first one that cannot go', async () => {
  const { list, calls, run } = outbox(
    [punch({ id: 'a' }), punch({ id: 'b', action: 'out' }), punch({ id: 'c' })],
    async (record) => { if (record.id === 'b') throw fail('down'); return STORED; },
  );
  const result = await run();
  assert.deepEqual(calls.map(([id]) => id), ['a', 'b']);
  assert.equal(result.stoppedBy.kind, 'down');
  assert.deepEqual(list.read().map((p) => p.state), ['stored', 'waiting', 'waiting']);
});

test('a punch that needs a location holds the ones after it', async () => {
  const { calls, run } = outbox(
    [punch({ id: 'a', place: null, state: 'needs_place' }), punch({ id: 'b', action: 'out' })],
    async () => STORED,
  );
  await run();
  assert.equal(calls.length, 0);
});

test('a punch the gateway will not take is kept with its reason, and the rest go on', async () => {
  const { list, calls, run } = outbox([punch({ id: 'a' }), punch({ id: 'b' })], async (record) => {
    if (record.id === 'a') throw new GatewayProblem({ kind: 'invalid', detail: 'lat is required' });
    return STORED;
  });
  await run();
  assert.equal(calls.length, 2);
  const [first, second] = list.read();
  assert.equal(first.state, 'refused');
  assert.equal(first.problem.detail, 'lat is required');
  assert.equal(second.state, 'stored');
});

test('without a sign-in nothing is tried and nothing is lost', async () => {
  const { list, calls, run } = outbox([punch()], async () => STORED, {
    getToken: async () => { throw fail('signin'); },
  });
  const result = await run();
  assert.equal(calls.length, 0);
  assert.equal(result.stoppedBy.kind, 'signin');
  assert.equal(list.read()[0].state, 'waiting');
});

test('a time the office changed is recorded beside the original', async () => {
  const { list, run } = outbox([punch()], async () => ({ ...STORED, keptAt: '2026-12-14T19:30:00.000Z' }));
  await run();
  assert.equal(list.read()[0].officeTime, '2026-12-14T19:30:00.000Z');
  assert.equal(list.read()[0].at, '2026-12-14T15:00:00.000Z');
});

test('a record added while another is being sent is not lost', async () => {
  const lock = chainLock();
  const list = listOf([punch({ id: 'a' })], lock);
  await sendWaiting({
    list,
    lock,
    getToken: async () => 't',
    send: async (record) => {
      if (record.id === 'a') await list.update((all) => [...all, punch({ id: 'b' })]);
      return STORED;
    },
  });
  assert.deepEqual(list.read().map((p) => [p.id, p.state]), [['a', 'stored'], ['b', 'stored']]);
});

test('a kept list may grow and change but never lose a record', async () => {
  const list = listOf([punch({ id: 'a' }), punch({ id: 'b' })]);
  await assert.rejects(list.update((all) => all.slice(1)), /may not be dropped/);
  assert.equal(list.read().length, 2);
});

test('an unreadable list is set aside, not written over', async () => {
  const storage = memoryStorage({ list: '{"half": ' });
  const list = recordList(storage, 'list', chainLock());
  await list.update((all) => [...all, punch()]);
  assert.equal(list.read().length, 1);
  const aside = [...storage.values.keys()].find((key) => key.startsWith('list:unreadable:'));
  assert.equal(storage.values.get(aside), '{"half": ');
});

test('a full device is reported instead of swallowed', async () => {
  const storage = memoryStorage();
  storage.setItem = () => { throw new Error('QuotaExceededError'); };
  await assert.rejects(recordList(storage, 'list', chainLock()).update(() => [punch()]), DeviceFullError);
});
