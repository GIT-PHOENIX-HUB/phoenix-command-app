// The findings of the third independent review, each as the failure it described.
import assert from 'node:assert/strict';
import test from 'node:test';

import { createGatewayClient } from '../src/api/client.ts';
import { buildTimePunch, readPunchReceipt } from '../src/api/contracts.ts';
import { GatewayProblem } from '../src/api/errors.ts';
import { clockWatch } from '../src/field/clockwatch.ts';
import { clockwork } from '../src/field/clockwork.ts';
import { recordList } from '../src/field/store.ts';
import { clockState, needsLook, notTakenYet, stretches, weekDays } from '../src/field/timeclock.ts';
import { JOB_A, JOB_B, PLACE, chainLock, counter, memoryStorage, punch } from './helpers.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = Date.parse('2026-12-14T15:00:00.000Z');
const fail = (kind, more = {}) => new GatewayProblem({ kind, ...more });
const newId = counter('n');

/** A phone with `room` characters of storage, as a browser counts them: a value may always get shorter. */
function phoneStorage(room = Infinity) {
  const storage = memoryStorage();
  const device = { storage, room };
  const write = storage.setItem;
  const used = () => [...storage.values].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
  device.fill = (left = 0) => { device.room = used() + left; };
  storage.setItem = (key, value) => {
    const before = storage.values.has(key) ? key.length + storage.values.get(key).length : 0;
    const after = key.length + String(value).length;
    if (after > before && used() - before + after > device.room) throw new Error('QuotaExceededError');
    write(key, value);
  };
  return device;
}

/** The app on one phone, with the office's clock and the phone's own beside each other. */
function app({ device = phoneStorage(), office = {}, send, status, off = 0, reserve, world = { now: START }, lock = chainLock() } = {}) {
  const phone = { off, online: true };
  const now = () => new Date(world.now + phone.off);
  const sent = [];
  const work = clockwork({
    list: recordList(device.storage, 'phoenix-punches:worker', lock, undefined, reserve),
    lock,
    gateway: {
      sendPunch: async (record) => {
        if (!phone.online) throw fail('offline', { neverLeft: true });
        sent.push(buildTimePunch(record.action === 'switch' ? { ...record, action: 'out' } : record));
        if (send) { const answer = await send(record); if (answer) return answer; }
        const first = office[record.id];
        office[record.id] ??= new Date(world.now).toISOString();
        return { stored: true, officeId: `o-${record.id}`, keptAt: record.at, receivedAt: first ? null : office[record.id], firstReceivedAt: office[record.id], officeLook: false, flags: [] };
      },
      clockStatus: status ?? (async () => { throw fail('missing'); }),
      keepsSignInMark: async () => true,
      punchAtOffice: async () => null,
    },
    getToken: async () => 'test-token',
    watch: clockWatch(device.storage, { now: () => now().getTime(), elapsed: () => world.now }),
    visit: () => null,
    signedInAt: () => 0,
    readPlace: async () => ({ place: PLACE }),
    now,
    newId,
  });
  return { work, phone, world, sent, device, lock, office };
}
const marks = (sent) => sent.map((body) => [body.client_id, body.needs_look ?? '']);

// ── 1. a phone whose clock is wrong ─────────────────────────────────────────

test('1: a clock-out from a phone never used before, whose clock is slow, gets the "phone clock" mark to the office', async () => {
  const status = async () => ({ known: true, status: 'in', since: '2026-12-14T08:00:00.000Z', job: JOB_A.id, inId: 'other-phone', todayHours: null, weekHours: null, onHold: 0, leftOpen: [] });
  const { work, sent } = app({ off: -3 * HOUR, status });
  await work.readOffice();
  await work.press('stop');
  await work.locate();
  await work.sendPunches();
  const [out, note] = sent;
  assert.equal(sent.length, 2);
  assert.equal(out.needs_look, undefined, 'the phone could not know yet');
  assert.deepEqual([note.action, note.needs_look, note.punched_at, note.job_id], ['out', 'clock', out.punched_at, JOB_A.id]);
  assert.equal(note.in_client_id, undefined, 'it ends no shift, so it changes no hours');
  assert.equal(note.reason, undefined);
  await work.sendPunches();
  assert.equal(sent.length, 2, 'said once');
});

test('1: the mark goes too when the first answer was lost and the office answers "I already have this"', async () => {
  let lost = true;
  const office = {};
  const { work, sent, world } = app({
    off: -3 * HOUR, office,
    send: async (record) => { if (lost) { lost = false; office[record.id] = new Date(world.now).toISOString(); throw fail('timeout'); } return null; },
  });
  await work.press('start', JOB_A);
  await work.locate();
  await work.sendPunches();
  world.now += MINUTE;
  await work.sendPunches();
  assert.deepEqual(marks(sent).map(([, look]) => look), ['', '', 'clock']);
});

test('1: a right clock is never marked by a repeated answer that comes hours later', async () => {
  let lost = true;
  const office = {};
  const { work, sent, world } = app({
    office, send: async (record) => { if (lost) { lost = false; office[record.id] = new Date(world.now).toISOString(); throw fail('timeout'); } return null; },
  });
  await work.press('start', JOB_A);
  await work.locate();
  await work.sendPunches();
  world.now += 5 * HOUR;
  await work.sendPunches();
  assert.deepEqual(marks(sent).map(([, look]) => look), ['', '']);
});

test('1: a clock put right after a try that never left the phone still marks the punch itself', async () => {
  const { work, phone, sent, world } = app({ off: -25 * MINUTE });
  phone.online = false;
  await work.press('start', JOB_A, { inView: true });
  await work.locate();
  await work.sendPunches({ inView: true });
  world.now += MINUTE;
  Object.assign(phone, { off: 0, online: true });
  await work.sendPunches({ inView: true });
  assert.deepEqual(marks(sent).map(([, look]) => look), ['clock']);
});

test('1: a clock found wrong after a try whose answer was lost is told in a note, and the punch keeps its content', async () => {
  let lost = true;
  const office = {};
  const { work, phone, sent, world } = app({
    off: -25 * MINUTE, office,
    send: async (record) => { if (lost) { lost = false; office[record.id] = new Date(world.now).toISOString(); throw fail('timeout'); } return null; },
  });
  await work.press('start', JOB_A, { inView: true });
  await work.locate();
  await work.sendPunches({ inView: true });
  world.now += MINUTE;
  phone.off = 0;
  await work.sendPunches({ inView: true });
  assert.deepEqual(sent[1], sent[0], 'one id goes with one content');
  assert.equal(sent[2].needs_look, 'clock');
});

test('1: a punch already marked "a punch is missing" is also said to have a wrong clock', async () => {
  const { work, sent } = app({ off: -3 * HOUR });
  await work.press('note_missed');
  await work.press('start', JOB_A);
  await work.locate();
  await work.sendPunches();
  assert.deepEqual(marks(sent).map(([, look]) => look), ['missed', 'clock'], 'the note taught the phone, before the punch went');
});

test('1: the answer to a repeat names when the first one arrived, and is still not taken for the time now', () => {
  const body = { _readiness: 'live', stored: true, punch_id: 'p', received_at: '2026-12-14T15:00:00Z' };
  const first = readPunchReceipt(body);
  const again = readPunchReceipt({ ...body, repeat: true });
  assert.deepEqual([first.receivedAt, first.firstReceivedAt], [body.received_at, undefined]);
  assert.deepEqual([again.receivedAt, again.firstReceivedAt], [null, body.received_at]);
});

test('1: with no signal the client says that the request never left', async () => {
  const client = createGatewayClient({ base: 'http://127.0.0.1:1', isOnline: () => false });
  await assert.rejects(client.sendPunch(punch(), 't'), ({ problem }) => problem.kind === 'offline' && problem.neverLeft === true);
  const cut = createGatewayClient({ base: 'http://127.0.0.1:1', isOnline: () => true, fetch: async () => { throw new TypeError('cut'); } });
  await assert.rejects(cut.sendPunch(punch(), 't'), ({ problem }) => problem.kind === 'offline' && !problem.neverLeft);
});

test('1: after the clock is seen to jump, every punch is marked until the office shows that the clock is right', async () => {
  const { work, phone, sent, world, device, lock } = app();
  await work.sendPunches({ inView: true });
  Object.assign(phone, { off: -3 * HOUR, online: false });
  for (const [action, job] of [['start', JOB_A], ['stop']]) {
    world.now += HOUR;
    await work.press(action, job, { inView: true });
  }
  assert.deepEqual(work.view().punches.map((each) => each.look), ['clock', 'clock']);

  // The app is closed, the clock is put right, and the signal is back: nobody can see any more that it was wrong.
  world.now += 19 * HOUR;
  const again = app({ device, lock, world });
  await again.work.locate();
  await again.work.sendPunches();
  assert.deepEqual([...sent, ...again.sent].map((body) => body.needs_look), ['clock', 'clock']);
  world.now += HOUR;
  await again.work.press('start', JOB_A);
  assert.equal(again.work.view().punches.at(-1).look, null, 'and a clock the office found right marks no more');
});

// ── 2 and 3. a phone that does not know the shift ───────────────────────────

test('2: a phone that says "Clocked out" can still tell the office that a break was missed', async () => {
  const { work, sent, world } = app();
  assert.equal(work.view().state.status, 'out');
  assert.equal((await work.press('break')).ok, false);
  assert.deepEqual(await work.press('note_break'), { ok: true, notice: null });
  await work.locate();
  await work.sendPunches();
  assert.deepEqual([sent[0].action, sent[0].reason, sent[0].needs_look, sent[0].in_client_id], ['out', 'break_start', 'missed', undefined]);
  assert.equal(work.view().state.status, 'out', 'a note does not move the clock');
  world.now += HOUR;
  assert.equal((await work.press('start', JOB_A)).ok, true);
  assert.equal(work.view().state.status, 'in');
});

test('2: a note changes no hours and no state on the phone, and marks its day', () => {
  const day = [
    punch({ id: 'in', state: 'stored' }),
    punch({ id: 'note', action: 'out', reason: 'note_break', look: 'missed', state: 'stored', at: '2026-12-14T18:00:00.000Z' }),
    punch({ id: 'out', action: 'out', reason: 'shift_end', inId: 'in', state: 'stored', at: '2026-12-14T23:00:00.000Z' }),
  ];
  const now = new Date('2026-12-15T00:00:00.000Z');
  assert.equal(clockState(day.slice(0, 2)).status, 'in');
  assert.equal(needsLook(day[1]), true);
  const [monday] = weekDays(day, now);
  assert.deepEqual([monday.hours, monday.looks], [8, 1]);
  assert.equal(stretches(day, now).filter((each) => !each.look).length, 1);
});

test('2: a note waiting to be sent does not hide where the office has the worker', () => {
  const office = { known: true, status: 'in', since: '2026-12-14T15:00:00.000Z', job: JOB_A.id, inId: 'x', todayHours: null, weekHours: null, onHold: 0, leftOpen: [] };
  const note = punch({ id: 'note', action: 'out', reason: 'note_missed', look: 'missed', state: 'waiting' });
  assert.equal(clockState([note], office).status, 'in');
});

test('2: two taps in a row make one note', async () => {
  const { work } = app();
  await work.press('note_missed');
  assert.deepEqual(await work.press('note_missed'), { ok: false, notice: 'too_soon' });
});

// ── 4. a punch the office keeps failing on or refusing ──────────────────────

const broken = () => { throw fail('down', { status: 500, code: 'INTERNAL' }); };

test('4: the worker is told about a punch the office keeps failing on, also when others are stored', async () => {
  const { work, world } = app({ send: async (record) => (record.reason === 'break_start' ? broken() : null) });
  await work.press('start', JOB_A);
  await work.locate();
  await work.sendPunches();
  world.now += HOUR;
  await work.press('break');
  await work.locate();
  await work.sendPunches();
  assert.deepEqual(notTakenYet(work.view().punches, new Date(world.now)), [], 'one failure is ordinary');
  for (let round = 0; round < 2; round += 1) { world.now += MINUTE; await work.sendPunches(); }
  assert.deepEqual(notTakenYet(work.view().punches, new Date(world.now)).map((each) => each.reason), ['break_start']);
});

test('4: a missing signal or an ended sign-in is not the office failing', async () => {
  const { work, phone, world } = app();
  phone.online = false;
  await work.press('start', JOB_A);
  await work.locate();
  for (let round = 0; round < 9; round += 1) { world.now += HOUR; await work.sendPunches(); }
  assert.deepEqual(notTakenYet(work.view().punches, new Date(world.now)), []);
});

test('4: a refused punch is told for two weeks', () => {
  const refused = punch({ state: 'refused', problem: fail('invalid', { status: 422 }).problem });
  assert.equal(notTakenYet([refused], new Date(START + HOUR)).length, 1);
  assert.equal(notTakenYet([refused], new Date(START + 15 * 24 * HOUR)).length, 0);
  const note = { ...refused, id: 'p-1-missed', reason: 'note_refused' };
  assert.deepEqual(notTakenYet([refused, note], new Date(START + HOUR)).map((each) => each.id), ['p-1'], 'and named once, also when the note about it is refused');
});

test('4: what stands behind a punch the office fails on goes after half an hour, and the office gets a note', async () => {
  const { work, world, sent } = app({ send: async (record) => (record.reason === 'break_start' ? broken() : null) });
  await work.press('start', JOB_A);
  world.now += HOUR;
  await work.press('break');
  world.now += HOUR;
  await work.press('resume');
  await work.locate();
  for (let round = 0; round < 10; round += 1) { await work.sendPunches(); world.now += MINUTE; }
  assert.deepEqual(work.view().punches.map((each) => each.state), ['stored', 'waiting', 'waiting'], 'the order is held at first');
  world.now += 30 * MINUTE;
  await work.sendPunches();
  assert.deepEqual(work.view().punches.map((each) => [each.reason, each.state]), [['shift_start', 'stored'], ['break_start', 'waiting'], ['break_end', 'stored'], ['note_refused', 'stored']]);
  assert.deepEqual([sent.at(-1).needs_look, sent.at(-1).in_client_id], ['missed', undefined]);
});

test('4: a last punch the office fails on, with nothing behind it, is noted once the office answers about anything else', async () => {
  const out = { known: true, status: 'out', since: null, job: '', inId: null, todayHours: null, weekHours: null, onHold: 0, leftOpen: [] };
  const { work, world, sent } = app({ send: async (record) => (record.reason === 'shift_start' ? broken() : null), status: async () => out });
  await work.press('start', JOB_A);
  await work.locate();
  for (let round = 0; round < 8; round += 1) { await work.sendPunches(); await work.readOffice(); world.now += 10 * MINUTE; }
  assert.deepEqual(work.view().punches.map((each) => [each.reason, each.state]), [['shift_start', 'waiting'], ['note_refused', 'stored']]);
  assert.equal(sent.filter((body) => body.needs_look === 'missed').length, 1);
});

test('4: when the whole office is down for hours, nothing is noted about each punch, and all of them arrive after it', async () => {
  let down = true;
  const { work, world, sent } = app({ send: async () => (down ? broken() : null) });
  await work.press('start', JOB_A);
  world.now += HOUR;
  await work.press('stop');
  await work.locate();
  for (let round = 0; round < 20; round += 1) { world.now += 10 * MINUTE; await work.sendPunches(); }
  down = false;
  await work.sendPunches();
  assert.deepEqual(work.view().punches.map((each) => [each.reason, each.state]), [['shift_start', 'stored'], ['shift_end', 'stored']]);
  assert.ok(sent.every((body) => body.needs_look === undefined));
});

test('4: a request that only timed out still holds the order, however often', async () => {
  const { work, world, sent } = app({ send: async (record) => { if (record.reason === 'shift_start') throw fail('timeout'); return null; } });
  await work.press('start', JOB_A);
  world.now += HOUR;
  await work.press('stop');
  await work.locate();
  for (let round = 0; round < 20; round += 1) { world.now += 10 * MINUTE; await work.sendPunches(); }
  assert.equal(new Set(sent.map((body) => body.client_id)).size, 1);
  assert.equal(notTakenYet(work.view().punches, new Date(world.now)).length, 1, 'but the worker is told');
});

test('4: a punch the office would not take as written is told in a note of its own, once', async () => {
  const { work, sent } = app({ send: async (record) => { if (record.reason === 'shift_start') throw fail('invalid', { status: 422 }); return null; } });
  await work.press('start', JOB_A);
  await work.locate();
  await work.sendPunches();
  await work.sendPunches();
  assert.deepEqual(sent.map((body) => [body.action, body.needs_look, body.punched_at === sent[0].punched_at]), [['in', undefined, true], ['out', 'missed', true]]);
  assert.equal(work.view().state.status, 'in', 'the phone goes on from the press');
});

test('4: the office keeps its own note of a punch that did not fit its clock, so the phone sends none', async () => {
  const { work, sent } = app({ send: async (record) => { if (record.reason === 'shift_start') throw fail('conflict', { status: 409, code: 'STATE_MISMATCH' }); return null; } });
  await work.press('start', JOB_A);
  await work.locate();
  await work.sendPunches();
  assert.equal(sent.length, 1);
});

// ── the full phone ──────────────────────────────────────────────────────────

const RESERVE = { key: 'phoenix-reserve', size: 16_384 };

test('full phone: the room kept back lets a day of punches be written down, and they are there after the app is opened again', async () => {
  const device = phoneStorage();
  const first = app({ device, reserve: RESERVE });
  device.fill();
  first.phone.online = false;
  for (const [action, job] of [['start', JOB_A], ['break'], ['resume'], ['switch', JOB_B], ['stop']]) {
    assert.equal((await first.work.press(action, job)).ok, true);
    assert.deepEqual(first.work.view().unkept, []);
    first.world.now += HOUR;
  }
  const again = app({ device, reserve: RESERVE, world: first.world });
  assert.deepEqual(again.work.view().punches.map((each) => each.reason), ['shift_start', 'break_start', 'break_end', 'switch', 'shift_end']);
});

test('full phone: only as much room as the punch needs is given up, and it is taken back when there is room', async () => {
  const device = phoneStorage();
  const { work, world } = app({ device, reserve: RESERVE });
  device.fill();
  await work.press('start', JOB_A);
  const left = device.storage.getItem(RESERVE.key).length;
  assert.ok(left > RESERVE.size - 4_096 && left < RESERVE.size, String(left));
  device.room = Infinity;
  world.now += HOUR;
  await work.press('stop');
  assert.equal(device.storage.getItem(RESERVE.key).length, RESERVE.size);
});

test('full phone: with nothing kept back, or no write at all, the punch is carried and the worker is told', async () => {
  const device = phoneStorage(0);
  const { work } = app({ device, reserve: RESERVE });
  assert.equal((await work.press('start', JOB_A)).ok, true);
  assert.equal(work.view().unkept.length, 1);
});
