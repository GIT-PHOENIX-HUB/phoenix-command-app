import assert from 'node:assert/strict';
import test from 'node:test';

import { emptyLog, isStarted, keepDraft, logRecordFrom, readDraft, recentJobs, stillNeeded } from '../src/field/log.ts';
import { JOB_A, JOB_B, logForm, memoryStorage } from './helpers.js';

const empty = emptyLog({ name: 'Sample Tech', job: JOB_A, now: new Date(2026, 11, 15, 16) });

test('a new log starts with the day, the job on the clock and the worker', () => {
  assert.equal(empty.date, '2026-12-15');
  assert.equal(empty.job.id, JOB_A.id);
  assert.equal(empty.crew, 'Sample Tech');
  assert.equal(isStarted(empty), false);
});

test('a draft survives a closed tab, for its own worker only', () => {
  const storage = memoryStorage();
  const form = logForm({ leadSigned: false });
  keepDraft(storage, 'one@example.test', form);
  assert.deepEqual(readDraft(storage, 'one@example.test', empty), form);
  assert.deepEqual(readDraft(storage, 'two@example.test', empty), empty);
});

test('a broken draft opens an empty log', () => {
  const storage = memoryStorage({ 'phoenix-log-draft:x': '{"work": "half' });
  assert.deepEqual(readDraft(storage, 'x', empty), empty);
});

test('a log says everything it still needs', () => {
  assert.deepEqual(stillNeeded({ ...empty, job: null }), ['job', 'hours', 'work', 'signs']);
  assert.deepEqual(stillNeeded(logForm()), []);
  for (const hours of ['0', '-1', '25', 'eight', '']) assert.deepEqual(stillNeeded(logForm({ hours })), ['hours'], hours);
  assert.deepEqual(stillNeeded(logForm({ leadSigned: false })), ['signs']);
  assert.deepEqual(stillNeeded(logForm({ leadName: ' ' })), ['signs']);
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
