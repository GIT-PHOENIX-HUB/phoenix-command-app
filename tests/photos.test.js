import assert from 'node:assert/strict';
import test from 'node:test';

import { createGatewayClient } from '../src/api/client.ts';
import { GatewayProblem } from '../src/api/errors.ts';
import { photoCount, photoType, sendPhotos } from '../src/field/photosending.ts';
import { chainLock, listOf, logForm, logRecord } from './helpers.js';

const STORED = { stored: true, officeId: 'photo-at-office', keptAt: null, receivedAt: null, officeLook: false };
const photos = (...ids) => logForm({ photos: ids.map((id) => ({ id, name: `${id}.jpg` })) });

function sending(logs, send, { read = async (id) => new Blob([id], { type: 'image/jpeg' }) } = {}) {
  const lock = chainLock();
  const list = listOf(logs, lock);
  const calls = [];
  let atOnce = 0;
  const run = () => sendPhotos({
    list,
    lock,
    read,
    getToken: async () => 'test-token',
    send: async (logId, photo, token) => {
      atOnce += 1;
      assert.equal(atOnce, 1, 'one photo at a time');
      calls.push([logId, photo.id, token]);
      await new Promise((resolve) => { setTimeout(resolve, 2); });
      atOnce -= 1;
      return send(photo.id, calls.length);
    },
  });
  return { list, calls, run };
}

test('photos go one at a time, each under its own id, only after the office stored their log', async () => {
  const { list, calls, run } = sending([
    logRecord({ id: 'a', state: 'waiting', form: photos('p1') }),
    logRecord({ id: 'b', state: 'received', form: photos('p2') }),
    logRecord({ id: 'c', state: 'stored', officeId: 'log_c', form: photos('p3', 'p4') }),
  ], async () => STORED);
  await Promise.all([run(), run()]);
  assert.deepEqual(calls, [['log_c', 'p3', 'test-token'], ['log_c', 'p4', 'test-token']]);
  assert.deepEqual(list.read().map(photoCount), [
    { atOffice: 0, total: 1, stuck: 0 }, { atOffice: 0, total: 1, stuck: 0 }, { atOffice: 2, total: 2, stuck: 0 },
  ]);
});

test('a photo that did not get through goes again under the same id, and the ones already there do not', async () => {
  let signal = false;
  const { list, calls, run } = sending([logRecord({ state: 'stored', officeId: 'log_1', form: photos('p1', 'p2', 'p3') })], async (id) => {
    if (id === 'p2' && !signal) throw new GatewayProblem({ kind: 'offline' });
    return STORED;
  });
  assert.equal((await run()).stoppedBy.kind, 'offline');
  assert.deepEqual(photoCount(list.read()[0]), { atOffice: 1, total: 3, stuck: 0 });
  signal = true;
  assert.equal((await run()).stoppedBy, null);
  assert.deepEqual(calls.map(([, id]) => id), ['p1', 'p2', 'p2', 'p3']);
  assert.deepEqual(photoCount(list.read()[0]), { atOffice: 3, total: 3, stuck: 0 });
});

test('a photo the office will not take, or that the device lost, does not stop the others or count as there', async () => {
  const { list, calls, run } = sending([logRecord({ state: 'stored', officeId: 'log_1', form: photos('p1', 'p2', 'p3', 'p4') })], async (id) => {
    if (id === 'p1') throw new GatewayProblem({ kind: 'invalid', status: 415, detail: 'A photo must be a JPEG' });
    if (id === 'p3') return { ...STORED, stored: false };
    return STORED;
  }, { read: async (id) => (id === 'p2' ? null : new Blob([id], { type: 'image/jpeg' })) });
  await run();
  await run();
  assert.deepEqual(calls.map(([, id]) => id), ['p1', 'p3', 'p4'], 'a photo is not sent over and over by itself');
  assert.deepEqual(photoCount(list.read()[0]), { atOffice: 1, total: 4, stuck: 3 });
});

test('an office that is busy or full gets the photo later', async () => {
  const answers = [
    new GatewayProblem({ kind: 'busy', status: 429, retryAfter: 30 }),
    new GatewayProblem({ kind: 'down', status: 503, code: 'DEP_BLOCKED' }),
    new GatewayProblem({ kind: 'down', status: 507 }),
    new GatewayProblem({ kind: 'conflict', status: 409, retryAfter: 60 }),
    STORED,
  ];
  const { list, calls, run } = sending([logRecord({ state: 'stored', officeId: 'log_1', form: photos('p1') })], async () => {
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return answer;
  });
  for (let n = 0; n < 4; n += 1) {
    assert.ok((await run()).stoppedBy);
    assert.deepEqual(photoCount(list.read()[0]), { atOffice: 0, total: 1, stuck: 0 });
  }
  await run();
  assert.equal(new Set(calls.map(([, id]) => id)).size, 1);
  assert.deepEqual(photoCount(list.read()[0]), { atOffice: 1, total: 1, stuck: 0 });
});

test('a photo of a kind the office refuses is never sent, and stays here with the reason', async () => {
  const { list, calls, run } = sending([logRecord({ state: 'stored', officeId: 'log_1', form: photos('p1', 'p2') })], async () => STORED, {
    read: async (id) => new Blob([id], { type: id === 'p1' ? 'image/heic' : 'image/jpeg' }),
  });
  await run();
  assert.deepEqual(calls.map(([, id]) => id), ['p2']);
  assert.deepEqual([list.read()[0].photoSends.p1.state, list.read()[0].photoSends.p1.problem.code], ['refused', 'PHOTO_KIND']);
  assert.deepEqual(photoCount(list.read()[0]), { atOffice: 1, total: 2, stuck: 1 });
});

test('a photo is sent as the picture itself, with its kind and its own id', async () => {
  const calls = [];
  const gateway = createGatewayClient({
    base: 'http://127.0.0.1:1',
    isOnline: () => true,
    fetch: async (url, init) => {
      calls.push({ url, ...init });
      return new Response(JSON.stringify({ stored: true, photo_id: 'photo_1', _readiness: 'live' }));
    },
  });
  const blob = new Blob(['picture'], { type: 'image/png' });
  const receipt = await gateway.sendPhoto('log/1', { id: 'p 1', name: 'a.png', blob }, 'test-token');
  assert.deepEqual([receipt.stored, receipt.officeId], [true, 'photo_1']);
  assert.equal(calls[0].url, 'http://127.0.0.1:1/v1/dailylog/log%2F1/photos?client_id=p+1');
  assert.deepEqual([calls[0].method, calls[0].headers['Content-Type'], calls[0].headers.Authorization], ['POST', 'image/png', 'Bearer test-token']);
  assert.equal(calls[0].body, blob);
});

test('a photo with no kind is named by its file, and an unknown one is left for the office to refuse', () => {
  assert.deepEqual(
    [['a.JPG', ''], ['b.heic', ''], ['c.jpeg', 'image/jpeg'], ['d.gif', 'image/gif'], ['e', '']].map(([name, type]) => photoType(name, type)),
    ['image/jpeg', 'image/heic', 'image/jpeg', 'image/gif', 'application/octet-stream'],
  );
});
