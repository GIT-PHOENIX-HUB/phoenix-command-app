import assert from 'node:assert/strict';
import test from 'node:test';

import { GatewayProblem } from '../src/api/errors.ts';
import { problemFromResponse } from '../src/api/errors.ts';
import { sendWaiting } from '../src/field/outbox.ts';
import { buildTimePunch } from '../src/api/contracts.ts';
import { clockState, freezeLook, heldPunches, needsLook, weekDays } from '../src/field/timeclock.ts';
import { DeviceFullError, leaseLock, recordList } from '../src/field/store.ts';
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

/** What the office answers when a punch does not fit the ones it has. */
const doesNotFit = () => new GatewayProblem(problemFromResponse(409, {
  error: {
    code: 'STATE_MISMATCH',
    message: 'Already clocked in at this time.',
    request_id: 'req_1',
    context: { rule: 'already_in', last: { action: 'in', punched_at: '2026-12-14T13:30:00.000Z', job_id: 'TEST-1009' } },
  },
}, null));

const shift = (day, name) => [
  punch({ id: `${name}-in`, at: `2026-12-${day}T15:00:00.000Z` }),
  punch({ id: `${name}-break`, action: 'out', reason: 'break_start', at: `2026-12-${day}T19:00:00.000Z` }),
  punch({ id: `${name}-back`, reason: 'break_end', at: `2026-12-${day}T20:00:00.000Z` }),
  punch({ id: `${name}-out`, action: 'out', reason: 'shift_end', at: `2026-12-${day}T23:00:00.000Z` }),
];

test('after the office answers 409 the rest of that shift is not sent, and the next shift is', async () => {
  let fits = false;
  const { list, calls, run } = outbox([...shift(14, 'mon'), ...shift(15, 'tue')], async (record) => {
    if (record.id === 'mon-break' && !fits) throw doesNotFit();
    return STORED;
  }, { holds: heldPunches });
  await run();
  await run();
  assert.deepEqual(calls.map(([id]) => id), ['mon-in', 'mon-break', 'tue-in', 'tue-break', 'tue-back', 'tue-out']);
  const punches = list.read();
  assert.deepEqual(punches.slice(0, 4).map((p) => p.state), ['stored', 'refused', 'waiting', 'waiting']);
  assert.deepEqual([...heldPunches(punches)], ['mon-back', 'mon-out']);

  fits = true;
  await list.update((all) => all.map((p) => (p.id === 'mon-break' ? { ...p, state: 'waiting', problem: null } : p)));
  calls.length = 0;
  await run();
  assert.deepEqual(calls.map(([id]) => id), ['mon-break', 'mon-back', 'mon-out'], 'sent again in order');
  assert.ok(list.read().every((p) => p.state === 'stored'));
});

test('a 409 keeps the worker\'s punch, marks it, and says what the office has', async () => {
  const { list, run } = outbox([punch({ id: 'a' }), punch({ id: 'b', action: 'out', reason: 'shift_end', at: '2026-12-14T23:00:00.000Z' })], async (record) => {
    if (record.id === 'b') throw doesNotFit();
    return STORED;
  }, { holds: heldPunches });
  await run();
  const [, kept] = list.read();
  assert.deepEqual([kept.at, kept.state, needsLook(kept)], ['2026-12-14T23:00:00.000Z', 'refused', true]);
  assert.deepEqual(kept.problem.office, { action: 'in', at: '2026-12-14T13:30:00.000Z', job: 'TEST-1009', id: null });
  assert.deepEqual([clockState(list.read()).status, clockState(list.read()).since], ['in', '2026-12-14T13:30:00.000Z'], 'what the office has');
  const [monday] = weekDays(list.read(), new Date('2026-12-15T16:00:00.000Z'));
  assert.deepEqual([monday.hours, monday.looks], [8, 1]);
});

test('a 409 without the office\'s last punch is still shown as one', () => {
  const answer = (last) => problemFromResponse(409, { error: { code: 'STATE_MISMATCH', message: 'm', context: { last } } }, null);
  assert.equal(answer(null).office, null, 'the office has no punch before it');
  assert.equal(answer(undefined).office, undefined, 'the office did not say');
  assert.equal(answer({ action: 'in' }).office, undefined);
});

test('a clock-out after the clock was set back is kept through a 409 and goes when it is sent again', async () => {
  let takes = false;
  const { list, run } = outbox([
    punch({ id: 'in', at: '2026-12-14T21:00:00.000Z' }),
    punch({ id: 'out', action: 'out', reason: 'shift_end', at: '2026-12-14T20:30:00.000Z', look: 'clock' }),
  ], async (record) => { if (record.id === 'out' && !takes) throw doesNotFit(); return STORED; }, { holds: heldPunches });
  await run();
  assert.deepEqual(list.read().map((p) => [p.id, p.state, p.at]), [['in', 'stored', '2026-12-14T21:00:00.000Z'], ['out', 'refused', '2026-12-14T20:30:00.000Z']]);
  takes = true;
  await list.update((all) => all.map((p) => (p.state === 'refused' ? { ...p, state: 'waiting' } : p)));
  await run();
  assert.equal(list.read()[1].state, 'stored');
});

test('a punch marked after a lost answer goes again with the same words, and after a refusal with the new ones', async () => {
  const bodies = [];
  const answers = [new GatewayProblem({ kind: 'offline' }), doesNotFit(), STORED];
  const { list, run } = outbox([punch()], async (record) => {
    bodies.push(buildTimePunch(record));
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return answer;
  }, { freeze: freezeLook, thaw: { lookSent: undefined } });
  await run();
  await list.update((all) => all.map((p) => ({ ...p, look: 'clock' })));
  await run();
  assert.deepEqual(bodies[1], bodies[0], 'the office may have the first one, and takes one number with one content');
  await list.update((all) => all.map((p) => ({ ...p, state: 'waiting' })));
  await run();
  assert.equal(bodies[2].needs_look, 'clock');
  assert.deepEqual(list.read().map((p) => [p.look, p.state]), [['clock', 'stored']]);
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

test('a gateway without the switch route holds the switch and the punches after it', async () => {
  const { list, run } = outbox(
    [punch({ id: 'a', action: 'switch' }), punch({ id: 'b', action: 'out' })],
    async () => { throw fail('missing'); },
  );
  assert.equal((await run()).stoppedBy.kind, 'missing');
  assert.deepEqual(list.read().map((p) => p.state), ['waiting', 'waiting']);
});

/** Stands in for IndexedDB, where one transaction at a time sees the lease. */
function sharedLeases() {
  const leases = new Map();
  return {
    leases,
    take: async (name, holder, now, until) => {
      const held = leases.get(name);
      if (held && held.holder !== holder && held.until > now) return false;
      leases.set(name, { holder, until });
      return true;
    },
    release: async (name, holder) => {
      if (leases.get(name)?.holder === holder) leases.set(name, { holder, until: 0 });
    },
  };
}

test('without Web Locks two windows still take turns', async () => {
  const store = sharedLeases();
  const windows = [leaseLock(store, { retryMs: 1 }), leaseLock(store, { retryMs: 1 })];
  const steps = [];
  await Promise.all([0, 1, 0, 1].map((one) => windows[one]('list', async () => {
    steps.push('in');
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    steps.push('out');
  })));
  assert.deepEqual(steps, ['in', 'out', 'in', 'out', 'in', 'out', 'in', 'out']);
});

test('a lease is kept alive by a working window and runs out for a closed one', async () => {
  const store = sharedLeases();
  const lock = leaseLock(store, { leaseMs: 60, retryMs: 5 });
  store.leases.set('list', { holder: 'a closed window', until: Date.now() + 30 });
  const steps = [];
  const slow = lock('list', async () => {
    steps.push('slow in');
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    steps.push('slow out');
  });
  await new Promise((resolve) => { setTimeout(resolve, 60); });
  await Promise.all([slow, lock('list', () => { steps.push('next'); })]);
  assert.deepEqual(steps, ['slow in', 'slow out', 'next']);
});

test('a browser with no lease store still takes the punch, and an error in the work is passed on', async () => {
  const broken = { take: async () => { throw new Error('not allowed'); }, release: async () => {} };
  assert.equal(await leaseLock(broken)('list', () => 'done'), 'done');
  await assert.rejects(leaseLock(sharedLeases())('list', () => { throw new DeviceFullError(); }), DeviceFullError);
});

test('a record another window wrote over is put back in its place', async () => {
  const storage = memoryStorage();
  const here = recordList(storage, 'list', chainLock());
  await here.update(() => [punch({ id: 'a' })]);
  const stale = storage.getItem('list');
  await here.update((all) => [...all, punch({ id: 'b', action: 'out' })]);
  storage.setItem('list', JSON.stringify([...JSON.parse(stale), punch({ id: 'c' })]));
  assert.deepEqual(here.read().map((p) => p.id), ['a', 'b', 'c']);
  await here.update((all) => all);
  assert.deepEqual(JSON.parse(storage.getItem('list')).map((p) => p.id), ['a', 'b', 'c']);
});
