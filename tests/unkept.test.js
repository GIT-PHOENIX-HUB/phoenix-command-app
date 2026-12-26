// A punch the phone had no room for still goes straight to the office.
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildTimePunch } from '../src/api/contracts.ts';
import { GatewayProblem } from '../src/api/errors.ts';
import { sendUnkept } from '../src/field/unkept.ts';
import { punch } from './helpers.js';

const STORED = { stored: true, officeId: 'office-9', keptAt: null, receivedAt: null, officeLook: false, flags: ['no_place'] };
const morning = punch({ id: 'in', state: 'stored' });
const pressed = punch({ id: 'out', action: 'out', reason: 'shift_end', at: '2026-12-14T23:00:00.000Z', inId: 'in', place: null, state: 'needs_place' });
const run = (punches, send, more = {}) => sendUnkept({ punches, kept: [morning], send, getToken: async () => 'test-token', ...more });

test('a punch the phone could not keep is sent at once, with the time it was pressed', async () => {
  const bodies = [];
  const [after] = await run([pressed], async (record) => { bodies.push(buildTimePunch(record)); return STORED; });
  assert.deepEqual(bodies.map((body) => [body.client_id, body.punched_at, body.in_client_id, 'lat' in body]), [['out', '2026-12-14T23:00:00.000Z', 'in', false]]);
  assert.deepEqual([after.state, after.officeId, after.officeFlags, after.at], ['stored', 'office-9', ['no_place'], pressed.at]);
});

test('"stored" is said only when the office said so', async () => {
  const [received] = await run([pressed], async () => ({ ...STORED, stored: false, officeId: '' }));
  assert.equal(received.state, 'received');
  const [offline] = await run([pressed], async () => { throw new GatewayProblem({ kind: 'offline' }); });
  assert.deepEqual([offline.state, offline.problem.kind], ['waiting', 'offline']);
  const [refused] = await run([pressed], async () => { throw new GatewayProblem({ kind: 'conflict', status: 409 }); });
  assert.deepEqual([refused.state, refused.problem.kind], ['refused', 'conflict']);
});

test('a lost answer is tried again under the same number with the same content, so the office keeps one', async () => {
  const bodies = [];
  let lost = true;
  const send = async (record) => {
    bodies.push(JSON.stringify(buildTimePunch(record)));
    if (lost) { lost = false; throw new GatewayProblem({ kind: 'timeout' }); }
    return STORED;
  };
  const first = await run([pressed], send);
  assert.equal(first[0].state, 'waiting');
  const second = await run(first, send);
  assert.equal(second[0].state, 'stored');
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0], bodies[1]);
});

test('a punch the office already has is not sent again', async () => {
  const calls = [];
  const send = async (record) => { calls.push(record.id); return STORED; };
  const once = await run([pressed], send);
  await run(once, send);
  assert.deepEqual(calls, ['out']);
});

test('with no sign-in or no signal nothing is sent and nothing is lost', async () => {
  const calls = [];
  const after = await run([pressed, { ...pressed, id: 'out-2' }], async (record) => { calls.push(record.id); return STORED; }, {
    getToken: async () => { throw new GatewayProblem({ kind: 'signin' }); },
  });
  assert.deepEqual(calls, []);
  assert.deepEqual(after.map(({ id, state }) => [id, state]), [['out', 'needs_place'], ['out-2', 'needs_place']]);
});

test('a punch that waits for the worker\'s answer, or is held, is not sent', async () => {
  const calls = [];
  const send = async (record) => { calls.push(record.id); return STORED; };
  const unsigned = { ...pressed, id: 'asked', unsigned: 'visit-1' };
  await run([unsigned, { ...pressed, id: 'held', state: 'held', claim: 'not_mine', unsigned: 'visit-1' }], send, { stopAt: (each) => Boolean(each.unsigned && !each.claim) });
  assert.deepEqual(calls, []);
});
