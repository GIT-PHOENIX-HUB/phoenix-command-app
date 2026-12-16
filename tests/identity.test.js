import assert from 'node:assert/strict';
import test from 'node:test';

import { personOf, tokenOf } from '../src/auth/person.ts';
import { draftKey, readDraft, saveDraft } from '../src/field/draft.ts';
import { claimOlder, olderRecords, refuseOlder } from '../src/field/older.ts';
import { openParked, park, parkedLogs } from '../src/field/parked.ts';
import { recordList } from '../src/field/store.ts';
import { chainLock, logForm, logRecord, memoryStorage, punch } from './helpers.js';

const TENANT = '11111111-2222-3333-4444-555555555555';
const account = (object, changes = {}) => ({
  username: 'Sample.Tech@example.test', name: 'Sample Tech', tenantId: TENANT, localAccountId: object,
  idTokenClaims: { tid: TENANT, oid: object }, ...changes,
});
const FIRST = account('AAAAAAAA-0000-4000-8000-000000000001');
const SECOND = account('aaaaaaaa-0000-4000-8000-000000000002');

const listsOf = (storage, person) => {
  const lock = chainLock();
  return {
    punches: recordList(storage, `phoenix-punches:${person.id}`, lock),
    logs: recordList(storage, `phoenix-logs:${person.id}`, lock),
  };
};
const beforeIds = () => memoryStorage({
  'phoenix-punches:sample.tech@example.test': JSON.stringify([punch({ id: 'old-1' }), punch({ id: 'old-2', action: 'out', at: '2026-12-14T23:00:00.000Z' })]),
  'phoenix-logs:sample.tech@example.test': JSON.stringify([logRecord({ id: 'old-log' })]),
  [draftKey('sample.tech@example.test')]: JSON.stringify(logForm({ work: 'half written' })),
});

test('a worker is their tenant and object id, so a username given to somebody else is somebody else', () => {
  assert.equal(personOf(FIRST).id, `${TENANT}/aaaaaaaa-0000-4000-8000-000000000001`);
  assert.equal(personOf(FIRST).username, personOf(SECOND).username);
  assert.notEqual(personOf(FIRST).id, personOf(SECOND).id);
  assert.equal(personOf(account('', { idTokenClaims: {} })), null, 'an account without the ids is nobody');
});

test('a token is used only for the worker whose records are being sent', () => {
  const result = { account: SECOND, accessToken: 'token of the second' };
  assert.equal(tokenOf(result, personOf(SECOND).id), 'token of the second');
  assert.throws(() => tokenOf(result, personOf(FIRST).id), ({ problem }) => problem.kind === 'signin');
  assert.throws(() => tokenOf({ accessToken: 'x', account: null }, personOf(FIRST).id), ({ problem }) => problem.kind === 'signin');
});

test('records kept under a username wait until their owner says they are theirs', async () => {
  const storage = beforeIds();
  const me = personOf(FIRST);
  const lists = listsOf(storage, me);
  await lists.punches.update((all) => [...all, punch({ id: 'new-1', at: '2026-12-15T15:00:00.000Z' })]);

  const found = olderRecords(storage, me);
  assert.deepEqual([found.punches.length, found.logs.length, found.draft.work], [2, 1, 'half written']);
  assert.deepEqual([found.first, found.last], ['2026-12-14T15:00:00.000Z', '2026-12-14T23:00:00.000Z']);
  assert.deepEqual(lists.punches.read().map((p) => p.id), ['new-1'], 'nothing is taken over by itself');

  await claimOlder(storage, me, lists);
  assert.deepEqual(lists.punches.read().map((p) => p.id), ['old-1', 'old-2', 'new-1']);
  assert.deepEqual(lists.logs.read().map((l) => l.id), ['old-log']);
  assert.deepEqual(parkedLogs(storage, me.id).map(({ form }) => form.work), ['half written']);
  assert.equal(olderRecords(storage, me), null);
  assert.equal(JSON.parse(storage.getItem('phoenix-punches:sample.tech@example.test')).length, 2, 'the old copy stays');
});

test('a claim that was cut short is offered again, and finished without doubles', async () => {
  const storage = beforeIds();
  const me = personOf(FIRST);
  const lists = listsOf(storage, me);
  const full = { ...lists.logs, update: async () => { throw new Error('no room'); } };
  await assert.rejects(claimOlder(storage, me, { ...lists, logs: full }), /no room/);
  assert.deepEqual([olderRecords(storage, me).punches.length, olderRecords(storage, me).logs.length], [0, 1]);
  assert.equal(olderRecords(storage, personOf(SECOND)), null);
  await claimOlder(storage, me, lists);
  assert.deepEqual([lists.punches.read().length, lists.logs.read().length, olderRecords(storage, me)], [2, 1, null]);
});

test('a parked log never takes the place of the one being written', () => {
  const storage = memoryStorage();
  const empty = logForm({ work: '' });
  saveDraft(storage, 'me', logForm({ work: 'mine' }), 0);
  park(storage, 'me', 'visit-1', logForm({ work: 'parked' }));
  assert.equal(openParked(storage, 'me', 'visit-1'), null);
  assert.equal(readDraft(storage, 'me', empty).form.work, 'mine');

  saveDraft(storage, 'me', { ...empty, hours: '', items: [], unfinished: '', materials: '', needed: '', photos: [], leadName: '', techSigned: false, leadSigned: false }, 1);
  assert.equal(openParked(storage, 'me', 'visit-1').kept, true);
  assert.equal(readDraft(storage, 'me', empty).form.work, 'parked');
  assert.deepEqual(parkedLogs(storage, 'me'), []);
});

test('once claimed, or refused, they are not offered to the wrong person', async () => {
  const storage = beforeIds();
  const [me, other] = [personOf(FIRST), personOf(SECOND)];
  refuseOlder(storage, other);
  assert.equal(olderRecords(storage, other), null);
  assert.equal(olderRecords(storage, me).punches.length, 2, 'still held for their owner');
  await claimOlder(storage, me, listsOf(storage, me));

  const again = beforeIds();
  await claimOlder(again, me, listsOf(again, me));
  assert.equal(olderRecords(again, other), null);
  await assert.rejects(claimOlder(again, other, listsOf(again, other)), /somebody else/);
});

test('a worker the phone remembers only by username has no older records to claim', () => {
  assert.equal(olderRecords(beforeIds(), { id: 'sample.tech@example.test', name: 'Sample Tech' }), null);
});
