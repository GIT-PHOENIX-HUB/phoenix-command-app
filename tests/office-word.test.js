// The phone says what the office says: a punch the office set aside, corrected or added, and a shift left open from another phone.
import assert from 'node:assert/strict';
import test from 'node:test';

import { readPunchesAtOffice } from '../src/api/contracts.ts';
import { GatewayProblem } from '../src/api/errors.ts';
import { clockWatch } from '../src/field/clockwatch.ts';
import { clockwork } from '../src/field/clockwork.ts';
import { keptList } from '../src/field/late.ts';
import { officeChanges, shownHours } from '../src/field/officehours.ts';
import { recordList } from '../src/field/store.ts';
import { dayStart } from '../src/field/worktime.ts';
import { feedback, progress } from '../src/me/progress.ts';
import { JOB_A, JOB_B, PLACE, chainLock, counter, memoryStorage, punch } from './helpers.js';

const HOUR = 3_600_000;
const START = Date.parse('2026-12-14T15:00:00.000Z');
const at = (hours) => new Date(START + hours * HOUR).toISOString();
const NOW = new Date(START + 10 * HOUR);

/** One row of the office's own record. `moved` is the time the office gave it. */
const row = (id, hours, { action = 'in', inId = null, flags = [], moved = hours, job = JOB_A.id, reason, sent = {}, ...more } = {}) => ({
  punch_id: `o-${id}`, action, reason: reason ?? (action === 'in' ? 'shift_start' : 'shift_end'), punched_at: at(moved), job_id: job,
  counts: true, on_hold: false, flags, corrections: [], ...more,
  sent: { client_id: id, punched_at: at(hours), in_client_id: inId, needs_look: null, without_sign_in: null, source: 'phone', ...sent },
});
const SET_ASIDE = { counts: false, flags: ['void'] };
const byOffice = (id, hours, more) => row(id, hours, { flags: ['added_by_office'], ...more, sent: { client_id: null, source: 'office' } });
const list = (...rows) => readPunchesAtOffice({ _readiness: 'live', punches: rows });

const IN = punch({ id: 'in', state: 'stored', at: at(0) });
const OUT = punch({ id: 'out', state: 'stored', action: 'out', reason: 'shift_end', inId: 'in', at: at(8) });
const DAY = [IN, OUT];
const day = [dayStart(NOW), dayStart(NOW, 1)];
const hours = (punches, listed, now = NOW) => {
  const shown = shownHours(punches, listed, now);
  return [shown.between(...day), shown.here(...day), shown.differs(...day)];
};
const clean = (more) => feedback(progress({ punches: DAY, late: [], logs: [], goals: [], answers: [], now: NOW, listedFrom: '2026-11-09', ...more })).good.includes('cleanClock');

test('"Every punch is clean" is not said while a shift is open from another phone, or the office was not just asked', () => {
  const listed = list(row('in', 0), row('out', 8, { action: 'out', inId: 'in' }));
  assert.equal(clean({ listed }), true, 'the words are there when they are true');
  assert.equal(clean({ listed, leftOpen: 1 }), false);
  assert.equal(clean({ listed, asked: false }), false);
});

test('"Every punch is clean" is not said when the office set a punch aside, corrected it or added one', () => {
  const out = row('out', 8, { action: 'out', inId: 'in' });
  for (const [name, ...rows] of [
    ['set aside', row('in', 0, SET_ASIDE), out],
    ['corrected', row('in', 0, { moved: 2, flags: ['corrected'] }), out],
    ['added', row('in', 0), out, byOffice('x', 9)],
  ]) assert.equal(clean({ listed: list(...rows) }), false, name);
  assert.equal(clean({ listed: list(row('in', 0, { flags: ['time_confirmed'] }), out) }), true, 'the office said that the time is right');
});

test('the hours shown are the office\'s: 0 for a clock-in set aside, 6 for a corrected one', () => {
  const out = row('out', 8, { action: 'out', inId: 'in' });
  assert.deepEqual(hours(DAY, null), [8, 8, false], 'with no list the phone goes by itself');
  assert.deepEqual(hours(DAY, list(row('in', 0), out)), [8, 8, false]);
  assert.deepEqual(hours(DAY, list(row('in', 0, SET_ASIDE), out)), [0, 8, true]);
  assert.deepEqual(hours(DAY, list(row('in', 0, { moved: 2, flags: ['corrected'] }), out)), [6, 8, true]);
  const found = progress({ punches: DAY, late: [], logs: [], goals: [], answers: [], now: NOW, listed: list(row('in', 0, { moved: 2 }), out) });
  assert.deepEqual([found.hours, found.officeDiffers, found.daysWorked], [6, true, 1]);
});

test('a punch held by the office counts no hours, and one on hold beside the shifts ends none', () => {
  const held = (more) => hours(DAY, list(row('in', 0), row('out', 8, { action: 'out', inId: 'in', ...more })));
  assert.deepEqual(held({ on_hold: true, counts: false, flags: ['phone_clock'] }), [0, 8, true]);
  assert.deepEqual(held({ on_hold: true, counts: false, flags: ['unmatched'] })[0], 10, 'the shift is still open at the office');
  assert.deepEqual(held({ counts: undefined })[0], 0, 'an answer that leaves out whether it counts is no good news');
});

test('a clock-out ends the clock-in it names and no other, unless the office gave its time', () => {
  const other = (more) => hours([], list(row('in', 0), row('out', 8, { action: 'out', inId: 'another', ...more })))[0];
  assert.equal(other({}), 10);
  assert.equal(other({ flags: ['time_confirmed'] }), 8);
  assert.equal(other({ moved: 7, flags: ['corrected'] }), 7);
});

test('a clock-out the office added ends the shift, on the phone that has only the clock-in', () => {
  const listed = list(row('in', 0), byOffice('x', 5, { action: 'out' }));
  assert.deepEqual(hours([IN], listed), [5, 10, true]);
  assert.deepEqual(officeChanges([IN], listed).map(({ change, here, at: when }) => [change, here, when]), [['added', false, at(5)]]);
});

test('a job switch is one punch, and set aside it lets the shift before it go on', () => {
  const both = (more) => [row('s', 3, { action: 'out', reason: 'switch_out', inId: 'in', ...more }), row('s', 3, { reason: 'switch_in', job: JOB_B.id, inId: 'in', ...more })];
  const out = row('out', 8, { action: 'out', inId: 's' });
  assert.equal(hours([], list(row('in', 0), ...both(), out))[0], 8);
  const [ends, starts] = both();
  assert.equal(hours([], list(row('in', 0), ends, { ...starts, counts: false, flags: ['left_open'] }))[0], 3, 'the job before it counts, also when the next one was left open');
  const aside = list(row('in', 0), ...both(SET_ASIDE), out);
  assert.equal(hours([], aside)[0], 8);
  assert.deepEqual(officeChanges([], aside).map(({ id, change }) => [id, change]), [['s', 'aside']], 'said once');
});

test('punches the office does not have yet are counted as they were pressed, beside what it changed', () => {
  const waiting = [punch({ id: 'in2', at: at(5) }), punch({ id: 'out2', action: 'out', reason: 'shift_end', inId: 'in2', at: at(7) })];
  const first = [IN, { ...OUT, at: at(4) }];
  const listed = list(row('in', 0, { moved: 1, flags: ['corrected'] }), row('out', 4, { action: 'out', inId: 'in' }));
  assert.deepEqual(hours([...first, ...waiting], listed), [5, 6, true]);
  const refused = waiting.map((each) => ({ ...each, state: 'refused' }));
  assert.equal(hours([...first, ...refused], listed)[0], 3, 'one it refused is not at the office');
  const done = punch({ id: 'done', state: 'local', action: 'out', reason: 'shift_end', at: at(6) });
  assert.equal(hours([IN, done], list(row('in', 0)))[0], 10, 'nor is "done for the day", which is never sent');
});

test('a shift longer than 14 hours counts nothing, open or closed by a punch the office does not have', () => {
  const late = new Date(START + 15 * HOUR);
  const sum = (punches, now) => shownHours(punches, list(row('in', 0)), now).between(dayStart(late, -2), dayStart(late, 2));
  assert.equal(sum([IN], late), 0);
  assert.equal(sum([IN, punch({ id: 'out', action: 'out', reason: 'shift_end', at: at(14.5) })], late), 0);
  assert.equal(sum([IN], new Date(START + 13 * HOUR)), 13);
});

test('nothing is said about a note, a punch that is not the worker\'s, or a time the office said is right', () => {
  const listed = list(
    row('note', 1, { action: 'out', reason: 'break_start', sent: { needs_look: 'missed' }, ...SET_ASIDE }),
    row('stranger', 2, { sent: { without_sign_in: 'not_mine' }, ...SET_ASIDE }),
    row('fine', 3, { flags: ['time_confirmed'] }),
  );
  assert.deepEqual(officeChanges([], listed), []);
});

test('a correction is seen without the word for it, from the times or from the corrections themselves', () => {
  const change = (more) => list(row('in', 0, more))[0].change;
  assert.deepEqual([
    change({}), change({ moved: 1, flags: undefined }), change({ flags: [], corrections: [{ kind: 'void' }] }), change({ corrections: [{ kind: 'change' }] }), change({ corrections: [{ kind: 'confirm' }] }),
  ], [null, 'changed', 'aside', 'changed', null]);
});

const newId = counter('word');
/** The app on one phone. `office` is what every phone of this worker talks to. */
function app({ storage = memoryStorage(), office, world = { now: NOW.getTime() } }) {
  const phone = { online: true, asked: 0 };
  const reach = () => { if (!phone.online) throw new GatewayProblem({ kind: 'offline', neverLeft: true }); };
  const work = clockwork({
    list: recordList(storage, 'phoenix-punches:worker', chainLock()),
    lock: chainLock(),
    officeList: keptList(storage, 'phoenix-office-punches:worker'),
    gateway: {
      sendPunch: async () => { reach(); return { stored: true, officeId: 'o', keptAt: null, receivedAt: new Date(world.now).toISOString(), officeLook: false, flags: [] }; },
      clockStatus: async () => {
        reach();
        return { known: true, status: 'out', since: null, job: '', inId: null, todayHours: null, weekHours: office.week ?? null, onHold: 0, leftOpen: office.leftOpen ?? [] };
      },
      keepsSignInMark: async () => true,
      punchAtOffice: async () => null,
      punchesAtOffice: async () => { reach(); phone.asked += 1; return office.noList ? null : list(...office.rows); },
    },
    getToken: async () => 'test-token',
    watch: clockWatch(storage, { now: () => world.now, elapsed: () => world.now }),
    visit: () => office.visit ?? null,
    signedInAt: () => 0,
    readPlace: async () => ({ place: PLACE }),
    now: () => new Date(world.now),
    newId,
  });
  return { work, phone, world, office, storage };
}
const stored = () => memoryStorage({ 'phoenix-punches:worker': JSON.stringify(DAY) });
const ROWS = [row('in', 0, SET_ASIDE), row('out', 8, { action: 'out', inId: 'in' })];

test('the phone says whether the hours are the office\'s word of now', async () => {
  const { work, phone, office } = app({ storage: stored(), office: { rows: ROWS } });
  assert.equal(work.view().word, 'waiting');
  await work.readOffice();
  assert.equal(work.view().word, 'current');
  phone.online = false;
  await work.readOffice();
  assert.equal(work.view().word, 'unreached');
  phone.online = true;
  office.noList = true;
  office.week = 5;
  await work.readOffice();
  assert.equal(work.view().word, 'unreached', 'it told the clock and not the list');
  office.noList = false;
  await work.readOffice();
  assert.equal(work.view().word, 'current');
  await work.press('start', JOB_A);
  assert.equal(work.view().word, 'waiting', 'the answer is from before the last press');
});

test('opened with no signal, the phone still shows the office\'s hours it was last told', async () => {
  const first = app({ storage: stored(), office: { rows: ROWS } });
  await first.work.readOffice();
  const again = app({ storage: first.storage, office: first.office });
  again.phone.online = false;
  await again.work.readOffice();
  const { punches, listed, word } = again.work.view();
  assert.deepEqual([hours(punches, listed)[0], word], [0, 'unreached']);
  first.office.visit = 'visit-1';
  assert.equal(app({ storage: first.storage, office: first.office }).work.view().listed, null, 'nobody who is not signed in sees it');
});

test('a correction that changes the week is read at once while the worker is off the clock', async () => {
  const { work, phone, office } = app({ storage: stored(), office: { rows: ROWS, week: 8 } });
  await work.readOffice();
  await work.readOffice();
  assert.equal(phone.asked, 1);
  office.week = 6;
  await work.readOffice();
  assert.equal(phone.asked, 2);
});

test('the list is the office\'s answer for the weeks that are shown, and nothing older is kept beside it', async () => {
  const { work, office, world } = app({ storage: stored(), office: { rows: ROWS } });
  await work.readOffice();
  assert.deepEqual(work.view().listed.map(({ id }) => id), ['in', 'out']);
  office.rows = [];
  world.now += 14 * 24 * HOUR;
  await work.readOffice();
  assert.deepEqual(work.view().listed, [], 'the office was asked about these days again, and that is its answer');
});

test('a kept list from before this version is not used', () => {
  const [one] = list(ROWS[0]);
  const { counts, ...old } = one;
  assert.equal(counts, false);
  assert.equal(keptList(memoryStorage({ list: JSON.stringify([old]) }), 'list').read(), null);
  assert.equal(keptList(memoryStorage({ list: JSON.stringify([one]) }), 'list').read().length, 1);
});
