// The eight findings of the second independent review, each as the failure it described.
import assert from 'node:assert/strict';
import test from 'node:test';

import { readPunchAtOffice } from '../src/api/contracts.ts';
import { GatewayProblem } from '../src/api/errors.ts';
import { clockwork } from '../src/field/clockwork.ts';
import { clockWatch } from '../src/field/clockwatch.ts';
import { sendWaiting } from '../src/field/outbox.ts';
import { recordList } from '../src/field/store.ts';
import { THAWED, clockState, freezePunch, retryAfter } from '../src/field/timeclock.ts';
import { answerPunch, toConfirm } from '../src/field/unsigned.ts';
import { JOB_A, PLACE, chainLock, counter, listOf, memoryStorage, punch } from './helpers.js';

const STORED = { stored: true, officeId: 'office-1', keptAt: null, receivedAt: null, officeLook: false, flags: [] };
const fail = (kind, more = {}) => new GatewayProblem({ kind, ...more });
const at = (hour, minute = 0, day = 14) => `2026-12-${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000Z`;

/** A day pressed with no signal: in, break, back, out. */
const offlineDay = () => [
  punch({ id: 'in', at: at(14) }),
  punch({ id: 'break', action: 'out', reason: 'break_start', inId: 'in', at: at(18) }),
  punch({ id: 'back', reason: 'break_end', at: at(18, 30) }),
  punch({ id: 'out', action: 'out', reason: 'shift_end', inId: 'back', at: at(23) }),
];

/** An office that follows the clock's rule: a clock-in on an open shift is refused. */
function office() {
  const kept = [];
  let open = null;
  return {
    kept,
    take(record) {
      if (kept.some((each) => each.id === record.id)) return STORED;
      if (record.action === 'in' && open) throw fail('conflict', { status: 409, code: 'STATE_MISMATCH', office: { action: 'in', at: open.at, job: '', id: open.id } });
      const named = record.inIdSent ?? record.inId;
      const held = record.action === 'out' && named !== open?.id;
      if (record.action === 'in') open = record;
      else if (!held) open = null;
      kept.push({ id: record.id, held });
      return { ...STORED, officeLook: held };
    },
  };
}

const punchOutbox = (list, lock, send) => () => sendWaiting({
  list, lock, send, getToken: async () => 'test-token', momentOf: (record) => record.at,
  freeze: freezePunch, thaw: THAWED, inOrder: true, again: retryAfter,
});

test('finding 1: a punch is never sent past an earlier one that may still arrive', async () => {
  const lock = chainLock();
  const list = listOf(offlineDay(), lock);
  const hub = office();
  let slow = true;
  const sent = [];
  const run = punchOutbox(list, lock, async (record) => {
    sent.push(record.id);
    if (record.id === 'break' && slow) { slow = false; throw fail('timeout'); }
    return hub.take(record);
  });
  await run();
  assert.deepEqual(sent, ['in', 'break'], 'nothing goes past the break while its answer is unknown');
  assert.deepEqual(list.read().map((each) => each.state), ['stored', 'waiting', 'waiting', 'waiting']);
  await run();
  assert.deepEqual(list.read().map((each) => each.state), ['stored', 'stored', 'stored', 'stored']);
  assert.deepEqual(hub.kept.map((each) => each.held), [false, false, false, false], 'the whole shift counts, with no tap');
});

test('finding 1: a punch refused only because an earlier one had not arrived goes again by itself, under the same id', async () => {
  const lock = chainLock();
  const records = offlineDay();
  // What the old sender left behind: "back" went ahead of the break and was refused.
  records[2] = { ...records[2], state: 'refused', tries: 1, lastTryAt: at(23, 30), problem: fail('conflict', { status: 409, code: 'STATE_MISMATCH' }).problem };
  records[0] = { ...records[0], state: 'stored' };
  const list = listOf(records, lock);
  const hub = office();
  hub.take(records[0]);
  const sent = [];
  await punchOutbox(list, lock, async (record) => { sent.push(record.id); return hub.take(record); })();
  assert.deepEqual(sent, ['break', 'back', 'out']);
  assert.deepEqual(list.read().map((each) => each.state), ['stored', 'stored', 'stored', 'stored']);
  assert.deepEqual(hub.kept.map((each) => each.held), [false, false, false, false]);
});

test('finding 1: a refusal with nothing earlier still to arrive is not sent again by itself', async () => {
  const lock = chainLock();
  const refused = punch({ id: 'twice', state: 'refused', lastTryAt: at(15), problem: fail('conflict', { status: 409, code: 'STATE_MISMATCH' }).problem });
  const list = listOf([punch({ id: 'in', state: 'stored', sentAt: at(14) }), refused], lock);
  const sent = [];
  await punchOutbox(list, lock, async (record) => { sent.push(record.id); return STORED; })();
  assert.deepEqual(sent, []);
});

/** A phone whose storage takes nothing more once `full` is set. */
function phone() {
  const storage = memoryStorage();
  const write = storage.setItem;
  const device = { storage, full: false };
  storage.setItem = (key, value) => {
    if (device.full) throw new Error('QuotaExceededError');
    write(key, value);
  };
  return device;
}

function engine({ device = phone(), lock = chainLock(), send, status, visit = null, signedInAt = 0, punchAtOffice, now, keepsMark = true } = {}) {
  const list = recordList(device.storage, 'phoenix-punches:worker', lock);
  const clock = { now: now ?? new Date(at(14)) };
  const work = clockwork({
    list, lock,
    gateway: {
      sendPunch: send ?? (async () => STORED),
      clockStatus: status ?? (async () => { throw fail('missing'); }),
      keepsSignInMark: async () => keepsMark,
      punchAtOffice: punchAtOffice ?? (async () => null),
    },
    getToken: async () => 'test-token',
    watch: clockWatch(memoryStorage(), { now: () => clock.now.getTime(), elapsed: () => clock.now.getTime() }),
    visit: () => visit,
    signedInAt: () => signedInAt,
    readPlace: async () => ({ place: PLACE }),
    now: () => clock.now,
    newId,
  });
  return { work, list, device, clock, lock };
}

test('finding 3: an older punch the full phone cannot write down never blocks the newer one', async () => {
  let online = false;
  const hub = office();
  const { work, device, clock } = engine({ send: async (record) => { if (!online) throw fail('offline'); return hub.take(record); } });
  await work.press('start', JOB_A);
  device.full = true;
  clock.now = new Date(at(23));
  assert.equal((await work.press('stop')).ok, true);
  assert.deepEqual(work.view().unkept.map((each) => each.reason), ['shift_end'], 'the phone says it did not keep the clock-out');

  online = true;
  const first = await work.sendPunches();
  assert.equal(first.stoppedBy, null);
  assert.deepEqual(hub.kept.map((each) => each.held), [false, false], 'both reached the office, in order');
  assert.deepEqual(work.view().punches.map((each) => each.state), ['stored', 'stored']);
  const sends = hub.kept.length;
  await work.sendPunches();
  assert.equal(hub.kept.length, sends, 'and the clock-in is not sent again and again');
});

test('finding 7: a punch kept again while it is in the air is the same punch with the same content', async () => {
  const bodies = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { work, device, clock } = engine({
    send: async (record) => {
      bodies.push(JSON.stringify([record.id, record.place, record.inIdSent, record.lookSent]));
      if (record.reason === 'shift_end' && bodies.length === 2) await gate;
      return STORED;
    },
  });
  await work.press('start', JOB_A);
  await work.sendPunches();
  device.full = true;
  clock.now = new Date(at(23));
  await work.press('stop');
  const sending = work.sendPunches();
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  device.full = false;
  assert.equal(await work.keepAgain(), true);
  release();
  await sending;
  await work.sendPunches();
  const out = work.view().punches.at(-1);
  assert.equal(out.state, 'stored', 'never "the office did not accept this"');
  assert.equal(new Set(bodies.slice(1)).size, 1, 'one id went with one content');
  assert.deepEqual(work.view().unkept, []);
});

test('finding 7: an id the office already holds with other content is read back, and never shown as refused', async () => {
  const lock = chainLock();
  const list = listOf([punch({ id: 'out', action: 'out', reason: 'shift_end', unsigned: 'v', claim: 'mine', claimSent: 'mine' })], lock);
  const conflict = fail('conflict', { status: 409, code: 'CONFLICT' });
  await sendWaiting({
    list, lock, getToken: async () => 't', send: async () => { throw conflict; }, inOrder: true,
    settle: async () => ({ state: 'stored', officeId: 'punch_9', officeFlags: ['not_asked', 'without_sign_in'], officeLook: true, claimSent: 'not_asked', problem: null }),
  });
  const [kept] = list.read();
  assert.deepEqual([kept.state, kept.officeId, kept.claimSent, kept.officeLook], ['stored', 'punch_9', 'not_asked', true]);
});

test('finding 7: the office\'s own record of a punch is found by the id the phone sent it with', () => {
  const rows = [
    { punch_id: 'punch_1', on_hold: false, flags: ['no_place'], sent: { client_id: 'other', without_sign_in: null } },
    { punch_id: 'punch_2', on_hold: true, flags: ['not_asked', 'without_sign_in'], sent: { client_id: 'out', without_sign_in: 'not_asked', in_client_id: 'in', needs_look: null } },
  ];
  assert.deepEqual(readPunchAtOffice({ _readiness: 'live', punches: rows }, 'out'), {
    officeId: 'punch_2', flags: ['not_asked', 'without_sign_in'], onHold: true, withoutSignIn: 'not_asked', inId: 'in', look: null,
  });
  assert.equal(readPunchAtOffice({ _readiness: 'live', punches: rows }, 'missing'), null);
  assert.equal(readPunchAtOffice({ _readiness: 'scaffold', punches: rows }, 'out'), null);
});

const newId = counter('p');
const visited = (overrides) => punch({ unsigned: 'visit-1', ...overrides });
const strangersBreak = () => [
  punch({ id: 'in', state: 'stored', at: at(14) }),
  visited({ id: 'break', action: 'out', reason: 'break_start', inId: 'in', at: at(18) }),
  visited({ id: 'done', action: 'out', reason: 'shift_end', at: at(18, 5), state: 'local' }),
];

test('finding 2: "No, not me" undoes both presses, and the phone has the worker where the office does', () => {
  const asked = toConfirm(strangersBreak());
  assert.deepEqual(asked.map((each) => each.id), ['break', 'done'], 'the one that is never sent is asked about too');
  let after = strangersBreak();
  for (const each of asked) after = answerPunch(after, each.id, 'not_mine', true);
  const state = clockState(after);
  assert.deepEqual([state.status, state.inId], ['in', 'in']);
});

test('finding 2: left unanswered, a press that rests on one the office holds does not stand either', () => {
  const [first, pause, done] = strangersBreak();
  const state = clockState([first, { ...pause, state: 'stored', claimSent: 'not_asked', officeLook: true }, done]);
  assert.deepEqual([state.status, state.inId], ['in', 'in']);
});

test('finding 2: a "Back to work" after a break that was not the worker\'s names no shift of its own', () => {
  const [first, pause] = strangersBreak();
  const back = visited({ id: 'back', reason: 'break_end', at: at(18, 30) });
  let after = answerPunch([first, pause, back], 'break', 'not_mine', true);
  after = answerPunch(after, 'back', 'mine', true);
  const state = clockState(after);
  assert.deepEqual([state.status, state.inId], ['in', 'in'], 'the office never ended the shift, so the next clock-out names it');
});

test('finding 6: each punch is answered for by itself', () => {
  const punches = [
    visited({ id: 'mine-in', at: at(14) }),
    visited({ id: 'their-out', action: 'out', reason: 'shift_end', inId: 'mine-in', at: at(15) }),
  ];
  let after = answerPunch(punches, 'mine-in', 'mine', true);
  assert.deepEqual(toConfirm(after).map((each) => each.id), ['their-out'], 'one answer covers one punch');
  after = answerPunch(after, 'their-out', 'not_mine', true);
  assert.deepEqual(after.map((each) => each.claim), ['mine', 'not_mine']);
  assert.equal(clockState(after).status, 'in', 'the stranger\'s clock-out ends nothing');
});

test('finding 6: "Yes" to "Done for the day" after a break that was not the worker\'s becomes a clock-out the office can take', () => {
  let after = answerPunch(strangersBreak(), 'break', 'not_mine', true);
  after = answerPunch(after, 'done', 'mine', true);
  const done = after.at(-1);
  assert.deepEqual([done.state, done.inId, done.claim], ['waiting', 'in', 'mine']);
  assert.equal(clockState(after).status, 'out');
});

test('finding 5: a late "Yes" goes as the answer when the first try never arrived', async () => {
  const sent = [];
  const { work, list } = engine({
    send: async (record) => { sent.push(record.claimSent); if (sent.length === 1) throw fail('timeout'); return { ...STORED, flags: ['without_sign_in'] }; },
    signedInAt: 1,
  });
  await list.update(() => [visited({ id: 'in' })]);
  await work.sendPunches();
  assert.deepEqual(sent, ['not_asked'], 'after the wait it went unanswered, and no answer came back');
  await work.answer('in', 'mine');
  await work.sendPunches();
  assert.deepEqual(sent, ['not_asked', 'mine']);
  const [kept] = work.view().punches;
  assert.deepEqual([kept.state, kept.claim, kept.claimSent], ['stored', 'mine', 'mine']);
});

test('finding 5: a late "Yes" the office cannot take is shown as not kept, and the punch counts as the office has it', async () => {
  const sent = [];
  const { work, list } = engine({
    send: async (record) => {
      sent.push(record.claimSent);
      if (sent.length === 1) throw fail('timeout');
      throw fail('conflict', { status: 409, code: 'CONFLICT' });
    },
    punchAtOffice: async () => ({ officeId: 'punch_1', flags: ['not_asked', 'without_sign_in'], onHold: true, withoutSignIn: 'not_asked', inId: null, look: null }),
    signedInAt: 1,
  });
  await list.update(() => [visited({ id: 'in' })]);
  await work.sendPunches();
  await work.answer('in', 'mine');
  await work.sendPunches();
  const [kept] = work.view().punches;
  assert.deepEqual([kept.state, kept.claim, kept.claimSent, kept.officeLook], ['stored', 'mine', 'not_asked', true]);
  assert.equal(work.view().state.status, 'out', 'the office holds it at zero, so the phone does not put the worker on the clock');
});

const live = (status) => ({ known: true, since: null, job: '', inId: null, todayHours: 0, weekHours: 0, onHold: 0, leftOpen: [], ...status });

test('finding 4: the phone shows the office\'s newer state, and says that the two disagree', () => {
  const mine = [punch({ id: 'in', state: 'stored', at: at(14) })];
  const onBreak = clockState(mine, live({ status: 'break', since: at(18) }));
  assert.deepEqual([onBreak.status, onBreak.disagrees, onBreak.elsewhere], ['break', 'in', true]);
  const out = clockState(mine, live({ status: 'out', since: at(23) }));
  assert.deepEqual([out.status, out.disagrees], ['out', 'in']);
  const other = clockState(mine, live({ status: 'in', since: at(20), inId: 'from-another-phone' }));
  assert.deepEqual([other.status, other.inId, other.disagrees], ['in', 'from-another-phone', 'in']);
});

test('finding 4: where the two agree, or this phone has something still to send, the phone goes by its own punches', () => {
  const mine = [punch({ id: 'in', state: 'stored', at: at(14) })];
  const same = clockState(mine, live({ status: 'in', since: at(14), inId: 'in' }));
  assert.deepEqual([same.status, same.disagrees, same.elsewhere], ['in', undefined, undefined]);
  const unsent = [...mine, punch({ id: 'out', action: 'out', reason: 'shift_end', inId: 'in', at: at(23) })];
  assert.equal(clockState(unsent, live({ status: 'in', since: at(14), inId: 'in' })).status, 'out');
  const done = [...mine, punch({ id: 'break', action: 'out', reason: 'break_start', inId: 'in', at: at(18), state: 'stored' }),
    punch({ id: 'done', action: 'out', reason: 'shift_end', at: at(18, 5), state: 'local' })];
  assert.equal(clockState(done, live({ status: 'break', since: at(18) })).status, 'out', 'the phone knows the day ended on that break');
});

test('finding 4: a break taken on a full phone is still a break after the app is opened again', async () => {
  const hub = office();
  const status = { value: null };
  const device = phone();
  const lock = chainLock();
  const first = engine({ device, lock, send: async (record) => hub.take(record), status: async () => status.value });
  await first.work.press('start', JOB_A);
  await first.work.sendPunches();
  status.value = live({ status: 'in', since: at(14), inId: first.work.view().punches[0].id });
  device.full = true;
  first.clock.now = new Date(at(18));
  await first.work.press('break');
  await first.work.sendPunches();
  status.value = live({ status: 'break', since: at(18) });

  const reopened = engine({ device, lock, send: async (record) => hub.take(record), status: async () => status.value, now: new Date(at(18, 30)) });
  assert.equal(reopened.work.view().state.status, 'in', 'the phone itself only has the clock-in');
  await reopened.work.readOffice();
  const { state } = reopened.work.view();
  assert.deepEqual([state.status, state.disagrees], ['break', 'in']);
  device.full = false;
  assert.equal((await reopened.work.press('resume')).ok, true, 'and "Back to work" is there to press');
  const back = reopened.work.view().punches.at(-1);
  assert.deepEqual([back.fromOffice, back.look], [true, 'missed'], 'and the punch says that one is missing before it, to the office too');
});

test('finding 4: an office answer from before the last change on this phone decides nothing', async () => {
  const status = { value: live({ status: 'out' }) };
  const { work } = engine({ status: async () => status.value });
  await work.readOffice();
  await work.press('start', JOB_A);
  await work.sendPunches();
  assert.equal(work.view().state.status, 'in', 'the old "out" is not laid over the new clock-in');
});

/** What the app's windows on one phone use to tell each other what the phone had no room for. */
function windows() {
  const listeners = [];
  return () => {
    let mine = null;
    return {
      post: (records) => listeners.forEach((listener) => { if (listener !== mine) listener(records); }),
      listen: (take) => { mine = take; listeners.push(take); },
    };
  };
}

test('seed 87: on a full phone a second window has the punch the first one could not write down', async () => {
  const device = phone();
  const lock = chainLock();
  const share = windows();
  const one = recordList(device.storage, 'list', lock, share());
  const two = recordList(device.storage, 'list', lock, share());
  await one.update(() => [punch({ id: 'in', state: 'stored' })]);
  device.full = true;
  await one.update((all) => [...all, punch({ id: 'break', action: 'out', reason: 'break_start', inId: 'in' })], { carry: true });
  assert.deepEqual(two.read().map((each) => each.id), ['in', 'break'], 'so it does not show the worker as still working');
  assert.deepEqual(two.notKept(), ['break']);
  assert.equal(clockState(two.read()).status, 'break');

  await two.update((all) => all.map((each) => (each.id === 'break' ? { ...each, state: 'stored' } : each)), { carry: true });
  assert.equal(one.read().at(-1).state, 'stored', 'and what the second learns from the office, the first has too');
  device.full = false;
  await two.update((all) => all, { carry: true });
  assert.deepEqual([one.notKept(), two.notKept()], [[], []]);
  assert.deepEqual(one.read().map((each) => each.state), ['stored', 'stored']);
});

test('seed 478: when the phone\'s clock is seen to have changed, punches still to be sent are marked too', async () => {
  let online = false;
  const sent = [];
  const { work, clock } = engine({ send: async (record) => { if (!online) throw fail('offline'); sent.push([record.reason, record.lookSent]); return STORED; } });
  await work.press('start', JOB_A, { inView: true });
  clock.now = new Date(at(11)); // set back three hours, before the first try
  await work.press('stop', null, { inView: true });
  online = true;
  await work.sendPunches({ inView: true });
  assert.deepEqual(sent, [['shift_start', 'clock'], ['shift_end', 'clock']], 'the office holds both until a person settles the time');
});
