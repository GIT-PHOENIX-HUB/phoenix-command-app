// A punch the office says was sent late, and the button "A break or a punch is missing", in the real app in a browser at
// phone size with touch, in English and Spanish, against a real local gateway.
// Needs: npm run build:test, tests/browser/serve.js and tests/live/serve_gateway.py running.
// PLAYWRIGHT=<folder of an installed playwright package> APP=http://127.0.0.1:9352
// GATEWAY=http://127.0.0.1:9351 DATA=<a new gateway data folder> SHOTS=<folder> node tests/browser/late-punch.js
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { createGatewayClient } from '../../src/api/client.ts';
import { dayStart } from '../../src/field/worktime.ts';
import { translate } from '../../src/i18n/text.ts';
import { JOB_A, punch } from '../helpers.js';
import { tapTwice } from './review.js';
import { patient } from './patient.js';

const { PLAYWRIGHT, APP, GATEWAY, DATA, SHOTS } = process.env;
const { chromium } = (await import(pathToFileURL(join(PLAYWRIGHT, 'index.js')).href)).default;
await mkdir(SHOTS, { recursive: true });
const { workers } = JSON.parse(await readFile(join(DATA, 'tokens.json'), 'utf8'));
const office = createGatewayClient({ base: GATEWAY });
/** More than the quarter of an hour after which the office says "sent late". */
const LATE_MS = 40 * 60_000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();

/** The phone's clock is slow from before the app was ever opened, until it is set right. The app reads it anew each time it is opened. */
const slowClock = (slow) => {
  if (location.protocol === 'about:') return;
  const off = localStorage.getItem('test-clock-right') ? 0 : slow;
  const Real = Date;
  globalThis.Date = class extends Real {
    constructor(...given) { if (given.length === 0) super(Real.now() - off); else super(...given); }

    static now() { return Real.now() - off; }
  };
};

async function walk(browser, lang, workersFrom) {
  const t = (key, values) => translate(lang, key, values);
  const phone = async (worker, slow = 0) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, timezoneId: 'America/Denver',
      locale: lang === 'es' ? 'es-MX' : 'en-US', geolocation: { latitude: 39.7, longitude: -104.9, accuracy: 9 }, permissions: ['geolocation'],
    });
    await context.addInitScript((each) => { globalThis.phoenixTestWorker = each; }, worker);
    await context.addInitScript(slowClock, slow);
    const faults = [];
    context.on('page', (page) => page.on('pageerror', (error) => faults.push(error.message)));
    const app = { context, page: null };
    const go = (name) => app.page.getByRole('button', { name: t(name), exact: true }).first().tap();
    /** Closes the app when it is open, and opens it. */
    const open = async () => {
      await app.page?.close();
      app.page = await context.newPage();
      await app.page.goto(APP);
      await go('app.signIn');
      await go('nav.clock');
    };
    const close = async () => { await context.close(); assert.deepEqual(faults, []); };
    return Object.assign(app, { open, go, close });
  };
  const shot = (page, name) => page.screenshot({ path: join(SHOTS, `late-${lang}-${name}.png`), fullPage: true });
  const onDay = (page) => page.locator('.week li.late').getByText(t('late.badge'), { exact: true });
  const onPunch = (page) => page.locator('.rows .late-line');
  const seen = async (page) => {
    await onDay(page).waitFor();
    await page.locator('.late-note').getByText(t('late.help'), { exact: true }).waitFor();
    assert.equal(await onDay(page).count(), 1);
    assert.equal(await onPunch(page).count(), 1);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(wide <= 390, `nothing is wider than the phone: ${wide}`);
  };
  /** The heights of the buttons on the clock's card, the one for a missing punch apart from the others. */
  const heights = async (page, card) => {
    const others = [];
    let missed = null;
    for (const button of await page.locator(`${card} button`).all()) {
      const { height, y } = await button.boundingBox();
      if (await button.evaluate((node) => Boolean(node.closest('.missed')))) missed = { height, y, border: await button.evaluate((node) => getComputedStyle(node).borderTopColor) };
      else others.push({ height, y, primary: await button.evaluate((node) => node.classList.contains('btn-primary')) });
    }
    return { others, missed };
  };
  const full = async (page, card) => {
    const { others, missed } = await heights(page, card);
    assert.ok(missed.height >= Math.max(...others.map(({ height }) => height)), `${card}: ${missed.height} beside ${others.map(({ height }) => height)}`);
  };
  const plain = async (page, card) => {
    const { others, missed } = await heights(page, card);
    assert.ok(missed.height >= 54 && missed.border !== 'rgba(0, 0, 0, 0)', 'a button with an edge, not a line of text');
    assert.ok(others.filter(({ primary }) => primary).every(({ y }) => y < missed.y), 'below the main button');
  };

  /** Opens "Where I stand", which calls every punch clean only once the office has answered. True when it says what is expected. */
  const callsClean = async ({ page, go }, expected) => {
    await go('nav.more');
    await go('me.title');
    await page.getByRole('heading', { name: t('me.title'), exact: true }).waitFor();
    await page.locator('.message-good .said').first().waitFor();
    const words = page.getByText(t('me.goodCleanClock'), { exact: true });
    if (expected) await words.waitFor();
    else await page.waitForTimeout(1_000);
    return (await words.count() > 0) === expected;
  };
  const clockIn = async ({ page, go }) => {
    await page.getByLabel(t('job.type')).fill(JOB_A.id);
    await go('clock.start');
    await page.locator('.face-in').waitFor();
  };
  /** The two lines on the first punch of a list: why it is doubted, and that it was late. */
  const doubted = async (page, list, look = 'look.clock') => {
    await onPunch(page).first().waitFor();
    const said = await page.locator(`${list} > li`, { has: page.locator('.late-line') }).first().locator('.look-line, .late-line').allInnerTexts();
    assert.deepEqual(said.map((line) => line.trim()), [t(look), t('late.badge')]);
    assert.equal(await page.locator('.late-note').count(), 0, 'no calm words about it');
  };
  const notCalmToday = async ({ page, go }) => {
    await go('nav.home');
    await page.locator('.timecard').waitFor();
    assert.equal(await page.locator('.late-note').count(), 0, 'no calm words on Today');
  };
  /** No second press within three seconds of the last. */
  const pause = (page) => page.waitForTimeout(3_200);

  // The phone's clock is slow and there is no signal. The app is closed, the clock is set right, and the app is opened.
  const first = await phone(workers[workersFrom], LATE_MS);
  await first.context.route(`${GATEWAY}/**`, (route) => route.abort());
  await first.open();
  await first.page.getByLabel(t('job.type')).fill(JOB_A.id);
  await first.go('clock.start');
  await first.page.locator('.face-in').waitFor();
  assert.equal(await first.page.locator('.late-line, .late-note').count(), 0, 'nothing before the office has said so');
  await plain(first.page, '.clock-card');
  await first.page.evaluate(() => localStorage.setItem('test-clock-right', 'yes'));
  await first.context.unroute(`${GATEWAY}/**`);
  await first.open();
  await first.page.locator('.rows .badge-stored').waitFor();
  await seen(first.page);
  assert.equal(await first.page.locator('.badge-look, .look-line').count(), 0, 'it is no "needs a look"');
  await shot(first.page, 'this-phone-clock');
  await first.go('nav.home');
  await first.page.locator('.timecard .late-note').waitFor();
  await plain(first.page, '.timecard');
  await shot(first.page, 'this-phone-today');
  assert.ok(await callsClean(first, false), 'a late punch is not clean');
  await shot(first.page, 'where-i-stand');

  // Closed and opened with no signal: the phone still knows.
  await first.context.route(`${GATEWAY}/**`, (route) => route.abort());
  await first.open();
  await seen(first.page);
  await first.close();

  // Another phone of the same worker, which has no punch at all.
  const second = await phone(workers[workersFrom]);
  await second.open();
  await second.page.locator('.face-in').waitFor();
  await seen(second.page);
  await second.page.getByText(t('late.elsewhere'), { exact: true }).waitFor();
  await full(second.page, '.clock-card');
  await shot(second.page, 'other-phone-clock');
  await second.go('nav.home');
  await full(second.page, '.timecard');
  await shot(second.page, 'other-phone-today');
  await second.close();

  // The office has the worker on a break from another phone, where the main button on Today is the largest there is.
  const rested = workers[workersFrom + 1];
  await office.sendPunch(punch({ id: `rest-1-${lang}`, at: ago(10 * 60_000), place: null }), rested.token);
  await office.sendPunch(punch({ id: `rest-2-${lang}`, inId: `rest-1-${lang}`, action: 'out', reason: 'break_start', at: ago(5 * 60_000), place: null }), rested.token);
  const third = await phone(rested);
  await third.open();
  await third.page.locator('.face-break').waitFor();
  assert.equal(await third.page.locator('.late-line, .late-note').count(), 0, 'a punch that came in time says nothing');
  await full(third.page, '.clock-card');
  await third.go('nav.home');
  await third.page.locator('.timecard-break').waitFor();
  await full(third.page, '.timecard');
  await shot(third.page, 'other-phone-break-today');
  await third.close();

  // A clock that is still slow when the office answers: the phone's own, stronger mark stays first.
  const fourth = await phone(workers[workersFrom + 2], LATE_MS);
  await fourth.open();
  await fourth.page.getByLabel(t('job.type')).fill(JOB_A.id);
  await fourth.go('clock.start');
  await onPunch(fourth.page).first().waitFor();
  const lines = await fourth.page.locator('.rows > li', { has: fourth.page.locator('.late-line') }).first().locator('.look-line, .late-line').allInnerTexts();
  assert.deepEqual(lines.map((line) => line.trim()), [t('look.clock'), t('late.badge')]);
  assert.ok(await fourth.page.locator('.week .badge-look').count() > 0);
  assert.equal(await fourth.page.locator('.late-note').count(), 0, 'no calm words about it');
  await shot(fourth.page, 'stronger-mark');
  await fourth.close();

  // The same punch on another phone: the same doubt, with the reason, and no calm words.
  const fifth = await phone(workers[workersFrom + 2]);
  await fifth.open();
  await onPunch(fifth.page).first().waitFor();
  const said = await fifth.page.locator('.late-elsewhere > li').first().locator('.look-line, .late-line').allInnerTexts();
  assert.deepEqual(said.map((line) => line.trim()), [t('look.clock'), t('late.badge')]);
  assert.equal(await fifth.page.locator('.late-note').count(), 0);
  await shot(fifth.page, 'stronger-mark-other-phone');
  await fifth.go('nav.home');
  await fifth.page.locator('.timecard').waitFor();
  assert.equal(await fifth.page.locator('.late-note').count(), 0);
  await fifth.close();

  // "Where I stand" with a punch on its way: all is well only while the office has every one.
  const sixth = await phone(workers[workersFrom + 3]);
  await sixth.open();
  await clockIn(sixth);
  await sixth.page.locator('.rows .badge-stored').waitFor();
  assert.ok(await callsClean(sixth, true), 'the words are there when they are true');
  await shot(sixth.page, 'where-i-stand-clean');

  await sixth.context.route(`${GATEWAY}/**`, (route) => route.abort());
  await sixth.go('nav.clock');
  await pause(sixth.page);
  await sixth.go('clock.takeBreak');
  await sixth.page.locator('.face-break').waitFor();
  assert.ok(await callsClean(sixth, false), 'not sent');
  await shot(sixth.page, 'where-i-stand-not-sent');

  // Four punches, of which the office takes some and fails on the rest.
  for (const press of ['clock.resume', 'clock.takeBreak', 'clock.resume']) {
    await sixth.go('nav.clock');
    await pause(sixth.page);
    await sixth.go(press);
  }
  await sixth.page.locator('.face-in').waitFor();
  let taken = 0;
  // Closed first, so this page sends none of them itself.
  await sixth.page.close();
  await sixth.context.unroute(`${GATEWAY}/**`);
  await sixth.context.route(`${GATEWAY}/v1/timeclock`, (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    taken += 1;
    return taken === 1 ? route.continue() : route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': APP }, body: '{}' });
  });
  await sixth.open();
  await sixth.page.waitForFunction(() => document.querySelectorAll('.rows .badge-stored').length === 2);
  assert.ok(await callsClean(sixth, false), 'only partly taken');
  await shot(sixth.page, 'where-i-stand-partly-taken');
  await sixth.context.unroute(`${GATEWAY}/v1/timeclock`);
  await sixth.open();
  await sixth.page.waitForFunction(() => document.querySelectorAll('.rows .badge-stored').length === 5);
  assert.ok(await callsClean(sixth, true), 'true again');

  // The office stores the punch, and its answer is lost.
  let lost = 0;
  await sixth.context.route(`${GATEWAY}/v1/timeclock`, async (route) => {
    if (route.request().method() === 'POST') { await route.fetch(); lost += 1; }
    await route.abort();
  });
  await sixth.go('nav.clock');
  await pause(sixth.page);
  await sixth.go('clock.takeBreak');
  await sixth.page.locator('.face-break').waitFor();
  while (lost === 0) await sixth.page.waitForTimeout(100);
  assert.ok(await callsClean(sixth, false), 'the answer was lost');
  await shot(sixth.page, 'where-i-stand-answer-lost');
  await sixth.close();

  // A shift of last night, pressed at 23:40 with no signal and sent today: Today shows it, here and on another phone.
  const night = await phone(workers[workersFrom + 4], Date.now() - (dayStart(new Date()).getTime() - 20 * 60_000));
  await night.context.route(`${GATEWAY}/**`, (route) => route.abort());
  await night.open();
  await clockIn(night);
  await pause(night.page);
  await tapTwice(night.page, t('clock.stop'), t('home.tapAgainOut'));
  await night.page.locator('.face-out').waitFor();
  await night.page.evaluate(() => localStorage.setItem('test-clock-right', 'yes'));
  await night.context.unroute(`${GATEWAY}/**`);
  await night.open();
  await night.go('nav.home');
  const lastNight = async (page) => {
    await page.locator('.timecard .late-note').getByText(t('late.help'), { exact: true }).waitFor();
    assert.match(await page.locator('.timecard .late-note').innerText(), /11:4\d|23:4\d/);
  };
  await lastNight(night.page);
  await shot(night.page, 'last-night-today');
  const nightOther = await phone(workers[workersFrom + 4]);
  await nightOther.open();
  await nightOther.go('nav.home');
  await lastNight(nightOther.page);
  await nightOther.close();

  await night.close();

  // Only the office's list says that the clock was wrong. The phone shows why, and still does when it is opened with no signal.
  const told = await phone(workers[workersFrom + 6], LATE_MS);
  await told.context.route(`${GATEWAY}/**`, (route) => route.abort());
  await told.open();
  await clockIn(told);
  await told.page.evaluate(() => localStorage.setItem('test-clock-right', 'yes'));
  await told.context.unroute(`${GATEWAY}/**`);
  await told.open();
  await seen(told.page);
  const { id, at, job } = await told.page.evaluate(() => (
    JSON.parse(localStorage.getItem(Object.keys(localStorage).find((key) => key.startsWith('phoenix-punches:'))))[0]
  ));
  await office.sendPunch(punch({ id: `${id}-clock`, action: 'out', reason: 'note_clock', look: 'clock', at, job, place: null }), workers[workersFrom + 6].token);
  await told.open();
  await told.page.locator('.rows .look-line').first().waitFor();
  await doubted(told.page, '.rows');
  await told.context.route(`${GATEWAY}/**`, (route) => route.abort());
  await told.open();
  await doubted(told.page, '.rows');
  await shot(told.page, 'told-by-office-no-signal');
  await notCalmToday(told);
  await told.close();

  // A clock that is ahead: the same red words on both phones.
  const ahead = await phone(workers[workersFrom + 5], -LATE_MS);
  await ahead.open();
  await clockIn(ahead);
  await doubted(ahead.page, '.rows');
  await ahead.close();
  const aheadOther = await phone(workers[workersFrom + 5]);
  await aheadOther.open();
  await doubted(aheadOther.page, '.late-elsewhere');
  await shot(aheadOther.page, 'clock-ahead-other-phone');
  await notCalmToday(aheadOther);
  await aheadOther.close();
  console.log(`ok: a punch that was sent late, and the button for a missing one, ${lang}`);
}

const browser = patient(await chromium.launch());
try {
  await Promise.all([walk(browser, 'en', 24), walk(browser, 'es', 31)]);
} finally {
  await browser.close();
}
