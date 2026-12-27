// The daily log's job is held against this phone's clock and the office's own list of the worker's punches.
import assert from 'node:assert/strict';
import test from 'node:test';

import { readPunchesAtOffice } from '../src/api/contracts.ts';
import { clockedOn } from '../src/field/log.ts';
import { JOB_A, JOB_B, punch } from './helpers.js';

const NOW = new Date('2026-12-16T18:00:00.000Z');
const [YESTERDAY, TODAY] = ['2026-12-15', '2026-12-16'];
const OUT = { status: 'out', job: null, since: null };
const row = (id, at, { action = 'in', inId = null, job = JOB_A.id, ...more } = {}) => ({
  punch_id: `o-${id}`, action, reason: action === 'in' ? 'shift_start' : 'shift_end', punched_at: at, job_id: job,
  counts: true, on_hold: false, flags: [], corrections: [], ...more,
  sent: { client_id: id, punched_at: at, in_client_id: inId, needs_look: null, without_sign_in: null, source: 'phone' },
});
const list = (...rows) => readPunchesAtOffice({ _readiness: 'live', punches: rows });
const shift = (more = {}) => list(
  row('a-in', '2026-12-15T14:00:00.000Z', more),
  row('a-out', '2026-12-15T22:00:00.000Z', { action: 'out', inId: 'a-in', ...more }),
);

test('a job clocked in and out on another phone is clocked, once the office gave its list', () => {
  assert.equal(clockedOn([], OUT, YESTERDAY, JOB_A.id, NOW), false, 'this phone alone does not know');
  assert.equal(clockedOn([], OUT, YESTERDAY, JOB_A.id, NOW, null), false, 'and without a sign-in there is no list');
  assert.equal(clockedOn([], OUT, YESTERDAY, JOB_A.id, NOW, shift()), true);
  assert.equal(clockedOn([], OUT, YESTERDAY, ` ${JOB_A.id} `, NOW, shift()), true, 'spaces typed around the number change nothing');
});

test('the office\'s list clears no other job and no other day', () => {
  assert.equal(clockedOn([], OUT, YESTERDAY, JOB_B.id, NOW, shift()), false);
  assert.equal(clockedOn([], OUT, TODAY, JOB_A.id, NOW, shift()), false);
  assert.equal(clockedOn([], OUT, YESTERDAY, JOB_A.id, NOW, list()), false);
});

test('a punch of this phone that the office does not have yet still counts beside the list', () => {
  const here = [
    punch({ id: 'b-in', at: '2026-12-16T14:00:00.000Z', job: JOB_B }),
    punch({ id: 'b-out', at: '2026-12-16T17:00:00.000Z', action: 'out', reason: 'shift_end', job: JOB_B, inId: 'b-in' }),
  ];
  assert.equal(clockedOn(here, OUT, TODAY, JOB_B.id, NOW, shift()), true);
  assert.equal(clockedOn(here, OUT, YESTERDAY, JOB_A.id, NOW, shift()), true);
});
