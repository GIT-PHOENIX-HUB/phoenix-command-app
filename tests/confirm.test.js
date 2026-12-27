import assert from 'node:assert/strict';
import test from 'node:test';

import { ARMED_MS, PAUSE_MS, tap, isArmed } from '../src/field/confirm.ts';

test('the first tap only arms the button', () => {
  assert.deepEqual(tap(null, 1_000), { armedAt: 1_000, act: false });
});

test('a second tap straight after the first does nothing, as a glove or a pocket makes it', () => {
  for (const gap of [0, 40, 150, PAUSE_MS - 1]) {
    const second = tap(1_000, 1_000 + gap);
    assert.equal(second.act, false, `${gap} ms`);
    assert.equal(isArmed(second.armedAt, 1_000 + gap), true, 'still armed, for the tap that is meant');
  }
});

test('a run of fast taps never acts, however long it goes on', () => {
  let armedAt = null;
  for (let now = 0; now < 5_000; now += PAUSE_MS - 50) {
    const next = tap(armedAt, now);
    assert.equal(next.act, false, `tap at ${now}`);
    armedAt = next.armedAt;
  }
});

test('a tap after the pause acts, and the pause is short', () => {
  assert.deepEqual(tap(1_000, 1_000 + PAUSE_MS), { armedAt: null, act: true });
  assert.ok(PAUSE_MS <= 1_000, 'quick for a person who means it');
  assert.ok(PAUSE_MS >= 400, 'longer than a double tap');
});

test('the armed button goes back by itself', () => {
  assert.equal(isArmed(1_000, 1_000 + ARMED_MS - 1), true);
  assert.equal(isArmed(1_000, 1_000 + ARMED_MS), false);
  assert.deepEqual(tap(1_000, 1_000 + ARMED_MS), { armedAt: 1_000 + ARMED_MS, act: false }, 'a tap after that arms it again');
});
