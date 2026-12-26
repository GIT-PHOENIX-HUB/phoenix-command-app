// One test or more for each defect of the independent review of the build-out.
import assert from 'node:assert/strict';
import test from 'node:test';

import { OFFICE_FLAGS, buildDailyLog, buildJobSwitch, buildTimePunch, readClockStatus, readPunchReceipt } from '../src/api/contracts.ts';
import { GatewayProblem } from '../src/api/errors.ts';
import { leaving, onlyHere } from '../src/field/leaving.ts';
import { emptyLog, signedAs, stillNeeded } from '../src/field/log.ts';
import { offlineOwner, openFor } from '../src/field/owner.ts';
import { emptyRequest, requestFrom } from '../src/field/requests.ts';
import { sendWaiting } from '../src/field/outbox.ts';
import { PLACE_WAIT_MS, givenUpOnPlace } from '../src/field/place.ts';
import { sendEverything } from '../src/field/sending.ts';
import { clockState, freezePunch, namedIn, needsLook, punchFor, weekDays } from '../src/field/timeclock.ts';
import { answerPunch, claimHolds, toConfirm } from '../src/field/unsigned.ts';

const answerClaim = (punches, claim) => toConfirm(punches).reduce((all, each) => answerPunch(all, each.id, claim, true), punches);
import { JOB_A, JOB_B, PLACE, chainLock, counter, listOf, logForm, logRecord, memoryStorage, punch } from './helpers.js';

const STORED = { stored: true, officeId: 'office-1', keptAt: null, receivedAt: null, officeLook: false, flags: [] };
const fail = (kind, more = {}) => new GatewayProblem({ kind, ...more });

function outbox(records, send, extra = {}) {
  const lock = chainLock();
  const list = listOf(records, lock);
  const calls = [];
  const run = () => sendWaiting({
    list, lock, getToken: async () => 'test-token',
    send: async (record) => { calls.push(record.id); return send(record); },
    ...extra,
  });
  return { list, calls, run };
}

// ── 1. A punch without a location ────────────────────────────────────────────

test('review 1: a punch without a location is built the way the office takes it, with no place and nothing made up', () => {
  const body = buildTimePunch(punch({ place: null, noPlace: 'denied' }));
  assert.deepEqual(Object.keys(body).sort(), ['action', 'client_id', 'job_id', 'punched_at', 'reason']);
  assert.equal('lat' in body, false);
  assert.equal('lng' in body, false);
  assert.equal(body.client_id, 'p-1');
  const moved = buildJobSwitch(punch({ action: 'switch', reason: 'switch', fromJob: JOB_A, job: JOB_B, place: null, noPlace: 'unavailable' }));
  assert.deepEqual(Object.keys(moved).sort(), ['client_id', 'from_job_id', 'punched_at', 'to_job_id']);
});

test('review 1: when the location is refused the punch waits to be sent, and nothing behind it is held', async () => {
  const made = punchFor([], { action: 'start', now: new Date('2026-12-14T15:00:00Z'), job: JOB_A, newId: counter() });
  assert.equal(made.state, 'needs_place');
  const [first] = givenUpOnPlace([made], new Date('2026-12-14T15:00:01Z'), 'denied');
  assert.deepEqual([first.state, first.noPlace, first.place], ['waiting', 'denied', null]);

  const out = punch({ id: 'out', action: 'out', reason: 'shift_end', at: '2026-12-14T23:00:00.000Z', inId: first.id });
  const { list, calls, run } = outbox([first, out], async () => STORED);
  await run();
  assert.deepEqual(calls, [first.id, 'out']);
  assert.deepEqual(list.read().map((each) => each.state), ['stored', 'stored']);
});

test('review 1: a location that never comes stops nothing for longer than the wait', async () => {
  const at = new Date('2026-12-14T15:00:00Z');
  const waiting = punch({ id: 'a', place: null, state: 'needs_place', at: at.toISOString() });
  assert.equal(givenUpOnPlace([waiting], new Date(at.getTime() + PLACE_WAIT_MS - 1))[0].state, 'needs_place');
  const [given] = givenUpOnPlace([waiting], new Date(at.getTime() + PLACE_WAIT_MS));
  assert.deepEqual([given.state, given.noPlace], ['waiting', 'unavailable']);
});

test('review 1: the office says it kept the mark, or the phone does not claim it', () => {
  const kept = readPunchReceipt({ _readiness: 'live', stored: true, punch_id: 'punch_1', flags: ['no_place'] });
  assert.deepEqual(kept.flags, ['no_place']);
  assert.deepEqual(OFFICE_FLAGS, { noPlace: 'no_place', withoutSignIn: 'without_sign_in', sentLate: 'sent_late', timeAhead: 'time_ahead' }, 'the office\'s own names for the marks');
  assert.deepEqual(readPunchReceipt({ _readiness: 'live', stored: true, punch_id: 'punch_1' }).flags, []);
});

// ── 3. One entry never blocks the ones behind it ─────────────────────────────

test('review 3: a job switch with no route does not stop the clock-out behind it', async () => {
  const records = [
    punch({ id: 'in' }),
    punch({ id: 'switch', action: 'switch', reason: 'switch', fromJob: JOB_A, job: JOB_B, at: '2026-12-14T18:00:00.000Z', inId: 'in' }),
    punch({ id: 'out', action: 'out', reason: 'shift_end', job: JOB_B, at: '2026-12-14T23:00:00.000Z', inId: 'switch' }),
  ];
  const bodies = [];
  const { list, calls, run } = outbox(records, async (record) => {
    if (record.action === 'switch') throw fail('missing', { status: 404 });
    bodies.push(buildTimePunch(record));
    return STORED;
  }, { routeOf: (record) => (record.action === 'switch' ? 'switch' : 'punch'), freeze: freezePunch });
  const result = await run();
  assert.deepEqual(calls, ['in', 'switch', 'out']);
  assert.deepEqual(list.read().map((each) => each.state), ['stored', 'waiting', 'stored']);
  assert.equal(result.stoppedBy.kind, 'missing', 'and the run says why one is still here');
  assert.equal(bodies[1].in_client_id, 'in', 'the clock-out ends the clock-in the office has');
  assert.equal(bodies[1].needs_look, 'missed', 'and says a punch is missing before it');
});

test('review 3: a refused punch does not hold the rest of the shift', async () => {
  const records = [punch({ id: 'a' }), punch({ id: 'b', action: 'out', reason: 'break_start' }), punch({ id: 'c', reason: 'break_end' })];
  const { list, calls, run } = outbox(records, async (record) => {
    if (record.id === 'a') throw fail('invalid', { status: 422 });
    return STORED;
  });
  await run();
  assert.deepEqual(calls, ['a', 'b', 'c']);
  assert.deepEqual(list.read().map((each) => each.state), ['refused', 'stored', 'stored']);
});

test('review 3: one record the office keeps failing on is passed, and a dead office ends the run', async () => {
  const one = outbox([punch({ id: 'a' }), punch({ id: 'b' }), punch({ id: 'c' })], async (record) => {
    if (record.id === 'a') throw fail('down', { status: 500 });
    return STORED;
  });
  await one.run();
  assert.deepEqual(one.list.read().map((each) => each.state), ['waiting', 'stored', 'stored']);

  const dead = outbox([punch({ id: 'a' }), punch({ id: 'b' }), punch({ id: 'c' })], async () => { throw fail('down', { status: 500 }); });
  const result = await dead.run();
  assert.deepEqual(dead.calls, ['a', 'b'], 'two in a row are enough to know');
  assert.equal(result.stoppedBy.kind, 'down');
});

test('review 3: a shut route is asked once in a run, not once for every record', async () => {
  const { calls, run } = outbox([punch({ id: 'a' }), punch({ id: 'b' }), punch({ id: 'c' })], async () => { throw fail('refused', { status: 403 }); }, { routeOf: () => 'punch' });
  await run();
  assert.deepEqual(calls, ['a']);
});

test('review 3: hours go first, and a photo that never finishes delays no punch', async () => {
  const order = [];
  let releasePhoto;
  const stuck = new Promise((resolve) => { releasePhoto = resolve; });
  const lanes = {
    punches: async () => { order.push('punches'); return { sent: 1, stoppedBy: null }; },
    logs: async () => { order.push('logs'); return { sent: 0, stoppedBy: fail('missing').problem }; },
    requests: async () => { order.push('requests'); return { sent: 0, stoppedBy: null }; },
    media: async () => { order.push('media'); await stuck; return { sent: 0, stoppedBy: null }; },
  };
  const sender = sendEverything(lanes);
  const first = await sender.hours();
  assert.deepEqual(order.slice(0, 3), ['punches', 'logs', 'requests'], 'punches before anything else, and a log problem stops nothing');
  assert.equal(first.stoppedBy.kind, 'missing');
  sender.media();
  await new Promise((resolve) => setTimeout(resolve, 5));
  order.length = 0;
  await sender.hours();
  assert.deepEqual(order, ['punches', 'logs', 'requests'], 'a second run of hours does not wait for the photo');
  assert.equal(sender.mediaRunning(), true);
  releasePhoto();
});

test('review 3: with no signal nothing else is tried', async () => {
  const order = [];
  const sender = sendEverything({
    punches: async () => { order.push('punches'); return { sent: 0, stoppedBy: fail('offline').problem }; },
    logs: async () => { order.push('logs'); return { sent: 0, stoppedBy: null }; },
    requests: async () => { order.push('requests'); return { sent: 0, stoppedBy: null }; },
    media: async () => ({ sent: 0, stoppedBy: null }),
  });
  await sender.hours();
  assert.deepEqual(order, ['punches']);
});

// ── 4. Somebody else punched on this worker's phone ──────────────────────────

test('review 4: a punch added without a sign-in carries that mark to the office', () => {
  assert.equal(buildTimePunch(punch({ unsigned: 'visit-1' })).without_sign_in, 'not_asked');
  assert.equal(buildTimePunch(punch({ unsigned: 'visit-1', claim: 'mine' })).without_sign_in, 'mine');
  assert.equal(buildTimePunch(punch({ unsigned: 'visit-1', claim: 'not_mine' })).without_sign_in, 'not_mine');
  assert.equal('without_sign_in' in buildTimePunch(punch()), false);
});

test('review 4: at the next sign-in the worker is asked, and the answer goes with the punch', async () => {
  const punches = [punch({ id: 'mine' }), punch({ id: 'theirs', action: 'out', reason: 'shift_end', unsigned: 'visit-1' })];
  assert.deepEqual(toConfirm(punches).map((each) => each.id), ['theirs']);
  const signedInAt = Date.parse('2026-12-15T14:00:00Z');
  assert.equal(claimHolds(punches, signedInAt, signedInAt + 1_000), true, 'held for the answer, for a short while');
  assert.equal(claimHolds(punches, signedInAt, signedInAt + 10 * 60_000), false, 'never for long');

  const answered = answerClaim(punches, 'not_mine');
  assert.equal(answered[1].claim, 'not_mine');
  assert.equal(answered[0].claim, undefined);
  assert.equal(needsLook(answered[1]), true, 'no hours are counted from it until somebody looks');
  assert.deepEqual(toConfirm(answered), []);
  assert.equal(claimHolds(answered, signedInAt, signedInAt + 1_000), false);
});

test('review 4: a late answer is tried as the answer, and a punch the office has stored keeps the mark it went with', async () => {
  const first = { ...punch({ unsigned: 'visit-1' }), ...freezePunch(punch({ unsigned: 'visit-1' }), []) };
  assert.equal(buildTimePunch(first).without_sign_in, 'not_asked');
  assert.equal(buildTimePunch(answerClaim([first], 'mine')[0]).without_sign_in, 'mine', 'the office keeps one id with one content and says which: see second-review.test.js');
  const stored = { ...first, state: 'stored' };
  assert.equal(buildTimePunch(answerClaim([stored], 'mine')[0]).without_sign_in, 'not_asked');
});

test('review 4: a daily log added without a sign-in says so in the lines the office keeps', () => {
  assert.match(buildDailyLog(logRecord({ unsigned: 'visit-1' })).flags, /Added without signing in/);
  assert.doesNotMatch(buildDailyLog(logRecord()).flags, /without signing in/);
});

// ── 5. Alone on a job, and nobody signs for the lead ─────────────────────────

test('review 5: a person working alone can send a log', () => {
  const form = { ...emptyLog({ name: 'Sample Tech', job: JOB_A, now: new Date('2026-12-14T23:00:00Z') }), hours: '8', work: 'Service call', techSigned: true };
  assert.deepEqual(stillNeeded(form), []);
});

test('review 5: the log has no place to sign for the lead, and says the lead has not signed', () => {
  const form = emptyLog({ name: 'Sample Tech', job: JOB_A, now: new Date() });
  assert.equal('leadName' in form, false);
  assert.equal('leadSigned' in form, false);
  const body = buildDailyLog(logRecord({ form: logForm({ leadName: undefined, leadSigned: undefined }) }));
  assert.doesNotMatch(body.flags, /Signed by lead/);
  assert.match(body.flags, /Lead has not signed/);
});

// ── 6. A second phone ────────────────────────────────────────────────────────

test('review 6: a phone with no punches of its own shows the clock-in the office has', () => {
  const office = readClockStatus({ _readiness: 'live', status: 'in', since: '2026-12-14T14:00:00Z', job_id: 'TEST-1001', in_client_id: 'first-phone-in', today_hours: 3.5, week_hours: 20, on_hold: 0 });
  assert.equal(office.known, true);
  const state = clockState([], office);
  assert.deepEqual([state.status, state.job.id, state.since, state.inId, state.elsewhere], ['in', 'TEST-1001', '2026-12-14T14:00:00Z', 'first-phone-in', true]);

  const out = punchFor([], { action: 'stop', now: new Date('2026-12-14T23:00:00Z'), place: PLACE, newId: counter(), office });
  assert.deepEqual([out.action, out.inId, out.job.id], ['out', 'first-phone-in', 'TEST-1001']);
  assert.equal(clockState([out], office).status, 'out', 'an older answer from the office does not undo the punch');
});

test('review 6: a break started on another phone is shown as a break, not as clocked out', () => {
  const office = readClockStatus({ _readiness: 'live', status: 'break', since: '2026-12-14T18:00:00Z', job_id: 'TEST-1001', in_client_id: null });
  const state = clockState([], office);
  assert.deepEqual([state.status, state.job.id, state.since, state.inId, state.elsewhere], ['break', 'TEST-1001', '2026-12-14T18:00:00Z', null, true]);
  assert.throws(() => punchFor([], { action: 'start', now: new Date('2026-12-14T18:30:00Z'), job: JOB_B, newId: counter(), office }), /already_in|already_out/, 'no second shift is started');
  const back = punchFor([], { action: 'resume', now: new Date('2026-12-14T18:30:00Z'), place: PLACE, newId: counter(), office });
  assert.deepEqual([back.action, back.reason, back.job.id], ['in', 'break_end', 'TEST-1001']);
});

test('review 6: an answer that is not live decides nothing', () => {
  const office = readClockStatus({ _readiness: 'scaffold', status: 'in', since: '2026-12-14T14:00:00Z' });
  assert.equal(office.known, false);
  assert.equal(clockState([], office).status, 'out');
});

// ── names ────────────────────────────────────────────────────────────────────

test('a clock-out goes on naming a refused clock-in, so the office sees what it was meant to end', () => {
  const punches = [punch({ id: 'in', state: 'refused', problem: fail('invalid').problem }), punch({ id: 'out', action: 'out', reason: 'shift_end', inId: 'in' })];
  assert.deepEqual(namedIn(punches[1], punches), { inId: 'in', skipped: false });
});

// ── found in review of this work ─────────────────────────────────────────────

test('a punch made while the phone clock was ahead does not wait for a location for ever', () => {
  const ahead = punch({ id: 'a', place: null, state: 'needs_place', at: '2026-12-14T18:00:00.000Z' });
  const [given] = givenUpOnPlace([ahead], new Date('2026-12-14T15:00:00Z'));
  assert.deepEqual([given.state, given.noPlace], ['waiting', 'unavailable']);
});

test('signing out counts voice notes and requests that are only on this phone', () => {
  const note = { id: 'v-1', seconds: 4, lang: 'en' };
  const stored = { state: 'stored', officeId: 'office-1' };
  const request = { ...requestFrom({ ...emptyRequest('material', JOB_A), category: 'wire', voice: [note], photos: [{ id: 'p-1', name: 'a.jpg' }] }, 'r-1', new Date(), 'en'), ...stored };
  const log = logRecord({ ...stored, form: logForm({ photos: [], voice: [note] }) });
  const left = leaving([], [log], null, [request]);
  assert.deepEqual([left.voice, left.photos, left.requests], [2, 1, 0], 'the records are at the office and their files are not');
  assert.equal(onlyHere(left), 3);
  const sent = { 'v-1': { state: 'stored', officeId: 'voice-1', problem: null } };
  assert.equal(leaving([], [{ ...log, voiceSends: sent }], null, [{ ...request, voiceSends: sent }]).voice, 0);
  assert.equal(leaving([], [], null, [{ ...request, state: 'waiting' }]).requests, 1);
  assert.equal(leaving([], [], logForm({ photos: [], voice: [note] })).voice, 1, 'and the note on a log still being written');
});

test('a phone too full to write both never goes on naming the worker before this one', () => {
  const storage = memoryStorage();
  openFor(storage, { id: 'tenant/first', name: 'Sample Tech' });
  const full = { ...storage, getItem: storage.getItem, setItem: (key, value) => { if (key.startsWith('phoenix-door:')) throw new Error('full'); storage.setItem(key, value); } };
  openFor(full, { id: 'tenant/second', name: 'Sample Helper' });
  assert.equal(offlineOwner(storage).id, 'tenant/second');
});

test('trouble on the phone after the office stored a record leaves the record stored', async () => {
  const { list, run } = outbox([punch({ id: 'a' })], async () => STORED, { onAnswer: async () => { throw new Error('this device is full'); } });
  await assert.rejects(run(), /this device is full/, 'and the trouble is passed on, to be said on the screen');
  const [kept] = list.read();
  assert.deepEqual([kept.state, kept.problem, kept.officeId], ['stored', null, 'office-1']);
});

test('a log is signed in the name of the worker whose phone copy it is, never a typed one', () => {
  const typed = logForm({ techName: 'Sample Lead' });
  const body = buildDailyLog(logRecord({ form: signedAs(typed, 'Sample Tech') }));
  assert.match(body.flags, /Signed by technician: Sample Tech$/m);
  assert.doesNotMatch(body.flags, /Sample Lead/);
});

test('a clock-out the worker says was not theirs ends nothing, on the phone as at the office', () => {
  const punches = [
    punch({ id: 'in', state: 'stored' }),
    punch({ id: 'theirs', action: 'out', reason: 'shift_end', at: '2026-12-14T17:00:00.000Z', inId: 'in', unsigned: 'visit-1', claim: 'not_mine' }),
  ];
  const state = clockState(punches);
  assert.deepEqual([state.status, state.inId, state.since], ['in', 'in', '2026-12-14T15:00:00.000Z'], 'the worker is still clocked in');
  const [monday] = weekDays(punches, new Date('2026-12-14T19:00:00Z'));
  assert.equal(monday.hours, 4, 'and the hours go on past it');
  const asked = [punches[0], { ...punches[1], claim: 'mine' }];
  assert.equal(clockState(asked).status, 'out', 'one the worker says is theirs counts');
  assert.equal(clockState([punches[0], { ...punches[1], claim: undefined, claimSent: 'not_asked' }]).status, 'in', 'one sent before the worker was asked waits too');
});
