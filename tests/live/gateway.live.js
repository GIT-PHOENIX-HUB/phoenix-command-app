// One real request per feature, through the app's own client, to a gateway that
// is running on this machine. See tests/live/serve_gateway.py.
// LIVE_GATEWAY=http://127.0.0.1:9351 LIVE_GATEWAY_SECURED=http://127.0.0.1:9353
// LIVE_DATA=<data folder> LIVE_DATA_SECURED=<data folder of the secured one> node --test tests/live/gateway.live.js
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { createGatewayClient } from '../../src/api/client.ts';
import { OFFICE_FLAGS } from '../../src/api/contracts.ts';
import { LISTED_DAYS } from '../../src/field/clockwork.ts';
import { officeChanges, shownHours } from '../../src/field/officehours.ts';
import { dayKey, dayStart } from '../../src/field/worktime.ts';
import { feedback, progress } from '../../src/me/progress.ts';
import { JOB_A, JOB_B, logRecord, punch } from '../helpers.js';

const here = (name) => {
  const address = process.env[name];
  assert.match(address ?? '', /^http:\/\/127\.0\.0\.1:\d+$/, `${name} must be a gateway on this machine`);
  return address;
};
const gateway = createGatewayClient({ base: here('LIVE_GATEWAY') });
const secured = createGatewayClient({ base: here('LIVE_GATEWAY_SECURED') });
const tokens = async (name) => JSON.parse(await readFile(`${process.env[name]}/tokens.json`, 'utf8'));
const { workers, reviewer, expired } = await tokens('LIVE_DATA');
const [worker, backwards] = workers.map(({ token }) => token);
const securedWorker = (await tokens('LIVE_DATA_SECURED')).workers[0].token;
const problem = (kind, status) => ({ problem: found }) => {
  assert.deepEqual([found.kind, found.status], [kind, status], JSON.stringify(found));
  return true;
};

// The office keeps these, so each run needs a new data folder.
const day = [
  punch({ id: 'day-1' }),
  punch({ id: 'day-2', inId: 'day-1', action: 'switch', reason: 'switch', fromJob: JOB_A, job: JOB_B, at: '2026-12-14T18:00:00.000Z' }),
  punch({ id: 'day-3', inId: 'day-2', action: 'out', reason: 'shift_end', job: JOB_B, at: '2026-12-14T23:00:00.000Z' }),
];

test('clock in, a job switch and clock out are stored, with the time they were pressed', async () => {
  for (const record of day) {
    const receipt = await gateway.sendPunch(record, worker);
    assert.deepEqual([receipt.stored, receipt.keptAt], [true, record.at]);
  }
});

test('sent again after a lost answer, a record is the same record', async () => {
  for (const record of day) {
    const [first, again] = [await gateway.sendPunch(record, worker), await gateway.sendPunch(record, worker)];
    assert.ok(first.officeId);
    assert.deepEqual(again, first);
    assert.equal(first.receivedAt, null, 'a repeat is not taken for the office\'s time now');
  }
});

test('a second clock-in is refused with what the office has, and so is another punch under a used number', async () => {
  const first = punch({ id: 'twice-1', at: '2026-12-13T15:00:00.000Z' });
  await gateway.sendPunch(first, worker);
  await assert.rejects(gateway.sendPunch(punch({ id: 'twice-2', job: JOB_B, at: '2026-12-13T16:00:00.000Z' }), worker), ({ problem: found }) => {
    assert.deepEqual([found.kind, found.office], ['conflict', { action: 'in', at: first.at, job: JOB_A.id, id: first.id }]);
    return true;
  });
  await gateway.sendPunch(punch({ id: 'twice-3', inId: 'twice-1', action: 'out', reason: 'shift_end', at: '2026-12-13T17:00:00.000Z' }), worker);
  await assert.rejects(gateway.sendPunch({ ...first, at: '2026-12-13T15:01:00.000Z' }, worker), problem('conflict', 409));
});

test('a clock-out that names no open clock-in is kept for the office to settle', async () => {
  const receipt = await gateway.sendPunch(punch({ id: 'day-4', action: 'out', reason: 'shift_end', at: '2026-12-14T23:30:00.000Z' }), worker);
  assert.deepEqual([receipt.stored, receipt.officeLook], [true, true]);
});

test('a clock-out after the phone clock was set back is kept for the office to settle, never refused', async () => {
  const shift = [
    punch({ id: 'back-1', at: '2026-12-14T21:00:00.000Z' }),
    punch({ id: 'back-2', inId: 'back-1', action: 'out', reason: 'shift_end', at: '2026-12-14T20:30:00.000Z', look: 'clock' }),
    punch({ id: 'back-3', at: '2026-12-14T20:40:00.000Z' }),
    punch({ id: 'back-4', inId: 'back-3', action: 'out', reason: 'shift_end', at: '2026-12-14T20:50:00.000Z' }),
  ];
  const receipts = [];
  for (const record of shift) receipts.push(await gateway.sendPunch(record, backwards));
  assert.deepEqual(receipts.map(({ stored, officeLook }) => [stored, officeLook]), [[true, false], [true, true], [true, true], [true, true]]);
});

test('halves of a job switch kept by an older app are stored', async () => {
  const token = workers[2].token;
  for (const record of [
    punch({ id: 'half-1' }),
    punch({ id: 'half-2', action: 'out', reason: 'switch_out', at: '2026-12-14T18:00:00.000Z' }),
    punch({ id: 'half-3', reason: 'switch_in', job: JOB_B, at: '2026-12-14T18:00:00.000Z' }),
  ]) assert.equal((await gateway.sendPunch(record, token)).stored, true);
});

test('the time in an answer is the office\'s time now', async () => {
  const asked = Date.now();
  const { receivedAt } = await gateway.sendPunch(punch({ id: 'now-1', at: new Date(asked).toISOString() }), workers[3].token);
  assert.ok(Date.parse(receivedAt) >= asked - 1_000 && Date.parse(receivedAt) <= Date.now() + 1_000, receivedAt);
});

test('a daily log is stored once, and its photos one by one under their own ids', async () => {
  const first = await gateway.sendLog(logRecord(), worker);
  assert.equal(first.stored, true);
  assert.equal((await gateway.sendLog(logRecord(), worker)).officeId, first.officeId);
  const blob = new Blob([await readFile(new URL('../../public/icon-192.png', import.meta.url))], { type: 'image/png' });
  const photo = await gateway.sendPhoto(first.officeId, { id: 'photo-1', name: 'panel.png', blob }, worker);
  assert.equal(photo.stored, true);
  assert.equal((await gateway.sendPhoto(first.officeId, { id: 'photo-1', name: 'panel.png', blob }, worker)).officeId, photo.officeId);
  const notPicture = new Blob(['words'], { type: 'image/png' });
  await assert.rejects(gateway.sendPhoto(first.officeId, { id: 'photo-2', name: 'a.png', blob: notPicture }, worker), problem('invalid', 422));
});

test('one worker cannot send under another\'s log', async () => {
  const { officeId } = await gateway.sendLog(logRecord({ id: 'log-own' }), worker);
  const blob = new Blob([await readFile(new URL('../../public/icon-192.png', import.meta.url))], { type: 'image/png' });
  await assert.rejects(gateway.sendPhoto(officeId, { id: 'photo-3', name: 'a.png', blob }, backwards), problem('missing', 404));
});

test('a clock request without a good sign-in is refused', async () => {
  await assert.rejects(gateway.sendPunch(punch(), 'not-a-token'), problem('signin', 401));
  await assert.rejects(gateway.sendPunch(punch(), expired), problem('signin', 401));
  await assert.rejects(gateway.sendPunch(punch(), `${worker.slice(0, -8)}AAAAAAAA`), problem('signin', 401));
});

test('chat answers the last question of a whole conversation', async () => {
  const answer = await gateway.chat([
    { role: 'user', content: 'first question' },
    { role: 'assistant', content: 'first answer' },
    { role: 'user', content: 'second question' },
  ]);
  assert.match(answer, /second question/);
});

test('a model failure comes back as a problem with the gateway words', async () => {
  await assert.rejects(gateway.chat([{ role: 'user', content: 'force upstream error' }]), ({ problem: found }) => {
    assert.ok(['down', 'timeout'].includes(found.kind), JSON.stringify(found));
    assert.ok(found.detail && found.code && found.requestId, JSON.stringify(found));
    return true;
  });
});

test('today\'s jobs are read, and another day is truly empty', async () => {
  const today = await gateway.jobs(dayKey(new Date()), worker);
  assert.equal(today.known, true);
  assert.deepEqual(today.items.map((job) => job.id), ['FAKE-1001', 'FAKE-1002']);
  assert.deepEqual(await gateway.jobs('2001-01-01', worker).then(({ known, items }) => [known, items.length]), [true, 0]);
});

test('folders and files are read, and a way out of the folder is refused', async () => {
  const start = await gateway.files('phoenix_home', '', worker);
  assert.ok(start.some((entry) => entry.folder && entry.name === 'shop'));
  assert.deepEqual((await gateway.files('phoenix_home', 'shop', worker)).map((entry) => entry.path), ['shop/torque-values.md']);
  assert.match((await gateway.file('phoenix_home', 'shop/torque-values.md', worker)).content, /^# Torque values/);
  await assert.rejects(gateway.files('phoenix_home', '../..', worker), ({ problem: found }) => found.kind === 'invalid' && found.status >= 400);
});

test('who is where is not known yet', async () => {
  assert.equal((await gateway.crew(worker)).known, false);
});

test('a secured gateway takes the worker\'s punches and logs but not the reads', async () => {
  assert.equal((await secured.sendPunch(punch(), securedWorker)).stored, true);
  assert.equal((await secured.sendLog(logRecord(), securedWorker)).stored, true);
  await assert.rejects(secured.jobs(dayKey(new Date()), securedWorker), problem('signin', 401));
  await assert.rejects(secured.files('memory', '', securedWorker), problem('signin', 401));
  await assert.rejects(secured.crew(securedWorker), problem('signin', 401));
});

test('the office tells a second phone that the worker is clocked in, and since when', async () => {
  const [, , , , , fresh] = workers.map(({ token }) => token);
  assert.equal((await gateway.clockStatus(fresh)).status, 'out');
  const started = punch({ id: 'status-1', at: new Date(Date.now() - 3_600_000).toISOString() });
  assert.equal((await gateway.sendPunch(started, fresh)).stored, true);
  const status = await gateway.clockStatus(fresh);
  assert.deepEqual([status.known, status.status, status.job, status.inId, status.since], [true, 'in', JOB_A.id, 'status-1', started.at]);
});

test('a punch and a job switch without a location are kept and marked, never refused', async () => {
  const [, , , , , , blind] = workers.map(({ token }) => token);
  const started = await gateway.sendPunch(punch({ id: 'blind-1', place: null, noPlace: 'denied' }), blind);
  assert.deepEqual([started.stored, started.flags.includes(OFFICE_FLAGS.noPlace)], [true, true], JSON.stringify(started));
  const moved = await gateway.sendPunch(punch({ id: 'blind-2', inId: 'blind-1', action: 'switch', reason: 'switch', fromJob: JOB_A, job: JOB_B, at: '2026-12-14T18:00:00.000Z', place: null }), blind);
  assert.deepEqual([moved.stored, moved.flags.includes(OFFICE_FLAGS.noPlace)], [true, true], JSON.stringify(moved));
  assert.equal((await gateway.sendPunch(punch({ id: 'blind-1', place: null, noPlace: 'denied' }), blind)).officeId, started.officeId, 'one punch, however often it is sent');
});

test('the office shows that it keeps the mark of a punch added without a sign-in, before any such punch is sent', async () => {
  const [, , , , , , , , , marks] = workers.map(({ token }) => token);
  assert.equal(await gateway.keepsSignInMark(marks), null, 'no punch yet to tell from, so a "not mine" punch stays on the phone');
  const started = punch({ id: 'keeps-0', at: new Date(Date.now() - 3_600_000).toISOString() });
  assert.equal((await gateway.sendPunch(started, marks)).stored, true);
  assert.equal(await gateway.keepsSignInMark(marks), true);
});

test('the mark on a punch added without a sign-in is kept and named back, and one that is "not mine" is held and ends no shift', async () => {
  const [, , , , , , , other] = workers.map(({ token }) => token);
  const started = punch({ id: 'mark-0', at: new Date(Date.now() - 3_600_000).toISOString() });
  assert.equal((await gateway.sendPunch(started, other)).stored, true);
  const out = punch({ id: 'mark-1', action: 'out', reason: 'shift_end', at: new Date(Date.now() - 60_000).toISOString(), inId: 'mark-0', unsigned: 'visit-1', claim: 'not_mine' });
  const receipt = await gateway.sendPunch(out, other);
  assert.deepEqual([receipt.stored, receipt.officeLook, receipt.flags.includes(OFFICE_FLAGS.withoutSignIn), receipt.flags.includes('not_mine')], [true, true, true, true]);
  const status = await gateway.clockStatus(other);
  assert.deepEqual([status.status, status.inId], ['in', 'mark-0'], 'the worker is still clocked in');
  const mine = await gateway.sendPunch(punch({ id: 'mark-2', action: 'out', reason: 'shift_end', at: new Date(Date.now() - 30_000).toISOString(), inId: 'mark-0', unsigned: 'visit-2', claim: 'mine' }), other);
  assert.deepEqual([mine.stored, mine.officeLook, mine.flags.includes(OFFICE_FLAGS.withoutSignIn)], [true, false, true], 'one the worker owns counts');
});

test('the morning after a forgotten clock-out a clock-in starts a new shift, and the office names the one it left open', async () => {
  const forgetful = workers[10].token;
  const old = punch({ id: 'morning-1', at: new Date(Date.now() - 30 * 3_600_000).toISOString() });
  assert.equal((await gateway.sendPunch(old, forgetful)).stored, true);
  const fresh = punch({ id: 'morning-2', job: JOB_B, at: new Date(Date.now() - 3_600_000).toISOString() });
  const receipt = await gateway.sendPunch(fresh, forgetful);
  assert.deepEqual([receipt.stored, receipt.officeLook, receipt.leftOpen], [true, false, { id: 'morning-1', at: old.at, job: JOB_A.id }], JSON.stringify(receipt));
  assert.deepEqual((await gateway.sendPunch(fresh, forgetful)).leftOpen, receipt.leftOpen, 'the same answer when it is sent again');
  const status = await gateway.clockStatus(forgetful);
  assert.deepEqual([status.status, status.inId, status.leftOpen], ['in', 'morning-2', [{ id: 'morning-1', at: old.at, job: JOB_A.id }]]);
  const out = punch({ id: 'morning-3', action: 'out', reason: 'shift_end', inId: 'morning-2', at: new Date(Date.now() - 60_000).toISOString() });
  assert.deepEqual([(await gateway.sendPunch(out, forgetful)).officeLook, (await gateway.clockStatus(forgetful)).leftOpen.length], [false, 1], 'the new shift ends, and the old one stays open');
  await assert.rejects(gateway.sendPunch(punch({ id: 'morning-4', at: new Date(Date.now() - 30_000).toISOString() }), forgetful).then(() => gateway.sendPunch(punch({ id: 'morning-5', at: new Date(Date.now() - 20_000).toISOString() }), forgetful)), problem('conflict', 409));
});

test('an id the office already has with other contents is a conflict, and the office\'s own record of that punch can be read back', async () => {
  const late = workers[11].token;
  const first = punch({ id: 'back-1', at: new Date(Date.now() - 3_600_000).toISOString(), unsigned: 'visit-1', claimSent: 'not_asked' });
  assert.equal((await gateway.sendPunch(first, late)).officeLook, true);
  await assert.rejects(gateway.sendPunch({ ...first, claim: 'mine', claimSent: 'mine' }, late), ({ problem: found }) => {
    assert.deepEqual([found.kind, found.code], ['conflict', 'CONFLICT']);
    return true;
  });
  const held = await gateway.punchAtOffice(first, late);
  assert.deepEqual([held.onHold, held.withoutSignIn, held.flags.includes('not_asked')], [true, 'not_asked', true]);
  assert.equal(await gateway.punchAtOffice(punch({ id: 'never-sent' }), late), null);
});

const correct = async (body, status = 200) => {
  const answer = await fetch(`${process.env.LIVE_GATEWAY}/v1/timeclock/corrections`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reviewer.token}` }, body: JSON.stringify(body),
  });
  assert.equal(answer.status, status, await answer.text());
};
const hoursAgo = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();

test('a punch sent late is named so in the answer and on the office\'s list, until the office settles its time', async () => {
  const { token } = workers[12];
  const first = punch({ id: 'late-1', at: hoursAgo(3) });
  const receipt = await gateway.sendPunch(first, token);
  assert.deepEqual([receipt.stored, receipt.officeLook, receipt.flags.includes(OFFICE_FLAGS.sentLate)], [true, false, true]);
  await gateway.sendPunch(punch({ id: 'late-2', inId: 'late-1', action: 'switch', reason: 'switch', fromJob: JOB_A, job: JOB_B, at: hoursAgo(2) }), token);
  await gateway.sendPunch(punch({ id: 'late-3', inId: 'late-2', action: 'out', reason: 'shift_end', job: JOB_B, at: hoursAgo(0) }), token);
  const list = () => gateway.punchesAtOffice(token).then((all) => all.map(({ id, reason, late, strong }) => [id, reason, late, strong]));
  assert.deepEqual(await list(), [['late-1', 'shift_start', true, false], ['late-2', 'switch', true, false], ['late-3', 'shift_end', false, false]]);
  await correct({ client_id: 'settle-late-1', kind: 'change', why: 'The worker gave the right time', punch_id: receipt.officeId, punched_at: hoursAgo(2.5) });
  assert.deepEqual((await list())[0], ['late-1', 'shift_start', false, false]);
});

test('a note the office sets aside changes no hours, and the office refuses to give one a time inside the shift', async () => {
  const { token } = workers[13];
  const hours = async () => {
    const [from, to] = [dayKey(new Date(hoursAgo(48))), dayKey(new Date(hoursAgo(-24)))];
    const answer = await fetch(`${process.env.LIVE_GATEWAY}/v1/field/export?from=${from}&to=${to}&format=json`, { headers: { Authorization: `Bearer ${reviewer.token}` } });
    return (await answer.json()).rows.filter((row) => row.worker_id.endsWith(workers[13].id)).reduce((sum, row) => sum + row.clock_hours, 0);
  };
  const note = (id, at) => gateway.sendPunch(punch({ id, action: 'out', reason: 'note_missed', look: 'missed', at }), token);
  const at = hoursAgo(8);
  await gateway.sendPunch(punch({ id: 'noted-1', at: hoursAgo(10) }), token);
  const [aside, timed] = [await note('noted-2', at), await note('noted-3', at)];
  await gateway.sendPunch(punch({ id: 'noted-4', inId: 'noted-1', action: 'out', reason: 'shift_end', at: hoursAgo(1) }), token);
  assert.equal(await hours(), 9);
  assert.equal((await gateway.punchesAtOffice(token)).find(({ id }) => id === 'noted-2').late, false, 'nobody is asked to check the time of a note');
  await correct({ client_id: 'aside-1', kind: 'void', why: 'Read', punch_id: aside.officeId });
  assert.equal(await hours(), 9);
  await correct({ client_id: 'timed-1', kind: 'change', why: 'Its own time', punch_id: timed.officeId, punched_at: at }, 422);
  assert.equal(await hours(), 9, 'the time it has is refused as no change');
  const other = new Date(Date.parse(at) - 30 * 60_000).toISOString();
  await correct({ client_id: 'timed-2', kind: 'change', why: 'What not to do', punch_id: timed.officeId, punched_at: other }, 422);
  assert.equal(await hours(), 9, 'and so is one that would end the shift early');
});

test('the phone counts the hours the office counts after it corrected a clock-in and after it set it aside', async () => {
  const { token } = workers[14];
  const made = [punch({ id: 'word-1', state: 'stored', at: '2026-12-14T15:00:00.000Z' }), punch({ id: 'word-2', state: 'stored', inId: 'word-1', action: 'out', reason: 'shift_end', at: '2026-12-14T23:00:00.000Z' })];
  const [first] = [await gateway.sendPunch(made[0], token), await gateway.sendPunch(made[1], token)];
  const day = [new Date('2026-12-14T07:00:00.000Z'), new Date('2026-12-15T07:00:00.000Z')];
  const seen = async () => {
    const listed = await gateway.punchesAtOffice(token);
    const shown = shownHours(made, listed, new Date('2026-12-15T07:00:00.000Z'));
    return [shown.between(...day), shown.differs(...day), officeChanges(made, listed).map(({ id, change }) => [id, change])];
  };
  assert.deepEqual(await seen(), [8, false, []]);
  await correct({ client_id: 'word-fix-1', kind: 'change', why: 'Started later', punch_id: first.officeId, punched_at: '2026-12-14T17:00:00Z' });
  assert.deepEqual(await seen(), [6, true, [['word-1', 'changed']]]);
  const { punches } = await (await fetch(`${process.env.LIVE_GATEWAY}/v1/timeclock/punches`, { headers: { Authorization: `Bearer ${token}` } })).json();
  await correct({ client_id: 'word-fix-2', kind: 'void', why: 'Not a shift', punch_id: first.officeId, seen: punches[0].corrections.at(-1).correction_id });
  assert.deepEqual(await seen(), [0, true, [['word-1', 'aside']]]);
});

test('a correction to a punch three weeks old is seen, because the phone asks about the 35 days before today', async () => {
  const { token } = workers[16];
  const daysAgo = (days, hours) => new Date(dayStart(new Date(), -days).getTime() + hours * 3_600_000).toISOString();
  const made = [punch({ id: 'old-1', state: 'stored', at: daysAgo(22, 9) }), punch({ id: 'old-2', state: 'stored', inId: 'old-1', action: 'out', reason: 'shift_end', at: daysAgo(22, 17) })];
  const [first, second] = [await gateway.sendPunch(made[0], token), await gateway.sendPunch(made[1], token)];
  for (const [index, { officeId }] of [first, second].entries()) await correct({ client_id: `old-ok-${index}`, kind: 'confirm', why: 'The time is right', punch_id: officeId, seen: '' });
  const from = dayKey(dayStart(new Date(), -LISTED_DAYS));
  const stands = async () => {
    const listed = await gateway.punchesAtOffice(token, from);
    const found = progress({ punches: made, late: [], listed, listedFrom: from, logs: [], goals: [], answers: [], now: new Date() });
    return [found.hours, feedback(found).good.includes('cleanClock')];
  };
  assert.deepEqual(await stands(), [8, true]);
  assert.deepEqual(await gateway.punchesAtOffice(token), [], 'without a day the office gives two weeks, and this shift is older');
  const { punches } = await (await fetch(`${process.env.LIVE_GATEWAY}/v1/timeclock/punches?from=${from}`, { headers: { Authorization: `Bearer ${token}` } })).json();
  await correct({ client_id: 'old-aside', kind: 'void', why: 'Not a shift', punch_id: first.officeId, seen: punches[0].corrections.at(-1).correction_id });
  assert.deepEqual(await stands(), [0, false]);
  assert.equal(await gateway.punchesAtOffice(token, dayKey(dayStart(new Date(), -120))).catch((error) => error.problem?.kind ?? String(error)), 'invalid', 'more than 100 days is refused, and the phone then says it could not ask');
});

test('a clock-in on top of a clock-in, from two phones, is not called clean, and the hours are the office\'s', async () => {
  const { token } = workers[17];
  const now = Date.now();
  const ago = (minutes) => new Date(now - minutes * 60_000).toISOString();
  const from = dayKey(dayStart(new Date(), -LISTED_DAYS));
  // The first phone had no signal, so its clock-in arrives after the second phone's.
  await gateway.sendPunch(punch({ id: 'top-b', at: ago(10) }), token);
  await gateway.sendPunch(punch({ id: 'top-a', at: ago(12) }), token);
  await gateway.sendPunch(punch({ id: 'top-out', inId: 'top-b', action: 'out', reason: 'shift_end', at: ago(0) }), token);
  const listed = await gateway.punchesAtOffice(token, from);
  const found = progress({ punches: [], late: [], listed, listedFrom: from, logs: [], goals: [], answers: [], now: new Date() });
  assert.deepEqual([feedback(found).good.includes('cleanClock'), found.doubts.map(({ why }) => why)], [false, ['open']]);
  const { week_hours: weekHours } = await (await fetch(`${process.env.LIVE_GATEWAY}/v1/timeclock/status`, { headers: { Authorization: `Bearer ${token}` } })).json();
  assert.ok(Math.abs(found.hours - 1 / 6) < 0.01 && Math.abs(weekHours - found.hours) < 0.01, `${found.hours} on the phone, ${weekHours} at the office`);
});

test('a worker who is not a reviewer cannot sign a log', async () => {
  await assert.rejects(gateway.signLog('log_any', worker), problem('refused', 403));
});

// What the gateway does not do yet. Each of these is expected to fail the day it does, and the app's screens then fill in by themselves.
test('NOT YET: a reviewer\'s signature changes nothing at the gateway, and the app does not call the log signed', async () => {
  assert.equal(await gateway.signLog('log_any', reviewer.token), false);
});

test('NOT YET: requests, answers, voice notes, the inbox, the brief and the role have no route', async () => {
  const missing = problem('missing', 404);
  await assert.rejects(gateway.myAnswers(worker), missing);
  await assert.rejects(gateway.inbox(worker), missing);
  await assert.rejects(gateway.brief(dayKey(new Date()), worker), missing);
  await assert.rejects(gateway.logsToSign(dayKey(new Date()), worker), missing);
  await assert.rejects(gateway.me(worker), missing);
  await assert.rejects(gateway.sendVoice('log', 'log_any', { id: 'voice-1', seconds: 3, lang: 'en', blob: new Blob(['x'], { type: 'audio/webm' }) }, worker), missing);
});
