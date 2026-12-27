// A punch the worker says is not theirs is never sent as plain hours.
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildTimePunch, readKeepsMark } from '../src/api/contracts.ts';
import { leaving, onlyHere } from '../src/field/leaving.ts';
import { sendWaiting } from '../src/field/outbox.ts';
import { clockState, freezePunch, hoursBetween, punchFor, stretches } from '../src/field/timeclock.ts';
import { answerPunch, heldPunches, officeKeepsMark, releaseHeld, toConfirm } from '../src/field/unsigned.ts';

/** The same answer for every punch that is asked about, one at a time. */
const answerPunches = (punches, claim, officeHolds) => toConfirm(punches).reduce((all, each) => answerPunch(all, each.id, claim, officeHolds), punches);
import { JOB_A, chainLock, counter, listOf, punch } from './helpers.js';

const STORED = { stored: true, officeId: 'office-1', keptAt: null, receivedAt: null, officeLook: false, flags: [] };
const morning = punch({ id: 'in', at: '2026-12-14T14:00:00.000Z', state: 'stored' });
const notByMe = punch({ id: 'out', action: 'out', reason: 'shift_end', at: '2026-12-14T18:00:00.000Z', inId: 'in', unsigned: 'visit-1' });

test('"No, not me" holds the punch on the phone when the office cannot keep that mark', () => {
  const [, held] = answerPunches([morning, notByMe], 'not_mine', false);
  assert.deepEqual([held.state, held.claim, held.at], ['held', 'not_mine', notByMe.at]);
  assert.deepEqual(heldPunches([morning, held]).map(({ id }) => id), ['out']);
  assert.deepEqual(toConfirm([morning, held]), [], 'the worker is not asked twice');
});

test('"Yes, that was me" is sent as before', () => {
  const [, mine] = answerPunches([morning, notByMe], 'mine', false);
  assert.deepEqual([mine.state, mine.claim], ['waiting', 'mine']);
});

test('a held punch is never sent, and the punches behind it still go', async () => {
  const lock = chainLock();
  const later = punch({ id: 'later', action: 'out', reason: 'break_start', at: '2026-12-14T19:00:00.000Z', inId: 'in' });
  const list = listOf(answerPunches([morning, notByMe, later], 'not_mine', false), lock);
  const calls = [];
  await sendWaiting({ list, lock, getToken: async () => 'test-token', send: async (record) => { calls.push(record.id); return STORED; } });
  assert.deepEqual(calls, ['later']);
  assert.deepEqual(list.read().map(({ state }) => state), ['stored', 'held', 'stored'], 'kept, not lost');
});

test('a held punch counts for nothing on the phone, and neither does one the office holds for its owner', () => {
  const punches = answerPunches([morning, notByMe], 'not_mine', false);
  assert.equal(clockState(punches).status, 'in', 'the office still has the worker clocked in');
  const now = new Date('2026-12-14T20:00:00.000Z');
  assert.equal(hoursBetween(stretches(punches, now), new Date('2026-12-14T00:00:00Z'), now), 6);
  const next = punchFor(punches, { action: 'stop', now, newId: counter() });
  assert.deepEqual([next.action, next.inId], ['out', 'in'], 'the real clock-out ends the real clock-in');
});

test('a clock-in somebody else made does not put the worker on the clock', () => {
  const punches = answerPunches([punch({ id: 'theirs', unsigned: 'visit-1' })], 'not_mine', false);
  assert.equal(clockState(punches).status, 'out');
  assert.deepEqual(stretches(punches, new Date('2026-12-14T20:00:00.000Z')), []);
});

test('the office shows that it keeps the mark in its own record of a punch, and only a live answer counts', () => {
  const row = (sent) => ({ punch_id: 'punch_1', action: 'in', flags: [], sent });
  const answer = (punches, more = {}) => ({ _readiness: 'live', punches, ...more });
  assert.equal(readKeepsMark(answer([row({ client_id: 'a', without_sign_in: null })])), true, 'its record has a place for the mark');
  assert.equal(readKeepsMark(answer([row({ client_id: 'a', without_sign_in: 'mine' })])), true);
  assert.equal(readKeepsMark(answer([row({ client_id: 'a' })])), false, 'an office that does not read the mark');
  assert.equal(readKeepsMark(answer([])), null, 'no punch to tell from');
  assert.equal(readKeepsMark(answer([row({ client_id: 'a', without_sign_in: null })], { _readiness: 'scaffold' })), null);
  assert.equal(readKeepsMark(null), null);
});

test('the phone takes the office\'s word that it keeps the mark from its record, or from an answer that named the mark', () => {
  const named = punch({ id: 'named', state: 'stored', unsigned: 'visit-0', claim: 'mine', officeFlags: ['without_sign_in'] });
  assert.equal(officeKeepsMark([morning], null), false, 'nothing known: a "not mine" punch is held');
  assert.equal(officeKeepsMark([morning], false), false);
  assert.equal(officeKeepsMark([morning], true), true);
  assert.equal(officeKeepsMark([morning, named], null), true);
  assert.equal(officeKeepsMark([{ ...named, state: 'received' }], null), false, 'an answer that stored nothing proves nothing');
  assert.equal(officeKeepsMark([{ ...named, officeFlags: ['no_place'] }], null), false);
});

test('once the office can keep the mark, the held punch goes with it, unchanged', () => {
  const [, held] = answerPunches([morning, notByMe], 'not_mine', false);
  const [, freed] = releaseHeld([morning, held]);
  assert.deepEqual([freed.state, freed.claim, freed.at, freed.id], ['waiting', 'not_mine', notByMe.at, notByMe.id]);
  const body = buildTimePunch({ ...freed, ...freezePunch(freed, [morning, freed]) });
  assert.deepEqual([body.without_sign_in, body.client_id, body.punched_at], ['not_mine', 'out', notByMe.at]);
  const [, direct] = answerPunches([morning, notByMe], 'not_mine', true);
  assert.equal(direct.state, 'waiting', 'an office that keeps the mark gets the punch at once');
});

test('a sign-out counts a held punch as not at the office', () => {
  const punches = answerPunches([morning, notByMe], 'not_mine', false);
  const left = leaving(punches, [], null);
  assert.equal(left.unsentPunches, 1);
  assert.equal(onlyHere(left), 1);
});

test('a held clock-in from another job does not reach the next punch', () => {
  const punches = answerPunches([punch({ id: 'theirs', unsigned: 'visit-1' })], 'not_mine', false);
  const mine = punchFor(punches, { action: 'start', now: new Date('2026-12-14T16:00:00.000Z'), job: JOB_A, newId: counter() });
  assert.deepEqual([mine.action, mine.reason], ['in', 'shift_start']);
});
