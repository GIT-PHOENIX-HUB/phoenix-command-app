// A punch is never held back for a location.
import assert from 'node:assert/strict';
import test from 'node:test';

import { createGatewayClient } from '../src/api/client.ts';
import { PLACE_WAIT_MS, quickPlace, warmPlace } from '../src/field/place.ts';
import { punch } from './helpers.js';

const POSITION = { coords: { latitude: 39.7, longitude: -105, accuracy: 18.4 }, timestamp: Date.parse('2026-12-14T15:00:00Z') };
const phone = (answer) => {
  const asked = [];
  return { asked, getCurrentPosition: (found, failed, options) => { asked.push(options); answer?.(found, failed); } };
};
const took = async (work) => { const start = Date.now(); const result = await work(); return [result, Date.now() - start]; };

test('a punch waits two seconds at most for a location', () => {
  assert.ok(PLACE_WAIT_MS <= 2_000, `${PLACE_WAIT_MS} ms`);
});

test('a phone that never says where it is stops the punch no longer than the wait', async () => {
  const silent = phone();
  const [result, ms] = await took(() => quickPlace(silent, { waitMs: 40 }));
  assert.deepEqual(result, { failed: 'failed' });
  assert.ok(ms < 400, `${ms} ms`);
  assert.equal(silent.asked.length, 1, 'asked once, with no second round');
  assert.ok(silent.asked[0].timeout <= 40);
});

test('a location read a moment ago is taken at once', async () => {
  const warm = phone((found) => found(POSITION));
  const [result, ms] = await took(() => quickPlace(warm, { waitMs: 5_000 }));
  assert.deepEqual(result, { place: { lat: 39.7, lng: -105, accuracy: 18, at: '2026-12-14T15:00:00.000Z' } });
  assert.ok(ms < 200, `${ms} ms`);
  assert.ok(warm.asked[0].maximumAge >= 60_000, 'a reading from the last minutes will do');
});

test('when the app leaves the screen the punch stops waiting at once', async () => {
  let leave;
  const left = new Promise((resolve) => { leave = resolve; });
  setTimeout(leave, 20);
  const [result, ms] = await took(() => quickPlace(phone(), { waitMs: 5_000, left }));
  assert.deepEqual(result, { failed: 'failed' });
  assert.ok(ms < 400, `${ms} ms`);
});

test('location turned off, or a phone without it, is known at once', async () => {
  assert.deepEqual(await quickPlace(phone((found, failed) => failed({ code: 1 })), { waitMs: 5_000 }), { failed: 'denied' });
  assert.deepEqual(await quickPlace(undefined, { waitMs: 5_000 }), { failed: 'failed' });
});

test('the phone reads where it is ahead of the punch only when the worker has already allowed it', async () => {
  const allowed = phone();
  await warmPlace(allowed, { query: async () => ({ state: 'granted' }) });
  assert.equal(allowed.asked.length, 1);
  for (const state of ['prompt', 'denied']) {
    const notYet = phone();
    await warmPlace(notYet, { query: async () => ({ state }) });
    assert.equal(notYet.asked.length, 0, `${state}: no question out of nowhere`);
  }
  const old = phone();
  await warmPlace(old, undefined);
  assert.equal(old.asked.length, 0);
  await warmPlace(undefined, { query: async () => ({ state: 'granted' }) });
});

test('a punch on its way still goes when the app is closed', async () => {
  const sent = [];
  const fetch = async (address, init) => {
    sent.push([new URL(address).pathname, init.keepalive]);
    return new Response(JSON.stringify({ _readiness: 'live', stored: true, punch_id: 'punch_1' }), { headers: { 'Content-Type': 'application/json' } });
  };
  const gateway = createGatewayClient({ base: 'http://127.0.0.1:1', fetch, isOnline: () => true });
  await gateway.sendPunch(punch(), 'test-token');
  await gateway.sendPunch(punch({ id: 'p-2', action: 'switch', reason: 'switch', fromJob: { id: 'A', title: '' } }), 'test-token');
  assert.deepEqual(sent, [['/v1/timeclock', true], ['/v1/timeclock/switch', true]]);
});
