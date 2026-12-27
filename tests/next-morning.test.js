// A worker who forgot to clock out can clock in the next morning. The old shift stays open for the office.
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildTimePunch, readClockStatus, readPunchReceipt } from '../src/api/contracts.ts';
import { ClockRuleError, beganEarlier, clockState, hoursBetween, leftOpenHere, punchFor, stretches, weekDays } from '../src/field/timeclock.ts';
import { dayStart } from '../src/field/worktime.ts';
import { JOB_A, JOB_B, PLACE, counter } from './helpers.js';

// 2026-12-14 is a Monday. Denver is UTC-7 in December, so 14:00Z is 7:00 in the morning.
const monday = (hour, minute = 0) => new Date(Date.UTC(2026, 11, 14, hour, minute));
const tuesday = (hour, minute = 0) => new Date(Date.UTC(2026, 11, 15, hour, minute));
const press = (punches, action, now, job = null) => [...punches, punchFor(punches, { action, now, job, place: PLACE, newId: counter(`n${punches.length}`) })];
const forgotten = () => press([], 'start', monday(14), JOB_A);

test('the next morning the old shift is still open, and the worker has both choices', () => {
  const state = clockState(forgotten());
  assert.equal(state.status, 'in');
  assert.equal(beganEarlier(state, tuesday(14)), true);
  assert.equal(beganEarlier(state, monday(23)), false, 'the same Colorado day is an ordinary shift');
  assert.equal(beganEarlier(state, new Date(Date.UTC(2026, 11, 15, 6, 59))), false, '11:59 at night in Colorado is still the same day');
  assert.equal(beganEarlier(state, new Date(Date.UTC(2026, 11, 15, 7, 1))), true);
});

test('a new shift starts normally, and the old one is left open and named', () => {
  const punches = press(forgotten(), 'restart', tuesday(14), JOB_B);
  const [old, fresh] = punches;
  assert.deepEqual([fresh.action, fresh.reason, fresh.job, fresh.look, fresh.inId], ['in', 'shift_start', JOB_B, null, undefined]);
  assert.deepEqual(fresh.leavesOpen, { id: old.id, at: old.at, job: JOB_A.id });
  assert.deepEqual(buildTimePunch(fresh), {
    action: 'in', lat: PLACE.lat, lng: PLACE.lng, accuracy_m: PLACE.accuracy, located_at: PLACE.at, job_id: JOB_B.id,
    client_id: fresh.id, punched_at: fresh.at, reason: 'shift_start',
  }, 'to the office it is an ordinary clock-in, which an older office refuses and a newer one takes');
  const state = clockState(punches);
  assert.deepEqual([state.status, state.inId, state.since], ['in', fresh.id, fresh.at]);
  assert.deepEqual(leftOpenHere(punches), [{ id: old.id, at: old.at, job: JOB_A.id }]);
});

test('the new shift is only offered when the open one began on an earlier day', () => {
  assert.throws(() => press(forgotten(), 'restart', monday(23), JOB_B), (error) => error instanceof ClockRuleError && error.code === 'already_in');
  assert.throws(() => press(forgotten(), 'restart', tuesday(14)), (error) => error.code === 'job_needed');
  assert.throws(() => press([], 'restart', tuesday(14), JOB_B), (error) => error.code === 'already_out');
});

test('every later punch names the new shift, and the old one is never closed by it', () => {
  let punches = press(forgotten(), 'restart', tuesday(14), JOB_B);
  punches = press(punches, 'stop', tuesday(22));
  const [old, fresh, out] = punches;
  assert.equal(out.inId, fresh.id);
  assert.notEqual(out.inId, old.id);
  const list = stretches(punches, tuesday(23));
  assert.deepEqual(list.map((each) => [each.job?.id, (each.to - each.from) / 3_600_000, each.look]), [[JOB_A.id, 0, true], [JOB_B.id, 8, false]]);
});

test('the old shift counts for nothing on the phone and is marked for a look, as at the office', () => {
  let punches = press(forgotten(), 'restart', tuesday(14), JOB_B);
  punches = press(punches, 'stop', tuesday(22));
  const [mondayHours, tuesdayHours] = weekDays(punches, tuesday(23));
  assert.deepEqual([mondayHours.hours, mondayHours.looks], [0, 1]);
  assert.deepEqual([tuesdayHours.hours, tuesdayHours.looks], [8, 0]);
});

test('a person who works through midnight clocks out as always', () => {
  const punches = press(press([], 'start', monday(22), JOB_A), 'stop', tuesday(12));
  const [, out] = punches;
  assert.deepEqual([out.action, out.reason, out.inId], ['out', 'shift_end', punches[0].id]);
  const list = stretches(punches, tuesday(13));
  assert.equal(hoursBetween(list, dayStart(monday(22)), dayStart(tuesday(12))), 9);
  assert.equal(hoursBetween(list, dayStart(tuesday(12)), tuesday(13)), 5);
  assert.equal(list[0].look, false);
});

test('a shift longer than 14 hours counts for nothing on the phone until the office settles it', () => {
  const punches = press(forgotten(), 'stop', tuesday(14));
  const [long] = stretches(punches, tuesday(15));
  assert.deepEqual([(long.to - long.from) / 3_600_000, long.look], [0, true]);
  const open = stretches(forgotten(), tuesday(14));
  assert.deepEqual([(open[0].to - open[0].from) / 3_600_000, open[0].look], [0, true], 'and neither does one still open that long');
  const exact = stretches(press(forgotten(), 'stop', new Date(monday(14).getTime() + 14 * 3_600_000)), tuesday(15));
  assert.equal((exact[0].to - exact[0].from) / 3_600_000, 14, 'exactly 14 hours counts, as at the office');
});

test('a break left open overnight keeps its own question, and a job switch left open can be left behind too', () => {
  let onBreak = press(forgotten(), 'break', monday(19));
  assert.equal(clockState(onBreak).status, 'break');
  assert.throws(() => press(onBreak, 'restart', tuesday(14), JOB_B), (error) => error.code === 'already_out');
  onBreak = press(onBreak, 'resume', tuesday(14));
  assert.equal(onBreak.at(-1).reason, 'break_end');

  let switched = press(forgotten(), 'switch', monday(18), JOB_B);
  switched = press(switched, 'restart', tuesday(14), JOB_A);
  assert.equal(switched.at(-1).leavesOpen.id, switched[1].id, 'the open half is the switch');
  const list = stretches(switched, tuesday(15));
  assert.deepEqual(list.map((each) => [(each.to - each.from) / 3_600_000, each.look]), [[4, false], [0, true], [1, false]]);
});

test('both clock changes: the day is Colorado\'s, whatever the wall clock repeats or skips', () => {
  // 2026-03-08: clocks go from 2:00 to 3:00. 2026-11-01: 2:00 goes back to 1:00.
  const spring = clockState(press([], 'start', new Date('2026-03-08T06:30:00Z'), JOB_A)); // 11:30 at night on the 7th
  assert.equal(beganEarlier(spring, new Date('2026-03-08T07:10:00Z')), true, '12:10 in the morning is the next day');
  const early = clockState(press([], 'start', new Date('2026-03-08T08:30:00Z'), JOB_A)); // 1:30 MST
  assert.equal(beganEarlier(early, new Date('2026-03-08T09:30:00Z')), false, '3:30 MDT, one hour later, is the same day');
  const first = clockState(press([], 'start', new Date('2026-11-01T07:30:00Z'), JOB_A)); // the first 1:30
  assert.equal(beganEarlier(first, new Date('2026-11-01T08:30:00Z')), false, 'the second 1:30 is the same day');
  assert.equal(beganEarlier(first, new Date('2026-11-02T07:00:00Z')), true, 'and that day is 25 hours long');
  assert.equal(beganEarlier(first, new Date('2026-11-02T06:59:00Z')), false);
});

test('the office says which shift it left open, and the phone reads it', () => {
  const answer = {
    stored: true, punch_id: 'punch_2', ts: '2026-12-15T14:00:00.000Z', received_at: '2026-12-15T14:00:01.000Z', action: 'in', job_id: 'TEST-1002',
    flags: [], on_hold: false, left_open: { client_id: 'n0-1', punched_at: '2026-12-14T14:00:00.000Z', job_id: 'TEST-1001' }, _readiness: 'live',
  };
  assert.deepEqual(readPunchReceipt(answer).leftOpen, { id: 'n0-1', at: '2026-12-14T14:00:00.000Z', job: 'TEST-1001' });
  assert.equal(readPunchReceipt({ ...answer, left_open: undefined }).leftOpen, null);
  assert.equal(readPunchReceipt({ ...answer, left_open: { punched_at: 'not a time' } }).leftOpen, null);
  const status = readClockStatus({
    _readiness: 'live', status: 'in', since: '2026-12-15T14:00:00.000Z', in_client_id: 'n1-1',
    left_open: [{ client_id: null, punched_at: '2026-12-14T14:00:00.000Z', job_id: null }, { nonsense: true }],
  });
  assert.deepEqual(status.leftOpen, [{ id: null, at: '2026-12-14T14:00:00.000Z', job: '' }]);
  assert.deepEqual(readClockStatus({ _readiness: 'live', status: 'out' }).leftOpen, [], 'an office that does not say has none to show');
});

test('a new shift the office refused leaves nothing open on the phone', () => {
  const punches = press(forgotten(), 'restart', tuesday(14), JOB_B);
  const refused = [punches[0], { ...punches[1], state: 'refused' }];
  assert.deepEqual(leftOpenHere(refused), []);
});

test('a new shift started from what the office has names the shift the office left open', () => {
  const office = { known: true, status: 'in', since: monday(14).toISOString(), job: JOB_A.id, inId: 'elsewhere-1', todayHours: 0, weekHours: 0, onHold: 0, leftOpen: [] };
  const made = punchFor([], { action: 'restart', now: tuesday(14), job: JOB_B, place: PLACE, office, newId: counter('x') });
  assert.deepEqual(made.leavesOpen, { id: 'elsewhere-1', at: monday(14).toISOString(), job: JOB_A.id });
  assert.equal(made.fromOffice, true);
});
