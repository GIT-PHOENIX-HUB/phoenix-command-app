// The words after a press are true: a worker's own press is no change that came by itself, a clock-in on top of a clock-in
// is never called clean, and a clock that was stopped can be started again.
import assert from 'node:assert/strict';
import test from 'node:test';

import { readPunchesAtOffice } from '../src/api/contracts.ts';
import { clockWatch } from '../src/field/clockwatch.ts';
import { clockwork } from '../src/field/clockwork.ts';
import { keptList } from '../src/field/late.ts';
import { officeDoubts, officeStretches, shownHours } from '../src/field/officehours.ts';
import { SETTLE_MS, steady } from '../src/field/steady.ts';
import { recordList } from '../src/field/store.ts';
import { DOUBLE_TAP_MS } from '../src/field/timeclock.ts';
import { dayKey, dayStart } from '../src/field/worktime.ts';
import { translate } from '../src/i18n/text.ts';
import { feedback, progress } from '../src/me/progress.ts';
import { JOB_A, JOB_B, chainLock, memoryStorage, punch } from './helpers.js';

const HOUR = 3_600_000;
/** A Tuesday, 07:00 in Denver. */
const START = Date.parse('2026-12-15T14:00:00.000Z');
const at = (hours) => new Date(START + hours * HOUR).toISOString();
const NOW = new Date(START + 26 * HOUR);
const row = (id, hours, { action = 'in', inId = null, flags = [], job = JOB_A.id, reason, ...more } = {}) => ({
  punch_id: `o-${id}`, action, reason: reason ?? (action === 'in' ? 'shift_start' : 'shift_end'), punched_at: at(hours), job_id: job,
  counts: true, on_hold: false, flags, corrections: [], ...more,
  sent: { client_id: id, punched_at: at(hours), in_client_id: inId, needs_look: null, without_sign_in: null, source: 'phone' },
});
const out = (id, hours, inId, more) => row(id, hours, { action: 'out', inId, ...more });
const list = (...rows) => readPunchesAtOffice({ _readiness: 'live', punches: rows });
const doubts = (rows, punches = [], now = NOW) => officeDoubts(punches, list(...rows), now).map(({ at: when, why }) => [when, why]);
const isClean = (rows) => {
  const from = dayKey(dayStart(NOW, -35));
  return feedback(progress({ punches: [], late: [], listed: list(...rows), listedFrom: from, logs: [], goals: [], answers: [], now: NOW })).good.includes('cleanClock');
};

test('the worker\'s own press starts no wait on Today or on Clock, whatever else decides the buttons there', () => {
  for (const screen of ['on-today', 'on-clock']) {
    const guard = steady();
    guard.shown('clock', 'out', 0);
    guard.shown(screen, 'job-1', 0);
    guard.own('clock', 'in');
    assert.deepEqual([guard.shown('clock', 'in', 5_000), guard.shown(screen, '', 5_000)], [false, false], screen);
    assert.equal(guard.taken(5_001), true, screen);
    assert.equal(guard.shown(screen, 'job-2', 6_000), true, `${screen}: the next change is one that came by itself`);
    assert.equal(guard.taken(6_001), false, screen);
  }
});

test('just after a punch, a press that is not taken is never answered with "nothing was punched"', () => {
  const guard = steady();
  guard.shown('clock', 'in', 0);
  assert.equal(guard.refusal(100), 'not_taken');
  guard.punched(10_000);
  assert.deepEqual([guard.refusal(10_001), guard.refusal(10_000 + DOUBLE_TAP_MS - 1), guard.refusal(10_000 + DOUBLE_TAP_MS)], ['too_soon', 'too_soon', 'not_taken']);
  assert.ok(DOUBLE_TAP_MS > SETTLE_MS);
});

test('a clock-in on top of a clock-in, from two phones, is not called clean, and the day says why', () => {
  const rows = [row('a-in', 0), row('b-in', 0.1), out('b-out', 8, 'b-in')];
  assert.deepEqual(doubts(rows), [[at(0), 'open']]);
  assert.equal(isClean(rows), false);
  const listed = list(...rows);
  assert.ok(Math.abs(shownHours([], listed, NOW).between(dayStart(NOW, -2), dayStart(NOW, 1)) - 7.9) < 1e-9, 'the hours stay as the office counts them');
  assert.equal(officeStretches([], listed, NOW).length, 2);
});

test('a clock-in on top of a clock-in is named while the second shift is still open, and on every day it happened', () => {
  const now = new Date(START + 2 * HOUR);
  assert.deepEqual(doubts([row('a-in', 0), row('b-in', 0.1)], [], now), [[at(0), 'open']]);
  assert.deepEqual(doubts([row('a-in', -24), row('b-in', -23), row('c-in', 0), out('c-out', 8, 'c-in')]), [[at(-24), 'open'], [at(-23), 'open']]);
  // The second clock-in is still on this phone.
  assert.deepEqual(doubts([row('a-in', 0)], [punch({ id: 'b-in', at: at(0.1) })], now), [[at(0), 'open']]);
});

test('no doubt is named on a normal day, with a break, a job switch, or a clock-in the office set aside', () => {
  const day = [row('in', 0), out('break', 4, 'in', { reason: 'break_start' }), row('back', 4.5, { reason: 'break_end' }), out('out', 8, 'back')];
  assert.deepEqual([doubts(day), isClean(day)], [[], true]);
  const switched = [row('in', 0), out('s', 3, 'in', { reason: 'switch_out' }), row('s', 3, { reason: 'switch_in', job: JOB_B.id, inId: 'in' }), out('out', 8, 's')];
  assert.deepEqual([doubts(switched), isClean(switched)], [[], true]);
  const aside = [row('a-in', 0, { counts: false, flags: ['void'] }), row('b-in', 0.1), out('b-out', 8, 'b-in')];
  assert.deepEqual(doubts(aside), []);
});

test('a clock that was stopped and started again reads the office, as React\'s development mode makes every screen do', async () => {
  const storage = memoryStorage();
  const now = () => NOW;
  const work = clockwork({
    list: recordList(storage, 'phoenix-punches:worker', chainLock()),
    lock: chainLock(),
    officeList: keptList(storage, 'phoenix-office-punches:worker'),
    gateway: {
      clockStatus: async () => ({ known: true, status: 'out', since: null, job: '', inId: null, todayHours: null, weekHours: null, onHold: 0, leftOpen: [] }),
      keepsSignInMark: async () => true,
      punchesAtOffice: async () => list(row('in', 0), out('out', 8, 'in')),
    },
    getToken: async () => 'test-token',
    watch: clockWatch(storage, { now: () => NOW.getTime(), elapsed: () => NOW.getTime() }),
    visit: () => null,
    signedInAt: () => 0,
    readPlace: async () => ({ failed: 'unavailable' }),
    now,
  });
  work.stop();
  await work.readOffice();
  assert.equal(work.view().listed, null);
  work.start();
  await work.readOffice();
  assert.deepEqual([work.view().word, work.view().listed.length], ['current', 2]);
});

test('the words about a press that was not taken speak of the buttons, not of the time', () => {
  assert.equal(translate('en', 'clock.notTaken'), 'The buttons changed just as you pressed, so nothing was punched. Look at them and press again.');
  assert.equal(translate('es', 'clock.notTaken'), 'Los botones cambiaron justo cuando tocaste, así que no se marcó nada. Míralos y toca otra vez.');
});
