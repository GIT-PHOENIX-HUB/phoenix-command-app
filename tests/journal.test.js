import assert from 'node:assert/strict';
import test from 'node:test';

import { JOURNAL_KEY, MIN_PASSCODE, addEntry, dropEntry, newBox, openBox, passcodeOk, readBox, readEntries, saveBox } from '../src/me/journal.ts';
import { memoryStorage } from './helpers.js';

const ME = 'tenant/worker-1';
// Few rounds, so the tests are quick. The app uses the full number.
const ROUNDS = 1000;
const entry = (id, text, at = '2026-12-15T23:00:00.000Z') => ({ id, at, text });

test('what is written can be read back with the passcode, newest first', async () => {
  const { box, key } = await newBox('correct horse', ROUNDS);
  let kept = await addEntry(box, key, entry('e1', 'A hard day, but the panel is in.', '2026-12-14T23:00:00.000Z'));
  kept = await addEntry(kept, key, entry('e2', ' Better today. '));
  assert.equal(await addEntry(kept, key, entry('e3', '   ')), kept, 'nothing written is nothing kept');
  assert.deepEqual(await readEntries(kept, key), [
    { id: 'e2', at: '2026-12-15T23:00:00.000Z', text: 'Better today.' },
    { id: 'e1', at: '2026-12-14T23:00:00.000Z', text: 'A hard day, but the panel is in.' },
  ]);
  assert.deepEqual((await readEntries(dropEntry(kept, 'e1'), key)).map((one) => one.id), ['e2']);
});

test('nothing that is kept on the device can be read without the passcode', async () => {
  const { box, key } = await newBox('correct horse', ROUNDS);
  const kept = await addEntry(box, key, entry('e1', 'Nobody else reads this sentence.'));
  const storage = memoryStorage();
  assert.equal(saveBox(storage, ME, kept), true);
  const raw = storage.getItem(JOURNAL_KEY + ME);
  for (const secret of ['Nobody', 'sentence', 'correct horse', '2026-12-15']) assert.equal(raw.includes(secret), false, secret);

  const read = readBox(storage, ME);
  assert.equal(await openBox(read, 'wrong horse'), null);
  assert.equal(await openBox(read, ''), null);
  const again = await openBox(read, 'correct horse');
  assert.deepEqual((await readEntries(read, again)).map((one) => one.text), ['Nobody else reads this sentence.']);
});

test('the same words are locked differently every time', async () => {
  const { box, key } = await newBox('correct horse', ROUNDS);
  const kept = await addEntry(await addEntry(box, key, entry('e1', 'Same words')), key, entry('e2', 'Same words'));
  assert.notEqual(kept.entries[0].data, kept.entries[1].data);
  assert.notEqual((await newBox('correct horse', ROUNDS)).box.salt, box.salt);
});

test('an entry locked with another passcode, or damaged, is left out and the rest still open', async () => {
  const mine = await newBox('correct horse', ROUNDS);
  const other = await newBox('another passcode', ROUNDS);
  const stray = (await addEntry(other.box, other.key, entry('x', 'Not mine'))).entries[0];
  const kept = await addEntry(mine.box, mine.key, entry('e1', 'Mine'));
  const mixed = { ...kept, entries: [...kept.entries, stray, { id: 'bad', iv: 'AAAA', data: 'AAAA' }] };
  assert.deepEqual((await readEntries(mixed, mine.key)).map((one) => one.text), ['Mine']);
});

test('a short passcode is refused, and each worker has a journal of their own', async () => {
  assert.equal(passcodeOk('x'.repeat(MIN_PASSCODE - 1)), false);
  assert.equal(passcodeOk('x'.repeat(MIN_PASSCODE)), true);
  await assert.rejects(newBox('short', ROUNDS), /too short/);

  const storage = memoryStorage();
  saveBox(storage, ME, (await newBox('correct horse', ROUNDS)).box);
  assert.equal(readBox(storage, 'tenant/worker-2'), null);
  storage.setItem(JOURNAL_KEY + ME, '{"v":2}');
  assert.equal(readBox(storage, ME), null);
  storage.setItem(JOURNAL_KEY + ME, 'not json');
  assert.equal(readBox(storage, ME), null);
  assert.equal(saveBox({ ...storage, setItem: () => { throw new Error('full'); } }, ME, (await newBox('correct horse', ROUNDS)).box), false);
});

test('the app locks a new journal with the full number of rounds', async () => {
  const { box } = await newBox('correct horse');
  assert.ok(box.rounds >= 300_000);
});
