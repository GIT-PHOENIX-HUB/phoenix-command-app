import assert from 'node:assert/strict';
import test from 'node:test';

import { isShut, lastSignedOut, offlineOwner, openFor, shutFor } from '../src/field/owner.ts';
import { memoryStorage } from './helpers.js';

const ONE = { id: 'one@example.test', name: 'Sample One' };
const TWO = { id: 'two@example.test', name: 'Sample Two' };

test('a worker who only closed the app may go on without a signal', () => {
  const storage = memoryStorage();
  assert.equal(offlineOwner(storage), null);
  assert.equal(lastSignedOut(storage), false);
  openFor(storage, ONE);
  assert.deepEqual(offlineOwner(storage), ONE);
});

test('a worker who signed out is shut out until they sign in again', () => {
  const storage = memoryStorage();
  openFor(storage, ONE);
  shutFor(storage, ONE);
  assert.equal(offlineOwner(storage), null);
  assert.equal(isShut(storage, ONE.id), true);
  assert.equal(lastSignedOut(storage), true, 'the next sign-in asks for the password');
  openFor(storage, ONE);
  assert.deepEqual(offlineOwner(storage), ONE);
});

test('another worker signing in does not open the records of the one who signed out', () => {
  const storage = memoryStorage();
  openFor(storage, ONE);
  shutFor(storage, ONE);
  openFor(storage, TWO);
  assert.deepEqual(offlineOwner(storage), TWO);
  assert.equal(isShut(storage, ONE.id), true);
  assert.equal(isShut(storage, TWO.id), false);
});

test('a full device still takes the sign-out', () => {
  const storage = memoryStorage();
  const size = () => [...storage.values].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
  openFor(storage, ONE);
  const limit = size();
  const { setItem } = storage;
  storage.setItem = (key, value) => {
    const before = (storage.getItem(key) ?? '').length + (storage.values.has(key) ? key.length : 0);
    if (size() - before + key.length + value.length > limit) throw new Error('QuotaExceededError');
    setItem(key, value);
  };
  shutFor(storage, ONE);
  assert.equal(isShut(storage, ONE.id), true);

  openFor(storage, TWO); // No room to remember a second worker, so they are never offered either.
  shutFor(storage, TWO);
  assert.equal(offlineOwner(storage), null);
});

test('broken notes about the last worker open nothing', () => {
  for (const value of ['', '{"id":', '{"id":5,"name":"x"}', 'null']) {
    assert.equal(offlineOwner(memoryStorage({ 'phoenix-last-person': value })), null, value);
  }
});
