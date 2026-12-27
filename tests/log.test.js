import assert from 'node:assert/strict';
import test from 'node:test';

import { draftKey, readDraft, saveDraft } from '../src/field/draft.ts';
import { leaving, officeKeeps, onlyHere } from '../src/field/leaving.ts';
import { emptyLog, isStarted, logRecordFrom, recentJobs, stillNeeded } from '../src/field/log.ts';
import { DeviceFullError } from '../src/field/store.ts';
import { logText, punchText } from '../src/i18n/record.ts';
import { formatter, translate } from '../src/i18n/text.ts';
import { JOB_A, JOB_B, logForm, logRecord, memoryStorage, punch } from './helpers.js';

const empty = emptyLog({ name: 'Sample Tech', job: JOB_A, now: new Date('2026-12-16T05:00:00Z') });

test('a new log starts with the day, the job on the clock and the worker', () => {
  assert.equal(empty.date, '2026-12-15');
  assert.equal(empty.job.id, JOB_A.id);
  assert.equal(empty.crew, 'Sample Tech');
  assert.equal(isStarted(empty), false);
});

test('a draft survives a closed tab, for its own worker only', () => {
  const storage = memoryStorage();
  const form = logForm({ leadSigned: false });
  assert.equal(saveDraft(storage, 'one@example.test', form, 0).kept, true);
  assert.deepEqual(readDraft(storage, 'one@example.test', empty), { version: 1, form });
  assert.deepEqual(readDraft(storage, 'two@example.test', empty), { version: 0, form: empty });
});

test('an old window cannot write over a newer draft', () => {
  const storage = memoryStorage();
  const first = saveDraft(storage, 'x', logForm({ work: 'first' }), 0).draft;
  const newer = saveDraft(storage, 'x', logForm({ work: 'newer' }), first.version).draft;
  const late = saveDraft(storage, 'x', logForm({ work: 'old window' }), first.version);
  assert.deepEqual(late, { kept: false, newer });
  assert.equal(readDraft(storage, 'x', empty).form.work, 'newer');
});

test('a broken draft opens an empty log and is set aside, not written over', () => {
  const storage = memoryStorage({ [draftKey('x')]: '{"work": "half' });
  assert.deepEqual(readDraft(storage, 'x', empty), { version: 0, form: empty });
  saveDraft(storage, 'x', logForm(), 0);
  const aside = [...storage.values.keys()].find((key) => key.startsWith(`${draftKey('x')}:unreadable:`));
  assert.equal(storage.values.get(aside), '{"work": "half');
});

test('a draft kept before drafts had versions is opened, not set aside', () => {
  const storage = memoryStorage({ [draftKey('x')]: JSON.stringify(logForm({ work: 'half written' })) });
  const old = readDraft(storage, 'x', empty);
  assert.deepEqual([old.version, old.form.work, old.form.photos.length], [0, 'half written', 1]);
  assert.equal(saveDraft(storage, 'x', { ...old.form, work: 'finished' }, old.version).kept, true);
  assert.equal(readDraft(storage, 'x', empty).form.work, 'finished');
  assert.equal([...storage.values.keys()].some((key) => key.includes('unreadable')), false);
});

test('a draft the device has no room for is reported, and the last kept one stays', () => {
  const storage = memoryStorage();
  saveDraft(storage, 'x', logForm({ work: 'kept' }), 0);
  storage.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.throws(() => saveDraft(storage, 'x', logForm({ work: 'too much' }), 1), DeviceFullError);
  assert.equal(readDraft(storage, 'x', empty).form.work, 'kept');
});

test('signing out counts what is unsent and what is only on this device', () => {
  const punches = ['needs_place', 'waiting', 'refused', 'received', 'stored', 'local'].map((state) => punch({ id: state, state }));
  const logs = [logRecord({ state: 'received' }), logRecord({ id: 'log-2', state: 'waiting', form: logForm({ photos: [] }) })];
  assert.deepEqual(leaving(punches, logs, empty), {
    unsentPunches: 3, unsentLogs: 1, notKeptPunches: 1, notKeptLogs: 1, draft: false, photos: 1, voice: 0, requests: 0,
  });
  assert.equal(leaving([], [], logForm()).draft, true);
});

test('everything that exists only on this device is counted, and a stored record is not', () => {
  const mixed = ['needs_place', 'waiting', 'refused', 'received', 'stored', 'local'].map((state) => punch({ id: state, state }));
  const sent = logRecord({ state: 'stored', officeId: 'log_1', form: logForm({ photos: [{ id: 'p1', name: 'a' }, { id: 'p2', name: 'b' }] }), photoSends: { p1: { state: 'stored' } } });
  assert.equal(onlyHere(leaving(mixed, [sent], empty)), 5, 'four punches and one photo');
  assert.equal(onlyHere(leaving([punch({ state: 'stored' })], [], empty)), 0);
  assert.equal(onlyHere(leaving([], [], logForm())), 2, 'the log being written and its photo');
});

test('the crew is told to hand times in until the office says it stores them', () => {
  assert.equal(officeKeeps([]), false);
  assert.equal(officeKeeps([punch({ state: 'waiting' })]), false);
  assert.equal(officeKeeps([punch({ state: 'received' }), punch({ state: 'stored' }), punch({ state: 'waiting' })]), true);
  assert.equal(officeKeeps([punch({ state: 'stored' }), punch({ state: 'received' })]), false);
});

test('a copied record says everything the worker needs to hand it in', () => {
  const t = (key, values) => translate('en', key, values);
  const line = punchText(punch({ look: 'clock' }), t, formatter('en'));
  assert.match(line, /^Mon,? 8:00.AM - Clocked in - Test Customer Alpha \(TEST-1001\) \(Needs a look\)$/);
  const text = logText(logForm(), t, formatter('en'));
  assert.match(text, /^Monday, December 14: Test Customer Alpha \(TEST-1001\)\n/);
  for (const part of ['7.5', 'Sample Helper', 'Pulled wire', 'Panel make-up, 1, not finished', '250 ft', 'breakers']) assert.ok(text.includes(part), part);
});

test('a log says everything it still needs', () => {
  assert.deepEqual(stillNeeded({ ...empty, job: null }), ['job', 'hours', 'work', 'signs']);
  assert.deepEqual(stillNeeded(logForm()), []);
  for (const hours of ['0', '-1', '25', 'eight', '']) assert.deepEqual(stillNeeded(logForm({ hours })), ['hours'], hours);
  assert.deepEqual(stillNeeded(logForm({ techSigned: false })), ['signs']);
  assert.deepEqual(stillNeeded(logForm({ techName: ' ' })), ['signs']);
  assert.deepEqual(stillNeeded(logForm({ work: '' })), [], 'a counted task is work done');
  assert.deepEqual(stillNeeded(logForm({ work: '', items: [] })), ['work']);
});

test('a finished log waits to be sent and is not called stored', () => {
  const record = logRecordFrom(logForm(), 'log-1', new Date('2026-12-15T23:00:00Z'));
  assert.equal(record.state, 'waiting');
  assert.equal(record.writtenAt, '2026-12-15T23:00:00.000Z');
});

test('recent jobs are listed once, newest first', () => {
  assert.deepEqual(recentJobs([JOB_A, JOB_B, null, JOB_A]).map((job) => job.id), [JOB_A.id, JOB_B.id]);
});
