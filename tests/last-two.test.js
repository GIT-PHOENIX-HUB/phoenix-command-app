// What the third check of the whole day found: a log date or job picked by hand that was changed back, a full phone
// that lost several punches and said one, and a lost punch hidden behind one that waits.
// The same on the screen is tests/browser/day-fixes.js.
import assert from 'node:assert/strict';
import test from 'node:test';

import { DRAFT_KEY, readDraft, saveDraft } from '../src/field/draft.ts';
import * as logs from '../src/field/log.ts';
import * as note from '../src/field/lost.ts';
import { wayToOffice } from '../src/field/waiting.ts';
import { translate } from '../src/i18n/text.ts';
import { JOB_A, JOB_B, logForm, memoryStorage, punch } from './helpers.js';

const NOW = new Date('2026-12-16T18:00:00.000Z');
const [YESTERDAY, TODAY, TOMORROW] = ['2026-12-15', '2026-12-16', '2026-12-17'];
const blank = (job = null) => logs.emptyLog({ name: 'Sample Tech', job, now: NOW });
const dayAndJob = (form) => [form.date, form.job?.id ?? null];

test('a date picked by hand stays, and the job the app filled in is still renewed', () => {
  const form = { ...blank(JOB_A), date: YESTERDAY, byHand: { date: true } };
  assert.deepEqual(dayAndJob(logs.renewed(form, TODAY, JOB_B)), [YESTERDAY, JOB_B.id]);
  assert.deepEqual(dayAndJob(logs.renewed(form, TOMORROW, null)), [YESTERDAY, null], 'after midnight too');
});

test('a job picked by hand stays all day, and ends when the date the app filled in moves on', () => {
  const form = { ...blank(), job: JOB_A, byHand: { job: true } };
  assert.deepEqual(dayAndJob(logs.renewed(form, TODAY, JOB_B)), [TODAY, JOB_A.id]);
  assert.deepEqual(dayAndJob(logs.renewed(form, TOMORROW, JOB_B)), [TOMORROW, JOB_B.id]);
  const emptied = { ...form, job: null };
  assert.equal(logs.renewed(emptied, TODAY, JOB_B).job, null, 'a job the worker took out is not put back');
});

test('a log whose date and job were both picked by hand is handed back untouched', () => {
  const form = { ...blank(), date: YESTERDAY, job: JOB_A, byHand: { date: true, job: true } };
  assert.equal(logs.renewed(form, TODAY, JOB_B), form);
});

test('picking marks only what was picked, and a new log has no marks', () => {
  assert.deepEqual(blank().byHand, {});
  const dated = logs.pick(blank(JOB_A), 'date', YESTERDAY);
  assert.deepEqual([dayAndJob(dated), dated.byHand], [[YESTERDAY, JOB_A.id], { date: true }]);
  assert.deepEqual(logs.pick(dated, 'job', JOB_B).byHand, { date: true, job: true });
});

test('what was picked by hand is still marked after the app was closed', () => {
  const storage = memoryStorage();
  saveDraft(storage, 'worker', { ...blank(), date: YESTERDAY, byHand: { date: true } }, 0);
  assert.deepEqual(dayAndJob(logs.renewed(readDraft(storage, 'worker', blank()).form, TODAY, JOB_B)), [YESTERDAY, JOB_B.id]);
  saveDraft(storage, 'worker', blank(), 1);
  assert.deepEqual(dayAndJob(logs.renewed(readDraft(storage, 'worker', blank()).form, TOMORROW, JOB_B)), [TOMORROW, JOB_B.id], 'the empty log after a sent one is the app\'s');
});

test('a log kept before there were marks loses neither its date nor its job', () => {
  const { byHand: _, ...old } = { ...blank(), date: YESTERDAY, job: JOB_A };
  for (const kept of [{ version: 3, form: old }, old]) {
    const storage = memoryStorage({ [`${DRAFT_KEY}worker`]: JSON.stringify(kept) });
    assert.deepEqual(dayAndJob(logs.renewed(readDraft(storage, 'worker', blank()).form, TODAY, JOB_B)), [YESTERDAY, JOB_A.id]);
  }
  const noJob = memoryStorage({ [`${DRAFT_KEY}worker`]: JSON.stringify({ version: 3, form: { ...old, job: null } }) });
  assert.deepEqual(dayAndJob(logs.renewed(readDraft(noJob, 'worker', blank()).form, TODAY, JOB_B)), [YESTERDAY, JOB_B.id], 'with no job there is none to lose');
  const words = memoryStorage({ [`${DRAFT_KEY}worker`]: JSON.stringify({ version: 3, form: { ...old, work: 'Sample words' } }) });
  assert.equal(readDraft(words, 'worker', blank()).form.work, 'Sample words');
});

/** Ids, a worker and a job as long as real ones, so the room for the note is as tight as on a phone. */
const LONG_WORKER = 'aaaaaaaa-0000-4000-8000-000000000001/bbbbbbbb-0000-4000-8000-000000000001';
const LONG_JOB = { id: `TEST-${'9'.repeat(60)}`, title: 'Test Customer Alpha' };
const long = (number) => punch({
  id: `cccccccc-0000-4000-8000-${String(number).padStart(12, '0')}`, at: `2026-12-16T1${number % 10}:00:00.000Z`,
  action: 'out', reason: 'break_start', job: LONG_JOB,
});

/** A phone with room for the note's reserve, that other apps then filled to the last character. */
function fullPhone() {
  const values = new Map();
  const size = (key) => (values.has(key) ? key.length + values.get(key).length : 0);
  const used = () => [...values.keys()].reduce((sum, key) => sum + size(key), 0);
  let room = Infinity;
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => {
      if (used() - size(key) + key.length + value.length > room) throw new Error('full');
      values.set(key, value);
    },
  };
  note.keepRoom(storage);
  room = used();
  return storage;
}
const saidLost = (storage, held) => note.lostPunches(storage, LONG_WORKER).filter((each) => !held?.has(each.id)).length
  + (note.lostMore?.(storage, LONG_WORKER, held ?? new Set()) ?? 0);
const ids = (punches) => new Set(punches.map((each) => each.id));

test('a full phone counts every punch it lost, also those it has no room to name', () => {
  for (const count of [1, 2, 3, 12, 120]) {
    const storage = fullPhone();
    const punches = Array.from({ length: count }, (_, index) => long(index));
    for (let pressed = 1; pressed <= count; pressed += 1) {
      note.noteLost(storage, LONG_WORKER, punches.slice(0, pressed), [], 0);
      assert.equal(saidLost(storage), pressed);
    }
    assert.equal(note.lostPunches(storage, LONG_WORKER).at(-1).id, punches.at(-1).id, 'the newest is named');
  }
});

test('the count goes down again as the office stores the punches of the open app', () => {
  const storage = fullPhone();
  const punches = [long(1), long(2), long(3)];
  const held = ids(punches);
  const now = (open) => note.noteLost(storage, LONG_WORKER, open, [], note.lostMore?.(storage, LONG_WORKER, held));
  now(punches);
  assert.equal(saidLost(storage), 3, 'closed here, all three are lost');
  assert.equal(saidLost(storage, held), 0, 'while they are held, none of them is lost');
  now(punches);
  assert.equal(saidLost(storage), 3, 'written twice, as by a second window, they are counted once');
  now(punches.slice(1));
  assert.equal(saidLost(storage), 2);
  now([]);
  assert.equal(saidLost(storage), 0);
  assert.equal(storage.getItem(`${note.LOST_KEY}${LONG_WORKER}`), null);
});

test('what an earlier opening lost stays counted beside what this one holds and after that was stored', () => {
  const storage = fullPhone();
  note.noteLost(storage, LONG_WORKER, [long(1), long(2), long(3)]);
  const held = ids([long(4), long(5)]);
  const now = (open) => note.noteLost(
    storage, LONG_WORKER, open, note.lostPunches(storage, LONG_WORKER).filter((each) => !held.has(each.id)), note.lostMore?.(storage, LONG_WORKER, held),
  );
  now([long(4)]);
  assert.equal(saidLost(storage), 4);
  assert.equal(saidLost(storage, held), 3);
  now([long(4), long(5)]);
  assert.equal(saidLost(storage), 5);
  now([]);
  assert.equal(saidLost(storage), 3, 'the two of this opening are stored, the three of before are still lost');
  note.noteLost(storage, LONG_WORKER, []); // The worker told the office.
  assert.equal(saidLost(storage), 0);
});

test('a phone with no room for one more character takes a name out sooner than it says too few', () => {
  const storage = memoryStorage();
  note.noteLost(storage, LONG_WORKER, [long(1)]);
  const { setItem } = storage;
  const most = storage.getItem(`${note.LOST_KEY}${LONG_WORKER}`).length;
  storage.setItem = (key, value) => { if (value.length > most) throw new Error('full'); setItem(key, value); };
  note.noteLost(storage, LONG_WORKER, [long(1), long(2)]);
  assert.equal(saidLost(storage), 2);
  const held = ids([long(1), long(2)]);
  assert.equal(saidLost(storage, held), 0, 'and still knows them as the ones this window holds');
});

const base = { logs: [], requests: [], online: true, signedIn: true, asks: false, now: NOW };

test('a lost punch is told also while another one waits', () => {
  for (const [online, says] of [[true, 'waiting'], [false, 'noSignal']]) {
    const way = wayToOffice({ ...base, punches: [punch()], lost: 2, online });
    assert.deepEqual([way.says, way.counts.punches, way.lost], [says, 1, 2]);
  }
  assert.equal(wayToOffice({ ...base, punches: [punch()], lost: 2, signedIn: false }).lost, 0, 'nothing about an earlier punch without a sign-in');
});

test('the line about a lost punch does not claim to know what the office has', () => {
  const said = { en: /The office may not have this\./, es: /Puede que la oficina no tenga eso\./ };
  for (const lang of ['en', 'es']) {
    const line = translate(lang, 'way.lost', { what: '1' });
    assert.match(line, said[lang]);
    assert.doesNotMatch(line, /does NOT|NO tiene/);
  }
});

test('punches with no time left on the phone are said in both languages', () => {
  assert.equal(translate('en', 'way.lostMore', { what: '2 punches' }), 'For 2 punches the phone could not keep the time.');
  assert.equal(translate('es', 'way.lostMore', { what: '2 marcas' }), 'De 2 marcas el teléfono no pudo guardar la hora.');
});

test('what the office gets of a log has no marks in it', () => {
  assert.equal('byHand' in logs.logRecordFrom({ ...logForm(), byHand: { date: true } }, 'log-1', NOW).form, false);
});
