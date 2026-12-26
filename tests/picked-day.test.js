// What the check of the picked date and job found: a job picked by hand that outlived its day, a date that turned at
// midnight without a word, and the room for the note of a lost punch. The same on the screen is tests/browser/day-fixes.js.
import assert from 'node:assert/strict';
import test from 'node:test';

import * as logs from '../src/field/log.ts';
import * as note from '../src/field/lost.ts';
import { translate } from '../src/i18n/text.ts';
import { JOB_A, JOB_B, memoryStorage, punch } from './helpers.js';

const NOW = new Date('2026-12-16T18:00:00.000Z');
const [YESTERDAY, TODAY, TOMORROW] = ['2026-12-15', '2026-12-16', '2026-12-17'];
const JOB_C = { id: 'TEST-1003', title: '' };
const blank = (job = null) => logs.emptyLog({ name: 'Sample Tech', job, now: NOW });
const dayAndJob = (form) => [form.date, form.job?.id ?? null];
const OUT = { status: 'out', job: null, since: null };
const shift = (from, to, job) => [
  punch({ id: `in-${from}`, at: from, job }),
  ...(to ? [punch({ id: `out-${from}`, at: to, action: 'out', reason: 'shift_end', job, inId: `in-${from}` })] : []),
];

test('a job picked by hand stays for its day and follows the clock again when the date moves', () => {
  const form = logs.pick(blank(JOB_A), 'job', JOB_C);
  assert.deepEqual(dayAndJob(logs.renewed(form, TODAY, JOB_B)), [TODAY, JOB_C.id], 'all of its day');
  const next = logs.renewed(form, TOMORROW, JOB_B);
  assert.deepEqual(dayAndJob(next), [TOMORROW, JOB_B.id], 'and not the next day');
  assert.deepEqual(dayAndJob(logs.renewed(next, TOMORROW, JOB_A)), [TOMORROW, JOB_A.id], 'the clock is followed from then on');
});

test('tapping the job that is already chosen is not a pick', () => {
  const tapped = logs.pick(blank(JOB_A), 'job', { ...JOB_A });
  assert.deepEqual(dayAndJob(logs.renewed(tapped, TODAY, JOB_B)), [TODAY, JOB_B.id]);
  const typed = logs.pick(blank({ id: JOB_A.id, title: '' }), 'job', JOB_A);
  assert.equal(typed.job.title, JOB_A.title, 'the name on the button is taken over all the same');
  const twice = logs.pick(logs.pick(blank(JOB_A), 'job', JOB_C), 'job', JOB_C);
  assert.deepEqual(dayAndJob(logs.renewed(twice, TODAY, JOB_B)), [TODAY, JOB_C.id], 'a picked job tapped again stays picked');
});

test('a job picked on a log of an earlier day keeps that day', () => {
  const form = logs.pick(blank(JOB_A), 'job', JOB_C, TOMORROW);
  assert.deepEqual(dayAndJob(logs.renewed(form, TOMORROW, JOB_B)), [TODAY, JOB_C.id]);
});

test('while the log is open, midnight changes neither its date nor its job', () => {
  const form = blank(JOB_A);
  assert.equal(logs.renewed(form, TOMORROW, null, true), form);
  assert.deepEqual(dayAndJob(logs.renewed(form, TODAY, JOB_B, true)), [TODAY, JOB_B.id], 'on its own day it follows the clock');
  assert.deepEqual(dayAndJob(logs.renewed(form, TOMORROW, null)), [TOMORROW, null], 'opened anew it is about the new day');
  const dated = { ...blank(JOB_A), date: YESTERDAY, byHand: { date: true } };
  assert.deepEqual(dayAndJob(logs.renewed(dated, TODAY, JOB_B, true)), [YESTERDAY, JOB_B.id], 'under a picked date the job follows the clock');
  assert.equal(logs.renewed(dated, TODAY, null, true), dated, 'and is not taken away when the day turns');
});

test('"change the date to today" puts the job of an unwritten log right, and counts as a picked date', () => {
  const old = { ...blank(), date: YESTERDAY, job: JOB_A, byHand: { date: true, job: true } };
  const moved = logs.movedToToday(old, TODAY, JOB_B, false);
  assert.deepEqual(dayAndJob(moved), [TODAY, JOB_B.id]);
  assert.equal(moved.byHand.date, true, 'the worker set this date');
  assert.deepEqual(dayAndJob(logs.renewed(moved, TOMORROW, JOB_A)), [TODAY, JOB_A.id], 'so it does not move by itself');
  assert.deepEqual(dayAndJob(logs.movedToToday(old, TODAY, JOB_B, true)), [TODAY, JOB_A.id], 'a job the worker clocked today is right already');
});

test('"change the date to today" leaves the job of a written log to the worker', () => {
  const written = { ...blank(), date: YESTERDAY, job: JOB_A, work: 'Sample words' };
  assert.deepEqual(dayAndJob(logs.movedToToday(written, TODAY, JOB_B, false)), [TODAY, JOB_A.id]);
});

test('the phone knows which jobs were clocked on a day', () => {
  const punches = [
    ...shift('2026-12-15T15:00:00.000Z', '2026-12-15T23:00:00.000Z', JOB_A),
    ...shift('2026-12-16T05:00:00.000Z', '2026-12-16T09:00:00.000Z', JOB_C), // 10 PM to 2 AM in Denver.
    ...shift('2026-12-16T17:59:59.000Z', null, JOB_B),
  ];
  const on = (day) => [JOB_A, JOB_B, JOB_C].filter((job) => logs.clockedOn(punches, OUT, day, ` ${job.id} `, NOW)).map((job) => job.id);
  assert.deepEqual(on(YESTERDAY), [JOB_A.id, JOB_C.id]);
  assert.deepEqual(on(TODAY), [JOB_B.id, JOB_C.id], 'a night shift is on both days, and one that just began counts');
  assert.deepEqual(on(TOMORROW), []);
  assert.equal(logs.clockedOn(punches, OUT, '', JOB_A.id, NOW), false);
});

test('a clock-in from another phone, as the office has it, counts on its day', () => {
  const state = { status: 'in', job: JOB_A, since: '2026-12-16T15:00:00.000Z', elsewhere: true };
  assert.equal(logs.clockedOn([], state, TODAY, JOB_A.id, NOW), true);
  assert.equal(logs.clockedOn([], state, TODAY, JOB_B.id, NOW), false);
  assert.equal(logs.clockedOn([], state, YESTERDAY, JOB_A.id, NOW), false);
});

test('a job that was not clocked that day is said in both languages', () => {
  const date = 'X';
  assert.equal(translate('en', 'log.notClocked', { date }), 'The clock on this phone does not show you on this job on X. Check the job before you send it.');
  assert.equal(translate('es', 'log.notClocked', { date }), 'El reloj de este teléfono no te muestra en este trabajo el X. Revisa el trabajo antes de mandarlo.');
});

test('after "I told the office" the room for the next note is kept back again', () => {
  const storage = memoryStorage();
  note.keepRoom(storage);
  const room = [...storage.values].find(([key]) => !key.startsWith(note.LOST_KEY));
  const { setItem } = storage;
  storage.setItem = (key, value) => {
    if (key.startsWith(note.LOST_KEY) && storage.values.has(room[0])) throw new Error('full');
    setItem(key, value);
  };
  note.noteLost(storage, 'worker', [punch()]);
  assert.equal(storage.values.has(room[0]), false, 'a full phone gives the room up for the note');
  note.noteLost(storage, 'worker', []);
  assert.deepEqual([...storage.values], [room]);
});
