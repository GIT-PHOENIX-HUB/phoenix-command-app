// What the check of the whole day found: a log with yesterday's date and job, a green line over a punch the phone
// knows is missing, over a punch a full phone lost and over records that were never sent, and four Spanish lines.
// The same on the screen is tests/browser/day-fixes.js.
import assert from 'node:assert/strict';
import test from 'node:test';

import { emptyLog, isStarted, jobToday, renewed } from '../src/field/log.ts';
import { LOST_KEY, keepRoom, lostPunches, noteLost } from '../src/field/lost.ts';
import { wayToOffice } from '../src/field/waiting.ts';
import { wayText } from '../src/i18n/record.ts';
import { translate } from '../src/i18n/text.ts';
import { en, es } from '../src/i18n/translations.ts';
import { JOB_A, JOB_B, memoryStorage, punch } from './helpers.js';

const NOW = new Date('2026-12-16T18:00:00.000Z'); // Wednesday, 11 in the morning in Denver.
const YESTERDAY = new Date('2026-12-15T18:00:00.000Z');
const TODAY = '2026-12-16';
const blank = (now, job = null) => emptyLog({ name: 'Sample Tech', job, now });

test('a log nobody has started takes today and the job of today, whatever it held before', () => {
  const old = blank(YESTERDAY, JOB_A);
  assert.equal(isStarted(old), false);
  assert.deepEqual(renewed(old, TODAY, JOB_B), { ...old, date: TODAY, job: JOB_B });
  assert.deepEqual(renewed(old, TODAY, null), { ...old, date: TODAY, job: null }, "yesterday's job does not stay when there is none today");
  // A worker's choice of phase and crew is not a started log, and is not thrown away either.
  const chosen = { ...old, phase: 'trim', crew: 'Sample Tech, Sample Helper' };
  assert.deepEqual(renewed(chosen, TODAY, JOB_B), { ...chosen, date: TODAY, job: JOB_B });
});

test('a log that is as it should be is handed back untouched, so nothing is drawn or kept again', () => {
  const fresh = blank(NOW, JOB_B);
  assert.equal(renewed(fresh, TODAY, { ...JOB_B }), fresh);
  const noJob = blank(NOW);
  assert.equal(renewed(noJob, TODAY, null), noJob);
});

test('a log somebody has started keeps its words, photos, date and job', () => {
  const started = [
    { work: 'Sample words' }, { hours: '8' }, { photos: [{ id: 'a', name: 'a' }] }, { techSigned: true },
    { voice: [{ id: 'v', name: 'v' }] }, { unfinished: 'x' }, { materials: 'x' }, { needed: 'x' }, { items: [{ task: 'Sample task', qty: '', time: '', finished: true }] },
  ];
  for (const more of started) {
    const form = { ...blank(YESTERDAY, JOB_A), ...more };
    assert.equal(renewed(form, TODAY, JOB_B), form, Object.keys(more)[0]);
  }
});

test('the job of today is the one being worked on, or the one clocked out of today', () => {
  const at = (hour) => new Date(NOW.getTime() - hour * 3_600_000).toISOString();
  const worked = [punch({ at: at(4) }), punch({ id: 'p-2', at: at(1), action: 'out', reason: 'shift_end', job: JOB_A })];
  assert.deepEqual(jobToday(worked, { job: JOB_B }, NOW), JOB_B, 'clocked in');
  assert.deepEqual(jobToday(worked, { job: null }, NOW), JOB_A, 'after clocking out, the log is still about that job');
  assert.equal(jobToday(worked, { job: null }, new Date(NOW.getTime() + 24 * 3_600_000)), null, 'not the next day');
  assert.equal(jobToday([], { job: null }, NOW), null);
  // 11 at night in Denver is the next day in UTC: the working day decides.
  const late = [punch({ at: '2026-12-17T06:00:00.000Z', action: 'out', reason: 'shift_end', job: JOB_B })];
  assert.deepEqual(jobToday(late, { job: null }, new Date('2026-12-17T06:30:00.000Z')), JOB_B);
  assert.deepEqual(jobToday(late, { job: null }, new Date('2026-12-17T07:30:00.000Z')), JOB_B, 'just after midnight in Denver the log is still about the shift that ended');
  assert.equal(jobToday(late, { job: null }, new Date('2026-12-17T10:30:00.000Z')), null, 'and hours later it is not');
  // A note to the office and a punch the worker said was not theirs name no job for the log.
  const note = punch({ id: 'n', at: at(0.5), action: 'out', reason: 'note_missed', look: 'missed', job: JOB_B });
  assert.deepEqual(jobToday([...worked, note], { job: null }, NOW), JOB_A);
  assert.equal(jobToday([punch({ at: at(1), action: 'out', reason: 'shift_end', claim: 'not_mine' })], { job: null }, NOW), null);
});

const base = { punches: [], logs: [], requests: [], online: true, signedIn: true, asks: false, now: NOW };
const stored = punch({ state: 'stored' });
const hoursAgo = (hours) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();

test('the office does not "have everything" while the phone knows a punch is missing', () => {
  const missed = punch({ id: 'p-2', at: hoursAgo(2), action: 'out', reason: 'shift_end', state: 'local', look: 'missed' });
  const line = wayToOffice({ ...base, punches: [stored, missed] });
  assert.equal(line.says, 'notStored');
  assert.equal(line.counts.punches, 1);
  assert.equal(wayToOffice({ ...base, punches: [missed] }).says, 'notStored', 'also when nothing else is on the phone');
  // "Done for the day" on a break is no missing punch.
  assert.equal(wayToOffice({ ...base, punches: [stored, { ...missed, look: null }] }).says, 'atOffice');
  // It is said while the week it is in can still be opened on the clock, and not for ever after.
  const lastWeek = { ...missed, at: hoursAgo(24 * 6) };
  assert.equal(wayToOffice({ ...base, punches: [stored, lastWeek] }).says, 'notStored', 'last week');
  const longAgo = { ...missed, at: hoursAgo(24 * 20) };
  assert.equal(wayToOffice({ ...base, punches: [stored, longAgo] }).says, 'atOffice', 'three weeks ago');
});

test('a punch a full phone lost is said after the app was opened again, until the worker has told the office', () => {
  const storage = memoryStorage();
  const person = 'tenant/worker';
  assert.deepEqual(lostPunches(storage, person), []);
  const first = punch({ id: 'p-1', at: hoursAgo(3) });
  const second = punch({ id: 'p-2', at: hoursAgo(1), action: 'out', reason: 'shift_end' });
  noteLost(storage, person, [first]);
  noteLost(storage, person, [first, second]);
  assert.deepEqual(lostPunches(storage, person), [
    { id: 'p-1', at: first.at, reason: 'shift_start', job: JOB_A.id },
    { id: 'p-2', at: second.at, reason: 'shift_end', job: JOB_A.id },
  ]);
  assert.deepEqual(lostPunches(storage, 'tenant/other'), [], 'of this worker only');
  // What an earlier opening of the app lost stays written down beside what this one holds, each once.
  const other = memoryStorage();
  noteLost(other, person, [first]);
  noteLost(other, person, [second], lostPunches(other, person));
  noteLost(other, person, [second], lostPunches(other, person));
  assert.deepEqual(lostPunches(other, person).map((each) => each.id), ['p-1', 'p-2']);
  // The phone kept it after all, or the office stored it: nothing is lost.
  noteLost(storage, person, [second]);
  assert.deepEqual(lostPunches(storage, person).map((each) => each.id), ['p-2']);
  noteLost(storage, person, []);
  assert.deepEqual(lostPunches(storage, person), []);
  assert.equal(storage.getItem(`${LOST_KEY}${person}`), null);

  noteLost(storage, person, [first]);
  const line = wayToOffice({ ...base, punches: [stored], lost: lostPunches(storage, person).length });
  assert.equal(line.says, 'lost');
  assert.equal(line.counts.punches, 1);
  assert.equal(wayToOffice({ ...base, punches: [stored], lost: 1, online: false }).says, 'lost', 'with no signal too');
  assert.equal(wayToOffice({ ...base, punches: [stored, punch({ id: 'w' })], lost: 1 }).says, 'waiting', 'what can still be sent comes first');
  assert.equal(wayToOffice({ ...base, punches: [stored], lost: 1, signedIn: false }).says, 'nothing', 'nothing about an earlier punch without a sign-in');
  noteLost(storage, person, []); // The worker told the office.
  assert.deepEqual(lostPunches(storage, person), []);
});

test('the note has room of its own on a phone that is full to the last character', () => {
  const values = new Map();
  let room = 700;
  const used = () => [...values].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
  const tight = {
    getItem: (key) => values.get(key) ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => {
      if (used() - (values.has(key) ? key.length + values.get(key).length : 0) + key.length + value.length > room) throw new Error('full');
      values.set(key, value);
    },
  };
  keepRoom(tight);
  room = used(); // Other apps took the rest.
  assert.throws(() => tight.setItem('one-more', 'x'));
  noteLost(tight, 'worker', [punch()]);
  assert.equal(lostPunches(tight, 'worker').length, 1);
});

test('a note that cannot be read or written never stops the clock', () => {
  const full = { getItem: () => null, setItem: () => { throw new Error('full'); }, removeItem: () => undefined };
  assert.doesNotThrow(() => noteLost(full, 'worker', [punch()]));
  const broken = memoryStorage({ [`${LOST_KEY}worker`]: '{not json' });
  assert.deepEqual(lostPunches(broken, 'worker'), []);
  assert.deepEqual(lostPunches(memoryStorage({ [`${LOST_KEY}worker`]: '{"a":1}' }), 'worker'), []);
});

test('records from an older app that were never sent are not under "the office has everything"', () => {
  assert.equal(wayToOffice({ ...base, punches: [stored], older: 2 }).says, 'older');
  assert.equal(wayToOffice({ ...base, punches: [], older: 2 }).says, 'older');
  assert.equal(wayToOffice({ ...base, punches: [stored], older: 0 }).says, 'atOffice');
  assert.equal(wayToOffice({ ...base, punches: [stored, punch({ id: 'r', state: 'refused' })], older: 2 }).says, 'notStored', 'the worker\'s own records come first');
  assert.equal(wayToOffice({ ...base, punches: [stored], older: 2, signedIn: false }).says, 'nothing', 'nothing about earlier records without a sign-in');
});

test('the new lines read as sentences in both languages', () => {
  const none = { punches: 0, logs: 0, requests: 0, photos: 0, voice: 0 };
  const say = (lang, line) => wayText(line, (key, values) => translate(lang, key, values));
  assert.equal(say('en', { says: 'lost', counts: { ...none, punches: 2 } }), 'This phone was full and lost 2 punches. The office may not have this. Tell the office your times.');
  assert.equal(say('es', { says: 'lost', counts: { ...none, punches: 1 } }), 'Este teléfono estaba lleno y perdió 1 marca. Puede que la oficina no tenga eso. Dile tus horas a la oficina.');
  assert.match(say('en', { says: 'older', counts: none }), /never sent/);
  assert.match(say('es', { says: 'older', counts: none }), /nunca se mandaron/);
});

test('the four Spanish lines of the check, and "Pregúntale a Phoenix" as it was', () => {
  assert.equal(es['way.atOffice'], 'La oficina ya tiene todo lo que mandaste desde este teléfono.');
  assert.match(es['late.lastWeek'], /^Hay una marca que revisar/);
  assert.doesNotMatch(es['late.lastWeek'], /una hora/);
  assert.equal(es['tile.chat'], 'Pregúntale a Phoenix');
  assert.equal(es['more.chat'], 'Pregúntale a Phoenix (chat)');
  assert.equal(es['learn.goDeeper'], 'Pregúntale a Phoenix sobre esto');
  assert.equal(es['home.officeHours'], 'La oficina te cuenta {today} hoy y {week} esta semana.');
  assert.equal(en['way.atOffice'], 'The office has everything you sent from this phone.');
});

test('last week says whose hours it shows', () => {
  for (const words of [en, es]) {
    assert.ok(words['clock.lastWeekOwn'].trim());
    assert.ok(words['log.notToday'].includes('{date}'));
  }
  assert.match(en['clock.lastWeekOwn'], /this phone/);
  assert.match(en['clock.lastWeekOwn'], /not (yet )?checked with the office/);
  assert.match(es['clock.lastWeekOwn'], /este teléfono/);
});
