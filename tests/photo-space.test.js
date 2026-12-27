// Photos are shrunk to a size that fits a job record, and leave the phone only once the office has them.
import assert from 'node:assert/strict';
import test from 'node:test';

import { freePhotos, photosToFree } from '../src/field/photofree.ts';
import { PHOTO_MAX_EDGE, sizeFor } from '../src/field/photosize.ts';
import { requestFrom, emptyRequest } from '../src/field/requests.ts';
import { JOB_A, chainLock, listOf, logForm, logRecord, memoryStorage } from './helpers.js';

const photos = (...ids) => logForm({ photos: ids.map((id) => ({ id, name: `${id}.jpg` })) });
const at = (state, officeId = state === 'stored' ? `office-${state}` : '') => ({ state, officeId, problem: null });

test('a full-size phone photo is shrunk, keeping its shape', () => {
  assert.deepEqual(sizeFor(8160, 6144), { width: 2000, height: 1506, shrink: true });
  assert.deepEqual(sizeFor(3024, 4032), { width: 1500, height: 2000, shrink: true });
  assert.ok(PHOTO_MAX_EDGE >= 1600 && PHOTO_MAX_EDGE <= 2400, 'a panel label can still be read, and a week of photos fits a phone');
});

test('a photo that is already small is left as it is', () => {
  assert.deepEqual(sizeFor(1600, 1200), { width: 1600, height: 1200, shrink: false });
  assert.deepEqual(sizeFor(2000, 2000), { width: 2000, height: 2000, shrink: false });
  assert.deepEqual(sizeFor(1, 5000), { width: 1, height: 2000, shrink: true }, 'never a side of nothing');
});

test('only a photo the office said it stored may leave the phone', () => {
  const log = logRecord({
    state: 'stored', officeId: 'log_1', form: photos('stored', 'received', 'refused', 'waiting', 'untried', 'no-id'),
    photoSends: { stored: at('stored'), received: at('received'), refused: at('refused'), waiting: at('waiting'), 'no-id': at('stored', '') },
  });
  assert.deepEqual(photosToFree([log], []), ['stored']);
});

test('a photo of a log the office has not stored stays, whatever its own note says', () => {
  for (const state of ['waiting', 'received', 'refused', 'needs_place']) {
    const log = logRecord({ state, form: photos('p1'), photoSends: { p1: at('stored') } });
    assert.deepEqual(photosToFree([log], []), [], state);
  }
});

test('a photo another record still has to send stays', () => {
  const sent = logRecord({ id: 'a', state: 'stored', officeId: 'log_a', form: photos('shared'), photoSends: { shared: at('stored') } });
  const unsent = logRecord({ id: 'b', state: 'waiting', form: photos('shared') });
  assert.deepEqual(photosToFree([sent, unsent], []), []);
  const request = { ...requestFrom({ ...emptyRequest('material', JOB_A), category: 'wire', photos: [{ id: 'shared', name: 'a.jpg' }] }, 'req-1', new Date(), 'en') };
  assert.deepEqual(photosToFree([sent], [request]), []);
});

test('freeing removes the confirmed photos once, and the log still says they are at the office', async () => {
  const lock = chainLock();
  const logs = listOf([logRecord({ state: 'stored', officeId: 'log_1', form: photos('p1', 'p2'), photoSends: { p1: at('stored'), p2: at('received') } })], lock);
  const requests = listOf([], lock, memoryStorage());
  const removed = [];
  const remove = async (id) => { removed.push(id); };
  assert.equal(await freePhotos({ logs, requests, remove }), 1);
  assert.equal(await freePhotos({ logs, requests, remove }), 0);
  assert.deepEqual(removed, ['p1']);
  const [log] = logs.read();
  assert.deepEqual([log.photoSends.p1.state, log.photoSends.p1.freed, log.photoSends.p2.freed], ['stored', true, undefined]);
  assert.equal(log.form.photos.length, 2, 'the record of the photo is never removed');
});

test('a photo the phone could not remove is not marked as removed, and is tried again', async () => {
  const lock = chainLock();
  const logs = listOf([logRecord({ state: 'stored', officeId: 'log_1', form: photos('p1'), photoSends: { p1: at('stored') } })], lock);
  const requests = listOf([], lock, memoryStorage());
  assert.equal(await freePhotos({ logs, requests, remove: async () => { throw new Error('busy'); } }), 0);
  assert.equal(logs.read()[0].photoSends.p1.freed, undefined);
  assert.equal(await freePhotos({ logs, requests, remove: async () => undefined }), 1);
});
