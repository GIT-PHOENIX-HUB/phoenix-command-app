// The phone says what the office says, second check: no "all clean" over a doubt the office has, the whole period asked
// about, no older answer over a newer one, and no press taken just after the clock changed by itself.
import assert from 'node:assert/strict';
import test from 'node:test';

import { createGatewayClient } from '../src/api/client.ts';
import { readPunchesAtOffice } from '../src/api/contracts.ts';
import { clockWatch } from '../src/field/clockwatch.ts';
import { clockwork } from '../src/field/clockwork.ts';
import { keptList } from '../src/field/late.ts';
import { shownHours } from '../src/field/officehours.ts';
import { SETTLE_MS, steady } from '../src/field/steady.ts';
import { recordList } from '../src/field/store.ts';
import { dayKey, dayStart, weekStart } from '../src/field/worktime.ts';
import { translate } from '../src/i18n/text.ts';
import { feedback, progress } from '../src/me/progress.ts';
import { JOB_A, JOB_B, PLACE, chainLock, counter, memoryStorage, punch } from './helpers.js';

const HOUR = 3_600_000;
/** A Tuesday, 08:00 in Denver. */
const START = Date.parse('2026-12-15T15:00:00.000Z');
const at = (hours) => new Date(START + hours * HOUR).toISOString();
const NOW = new Date(START + 34 * HOUR);
const FROM = dayKey(dayStart(NOW, -35));

const row = (id, hours, { action = 'in', inId = null, flags = [], moved = hours, job = JOB_A.id, reason, sent = {}, ...more } = {}) => ({
  punch_id: `o-${id}`, action, reason: reason ?? (action === 'in' ? 'shift_start' : 'shift_end'), punched_at: at(moved), job_id: job,
  counts: true, on_hold: false, flags, corrections: [], ...more,
  sent: { client_id: id, punched_at: at(hours), in_client_id: inId, needs_look: null, without_sign_in: null, source: 'phone', ...sent },
});
const out = (id, hours, inId, more) => row(id, hours, { action: 'out', inId, ...more });
const list = (...rows) => readPunchesAtOffice({ _readiness: 'live', punches: rows });
/** Monday's shift, worked on another phone, as the office lists it. */
const MONDAY = [row('mon-in', -24), out('mon-out', -16, 'mon-in')];

/** "Where I stand" on a phone that has no punches of its own and has just asked the office. */
const stands = (rows, more = {}) => {
  const listed = list(...rows);
  const found = progress({ punches: [], late: [], listed, listedFrom: FROM, logs: [], goals: [], answers: [], now: NOW, ...more });
  return { found, clean: feedback(found).good.includes('cleanClock'), doubts: found.doubts.map(({ day, why }) => [dayKey(day), why]) };
};

test('"Every punch is clean" is said on a second phone after a normal day, and names no doubt', () => {
  const { clean, doubts, found } = stands(MONDAY);
  assert.deepEqual([clean, doubts, found.hours, found.officeDiffers], [true, [], 8, false]);
  const working = stands([...MONDAY, row('in', 30)]);
  assert.deepEqual([working.clean, working.doubts, working.found.hours], [true, [], 12], 'nor while the worker is on the clock on another phone');
});

test('a second phone gives no all-clear, and a reason on that day, for each doubt the office has', () => {
  const tuesday = '2026-12-15';
  for (const [name, rows, why] of [
    ['clocked in and never out, seen the next morning', [row('in', 0)], 'open'],
    ['a shift of 15 hours', [row('in', 0, { counts: false, flags: ['long_stretch'] }), out('out', 15, 'in', { counts: false, flags: ['long_stretch'] })], 'held'],
    ['a punch marked "a punch is missing"', [row('in', 0), out('out', 8, 'in', { flags: ['phone_missed'], sent: { needs_look: 'missed' } })], 'missed'],
    ['a phone clock ten minutes fast', [row('in', 0), out('out', 8, 'in', { flags: ['time_ahead'] })], 'clock'],
  ]) {
    const { clean, doubts } = stands([...MONDAY, ...rows]);
    assert.equal(clean, false, name);
    assert.deepEqual(doubts, [[tuesday, why]], name);
  }
});

test('a doubt the office settled is no doubt, and one outside the weeks counted does not stop the words', () => {
  const confirmed = out('out', 8, 'in', { flags: ['phone_missed', 'time_confirmed'], sent: { needs_look: 'missed' } });
  assert.equal(stands([...MONDAY, row('in', 0), confirmed]).clean, true);
  const aside = out('note', 3, null, { counts: false, on_hold: true, flags: ['unmatched', 'void'], reason: 'break_start', sent: { needs_look: 'missed' } });
  assert.equal(stands([...MONDAY, aside]).clean, true, 'a note the office has read and set aside');
  const old = row('old', -40 * 24, { counts: false, flags: ['long_stretch'] });
  assert.equal(stands([...MONDAY, old]).clean, true);
});

test('every reason has its words in both languages', () => {
  for (const lang of ['en', 'es']) {
    for (const key of ['office.doubt.open', 'office.doubt.held', 'office.doubt.missed', 'office.doubt.clock', 'me.doubts', 'office.counted', 'clock.notTaken']) {
      assert.ok(translate(lang, key).length > 20, `${lang} ${key}`);
    }
  }
});

test('"Every punch is clean" is not said about days the office was not asked about', () => {
  const clean = (listedFrom) => stands(MONDAY, { listedFrom }).clean;
  const monday = dayKey(dayStart(weekStart(NOW), -21));
  assert.deepEqual([clean(monday), clean(dayKey(dayStart(weekStart(NOW), -20))), clean(null), clean(undefined)], [true, false, false, false]);
});

test('the request for the list names the day 35 days back, and an answer that starts later is no answer', async () => {
  const asked = [];
  const answer = { _readiness: 'live', from: '2026-11-10', punches: [row('in', 0)] };
  const client = createGatewayClient({
    base: 'http://127.0.0.1:1',
    fetch: async (url) => { asked.push(String(url)); return new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } }); },
  });
  assert.equal((await client.punchesAtOffice('test-token', '2026-11-11')).length, 1);
  assert.match(asked[0], /\/v1\/timeclock\/punches\?from=2026-11-11$/);
  assert.equal(await client.punchesAtOffice('test-token', '2026-11-09'), null, 'the office answered about fewer days');
  delete answer.from;
  assert.equal(await client.punchesAtOffice('test-token', '2026-11-09'), null, 'the office did not say from when');
});

const newId = counter('second');
const later = () => { let open; const done = new Promise((resolve) => { open = resolve; }); return { done, open }; };
/** The app on one phone. `office.gate`, when set, holds each answer about the list until it is opened. */
function app({ storage = memoryStorage(), office, world = { now: NOW.getTime() } }) {
  const phone = { online: true, froms: [], gates: [] };
  const work = clockwork({
    list: recordList(storage, 'phoenix-punches:worker', chainLock()),
    lock: chainLock(),
    officeList: keptList(storage, 'phoenix-office-punches:worker'),
    gateway: {
      sendPunch: async () => ({ stored: true, officeId: 'o', keptAt: null, receivedAt: new Date(world.now).toISOString(), officeLook: false, flags: [] }),
      clockStatus: async () => ({ known: true, status: 'out', since: null, job: '', inId: null, todayHours: null, weekHours: office.week ?? null, onHold: 0, leftOpen: [] }),
      keepsSignInMark: async () => true,
      punchAtOffice: async () => null,
      punchesAtOffice: async (_token, from) => {
        phone.froms.push(from);
        const rows = office.rows;
        const fails = office.fails === true;
        if (office.gate) { const gate = later(); phone.gates.push(gate); await gate.done; }
        if (fails) throw new Error('no answer');
        return list(...rows);
      },
    },
    getToken: async () => 'test-token',
    watch: clockWatch(storage, { now: () => world.now, elapsed: () => world.now }),
    visit: () => null,
    signedInAt: () => 0,
    readPlace: async () => ({ place: PLACE }),
    now: () => new Date(world.now),
    newId,
  });
  return { work, phone, world, office, storage };
}
const turn = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const ids = (work) => work.view().listed?.map(({ id }) => id) ?? null;
const OLD = [row('in', 0), out('out', 8, 'in')];
const NEW = [row('in', 0, { counts: false, flags: ['void'] }), out('out', 8, 'in')];
const hoursOf = (work) => shownHours([], work.view().listed, NOW).between(dayStart(NOW, -7), dayStart(NOW, 1));

test('the phone asks the office about the 35 days before today by its own clock, and says from when the list is', async () => {
  const { work, phone, world } = app({ office: { rows: OLD } });
  assert.equal(work.view().listedFrom, null);
  await work.readOffice();
  assert.deepEqual([phone.froms, work.view().listedFrom], [[FROM], FROM]);
  world.now += 3 * 24 * HOUR;
  await work.readOffice();
  assert.equal(phone.froms[1], dayKey(dayStart(new Date(world.now), -35)), 'by the phone\'s clock, whatever it shows');
});

test('a list the device kept from an earlier day says nothing about how far back it goes', async () => {
  const first = app({ office: { rows: OLD } });
  await first.work.readOffice();
  const again = app({ storage: first.storage, office: { rows: OLD, fails: true } });
  assert.deepEqual([ids(again.work), again.work.view().listedFrom], [['in', 'out'], null]);
});

test('an older answer that arrives late does not replace a newer one', async () => {
  const office = { rows: OLD, week: 16, gate: true };
  const { work, phone, storage } = app({ office });
  const first = work.readOffice();
  await turn();
  Object.assign(office, { rows: NEW, week: 8 });
  const second = work.readOffice();
  await turn();
  assert.equal(phone.gates.length, 2, 'both questions are on their way');
  phone.gates[1].open();
  await second;
  assert.deepEqual([hoursOf(work), work.view().word], [0, 'current']);
  phone.gates[0].open();
  await first;
  assert.deepEqual([hoursOf(work), work.view().word], [0, 'current'], 'the old answer came last and changed nothing');
  assert.equal(hoursOf(app({ storage, office: { rows: [], fails: true } }).work), 0, 'nor what the device keeps');
});

test('an older question that fails late does not undo a newer answer, and a newer failure is not undone by an older answer', async () => {
  const office = { rows: OLD, gate: true, fails: true };
  const { work, phone } = app({ office });
  const first = work.readOffice();
  await turn();
  Object.assign(office, { rows: NEW, fails: false });
  const second = work.readOffice();
  await turn();
  phone.gates[1].open();
  await second;
  phone.gates[0].open();
  await first;
  assert.deepEqual([hoursOf(work), work.view().word], [0, 'current']);

  Object.assign(office, { rows: OLD, fails: false, week: 16 });
  const third = work.readOffice();
  await turn();
  Object.assign(office, { fails: true, week: 24 });
  const fourth = work.readOffice();
  await turn();
  phone.gates[3].open();
  await fourth;
  assert.equal(work.view().word, 'unreached');
  phone.gates[2].open();
  await third;
  assert.deepEqual([hoursOf(work), work.view().word], [0, 'unreached'], 'what was asked before the failure stays out');
});

test('an answer that comes after the worker signed out is dropped, also from what the device keeps', async () => {
  const storage = memoryStorage();
  const office = { rows: OLD };
  const before = app({ storage, office });
  await before.work.readOffice();
  Object.assign(office, { gate: true, week: 16 });
  const late = before.work.readOffice();
  await turn();
  before.work.stop();
  // The same worker signs in again, or another worker does: either way a new clock, which reads the newer list.
  Object.assign(office, { rows: NEW, gate: false, week: 8 });
  const after = app({ storage, office });
  await after.work.readOffice();
  before.phone.gates[0].open();
  await late;
  assert.equal(hoursOf(after.work), 0);
  assert.equal(hoursOf(app({ storage, office: { rows: [], fails: true } }).work), 0, 'the device kept the newer list');
  assert.equal(before.work.view().listed.length, 2, 'the stopped clock stays as it was');
});

test('the list the device keeps is never replaced by one that was asked for earlier', () => {
  const storage = memoryStorage();
  const kept = keptList(storage, 'list');
  const [one, two] = [list(...OLD), list(...NEW)];
  kept.write(two, 2_000);
  kept.write(one, 1_000);
  assert.equal(kept.read()[0].void, true);
  kept.write(one, 3_000);
  assert.equal(kept.read()[0].void, false);
  storage.setItem('list', JSON.stringify(two));
  assert.equal(kept.read()[0].void, true, 'a list kept by the version before this one is still read');
});

test('a second phone does not say that the office counts other hours on a normal day', () => {
  const week = [dayStart(NOW, -7), dayStart(NOW, 1)];
  const normal = shownHours([], list(...MONDAY), NOW);
  assert.deepEqual([normal.between(...week), normal.here(...week), normal.differs(...week), normal.elsewhere(...week)], [8, 0, false, true]);
  const moved = shownHours([], list(row('mon-in', -24, { moved: -22, flags: ['corrected'] }), MONDAY[1]), NOW);
  assert.deepEqual([moved.differs(...week), moved.between(...week)], [true, 6], 'it does when the office changed something that day');
  const own = [punch({ id: 'mon-in', state: 'stored', at: at(-24) }), punch({ id: 'mon-out', state: 'stored', action: 'out', reason: 'shift_end', inId: 'mon-in', at: at(-16) })];
  const same = shownHours(own, list(...MONDAY), NOW);
  assert.deepEqual([same.differs(...week), same.elsewhere(...week)], [false, false]);
  const half = shownHours(own, list(...MONDAY, row('eve-in', -15, { job: JOB_B.id }), out('eve-out', -13, 'eve-in')), NOW);
  assert.deepEqual([half.between(...week), half.differs(...week)], [10, true], 'a day this phone has only a part of');
});

test('no press is taken for a second after the clock changed by itself, and the worker\'s own press starts no such wait', () => {
  const guard = steady();
  assert.equal(guard.shown('clock', 'out', 0), false, 'the first look moves nothing');
  assert.equal(guard.taken(10), true);
  assert.equal(guard.shown('clock', 'in', 5_000), true, 'the office\'s word arrived');
  assert.deepEqual([guard.taken(5_001), guard.taken(5_000 + SETTLE_MS - 1), guard.taken(5_000 + SETTLE_MS)], [false, false, true]);
  guard.own('clock', 'break');
  assert.equal(guard.shown('clock', 'break', 9_000), false);
  assert.equal(guard.taken(9_001), true, 'what the worker pressed is what the worker expects');
  assert.equal(guard.shown('clock', 'in', 9_200), true, 'the office refused that press, and the buttons went back');
  assert.equal(guard.taken(9_300), false);
  assert.equal(guard.shown('on-today', 'job-1', 20_000), false);
  assert.equal(guard.shown('on-clock', '', 21_000), false, 'another screen is the worker\'s own doing');
  guard.forget('on-today');
  assert.equal(guard.shown('on-clock', 'old-break', 22_000), true);
  assert.equal(guard.shown('on-today', 'job-2', 30_000), false, 'a screen that was left is new when it is opened again');
  assert.equal(SETTLE_MS, 1_000);
});

/** The hours the phone shows for the days around `NOW`, with the office's list. */
const shownFor = (punches, rows, now = NOW) => shownHours(punches, list(...rows), now).between(dayStart(now, -3), dayStart(now, 1));
const VOID = { counts: false, flags: ['void'] };

test('a clock-out and the clock-in after it, both set aside, let the shift go on to the clock-out that names the second', () => {
  const rows = [row('a', 0), out('a-out', 4, 'a', VOID), row('b', 5, VOID), out('b-out', 8, 'b')];
  assert.equal(shownFor([], rows), 8);
  assert.equal(shownFor([], [rows[0], out('a-out', 4, 'a'), row('b', 5), rows[3]]), 7, 'and without the office they are two shifts');
});

test('a shift longer than 14 hours counts nothing after a job switch either, until the office has seen its end', () => {
  const both = [row('s', 10, { action: 'out', reason: 'switch_out', inId: 'a' }), row('s', 10, { reason: 'switch_in', job: JOB_B.id, inId: 'a' })];
  const end = punch({ id: 'end', action: 'out', reason: 'shift_end', inId: 's', at: at(15) });
  assert.equal(shownFor([end], [row('a', 0), ...both]), 10, 'the five hours after the switch wait for the office');
  assert.equal(shownFor([], [row('a', 0), ...both], new Date(START + 15 * HOUR)), 10, 'and so they do while the shift is open');
  assert.equal(shownFor([{ ...end, at: at(13) }], [row('a', 0), ...both]), 13);
});

test('a clock-out that names an older clock-in ends the shift whose clock-in the office gave a time', () => {
  const rows = [row('old', -24), row('b', 0, { moved: 1, flags: ['corrected'] }), out('b-out', 8, 'old')];
  assert.equal(shownFor([], rows), 7);
  assert.equal(shownFor([], [rows[0], row('b', 1), rows[2]], new Date(START + 10 * HOUR)), 9, 'one the office did not touch stays open');
});

test('a clock-in the office holds beside the shifts starts none and ends none', () => {
  const beside = row('stranger', 3, { counts: false, on_hold: true, flags: ['not_mine'], sent: { without_sign_in: 'not_mine' } });
  assert.equal(shownFor([], [row('a', 0), beside, out('a-out', 8, 'a')]), 8);
  assert.equal(shownFor([], [row('a', 0), out('a-out', 8, 'stranger'), beside], new Date(START + 10 * HOUR)), 10, 'a clock-out that names it ends nothing');
});

test('a punch that waits on this phone is counted at its own time, also when the office has later punches from another phone', () => {
  const early = [punch({ id: 'e-in', at: at(0) }), punch({ id: 'e-out', action: 'out', reason: 'shift_end', inId: 'e-in', at: at(4) })];
  assert.equal(shownFor(early, [row('l-in', 5), out('l-out', 7, 'l-in')]), 6);
  const end = punch({ id: 'a-out', action: 'out', reason: 'shift_end', inId: 'a', at: at(4) });
  assert.equal(shownFor([end], [row('a', 0), row('l-in', 5), out('l-out', 7, 'l-in')]), 6, 'a clock-out that waits ends its own shift before the next one begins');
});

test('the three Spanish lines the second check named say what is meant, to "tú"', () => {
  const es = (key) => translate('es', key);
  assert.match(es('office.aside'), /^La oficina quitó esta marca\. No cuenta\./);
  assert.equal(es('office.differs'), 'Las horas de la oficina no son iguales a las de este teléfono. Aquí ves las de la oficina.');
  assert.equal(es('log.hoursAtOffice'), 'Para este trabajo la oficina cuenta {hours} ese día.');
  assert.equal(es('confirm.tellOffice'), 'Si una hora está mal, dile a la oficina.');
  assert.equal(translate('en', 'confirm.tellOffice'), 'If a time is wrong, tell the office.');
});
