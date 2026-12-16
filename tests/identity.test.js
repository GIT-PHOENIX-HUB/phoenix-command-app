import assert from 'node:assert/strict';
import test from 'node:test';

import { personOf, tokenOf } from '../src/auth/person.ts';
import { draftKey, readDraft, saveDraft } from '../src/field/draft.ts';
import { olderCount, olderRecords } from '../src/field/older.ts';
import { sendWaiting } from '../src/field/outbox.ts';
import { openParked, openPlace, parkedLogs, parkedOwner } from '../src/field/parked.ts';
import { recordList } from '../src/field/store.ts';
import { weekDays } from '../src/field/timeclock.ts';
import { olderText } from '../src/i18n/record.ts';
import { formatter, translate } from '../src/i18n/text.ts';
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
  assert.equal(FIRST.username.toLowerCase(), SECOND.username.toLowerCase());
  assert.notEqual(personOf(FIRST).id, personOf(SECOND).id);
  assert.equal(personOf(account('', { idTokenClaims: {} })), null, 'an account without the ids is nobody');
});

test('a token is used only for the worker whose records are being sent', () => {
  const result = { account: SECOND, accessToken: 'token of the second' };
  assert.equal(tokenOf(result, personOf(SECOND).id), 'token of the second');
  assert.throws(() => tokenOf(result, personOf(FIRST).id), ({ problem }) => problem.kind === 'signin');
  assert.throws(() => tokenOf({ accessToken: 'x', account: null }, personOf(FIRST).id), ({ problem }) => problem.kind === 'signin');
});

test('records kept under a username are nobody\'s: not sent, not counted, and still there', async () => {
  const storage = beforeIds();
  for (const me of [personOf(FIRST), personOf(SECOND)]) {
    const lists = listsOf(storage, me);
    const [found, ...others] = olderRecords(storage);
    assert.deepEqual([found.username, others.length], ['sample.tech@example.test', 0]);
    assert.deepEqual([found.punches.length, found.logs.length, found.draft.work, olderCount([found])], [2, 1, 'half written', 4]);
    assert.deepEqual([found.first, found.last], ['2026-12-14T15:00:00.000Z', '2026-12-14T23:00:00.000Z']);

    const sent = [];
    await sendWaiting({
      list: lists.punches, lock: chainLock(), getToken: async () => 'token of whoever has the username now',
      send: async (record) => { sent.push(record.id); return { stored: true, officeId: 'x', keptAt: null }; },
    });
    assert.deepEqual([sent, lists.punches.read(), lists.logs.read()], [[], [], []]);
    assert.ok(weekDays(lists.punches.read(), new Date('2026-12-15T16:00:00.000Z')).every((day) => day.hours === 0));
  }
  assert.equal(JSON.parse(storage.getItem('phoenix-punches:sample.tech@example.test')).length, 2);
});

test('the copy for the office says whose name they were under, and that the owner is not proven', () => {
  const [found] = olderRecords(beforeIds());
  const texts = { en: /owner not proven/i, es: /no se sabe de quién/i };
  for (const [lang, unproven] of Object.entries(texts)) {
    const text = olderText(found, (key, values) => translate(lang, key, values), formatter(lang));
    assert.match(text, unproven);
    assert.match(text, /sample\.tech@example\.test/);
    assert.match(text, /TEST-1001/);
    assert.match(text, /half written/);
    assert.equal(/33\.45|112\.07/.test(text), false, 'where somebody was is not in it');
  }
});

test('a worker\'s own records are not older ones', () => {
  const id = personOf(FIRST).id;
  const storage = memoryStorage({
    [`phoenix-punches:${id}`]: JSON.stringify([punch()]),
    [draftKey(`${id}#visit-1`)]: JSON.stringify({ version: 1, form: logForm() }),
    'phoenix-punches:unreadable@example.test': '{',
  });
  assert.deepEqual(olderRecords(storage), []);
});

test('a parked log never takes the place of the one being written', () => {
  const storage = memoryStorage();
  const empty = logForm({ work: '' });
  saveDraft(storage, 'me', logForm({ work: 'mine' }), 0);
  openPlace(storage, 'me', 'visit-1');
  saveDraft(storage, parkedOwner('me', 'visit-1'), logForm({ work: 'parked' }), 0);
  assert.equal(openParked(storage, 'me', 'visit-1'), null);
  assert.equal(readDraft(storage, 'me', empty).form.work, 'mine');

  saveDraft(storage, 'me', { ...empty, hours: '', items: [], unfinished: '', materials: '', needed: '', photos: [], leadName: '', techSigned: false, leadSigned: false }, 1);
  assert.equal(openParked(storage, 'me', 'visit-1').kept, true);
  assert.equal(readDraft(storage, 'me', empty).form.work, 'parked');
  assert.deepEqual(parkedLogs(storage, 'me'), []);
});
