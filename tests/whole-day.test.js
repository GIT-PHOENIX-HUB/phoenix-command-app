// A whole day on the crew phone: last week on the clock, the one line about what waits, and words and colours a worker
// can read. The same day in a browser is tests/browser/whole-day.js.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { draftKey, saveDraft } from '../src/field/draft.ts';
import { emptyLog } from '../src/field/log.ts';
import { hiddenLog, openPlace, parkedOwner } from '../src/field/parked.ts';
import { wayToOffice, whereItIs } from '../src/field/waiting.ts';
import { weekDays, weekPunches } from '../src/field/timeclock.ts';
import { dayStart, weekStart } from '../src/field/worktime.ts';
import { wayText } from '../src/i18n/record.ts';
import { formatter, translate } from '../src/i18n/text.ts';
import { en, es } from '../src/i18n/translations.ts';
import { logForm, logRecord, memoryStorage, punch } from './helpers.js';

const NOW = new Date('2026-12-16T18:00:00.000Z'); // A Wednesday.
const MONDAY = weekStart(NOW);
const at = (day, hour) => new Date(dayStart(MONDAY, day).getTime() + hour * 3_600_000).toISOString();
const shift = (id, day, from, to) => [
  punch({ id: `${id}-in`, at: at(day, from), state: 'stored' }),
  punch({ id: `${id}-out`, at: at(day, to), action: 'out', reason: 'shift_end', inId: `${id}-in`, state: 'stored' }),
];

test('last week has its own seven days and its own hours, and this week stays as it was', () => {
  const punches = [...shift('older', -8, 7, 15), ...shift('fri', -3, 7, 15.5), ...shift('mon', 0, 7, 12)];
  const last = weekDays(punches, NOW, 1);
  assert.deepEqual(last.map((day) => day.hours), [0, 0, 0, 0, 8.5, 0, 0]);
  assert.equal(last[0].date.getTime(), dayStart(MONDAY, -7).getTime());
  assert.ok(last.every((day) => !day.today && !day.ahead));
  assert.deepEqual(weekDays(punches, NOW).map((day) => day.hours), [5, 0, 0, 0, 0, 0, 0]);
});

test('last week is right over a clock change, when a week is not seven times 24 hours', () => {
  const after = new Date('2026-11-03T18:00:00.000Z');
  const [monday] = weekDays([], after, 1);
  assert.equal(monday.date.toISOString(), '2026-10-26T06:00:00.000Z');
  assert.equal(weekDays([], after, 1)[6].date.toISOString(), '2026-11-01T06:00:00.000Z');
});

test('every punch of the last two weeks is on one of the two lists, once and in the order it was pressed', () => {
  const punches = [...shift('older', -8, 7, 15), ...shift('fri', -3, 7, 15), ...shift('mon', 0, 7, 12)];
  assert.deepEqual(weekPunches(punches, NOW, 1).map((each) => each.id), ['fri-in', 'fri-out']);
  assert.deepEqual(weekPunches(punches, NOW).map((each) => each.id), ['mon-in', 'mon-out']);
  // A clock that went back: pressed this week with a time of last week. It stays where it was pressed.
  const odd = [...punches, punch({ id: 'odd', at: at(-2, 9) })];
  assert.deepEqual(weekPunches(odd, NOW).map((each) => each.id), ['mon-in', 'mon-out', 'odd']);
  assert.deepEqual(weekPunches(odd, NOW, 1).map((each) => each.id), ['fri-in', 'fri-out']);
  assert.deepEqual(weekPunches([], NOW, 1), []);
  assert.deepEqual(weekPunches(shift('fri', -3, 7, 15), NOW, 1).length, 2, 'nothing pressed this week yet');
});

const base = { punches: [], logs: [], requests: [], online: true, signedIn: true, asks: false };
const none = { punches: 0, logs: 0, requests: 0, photos: 0, voice: 0 };

test('what waits is counted by kind, with the photos of a log that waits', () => {
  const log = logRecord({ form: logForm({ photos: [{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }] }) });
  const found = whereItIs({ punches: [punch({ state: 'needs_place' }), punch({ id: 'p-2' }), punch({ id: 'p-3', state: 'stored' })], logs: [log], requests: [] });
  assert.deepEqual(found.waiting, { ...none, punches: 2, logs: 1, photos: 2 });
  assert.deepEqual(found.notStored, none);
  const sent = logRecord({ state: 'stored', officeId: 'o', form: logForm({ photos: [{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }] }), photoSends: { a: { state: 'stored', officeId: 'x', problem: null } } });
  assert.deepEqual(whereItIs({ punches: [], logs: [sent], requests: [] }).waiting, { ...none, photos: 1 }, 'a photo is still on its way when its log is there');
});

test('the line says the office has it only when the office stored every record', () => {
  assert.equal(wayToOffice({ ...base }).says, 'nothing', 'an empty phone says nothing about the office');
  assert.equal(wayToOffice({ ...base, punches: [punch({ state: 'stored' })] }).says, 'atOffice');
  for (const state of ['received', 'refused', 'held']) {
    const line = wayToOffice({ ...base, punches: [punch({ state: 'stored' }), punch({ id: 'p-2', state })] });
    assert.equal(line.says, 'notStored', state);
    assert.equal(line.counts.punches, 1);
  }
  for (const state of ['waiting', 'needs_place']) {
    assert.equal(wayToOffice({ ...base, punches: [punch({ state: 'stored' }), punch({ id: 'p-2', state })] }).says, 'waiting', state);
  }
  // "Done for the day" on a break never goes. It is no reason to say that something waits.
  assert.equal(wayToOffice({ ...base, punches: [punch({ state: 'stored' }), punch({ id: 'p-2', state: 'local' })] }).says, 'atOffice');
  assert.equal(wayToOffice({ ...base, punches: [punch({ state: 'local' })] }).says, 'nothing');
  // Of a photo too.
  const log = logRecord({ state: 'stored', officeId: 'o', form: logForm() });
  assert.equal(wayToOffice({ ...base, logs: [log] }).says, 'waiting');
  assert.equal(wayToOffice({ ...base, logs: [{ ...log, photoSends: { 'photo-1': { state: 'refused', officeId: '', problem: null } } }] }).says, 'notStored');
  assert.equal(wayToOffice({ ...base, logs: [{ ...log, photoSends: { 'photo-1': { state: 'stored', officeId: 'x', problem: null } } }] }).says, 'atOffice');
});

test('the line names the one thing that has to happen next', () => {
  const punches = [punch()];
  assert.equal(wayToOffice({ ...base, punches, online: false }).says, 'noSignal');
  assert.equal(wayToOffice({ ...base, punches, online: false, signedIn: false }).says, 'noSignalSignIn');
  assert.equal(wayToOffice({ ...base, online: false }).says, 'noSignalNothing');
  assert.equal(wayToOffice({ ...base, punches, signedIn: false }).says, 'signIn');
  assert.equal(wayToOffice({ ...base, punches, asks: true }).says, 'answer');
  // Anybody can open the app without a sign-in, so nothing is told there about what the office has.
  assert.equal(wayToOffice({ ...base, punches: [punch({ state: 'stored' })], signedIn: false }).says, 'nothing');
});

test('the line reads as a sentence in both languages', () => {
  const line = { says: 'noSignal', counts: { ...none, punches: 3, logs: 1, photos: 2 } };
  assert.equal(wayText(line, (key, values) => translate('en', key, values)), 'No signal. Waiting on this phone: 3 punches, 1 log, 2 photos. The app sends all of it when the signal is back.');
  assert.equal(wayText(line, (key, values) => translate('es', key, values)), 'Sin señal. Por mandar desde este teléfono: 3 marcas, 1 reporte, 2 fotos. La app manda todo cuando regrese la señal.');
});

test('without a sign-in the worker is told that a started log is safe, and not what is in it', () => {
  const storage = memoryStorage();
  const form = { ...emptyLog({ name: 'Sample Tech', job: null, now: NOW }), work: 'Sample words' };
  assert.equal(hiddenLog(storage, 'worker', 'visit-2'), false);
  openPlace(storage, 'worker', 'visit-1');
  saveDraft(storage, parkedOwner('worker', 'visit-1'), form, 0);
  assert.equal(hiddenLog(storage, 'worker', 'visit-2'), true, 'started before the phone died');
  assert.equal(hiddenLog(storage, 'worker', 'visit-1'), false, 'the one on the screen is not hidden');
  const own = memoryStorage({ [draftKey('worker')]: JSON.stringify({ version: 1, form }) });
  assert.equal(hiddenLog(own, 'worker', 'visit-2'), true, 'started with a sign-in');
});

test('last week can be named by its dates', () => {
  assert.equal(formatter('en').dayMonth(dayStart(MONDAY, -7)), 'Dec 7');
  assert.equal(formatter('es').dayMonth(dayStart(MONDAY, -7)), '7 dic');
});

test('signing out is never called what clocking out is called', () => {
  for (const key of ['settings.signOut', 'leave.signOut', 'leave.title']) assert.doesNotMatch(es[key], /\bsal(ir|ida)\b/i, key);
  for (const key of ['settings.signOut', 'leave.signOut']) assert.doesNotMatch(en[key], /clock/i, key);
});

/** WCAG contrast of two colours written as #rrggbb. */
function contrast(one, other) {
  const light = (hex) => {
    const [r, g, b] = [1, 3, 5].map((from) => parseInt(hex.slice(from, from + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [dark, bright] = [light(one), light(other)].sort((a, b) => a - b);
  return (bright + 0.05) / (dark + 0.05);
}

test('words have the contrast for reading in the sun, and enough in the dark', async () => {
  const css = await readFile(new URL('../src/index.css', import.meta.url), 'utf8');
  const sets = { sun: css.split(':root {')[1].split('}')[0], dark: css.split(':root[data-display="dark"] {')[1].split('}')[0] };
  const PAIRS = [
    ['ink', 'page'], ['ink', 'card'], ['ink', 'gold-bg'], ['muted', 'page'], ['muted', 'card'], ['muted', 'sunk'], ['gold', 'card'], ['gold', 'gold-bg'],
    ['green', 'green-bg'], ['green', 'card'], ['amber', 'amber-bg'], ['amber', 'card'], ['red', 'red-bg'], ['red', 'card'],
  ];
  for (const [name, text] of Object.entries(sets)) {
    const colour = (key) => new RegExp(`--${key}: (#[0-9a-f]{6})`).exec(text)[1];
    for (const [words, behind] of PAIRS) {
      const found = contrast(colour(words), colour(behind));
      assert.ok(found >= 7, `${name}: ${words} on ${behind} is ${found.toFixed(1)}`);
    }
    assert.ok(contrast('#ffffff', colour('brand')) >= (name === 'sun' ? 7 : 4.5), `${name}: white on the red button is ${contrast('#ffffff', colour('brand')).toFixed(1)}`);
  }
});

test("the app does not fix its own text size", async () => {
  const css = await readFile(new URL('../src/index.css', import.meta.url), 'utf8');
  const outside = css.replace(/@supports \(-webkit-touch-callout: none\) \{[\s\S]*?\n\}/, '');
  assert.doesNotMatch(outside, /text-size-adjust/, 'a fixed text-size-adjust can switch off the large text of an Android phone');
  assert.match(css, /-apple-system-body/, 'the iPhone gives its text size only to this font');
});
