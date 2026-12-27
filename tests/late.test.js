// A punch the office says was sent late: the worker sees it, and nothing else changes by it.
import assert from 'node:assert/strict';
import test from 'node:test';

import { createGatewayClient } from '../src/api/client.ts';
import { readPunchesAtOffice } from '../src/api/contracts.ts';
import { GatewayProblem } from '../src/api/errors.ts';
import { clockWatch } from '../src/field/clockwatch.ts';
import { clockwork } from '../src/field/clockwork.ts';
import { calmLate, keptList, lateForToday, lateOnDay } from '../src/field/late.ts';
import { recordList } from '../src/field/store.ts';
import { needsLook, weekDays } from '../src/field/timeclock.ts';
import { feedback, progress } from '../src/me/progress.ts';
import { JOB_A, PLACE, chainLock, counter, memoryStorage, punch } from './helpers.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = Date.parse('2026-12-14T15:00:00.000Z');
const newId = counter('late');

/** One row of the office's own record of the worker's punches. */
const row = ({ id = 'p-1', flags = ['sent_late'], ...more } = {}) => ({
  punch_id: `o-${id}`, action: 'in', reason: 'shift_start', punched_at: new Date(START).toISOString(), job_id: JOB_A.id,
  counts: true, on_hold: false, flags, ...more,
  sent: { client_id: id, in_client_id: null, needs_look: null, without_sign_in: null, ...more.sent },
});
const live = (body) => ({ _readiness: 'live', ...body });

/** The app on one phone. `office` is what every phone of this worker talks to. */
function app({ storage = memoryStorage(), office = { rows: [], status: 'out' }, world = { now: START }, visit = () => null } = {}) {
  const phone = { online: true, asked: 0 };
  const reach = () => { if (!phone.online) throw new GatewayProblem({ kind: 'offline', neverLeft: true }); };
  const work = clockwork({
    list: recordList(storage, 'phoenix-punches:worker', chainLock()),
    lock: chainLock(),
    officeList: keptList(storage, 'phoenix-office-punches:worker'),
    gateway: {
      sendPunch: async (record) => {
        reach();
        const flags = Math.abs(world.now - Date.parse(record.at)) > 15 * MINUTE ? ['sent_late'] : [];
        office.rows.push(row({ id: record.id, flags, action: record.action, reason: record.reason, punched_at: record.at }));
        return { stored: true, officeId: `o-${record.id}`, keptAt: record.at, receivedAt: new Date(world.now).toISOString(), officeLook: false, flags };
      },
      clockStatus: async () => {
        reach();
        return { known: true, status: office.status, since: null, job: '', inId: null, todayHours: null, weekHours: null, onHold: 0, leftOpen: [] };
      },
      keepsSignInMark: async () => true,
      punchAtOffice: async () => null,
      punchesAtOffice: async () => { reach(); phone.asked += 1; return readPunchesAtOffice(live({ punches: office.rows })); },
    },
    getToken: async () => 'test-token',
    watch: clockWatch(storage, { now: () => world.now, elapsed: () => world.now }),
    visit,
    signedInAt: () => 0,
    readPlace: async () => ({ place: PLACE }),
    now: () => new Date(world.now),
    newId,
  });
  return { work, phone, world, office, storage };
}

/** Clocked in with no signal, and the signal came back an hour later. */
async function sentLate() {
  const one = app();
  one.phone.online = false;
  await one.work.press('start', JOB_A);
  await one.work.locate();
  await one.work.sendPunches();
  one.world.now += HOUR;
  one.phone.online = true;
  one.office.status = 'in';
  return one;
}

test('a punch the office says was sent late is shown on that punch and that day', async () => {
  const { work } = await sentLate();
  assert.deepEqual(work.view().late, [], 'nothing before the office has said so');
  await work.sendPunches();
  const [found, ...more] = work.view().late;
  assert.equal(more.length, 0);
  assert.deepEqual([found.id, found.at, found.here, found.strong], [work.view().punches[0].id, new Date(START).toISOString(), true, false]);
  assert.equal(lateOnDay(work.view().late, new Date(START)).length, 1);
  assert.equal(lateOnDay(work.view().late, new Date(START + 24 * HOUR)).length, 0);
});

test('it changes no hours, gives no "needs a look", and the next punch goes as always', async () => {
  const { work, world } = await sentLate();
  const before = weekDays(work.view().punches, new Date(world.now));
  await work.sendPunches();
  assert.equal(work.view().late.length, 1);
  assert.deepEqual(weekDays(work.view().punches, new Date(world.now)), before);
  assert.equal(needsLook(work.view().punches[0]), false);
  assert.deepEqual(await work.press('stop'), { ok: true, notice: null });
  assert.equal(work.view().state.status, 'out');
});

test('it is there after the app was closed, also with no signal', async () => {
  const { work, storage, world } = await sentLate();
  await work.sendPunches();
  const again = app({ storage, world });
  again.phone.online = false;
  await again.work.readOffice();
  assert.equal(again.work.view().late.length, 1);
});

test('it is there on another phone, which has no such punch', async () => {
  const { work, office, world } = await sentLate();
  await work.sendPunches();
  const other = app({ office, world });
  assert.deepEqual(other.work.view().late, []);
  await other.work.readOffice();
  const [found] = other.work.view().late;
  assert.deepEqual([found.at, found.reason, found.job.id, found.here, found.strong], [new Date(START).toISOString(), 'shift_start', JOB_A.id, false, false]);
  assert.deepEqual(other.work.view().punches, [], 'it is no punch of this phone, so it counts no hours here');
});

test('it goes away when the office has settled the time', async () => {
  const { work, office, world } = await sentLate();
  await work.sendPunches();
  await work.readOffice();
  assert.equal(work.view().late.length, 1);
  office.rows[0].flags = ['corrected'];
  world.now += 11 * MINUTE;
  await work.readOffice();
  assert.deepEqual(work.view().late, []);
});

test('the list is asked for once, then only when something changed or ten minutes went by', async () => {
  const { work, phone, office, world } = await sentLate();
  await work.sendPunches();
  await work.readOffice();
  await work.readOffice();
  assert.equal(phone.asked, 1);
  office.status = 'out';
  await work.readOffice();
  assert.equal(phone.asked, 2);
  world.now += 11 * MINUTE;
  await work.readOffice();
  assert.equal(phone.asked, 3);
});

test('a stronger mark stays, and the calm words are not said about such a punch', async () => {
  const office = { status: 'in', rows: [
    row({ id: 'held', on_hold: true, counts: false }), row({ id: 'long', counts: false }),
    row({ id: 'said', sent: { needs_look: 'missed' } }), row({ id: 'calm' }),
  ] };
  const own = punch({ id: 'held', state: 'stored', officeFlags: ['sent_late'], officeLook: true });
  const storage = memoryStorage({ 'phoenix-punches:worker': JSON.stringify([own]) });
  const { work } = app({ office, storage });
  await work.readOffice();
  const { late, punches } = work.view();
  assert.deepEqual(late.map(({ id, here, strong }) => [id, here, strong]), [['held', true, true], ['long', false, true], ['said', false, true], ['calm', false, false]]);
  assert.equal(needsLook(punches[0]), true);
  assert.deepEqual(calmLate(late).map(({ id }) => id), ['calm']);
});

test('no words about a note, a punch that is not the worker\'s, or one the office set aside', async () => {
  const office = { status: 'out', rows: [
    row({ id: 'note', action: 'out', reason: null, on_hold: true, counts: false, sent: { needs_look: 'missed' } }),
    row({ id: 'stranger', on_hold: true, counts: false, sent: { without_sign_in: 'not_mine' } }),
    row({ id: 'aside', counts: false, flags: ['sent_late', 'void'] }),
  ] };
  const own = [
    punch({ id: 'own-note', action: 'out', reason: 'note_missed', look: 'missed', state: 'stored', officeFlags: ['sent_late'] }),
    punch({ id: 'own-stranger', unsigned: 'visit-1', claim: 'not_mine', state: 'stored', officeFlags: ['sent_late'] }),
  ];
  const { work } = app({ office, storage: memoryStorage({ 'phoenix-punches:worker': JSON.stringify(own) }) });
  await work.readOffice();
  assert.deepEqual(work.view().late, []);
});

test('nothing from the office\'s list is shown to somebody who is not signed in', async () => {
  let who = null;
  const { work } = app({ office: { status: 'out', rows: [row()] }, visit: () => who });
  await work.readOffice();
  assert.equal(work.view().late.length, 1);
  who = 'visit-1';
  assert.deepEqual(work.view().late, []);
});

test('a job switch is two rows at the office and one punch to the worker', () => {
  const both = [row({ id: 's', action: 'out', reason: 'switch_out' }), row({ id: 's', reason: 'switch_in', job_id: 'TEST-1002' })];
  const read = readPunchesAtOffice(live({ punches: both }));
  assert.deepEqual(read.map(({ id, reason, job }) => [id, reason, job]), [['s', 'switch', 'TEST-1002']]);
});

test('an answer that is not live, or has rows with no time or no phone, gives nothing to show', () => {
  assert.equal(readPunchesAtOffice({ punches: [row()] }), null);
  assert.equal(readPunchesAtOffice(live({})), null);
  assert.deepEqual(readPunchesAtOffice(live({ punches: [null, {}, { ...row(), punched_at: 'soon' }, { ...row(), sent: { client_id: null } }] })), []);
});

test('the client reads the worker\'s own punches back', async () => {
  const seen = [];
  const client = createGatewayClient({
    base: 'http://office.test', isOnline: () => true,
    fetch: async (url, { method, headers }) => { seen.push([method, url, headers.Authorization]); return new Response(JSON.stringify(live({ punches: [row()] })), { status: 200 }); },
  });
  const [found] = await client.punchesAtOffice('test-token');
  assert.deepEqual([found.id, found.late], ['p-1', true]);
  assert.deepEqual(seen, [['GET', 'http://office.test/v1/timeclock/punches', 'Bearer test-token']]);
});

test('another phone gives no calm words about a punch from a wrong clock, and says why', () => {
  const note = row({ id: 'p-1-clock', action: 'out', reason: null, on_hold: true, counts: false, sent: { needs_look: 'clock' } });
  const read = (...rows) => readPunchesAtOffice(live({ punches: rows })).filter(({ late }) => late).map(({ id, strong, look }) => [id, strong, look]);
  assert.deepEqual(read(row(), note), [['p-1', true, 'clock']], 'the phone said so in a note of its own');
  assert.deepEqual(read(note, row()), [['p-1', true, 'clock']], 'in either order');
  assert.deepEqual(read(row({ flags: ['sent_late', 'time_ahead'] })), [['p-1', true, 'clock']]);
  assert.deepEqual(read(row({ sent: { needs_look: 'missed' } })), [['p-1', true, 'missed']]);
  assert.deepEqual(read(row({ id: 'other' }), note), [['other', false, null]], 'a note is about its own punch only');
  assert.deepEqual(read(row(), { ...note, flags: ['void'] }), [['p-1', false, null]], 'the office has set the note aside');
});

test('an answer that leaves something out is not read as good news', () => {
  const { counts, ...noCounts } = row();
  assert.equal(counts, true);
  assert.equal(readPunchesAtOffice(live({ punches: [noCounts] }))[0].strong, true);
});

test('"Every punch is clean" is not said while a punch was sent late or is not at the office', () => {
  const now = new Date(START + 9 * HOUR);
  const day = (change = {}) => [
    punch({ id: 'a', state: 'stored' }),
    punch({ id: 'b', action: 'out', reason: 'shift_end', at: new Date(START + 8 * HOUR).toISOString(), state: 'stored', ...change }),
  ];
  const clean = (punches, late = []) => feedback(progress({ punches, late, logs: [], goals: [], answers: [], now })).good.includes('cleanClock');
  const late = (at) => [{ id: 'a', at: new Date(at).toISOString(), reason: 'shift_start', job: null, here: true, strong: false, look: null }];
  assert.equal(clean(day()), true);
  assert.equal(clean(day(), late(START)), false);
  assert.equal(clean(day(), late(START - 60 * 24 * HOUR)), true, 'one from before the weeks shown says nothing about them');
  for (const state of ['waiting', 'needs_place', 'received']) assert.equal(clean(day({ state })), false, state);
  assert.equal(clean([...day(), punch({ id: 'c', state: 'local', action: 'out', reason: 'shift_end', at: new Date(START + 8 * HOUR).toISOString() })]), true, 'a local note is never sent');
});

test('a punch dated after today came from a wrong clock, so it is not clean either', () => {
  const now = new Date(START + 9 * HOUR);
  const punches = [punch({ id: 'a', state: 'stored' }), punch({ id: 'b', action: 'out', reason: 'shift_end', at: new Date(START + 8 * HOUR).toISOString(), state: 'stored' })];
  const ahead = punch({ id: 'c', at: new Date(START + 72 * HOUR).toISOString() });
  assert.equal(progress({ punches: [...punches, ahead], late: [], logs: [], goals: [], answers: [], now }).unsure, 1);
});

test('"Every punch is clean" is not said while the office holds a punch, also one from another phone', () => {
  const now = new Date(START + 9 * HOUR);
  const punches = [punch({ id: 'a', state: 'stored' }), punch({ id: 'b', action: 'out', reason: 'shift_end', at: new Date(START + 8 * HOUR).toISOString(), state: 'stored' })];
  const clean = (onHold) => feedback(progress({ punches, late: [], onHold, logs: [], goals: [], answers: [], now })).good.includes('cleanClock');
  assert.deepEqual([clean(0), clean(1)], [true, false]);
});

const ownLate = (change = {}) => punch({ state: 'stored', officeFlags: ['sent_late'], officeLook: false, sentAt: new Date(START + HOUR).toISOString(), ...change });
const phoneWith = (own, rows) => app({ office: { status: 'in', rows }, storage: memoryStorage({ 'phoenix-punches:worker': JSON.stringify(own) }) });

test('a row with no flags leaves the phone its own mark, and gives no calm words', async () => {
  const { flags, ...noFlags } = row();
  assert.deepEqual(flags, ['sent_late']);
  const settled = phoneWith([ownLate()], [noFlags]);
  await settled.work.readOffice();
  assert.deepEqual(settled.work.view().late.map(({ id, strong }) => [id, strong]), [['p-1', false]], 'counted and not on hold');
  const held = phoneWith([ownLate()], [{ ...noFlags, on_hold: true, counts: false }]);
  await held.work.readOffice();
  assert.deepEqual(held.work.view().late.map(({ id, strong }) => [id, strong]), [['p-1', true]]);
});

test('calm words need "counts" true and "on hold" false, both said', () => {
  const strong = (change) => readPunchesAtOffice(live({ punches: [{ ...row(), ...change }] }))[0].strong;
  assert.equal(strong({}), false);
  for (const change of [{ counts: undefined }, { counts: 'yes' }, { on_hold: undefined }, { on_hold: 'no' }]) assert.equal(strong(change), true, JSON.stringify(change));
  assert.equal(strong({ sent: { ...row().sent, needs_look: 'something new' } }), true, 'a doubt this app has no word for');
});

test('one half of a job switch with no flags leaves it open whether the switch was late', () => {
  const half = (reason, flags) => ({ ...row({ id: 's', reason, action: reason === 'switch_out' ? 'out' : 'in' }), flags });
  const late = (one, other) => readPunchesAtOffice(live({ punches: [half('switch_out', one), half('switch_in', other)] }))[0].late;
  assert.deepEqual([late([], []), late([], ['sent_late']), late(undefined, []), late([], undefined), late(undefined, ['sent_late'])], [false, true, null, null, true]);
});

test('a note with no flags still says that the clock was wrong', () => {
  const { flags, ...note } = row({ id: 'p-1-clock', action: 'out', reason: null, on_hold: true, counts: false, sent: { needs_look: 'clock' } });
  assert.ok(flags);
  const found = readPunchesAtOffice(live({ punches: [row(), note] })).find(({ id }) => id === 'p-1');
  assert.deepEqual([found.strong, found.look], [true, 'clock']);
});

test('the answer that stored a punch can say its time was ahead: no calm words, before any list was read', () => {
  const { work } = phoneWith([ownLate({ officeFlags: ['time_ahead', 'sent_late'] })], []);
  assert.deepEqual(work.view().late.map(({ strong, look }) => [strong, look]), [[true, 'clock']]);
});

test('opened again with no signal, a phone keeps the stronger mark only the office\'s list gave it', async () => {
  const note = row({ id: 'p-1-clock', action: 'out', reason: null, on_hold: true, counts: false, sent: { needs_look: 'clock' } });
  const { work, storage, office, world } = phoneWith([ownLate()], [row(), note, row({ id: 'p-2' })]);
  await work.readOffice();
  const seen = work.view().late;
  assert.deepEqual(seen.map(({ id, strong, look }) => [id, strong, look]), [['p-1', true, 'clock'], ['p-2', false, null]]);
  const again = app({ storage, office, world });
  again.phone.online = false;
  await again.work.readOffice();
  assert.deepEqual(again.work.view().late, seen);
  assert.deepEqual(app({ storage, office, world, visit: () => 'visit-1' }).work.view().late, [], 'somebody who is not signed in sees nothing of it');
  // With a signal the office's newest word counts at once.
  office.rows = [row({ flags: ['corrected'] })];
  again.phone.online = true;
  await again.work.readOffice();
  assert.deepEqual(again.work.view().late, []);
});

test('a kept list that cannot be read or written stops nothing', async () => {
  const broken = memoryStorage({ list: '{"not":' });
  assert.equal(keptList(broken, 'list').read(), null);
  assert.equal(keptList(memoryStorage({ list: '[{"id":1}]' }), 'list').read(), null);
  const full = { getItem: () => null, setItem: () => { throw new Error('full'); } };
  assert.doesNotThrow(() => keptList(full, 'list').write([]));
});

test('Today also shows a clock-out from just before midnight that was sent after it', async () => {
  const at = Date.parse('2026-12-15T06:50:00.000Z'); // 23:50 in Denver
  const sent = at + 30 * MINUTE;
  const out = { id: 'out', action: 'out', reason: 'shift_end', punched_at: new Date(at).toISOString() };
  const ids = (list, when) => lateForToday(list, new Date(when)).map(({ id }) => id);
  const here = phoneWith([ownLate({ ...out, at: out.punched_at, sentAt: new Date(sent).toISOString() })], []).work.view().late;
  const other = phoneWith([], [row({ ...out, sent: { received_at: new Date(sent).toISOString() } })]);
  await other.work.readOffice();
  for (const list of [here, other.work.view().late]) {
    assert.deepEqual(ids(list, sent + MINUTE), ['out']);
    assert.deepEqual(ids(list, sent + 20 * HOUR), ['out'], 'the whole day');
    assert.deepEqual(ids(list, sent + 26 * HOUR), [], 'and no longer');
  }
  const before = [{ ...here[0], arrived: new Date(at + 5 * MINUTE).toISOString() }];
  assert.deepEqual(ids(before, sent), [], 'one that Today showed yesterday is not shown again');
  assert.deepEqual(ids([{ ...here[0], arrived: null }], sent), ['out'], 'nobody said when it came');
  assert.deepEqual(ids([{ ...here[0], at: new Date(at - 72 * HOUR).toISOString() }], sent), [], 'older ones are for the clock');
});
