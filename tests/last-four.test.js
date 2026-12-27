// What the check of the joined app found, where no screen is needed: the short wait after something that lay over the clock's
// buttons went away, words that send nobody to the wrong place, the day of a log after midnight, and what a phone says
// that was opened without a sign-in the next morning. The same on the screen is tests/browser/double-tap.js and
// tests/browser/day-fixes.js.
import assert from 'node:assert/strict';
import test from 'node:test';

import { readPunchesAtOffice } from '../src/api/contracts.ts';
import { emptyLog, jobToday, logDay, renewed } from '../src/field/log.ts';
import { SETTLE_MS, steady } from '../src/field/steady.ts';
import { clockState, lastShift, openFrom } from '../src/field/timeclock.ts';
import { shownState } from '../src/field/unsigned.ts';
import { en, es } from '../src/i18n/translations.ts';
import { JOB_A, JOB_B, punch } from './helpers.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Midnight in Denver, between Tuesday and Wednesday. */
const MIDNIGHT = Date.parse('2026-12-16T07:00:00.000Z');
const at = (hours) => new Date(MIDNIGHT + hours * HOUR);
const [TUESDAY, WEDNESDAY] = ['2026-12-15', '2026-12-16'];
const start = (hours, more = {}) => punch({ id: 'in', at: at(hours).toISOString(), ...more });
const end = (hours, more = {}) => punch({ id: 'out', action: 'out', reason: 'shift_end', at: at(hours).toISOString(), inId: 'in', ...more });
const day = (punches, now, listed = null) => logDay(punches, clockState(punches), at(now), listed);

test('no press is taken for a moment after what lay over the buttons went away', () => {
  const guard = steady();
  guard.shown('clock', 'in', 0);
  assert.equal(guard.taken(10_000), true);
  guard.uncovered(10_000);
  assert.deepEqual([guard.taken(10_150), guard.taken(10_300), guard.taken(10_000 + SETTLE_MS - 1), guard.taken(10_000 + SETTLE_MS)], [false, false, false, true]);
  assert.equal(guard.refusal(10_150), 'not_taken');
  guard.punched(10_100);
  assert.equal(guard.refusal(10_150), 'too_soon', 'and just after a punch it is not said that nothing was punched');
});

test('the words about "Was this you?" and about a new shift name the thing, not a place on one of the screens', () => {
  for (const words of [en, es]) {
    for (const key of ['way.answer', 'clock.earlier']) assert.doesNotMatch(words[key], /below|above|abajo|arriba/i, words[key]);
    assert.ok(words['way.answer'].includes(`"${words['confirm.title']}"`));
    assert.ok(words['clock.earlier'].includes(`"${words['clock.forgotOut']}"`));
  }
});

test('after midnight an unwritten log keeps the day the shift began, while it runs', () => {
  const shift = [start(-7)];
  assert.deepEqual([day(shift, -1), day(shift, 0.1), day(shift, 2.4), day(shift, 9)], [TUESDAY, TUESDAY, TUESDAY, TUESDAY]);
  const lunch = [...shift, punch({ id: 'b', action: 'out', reason: 'break_start', at: at(-0.5).toISOString(), inId: 'in' })];
  assert.equal(day(lunch, 0.2), TUESDAY, 'on a break');
  const back = [...lunch, punch({ id: 'c', reason: 'break_end', at: at(0.3).toISOString() })];
  assert.equal(day(back, 2), TUESDAY, 'back from a break that ended after midnight');
  const other = [...back, punch({ id: 'd', action: 'switch', reason: 'switch', at: at(1).toISOString(), job: JOB_B, inId: 'c' })];
  assert.equal(day(other, 2), TUESDAY, 'after a job switch');
});

test('and for four hours after it ended', () => {
  const shift = [start(-7), end(2.5)];
  assert.deepEqual([day(shift, 2.6), day(shift, 6.4), day(shift, 6.6)], [TUESDAY, TUESDAY, WEDNESDAY]);
  assert.equal(day([start(-7), end(-0.2)], 0.2), TUESDAY, 'also when it ended before midnight');
  assert.equal(day([start(-16), end(-8)], 0.2), WEDNESDAY, 'an ordinary day is over long before');
  const broke = [start(-7), punch({ id: 'b', action: 'out', reason: 'break_start', at: at(-5).toISOString(), inId: 'in' }), end(0.5, { state: 'local' })];
  assert.equal(day(broke, 0.6), WEDNESDAY, '"done for the day" on a break ends the shift where the break began');
});

test('a new shift has its own day, and a forgotten clock-out does not hold the log for ever', () => {
  assert.equal(day([start(-7), end(-1), start(1, { id: 'in-2' })], 1.5), WEDNESDAY, 'called out again after midnight');
  assert.equal(day([start(-17)], 6.9), TUESDAY);
  assert.equal(day([start(-17)], 7.1), WEDNESDAY, 'a shift that has run for a whole day');
  assert.equal(day([], 1), WEDNESDAY);
  assert.equal(day([start(-7), end(-6, { id: 'note', reason: 'note_missed', look: 'missed', inId: undefined })], 1), TUESDAY, 'a note ends no shift');
});

test('a night shift from another phone is known from the office', () => {
  const row = (id, hours, reason, action, job = JOB_A.id) => ({
    punch_id: `o-${id}`, action, reason, punched_at: at(hours).toISOString(), job_id: job, counts: true, on_hold: false, flags: [], corrections: [],
    sent: { client_id: id, punched_at: at(hours).toISOString(), in_client_id: action === 'out' ? 'a' : null, needs_look: null, without_sign_in: null, source: 'phone' },
  });
  const listed = readPunchesAtOffice({ _readiness: 'live', punches: [row('a', -7, 'shift_start', 'in'), row('b', 2.5, 'shift_end', 'out')] });
  assert.equal(day([], 3, listed), TUESDAY);
  assert.equal(day([], 6.6, listed), WEDNESDAY);
  assert.equal(logDay([], { status: 'in', since: at(-7).toISOString() }, at(1)), TUESDAY, 'and without a list from what it says of the clock');
  assert.equal(logDay([start(-7)], { status: 'out', since: null }, at(1)), WEDNESDAY, 'the office has the worker out');
});

test('the log keeps the job of that shift too, and moves on with the day', () => {
  const shift = [start(-7), end(-0.2)];
  assert.deepEqual(jobToday(shift, { job: null }, at(0.2)), JOB_A);
  assert.equal(jobToday(shift, { job: null }, at(3.9)), null);
  const log = emptyLog({ name: 'Sample Tech', job: JOB_A, now: at(-1) });
  assert.equal(renewed(log, day(shift, 0.2), JOB_A), log);
  assert.deepEqual(renewed(log, day(shift, 7), null), { ...log, date: WEDNESDAY, job: null });
});

test('without a sign-in the log of a night shift has the same day, though its punches are not shown', () => {
  const hidden = (punches, now) => logDay([], { status: 'out', since: null }, at(now), null, lastShift(punches));
  assert.equal(hidden([start(-3)], 1), TUESDAY, 'while it runs');
  assert.equal(hidden([start(-3), end(0.5)], 1), TUESDAY, 'just after the clock-out');
  assert.equal(hidden([start(-3), end(0.5)], 5), WEDNESDAY, 'more than four hours after it');
  assert.equal(hidden([start(-17)], 7.1), WEDNESDAY, 'a shift that has run for a whole day');
  assert.equal(hidden([], 1), WEDNESDAY);
  assert.equal(lastShift([]), null);
});

test('without a sign-in the next morning the phone knows since when, and tells nothing else', () => {
  const shift = [start(-17, { state: 'stored' })];
  const state = shownState(shift, 'a-visit');
  assert.deepEqual([state.status, state.since, state.job, state.inId], ['in', null, null, null]);
  assert.equal(openFrom(state, at(-1)), null, 'on the same day it says no time');
  assert.equal(openFrom(state, at(7)), at(-17).toISOString());
  assert.equal(openFrom(clockState(shift), at(7)), at(-17).toISOString(), 'the same with a sign-in');
  assert.equal(openFrom(shownState([...shift, end(-8, { state: 'stored' })], 'a-visit'), at(7)), null, 'clocked out');
});
