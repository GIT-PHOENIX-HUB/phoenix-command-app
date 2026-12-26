import assert from 'node:assert/strict';
import test from 'node:test';

import { QUIZ_KEY, answerFor, keepAnswer, quizScore, readAnswers } from '../src/learn/quiz.ts';
import { pickVoice, speechLocale, speechParts } from '../src/voice/speech.ts';
import { addressOf, screenFrom, tabOf } from '../src/navigation.ts';
import { memoryStorage } from './helpers.js';

const ME = 'tenant/worker-1';
const lesson = (overrides = {}) => ({ id: 'lesson-1', day: '2026-12-15', answer: 1, choices: ['First', 'Second', 'Third'], ...overrides });
const NOW = new Date('2026-12-15T15:00:00Z');

test('the first answer to a lesson is the one that counts', () => {
  const storage = memoryStorage();
  const first = keepAnswer(storage, ME, lesson(), 0, NOW);
  assert.deepEqual(first, { kept: true, answers: [{ id: 'lesson-1', day: '2026-12-15', picked: 0, right: false, at: NOW.toISOString() }] });
  const second = keepAnswer(storage, ME, lesson(), 1, new Date('2026-12-15T16:00:00Z'));
  assert.deepEqual(second.answers, first.answers, 'a second try changes nothing');
  assert.deepEqual(readAnswers(storage, ME), first.answers);
  assert.equal(answerFor(readAnswers(storage, ME), lesson()).picked, 0);
  assert.equal(answerFor(readAnswers(storage, ME), lesson({ id: 'lesson-2' })), null);
});

test('an answer that is not one of the choices, or to a lesson with no question, is not kept', () => {
  const storage = memoryStorage();
  for (const [one, picked] of [[lesson(), 3], [lesson(), -1], [lesson({ answer: null }), 0]]) {
    assert.deepEqual(keepAnswer(storage, ME, one, picked, NOW).answers, []);
  }
  assert.equal(storage.getItem(QUIZ_KEY + ME), null);
});

test('answers belong to one worker, and a damaged list reads as empty', () => {
  const storage = memoryStorage();
  keepAnswer(storage, ME, lesson(), 1, NOW);
  assert.deepEqual(readAnswers(storage, 'tenant/worker-2'), []);
  storage.setItem(QUIZ_KEY + ME, '{not json');
  assert.deepEqual(readAnswers(storage, ME), []);
  storage.setItem(QUIZ_KEY + ME, JSON.stringify([{ id: 'a', right: true }, { id: 7 }, null, 'x']));
  assert.equal(readAnswers(storage, ME).length, 1);
});

test('a full device is said, and the answer still shows on the screen', () => {
  const storage = { ...memoryStorage(), setItem: () => { throw new Error('full'); } };
  const result = keepAnswer(storage, ME, lesson(), 1, NOW);
  assert.equal(result.kept, false);
  assert.equal(result.answers[0].right, true);
});

test('the score counts answers from a day on', () => {
  const answers = [
    { id: 'a', right: true, at: '2026-12-01T15:00:00Z' },
    { id: 'b', right: false, at: '2026-12-10T15:00:00Z' },
    { id: 'c', right: true, at: '2026-12-15T15:00:00Z' },
  ];
  assert.deepEqual(quizScore(answers, new Date('2026-12-08T00:00:00Z')), { answered: 2, right: 1 });
  assert.deepEqual(quizScore([], NOW), { answered: 0, right: 0 });
});

test('reading aloud picks a voice in the language, and none rather than the wrong one', () => {
  const voices = [
    { name: 'a', lang: 'en-GB', localService: true },
    { name: 'b', lang: 'en-US', localService: false },
    { name: 'c', lang: 'en_US', localService: true },
    { name: 'd', lang: 'es-MX', localService: true },
    { name: 'e', lang: 'es-US', localService: false },
  ];
  assert.equal(pickVoice(voices, 'en').name, 'c', 'same country and on the phone');
  assert.equal(pickVoice(voices, 'es').name, 'e', 'same country before another one');
  assert.equal(pickVoice(voices.filter((voice) => voice.name !== 'e'), 'es').name, 'd');
  assert.equal(pickVoice(voices.slice(0, 3), 'es'), null);
  assert.equal(pickVoice([], 'en'), null);
  assert.deepEqual([speechLocale('en'), speechLocale('es')], ['en-US', 'es-US']);
});

test('long text is read in pieces that end at a sentence or a word', () => {
  assert.deepEqual(speechParts('  One.   Two!  '), ['One. Two!']);
  assert.deepEqual(speechParts(''), []);
  const text = 'First sentence here. Second sentence here. Third one.';
  assert.deepEqual(speechParts(text, 25), ['First sentence here.', 'Second sentence here.', 'Third one.']);
  const long = speechParts(`${'word '.repeat(30)}end.`, 40);
  assert.ok(long.length > 1);
  for (const part of long) assert.ok(part.length <= 40 && !part.startsWith(' ') && !part.endsWith(' '));
  assert.equal(long.join(' '), `${'word '.repeat(30)}end.`);
  assert.deepEqual(speechParts('x'.repeat(90), 40), ['x'.repeat(40), 'x'.repeat(40), 'x'.repeat(10)], 'one endless word is read whole, in pieces');
});

test('the screens without a tab have addresses, and sit under More', () => {
  for (const screen of ['files', 'team', 'chat', 'learn', 'me', 'notes', 'private', 'office', 'inbox', 'sign', 'brief', 'connected']) {
    assert.equal(screenFrom(new URL(addressOf(screen), 'https://app.example.com').search), screen);
    assert.equal(tabOf(screen), 'more');
  }
  assert.equal(screenFrom('?screen=knowledgebuilder'), 'learn', 'the address pull request #1 used');
  for (const tab of ['home', 'clock', 'log', 'ask', 'more']) assert.equal(tabOf(tab), tab);
});

test('a word longer than a piece is read whole, in pieces, and never cut short', () => {
  const long = 'x'.repeat(450);
  const parts = speechParts(`Before ${long} after.`, 200);
  assert.equal(parts.join('').replace(/ /g, ''), `Before${long}after.`);
  assert.ok(parts.every((part) => part.length <= 200));
});
