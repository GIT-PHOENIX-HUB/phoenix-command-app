import assert from 'node:assert/strict';
import test from 'node:test';

import {
  clockState, dayKey, dayStart, hoursBetween, looksForgotten, punchesFor, stretches, weekDays, weekStart,
} from '../src/field/timeclock.ts';
import { JOB_A, JOB_B, PLACE, counter } from './helpers.js';

const at = (hour, minute = 0, day = 15) => new Date(2026, 11, day, hour, minute);

function day(steps) {
  const newId = counter('p');
  return steps.reduce((punches, [action, now, job]) => (
    [...punches, ...punchesFor(punches, { action, now, job, place: PLACE, newId })]
  ), []);
}

test('a full day: in, break, back, switch job, out', () => {
  const punches = day([
    ['start', at(7), JOB_A],
    ['break', at(12)],
    ['resume', at(12, 30)],
    ['switch', at(14), JOB_B],
    ['stop', at(16)],
  ]);
  assert.deepEqual(punches.map((p) => [p.action, p.reason, p.job.id]), [
    ['in', 'shift_start', JOB_A.id],
    ['out', 'break_start', JOB_A.id],
    ['in', 'break_end', JOB_A.id],
    ['out', 'switch_out', JOB_A.id],
    ['in', 'switch_in', JOB_B.id],
    ['out', 'shift_end', JOB_B.id],
  ]);
  const list = stretches(punches, at(18));
  assert.equal(hoursBetween(list, dayStart(at(1)), at(23)), 8.5);
  assert.equal(hoursBetween(list, dayStart(at(1)), at(23), JOB_A.id), 6.5);
  assert.equal(hoursBetween(list, dayStart(at(1)), at(23), JOB_B.id), 2);
  assert.equal(clockState(punches, at(18)).status, 'out');
});

test('the same punch cannot be made twice', () => {
  const newId = counter();
  const working = day([['start', at(7), JOB_A]]);
  const again = (action, now, job) => () => punchesFor(working, { action, now, job, place: PLACE, newId });
  assert.throws(again('start', at(8), JOB_A), { code: 'already_in' });
  assert.throws(again('resume', at(8)), { code: 'already_in' });
  assert.throws(again('switch', at(8), JOB_A), { code: 'same_job' });

  const done = day([['start', at(7), JOB_A], ['stop', at(15)]]);
  for (const action of ['stop', 'break', 'resume']) {
    assert.throws(() => punchesFor(done, { action, now: at(16), newId }), { code: 'already_out' }, action);
  }
});

test('a second tap right after the first does not clock the worker back out', () => {
  const punches = day([['start', at(7), JOB_A]]);
  const second = new Date(at(7).getTime() + 900);
  assert.throws(() => punchesFor(punches, { action: 'stop', now: second, newId: counter() }), { code: 'too_soon' });
});

test('a job is required to start and to switch', () => {
  assert.throws(() => punchesFor([], { action: 'start', now: at(7), newId: counter() }), { code: 'job_needed' });
  const punches = day([['start', at(7), JOB_A]]);
  assert.throws(() => punchesFor(punches, { action: 'switch', now: at(8), newId: counter() }), { code: 'job_needed' });
});

test('ending the day from a break sends no second "out"', () => {
  const punches = day([['start', at(7), JOB_A], ['break', at(12)], ['stop', at(13)]]);
  assert.equal(punches.at(-1).state, 'local');
  assert.equal(clockState(punches, at(14)).status, 'out');
  assert.equal(hoursBetween(stretches(punches, at(18)), dayStart(at(1)), at(23)), 5);
});

test('a break can end on another job', () => {
  const punches = day([['start', at(7), JOB_A], ['break', at(12)], ['resume', at(13), JOB_B]]);
  assert.equal(clockState(punches, at(14)).job.id, JOB_B.id);
});

test('a break left open overnight reads as clocked out the next day', () => {
  const punches = day([['start', at(7, 0, 14), JOB_A], ['break', at(12, 0, 14)]]);
  assert.equal(clockState(punches, at(13, 0, 14)).status, 'break');
  assert.equal(clockState(punches, at(7, 0, 15)).status, 'out');
});

test('a punch without a location keeps its own time and is marked', () => {
  const [made] = punchesFor([], { action: 'start', now: at(7), job: JOB_A, newId: counter() });
  assert.equal(made.state, 'needs_place');
  assert.equal(made.place, null);
  assert.equal(made.at, at(7).toISOString());
});

test('hours are split at midnight and an open shift counts up to now', () => {
  const punches = day([['start', at(22, 0, 14), JOB_A]]);
  const list = stretches(punches, at(3, 0, 15));
  assert.equal(hoursBetween(list, dayStart(at(1, 0, 14)), dayStart(at(1, 0, 15))), 2);
  assert.equal(hoursBetween(list, dayStart(at(1, 0, 15)), at(23, 0, 15)), 3);
  assert.equal(list[0].open, true);
});

test('the week starts on Monday and covers seven days', () => {
  assert.equal(dayKey(weekStart(at(9, 0, 15))), '2026-12-14');
  assert.equal(dayKey(weekStart(at(9, 0, 20))), '2026-12-14');
  const week = weekDays(day([['start', at(7, 0, 14), JOB_A], ['stop', at(15, 0, 14)]]), at(9, 0, 15));
  assert.equal(week.length, 7);
  assert.deepEqual(week.map((d) => d.hours), [8, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(week.map((d) => d.today), [false, true, false, false, false, false, false]);
  assert.equal(week.filter((d) => d.ahead).length, 5);
});

test('a shift open for more than 14 hours is pointed out', () => {
  const punches = day([['start', at(7, 0, 14), JOB_A]]);
  assert.equal(looksForgotten(clockState(punches, at(15, 0, 14)), at(15, 0, 14)), false);
  assert.equal(looksForgotten(clockState(punches, at(7, 0, 15)), at(7, 0, 15)), true);
});
