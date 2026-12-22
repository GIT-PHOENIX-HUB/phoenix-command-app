import assert from 'node:assert/strict';
import test from 'node:test';

import { clockWatch } from '../src/field/clockwatch.ts';
import {
  breakNeedsAnswer, clockState, hoursBetween, looksBetween, looksForgotten, punchFor, stretches, weekDays,
} from '../src/field/timeclock.ts';
import { dayFromKey, dayKey, dayStart, weekStart } from '../src/field/worktime.ts';
import { JOB_A, JOB_B, PLACE, counter, memoryStorage, punch } from './helpers.js';

/** A time on the wall in Denver in December, whatever this machine is set to. */
const at = (hour, minute = 0, day = 15) => new Date(Date.UTC(2026, 11, day, hour + 7, minute));

function day(steps) {
  const newId = counter('p');
  return steps.reduce((punches, [action, now, job, clockMoved]) => (
    [...punches, punchFor(punches, { action, now, job, clockMoved, place: PLACE, newId })]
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
    ['switch', 'switch', JOB_B.id],
    ['out', 'shift_end', JOB_B.id],
  ]);
  assert.equal(punches[3].fromJob.id, JOB_A.id, 'a switch is one record that names both jobs');
  const list = stretches(punches, at(18));
  assert.equal(list.some((stretch) => stretch.look), false);
  assert.equal(hoursBetween(list, dayStart(at(1)), at(23)), 8.5);
  assert.equal(hoursBetween(list, dayStart(at(1)), at(23), JOB_A.id), 6.5);
  assert.equal(hoursBetween(list, dayStart(at(1)), at(23), JOB_B.id), 2);
  assert.equal(clockState(punches).status, 'out');
});

test('the same punch cannot be made twice', () => {
  const newId = counter();
  const working = day([['start', at(7), JOB_A]]);
  const again = (action, now, job) => () => punchFor(working, { action, now, job, place: PLACE, newId });
  assert.throws(again('start', at(8), JOB_A), { code: 'already_in' });
  assert.throws(again('resume', at(8)), { code: 'already_in' });
  assert.throws(again('switch', at(8), JOB_A), { code: 'same_job' });

  const done = day([['start', at(7), JOB_A], ['stop', at(15)]]);
  for (const action of ['stop', 'break', 'resume']) {
    assert.throws(() => punchFor(done, { action, now: at(16), newId }), { code: 'already_out' }, action);
  }
});

test('a second tap right after the first does not clock the worker back out', () => {
  const punches = day([['start', at(7), JOB_A]]);
  const second = new Date(at(7).getTime() + 900);
  assert.throws(() => punchFor(punches, { action: 'stop', now: second, newId: counter() }), { code: 'too_soon' });
});

test('a job is required to start and to switch', () => {
  assert.throws(() => punchFor([], { action: 'start', now: at(7), newId: counter() }), { code: 'job_needed' });
  const punches = day([['start', at(7), JOB_A]]);
  assert.throws(() => punchFor(punches, { action: 'switch', now: at(8), newId: counter() }), { code: 'job_needed' });
});

test('ending the day from a break sends no second "out"', () => {
  const punches = day([['start', at(7), JOB_A], ['break', at(12)], ['stop', at(13)]]);
  assert.equal(punches.at(-1).state, 'local');
  assert.equal(clockState(punches).status, 'out');
  assert.equal(hoursBetween(stretches(punches, at(18)), dayStart(at(1)), at(23)), 5);
});

test('a break can end on another job', () => {
  const punches = day([['start', at(7), JOB_A], ['break', at(12)], ['resume', at(13), JOB_B]]);
  assert.equal(clockState(punches).job.id, JOB_B.id);
});

const shiftWithOpenBreak = () => day([['start', at(7, 0, 14), JOB_A], ['break', at(12, 0, 14)]]);

test('a break left open stays open past midnight until the worker answers', () => {
  const punches = shiftWithOpenBreak();
  const state = clockState(punches);
  assert.equal(state.status, 'break');
  assert.equal(breakNeedsAnswer(state, at(23, 59, 14)), false);
  assert.equal(breakNeedsAnswer(state, at(0, 1, 15)), true);
  assert.equal(breakNeedsAnswer(state, at(7, 0, 17)), true);
  assert.throws(() => punchFor(punches, { action: 'start', now: at(7), job: JOB_A, newId: counter() }), { code: 'already_in' });
});

test('"done for the day" ends an old break with the hours worked before it', () => {
  const punches = [...shiftWithOpenBreak()];
  punches.push(punchFor(punches, { action: 'stop', now: at(7), newId: counter('x') }));
  assert.equal(clockState(punches).status, 'out');
  assert.deepEqual(weekDays(punches, at(8)).slice(0, 2).map((d) => [d.hours, d.looks]), [[5, 0], [0, 0]]);
});

test('"I went back and did not punch" marks the day of the break for a person to fix', () => {
  const punches = [...shiftWithOpenBreak()];
  punches.push(punchFor(punches, { action: 'missed', now: at(7), newId: counter('x') }));
  assert.equal(clockState(punches).status, 'out');
  assert.equal(punches.at(-1).state, 'local');
  assert.deepEqual(weekDays(punches, at(8)).slice(0, 2).map((d) => [d.hours, d.looks]), [[5, 1], [0, 0]]);
});

test('a clock set back keeps the punch, its time and a mark in the total', () => {
  const punches = day([['start', at(14), JOB_A], ['stop', at(13, 30)]]);
  assert.equal(punches.length, 2);
  assert.equal(punches[1].at, at(13, 30).toISOString(), 'the time is never rewritten');
  assert.equal(punches[1].look, 'clock');
  const today = weekDays(punches, at(18))[1];
  assert.deepEqual([today.hours, today.looks], [0, 1]);
});

test('a clock set back by less than the shift is marked too', () => {
  const punches = day([['start', at(7), JOB_A], ['stop', at(13), undefined, true]]);
  const list = stretches(punches, at(18));
  assert.equal(hoursBetween(list, dayStart(at(1)), at(23)), 6);
  assert.equal(looksBetween(list, dayStart(at(1)), at(23)), 1);
});

test('an open shift that starts later than the phone says it is now is marked', () => {
  const [today] = stretches(day([['start', at(14), JOB_A]]), at(13));
  assert.equal(today.look, true);
});

test('a punch made a moment after the screen last looked at the time is not marked', () => {
  const [made] = stretches(day([['start', at(14), JOB_A]]), new Date(at(14).getTime() - 5_000));
  assert.equal(made.look, false);
});

test('a punch that has lost its other half is marked, never dropped', () => {
  const both = (first, second) => stretches([
    punch({ id: 'a', action: first, at: at(7).toISOString() }), punch({ id: 'b', action: second, at: at(9).toISOString() }),
  ], at(10));
  assert.deepEqual(both('in', 'in').map((s) => s.look), [true, false]);
  assert.deepEqual(both('out', 'in').map((s) => s.look), [true, false]);
});

test('the clock watch sees a clock set back, open or closed, until it is on a punch', () => {
  const storage = memoryStorage();
  let wall = at(7).getTime();
  let ticks = 0;
  const pass = (ms, shift = 0) => { ticks += ms; wall += ms + shift; };
  const open = () => { ticks = 0; return clockWatch(storage, { now: () => wall, elapsed: () => ticks }); };
  const hour = 3_600_000;

  let watch = open();
  assert.equal(watch.check(), false);
  pass(hour);
  assert.equal(watch.check(), false);
  pass(hour, -5_000);
  assert.equal(watch.check(), false, 'a phone corrects itself by seconds');
  pass(2 * hour, -hour);
  assert.equal(watch.check(), true, 'set back while open, though the time is still later than before');
  watch = open();
  assert.equal(watch.check(), true, 'remembered by the next window');
  watch.settle();
  assert.equal(watch.check(), false);

  wall -= 2 * hour;
  watch = open();
  assert.equal(watch.check(), true, 'set back while closed');
});

test('a punch without a location keeps its own time and is marked', () => {
  const made = punchFor([], { action: 'start', now: at(7), job: JOB_A, newId: counter() });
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

test('days and weeks are Denver days, and a clock change makes one longer or shorter', () => {
  assert.equal(dayKey(new Date('2026-12-16T06:59:59Z')), '2026-12-15');
  assert.equal(dayKey(new Date('2026-12-16T07:00:00Z')), '2026-12-16');
  assert.equal(dayKey(new Date('2026-07-01T05:59:59Z')), '2026-06-30');
  assert.equal(dayFromKey('2026-12-15').toISOString(), '2026-12-15T07:00:00.000Z');
  assert.equal(dayFromKey('soon'), null);
  const length = (key) => (dayStart(dayFromKey(key), 1) - dayFromKey(key)) / 3_600_000;
  assert.deepEqual(['2026-03-07', '2026-03-08', '2026-03-09', '2026-11-01', '2026-11-02'].map(length), [24, 23, 24, 25, 24]);
  assert.equal(dayKey(weekStart(new Date('2026-11-01T18:00:00Z'))), '2026-10-26');
});

test('a shift open for more than 14 hours is pointed out', () => {
  const punches = day([['start', at(7, 0, 14), JOB_A]]);
  assert.equal(looksForgotten(clockState(punches), at(15, 0, 14)), false);
  assert.equal(looksForgotten(clockState(punches), at(7, 0, 15)), true);
});
