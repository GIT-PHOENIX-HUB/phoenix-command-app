// The judge of the made-up workdays (tests/live/judge.js) has to be strict: a flag excuses only the hours it is about.
import assert from 'node:assert/strict';
import test from 'node:test';

import { judge, workedTime } from './live/judge.js';

const JOB = { id: 'TEST-1001' };
const OTHER = { id: 'TEST-1002' };
const at = (hour, minute = 0, day = 14) => Date.UTC(2026, 11, day, hour + 7, minute);
const wall = (moment) => `${new Date(moment - 7 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ')} MST`;
const counts = (from, to) => ({ in: wall(from), out: wall(to), hours: (to - from) / 3_600_000, counts: true });
const row = (day, job, clocked, flags = []) => ({ day: `2026-12-${day}`, job_id: job.id, clocked, flags, clock_hours: clocked.reduce((sum, part) => sum + (part.hours ?? 0), 0) });
const shift = (day = 14) => [{ want: 'start', at: at(8, 0, day), job: JOB }, { want: 'break', at: at(12, 0, day) }, { want: 'resume', at: at(12, 30, day) }, { want: 'stop', at: at(17, 0, day) }];
const look = (steps, rows, punches = [], more = {}) => judge({ worked: workedTime(steps), rows, punches, pressed: new Map(), phoneDays: new Set(['2026-12-14']), ...more })
  .map(({ kind, hours, flags }) => [kind, hours, flags.join(' ')]);
const noted = (moment, flags) => ({ punched_at: new Date(moment).toISOString(), reason: null, flags, sent: { client_id: 'note' } });

test('the hours worked, on the job worked, are right', () => {
  assert.deepEqual(look(shift(), [row(14, JOB, [counts(at(8), at(12)), counts(at(12, 30), at(17))])]), []);
});

test('a break that was counted is wrong until somebody is told of that break', () => {
  const rows = [row(14, JOB, [counts(at(8), at(17))])];
  assert.deepEqual(look(shift(), rows), [['counted, not worked', 0.5, '']]);
  assert.deepEqual(look(shift(), rows, [noted(at(12), ['phone_missed'])]), [['counted, not worked', 0.5, 'phone_missed']]);
});

test('a flag on another day, or on another part of the same day, excuses nothing', () => {
  const rows = [row(14, JOB, [counts(at(8), at(17))]), row(15, JOB, [{ in: wall(at(8, 0, 15)), hours: null, counts: false }], ['still_in'])];
  const steps = [...shift(), { want: 'start', at: at(8, 0, 15), job: JOB }, { want: 'stop', at: at(16, 0, 15) }];
  assert.deepEqual(look(steps, rows), [['counted, not worked', 0.5, ''], ['not counted', 8, 'still_in']]);
  assert.deepEqual(look(shift(), [rows[0]], [noted(at(17), ['phone_clock'])]), [['counted, not worked', 0.5, '']]);
});

test('"sent late" does not say that hours may be missing', () => {
  assert.deepEqual(look(shift(), [row(14, JOB, [counts(at(8), at(12))], ['sent_late'])]), [['not counted', 4.5, '']]);
});

test('hours on another job than the one worked are wrong', () => {
  assert.deepEqual(look(shift(), [row(14, JOB, [counts(at(8), at(12))]), row(14, OTHER, [counts(at(12, 30), at(17))])]), [['on the wrong job', 4.5, '']]);
});

test('hours counted twice are wrong', () => {
  assert.deepEqual(look(shift(), [row(14, JOB, [counts(at(8), at(12)), counts(at(8), at(12)), counts(at(12, 30), at(17))])]), [['counted twice', 4, '']]);
});
