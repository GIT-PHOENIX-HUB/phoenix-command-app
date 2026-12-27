// The phone says what the office says: a shift left open from another phone, a punch the office set aside, corrected or
// added, a second phone that has none of the punches itself, and the office's hours on Today, Clock and the daily log, in
// the real app in a browser at phone size with touch, in English and Spanish, against a real local gateway.
// Needs: npm run build:test, tests/browser/serve.js and tests/live/serve_gateway.py running.
// PLAYWRIGHT=<folder of an installed playwright package> APP=http://127.0.0.1:9352
// GATEWAY=http://127.0.0.1:9351 DATA=<a new gateway data folder> SHOTS=<folder> node tests/browser/office-word.js
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { createGatewayClient } from '../../src/api/client.ts';
import { dayStart, weekStart } from '../../src/field/worktime.ts';
import { formatter, translate } from '../../src/i18n/text.ts';
import { JOB_A, punch } from '../helpers.js';
import { testPerson } from './identity.js';
import { patient } from './patient.js';

const { PLAYWRIGHT, APP, GATEWAY, DATA, SHOTS } = process.env;
const SLOW = Number(process.env.SLOW) || 0;
const { chromium } = (await import(pathToFileURL(join(PLAYWRIGHT, 'index.js')).href)).default;
await mkdir(SHOTS, { recursive: true });
const { workers, reviewer } = JSON.parse(await readFile(join(DATA, 'tokens.json'), 'utf8'));
const office = createGatewayClient({ base: GATEWAY });

const YESTERDAY = dayStart(new Date(), -1);
/** The clock lists this week, so on a Monday it does not show yesterday. */
const LISTED = YESTERDAY >= weekStart(new Date());
/** An hour of yesterday, or of `days` before it, on a clock in Denver. */
const at = (hour, days = 0) => new Date(dayStart(YESTERDAY, -days).getTime() + hour * 3_600_000).toISOString();

const correct = async (body) => {
  const answer = await fetch(`${GATEWAY}/v1/timeclock/corrections`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reviewer.token}` }, body: JSON.stringify({ why: 'made up for the test', ...body }),
  });
  assert.equal(answer.status, 200, await answer.text());
};

async function walk(browser, lang, workersFrom) {
  const t = (key, values) => translate(lang, key, values);
  const { hours } = formatter(lang);
  /** A phone that made these punches, and the office has them. */
  const phone = async (worker, name, ...pressed) => {
    const stored = [];
    for (const each of pressed) stored.push({ ...each, state: 'stored', officeId: (await office.sendPunch(each, worker.token)).officeId });
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, timezoneId: 'America/Denver', serviceWorkers: 'allow',
      locale: lang === 'es' ? 'es-MX' : 'en-US', geolocation: { latitude: 39.7, longitude: -104.9, accuracy: 9 }, permissions: ['geolocation'],
    });
    await context.addInitScript((each) => { globalThis.phoenixTestWorker = each; }, worker);
    // SLOW=<milliseconds>: every answer from the office comes up to that much late.
    if (SLOW) await context.route(`${GATEWAY}/**`, async (route) => { await new Promise((done) => { setTimeout(done, Math.random() * SLOW); }); await route.continue(); });
    await context.addInitScript(([key, value]) => { if (location.protocol !== 'about:' && !localStorage.getItem(key)) localStorage.setItem(key, value); }, [`phoenix-punches:${testPerson(worker).id}`, JSON.stringify(stored)]);
    const faults = [];
    context.on('page', (page) => page.on('pageerror', (error) => faults.push(error.message)));
    let page;
    const go = (key) => page.getByRole('button', { name: t(key), exact: true }).first().tap();
    const says = (key, values) => page.getByText(t(key, values), { exact: true }).first().waitFor();
    const shot = async (screen) => {
      const wide = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(wide <= 390, `nothing is wider than the phone: ${wide}`);
      await page.screenshot({ path: join(SHOTS, `word-${lang}-${name}-${screen}.png`), fullPage: true });
    };
    return {
      stored, context, go, says, shot,
      get page() { return page; },
      async open() {
        await page?.close();
        page = await context.newPage();
        await page.goto(APP);
        await go('app.signIn');
        await page.locator('.timecard').waitFor();
      },
      /** "Where I stand": the hours, and whether every punch is called clean. */
      async stands(total, isClean) {
        await go('nav.more');
        await go('me.title');
        await page.getByRole('heading', { name: t('me.title'), exact: true }).waitFor();
        const clean = page.getByText(t('me.goodCleanClock'), { exact: true });
        if (isClean) await clean.waitFor();
        else await page.waitForTimeout(1_000);
        assert.equal(await clean.count(), isClean ? 1 : 0, `${lang} ${name}: "Every punch is clean"`);
        await page.locator('.totals dd', { hasText: hours(total) }).first().waitFor();
        await shot(`stands-${total}`);
      },
      async close() { await context.close(); assert.deepEqual(faults, []); },
    };
  };
  const shift = (id, end = {}) => [
    punch({ id: `${id}-in-${lang}`, at: at(9), place: null }),
    punch({ id: `${id}-out-${lang}`, inId: `${id}-in-${lang}`, action: 'out', reason: 'shift_end', at: at(17), place: null, ...end }),
  ];
  const [one, two, three, four, five, six, seven, eight, nine, ten, eleven] = workers.slice(workersFrom);
  const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

  // Another phone began a shift the day before and nobody ended it. This phone's own day is whole. No punch here is late: the
  // office says so of every one that is sent now for yesterday, so it confirms the times first.
  const settle = async (made) => {
    for (const { id, officeId } of made) await correct({ client_id: `ok-${id}`, kind: 'confirm', punch_id: officeId });
  };
  const elsewhere = await office.sendPunch(punch({ id: `open-${lang}`, at: at(9, 1), place: null }), one.token);
  await settle([{ id: `open-${lang}`, officeId: elsewhere.officeId }]);
  const left = await phone(one, 'left-open', ...shift('left'));
  for (const { id, officeId } of left.stored) await correct({ client_id: `ok-${id}`, kind: 'confirm', punch_id: officeId, seen: '' });
  await left.open();
  await left.go('nav.clock');
  await left.page.locator('.message-warn', { hasText: t('clock.leftOpen', { time: '|' }).split('|')[1].trim() }).waitFor();
  await left.stands(8, false);
  await left.close();

  // The office sets the clock-in aside: 8 hours on the phone, 0 at the office.
  const aside = await phone(two, 'aside', ...shift('aside'));
  await settle(aside.stored);
  await aside.open();
  await aside.stands(8, true);
  // The signal goes while "Where I stand" is open: the list is still in hand, but it is no longer the office's word of now.
  await aside.context.setOffline(true);
  await aside.says('office.unreached');
  await aside.page.getByText(t('me.goodCleanClock'), { exact: true }).waitFor({ state: 'detached' });
  await aside.context.setOffline(false);
  // The same clean day when the office cannot be asked: nobody knows, so nothing is called clean.
  await aside.context.route(`${GATEWAY}/**`, (route) => route.abort());
  await aside.open();
  await aside.stands(8, false);
  await aside.says('office.unreached');
  await aside.context.unroute(`${GATEWAY}/**`);
  const [first] = aside.stored;
  const { corrections } = (await (await fetch(`${GATEWAY}/v1/timeclock/punches`, { headers: { Authorization: `Bearer ${two.token}` } })).json()).punches[0];
  await correct({ client_id: `aside-${lang}`, kind: 'void', punch_id: first.officeId, seen: corrections.at(-1).correction_id });
  await aside.open();
  await aside.stands(0, false);
  await aside.says('office.differs');
  if (LISTED) {
    await aside.go('nav.clock');
    await aside.says('office.aside', { hours: hours(0) });
    await aside.says('office.dayDiffers', { hours: hours(8) });
    await aside.shot('clock');
  }
  await aside.close();

  // The office gives the clock-in another time: 6 hours. With no signal the phone still says 6, and that it could not ask.
  const moved = await phone(three, 'corrected', ...shift('moved'));
  await correct({ client_id: `moved-${lang}`, kind: 'change', punch_id: moved.stored[0].officeId, punched_at: at(11) });
  await moved.open();
  await moved.stands(6, false);
  if (LISTED) {
    await moved.go('nav.clock');
    await moved.says('office.changed', { hours: hours(6) });
    await moved.shot('clock');
    await moved.go('nav.home');
    await moved.says('office.differs');
    await moved.shot('today');
  }
  assert.equal(await moved.page.getByText(t('office.unreached'), { exact: true }).count(), 0, 'the office has just answered');
  await moved.context.route(`${GATEWAY}/**`, (route) => route.abort());
  await moved.open();
  await moved.says('office.unreached');
  await moved.go('nav.clock');
  await moved.says('office.unreached');
  await moved.shot('clock-no-signal');
  await moved.stands(6, false);
  await moved.says('office.unreached');
  await moved.close();

  // Nobody clocked out, and the office added it.
  const [begun] = shift('added');
  const added = await phone(four, 'added', begun);
  const { punches: [row] } = await (await fetch(`${GATEWAY}/v1/timeclock/punches?worker_id=${encodeURIComponent(testPerson(four).id)}`, { headers: { Authorization: `Bearer ${reviewer.token}` } })).json();
  assert.equal(row.punch_id, added.stored[0].officeId);
  await correct({ client_id: `added-${lang}`, kind: 'add', worker_id: testPerson(four).id, action: 'out', punched_at: at(14), ends: row.punch_id });
  await added.open();
  await added.stands(5, false);
  if (LISTED) {
    await added.go('nav.clock');
    await added.says('office.added', { hours: hours(5) });
    await added.shot('clock');
  }
  await added.close();
  // A second phone, with no punches of its own. After a normal day it calls every punch clean, and says whose hours these are
  // without saying that they differ.
  const monday = async (worker, tag) => {
    const made = [];
    // The day before yesterday, so that yesterday is free for what goes wrong.
    const [began, ended] = shift(tag);
    for (const each of [{ ...began, at: at(9, 1) }, { ...ended, at: at(17, 1) }]) made.push({ id: each.id, officeId: (await office.sendPunch(each, worker.token)).officeId });
    await settle(made);
  };
  await monday(five, 'normal');
  const normal = await phone(five, 'second-normal');
  await normal.open();
  await normal.stands(8, true);
  await normal.says('office.counted');
  assert.equal(await normal.page.getByText(t('office.differs'), { exact: true }).count(), 0, 'a normal day on another phone is no difference');
  await normal.close();

  // The same second phone when the office has a doubt: no all-clear, and the reason beside the day.
  const doubts = {
    // Clocked in yesterday at one in the morning and never out.
    open: [punch({ id: `never-in-${lang}`, at: at(1), place: null })],
    // A shift of fifteen hours, which the office counts for nothing until it has looked.
    held: [punch({ id: `long-in-${lang}`, at: at(1), place: null }), punch({ id: `long-out-${lang}`, inId: `long-in-${lang}`, action: 'out', reason: 'shift_end', at: at(16), place: null })],
    // Just now, with the phone's own word that a punch is missing.
    missed: [punch({ id: `miss-in-${lang}`, at: ago(10), place: null }), punch({ id: `miss-out-${lang}`, inId: `miss-in-${lang}`, action: 'out', reason: 'shift_end', at: ago(0), place: null, look: 'missed' })],
    // Just now, on a phone whose clock is ten minutes fast.
    clock: [punch({ id: `fast-in-${lang}`, at: ago(10), place: null }), punch({ id: `fast-out-${lang}`, inId: `fast-in-${lang}`, action: 'out', reason: 'shift_end', at: ago(-10), place: null })],
  };
  const second = [six, seven, eight, nine];
  for (const [index, why] of Object.keys(doubts).entries()) {
    const worker = second[index];
    await monday(worker, `before-${why}`);
    for (const each of doubts[why]) await office.sendPunch(each, worker.token);
    const other = await phone(worker, `second-${why}`);
    await other.open();
    await other.stands(why === 'missed' || why === 'clock' ? 8 + 10 / 60 + (why === 'clock' ? 10 / 60 : 0) : 8, false);
    await other.page.locator('.message-warn', { hasText: t(`office.doubt.${why}`) }).waitFor();
    if (LISTED || why === 'missed' || why === 'clock') {
      await other.go('nav.clock');
      await other.page.locator('.week .office-line', { hasText: t(`office.doubt.${why}`) }).waitFor();
      await other.shot('clock');
    }
    await other.close();
  }

  // Two phones, one after the other: the clock-in of the first had no signal and arrives after the second phone's. The office
  // counts from the second one and lists the first to settle.
  await monday(eleven, 'before-twice');
  for (const each of [
    punch({ id: `twice-b-${lang}`, at: ago(10), place: null }),
    punch({ id: `twice-a-${lang}`, at: ago(12), place: null }),
    punch({ id: `twice-out-${lang}`, inId: `twice-b-${lang}`, action: 'out', reason: 'shift_end', at: ago(0), place: null }),
  ]) await office.sendPunch(each, eleven.token);
  const twice = await phone(eleven, 'second-twice');
  await twice.open();
  await twice.stands(8 + 10 / 60, false);
  await twice.page.locator('.message-warn', { hasText: t('office.doubt.open') }).waitFor();
  await twice.go('nav.clock');
  await twice.page.locator('.week .office-line', { hasText: t('office.doubt.open') }).waitFor();
  await twice.shot('clock');
  await twice.close();

  // Today's shift of two hours, of which the office counts one and a half. Today, the week on Clock and the daily log say so.
  const today = [
    punch({ id: `today-in-${lang}`, at: ago(180), place: null }),
    punch({ id: `today-out-${lang}`, inId: `today-in-${lang}`, action: 'out', reason: 'shift_end', at: ago(60), place: null }),
  ];
  const short = await phone(ten, 'today', ...today);
  await correct({ client_id: `today-${lang}`, kind: 'change', punch_id: short.stored[0].officeId, punched_at: ago(150) });
  await short.open();
  await short.page.locator('.timecard-number', { hasText: /^1:30$/ }).waitFor();
  await short.page.locator('.timecard-week strong', { hasText: hours(1.5) }).waitFor();
  await short.says('office.differs');
  await short.shot('today');
  await short.go('nav.clock');
  await short.page.locator('.week-total strong', { hasText: hours(1.5) }).waitFor();
  await short.page.locator('.week li.today strong', { hasText: hours(1.5) }).waitFor();
  await short.go('nav.log');
  await short.page.getByLabel(t('job.type')).first().fill(JOB_A.id);
  await short.says('log.hoursAtOffice', { hours: hours(1.5) });
  await short.shot('log');
  await short.close();
  console.log(`ok: the phone says what the office says, ${lang}`);
}

const browser = patient(await chromium.launch());
try {
  await Promise.all([walk(browser, 'en', 4), walk(browser, 'es', 16)]);
} finally {
  await browser.close();
}
