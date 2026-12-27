import assert from 'node:assert/strict';
import test from 'node:test';

import { clockState, punchFor } from '../src/field/timeclock.ts';
import { shownPunches, shownLogs, shownState } from '../src/field/unsigned.ts';
import { JOB_A, JOB_B, counter, logRecord, punch } from './helpers.js';

const earlier = [
  punch({ id: 'mon-in', at: '2026-12-14T14:00:00.000Z', state: 'stored' }),
  punch({ id: 'mon-out', action: 'out', reason: 'shift_end', at: '2026-12-14T23:00:00.000Z' }),
  punch({ id: 'tue-in', at: '2026-12-15T14:00:00.000Z' }),
  punch({ id: 'other-visit', action: 'out', reason: 'break_start', at: '2026-12-15T18:00:00.000Z', unsigned: 'visit-1' }),
  punch({ id: 'other-back', reason: 'break_end', at: '2026-12-15T18:30:00.000Z', unsigned: 'visit-1' }),
];
const press = (punches, action, time, job = null) => [
  ...punches, { ...punchFor(punches, { action, now: new Date(time), job, newId: counter(`${action}`) }), unsigned: 'visit-2' },
];

test('without a sign-in only whether the worker is clocked in is shown, and since when for the next morning', () => {
  assert.deepEqual(shownPunches(earlier, 'visit-2'), []);
  assert.deepEqual(shownState(earlier, 'visit-2'), { status: 'in', job: null, since: null, check: false, inId: null, openSince: '2026-12-15T18:30:00.000Z' });
  assert.deepEqual(shownLogs([logRecord(), logRecord({ id: 'log-2', unsigned: 'visit-1' })], 'visit-2'), []);
});

test('a punch pressed without a sign-in follows the earlier ones, and does not show the job they were on', () => {
  const punches = press(earlier, 'stop', '2026-12-15T23:00:00.000Z');
  assert.deepEqual([punches.at(-1).action, punches.at(-1).job.id, punches.at(-1).inId], ['out', JOB_A.id, 'other-back'], 'kept whole for the office');
  const shown = shownPunches(punches, 'visit-2');
  assert.deepEqual(shown.map((p) => [p.action, p.at, p.job]), [['out', '2026-12-15T23:00:00.000Z', null]]);
  assert.equal(shownState(punches, 'visit-2').status, 'out');
});

test('a job chosen without a sign-in is shown, with what came after it', () => {
  const punches = press(press(earlier, 'switch', '2026-12-15T20:00:00.000Z', JOB_B), 'stop', '2026-12-15T23:00:00.000Z');
  assert.deepEqual(shownPunches(punches, 'visit-2').map((p) => p.job.id), [JOB_B.id, JOB_B.id]);
  assert.equal(shownState(punches.slice(0, -1), 'visit-2').job.id, JOB_B.id);
});

test('signed in, everything is shown', () => {
  assert.equal(shownPunches(earlier, null), earlier);
  assert.deepEqual(shownState(earlier, null), clockState(earlier));
});
