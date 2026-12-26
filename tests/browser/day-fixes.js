// What the check of the whole day found, on the screen: a log that nobody started always opens on today and on the
// job of today, "Choose a job first." comes into view, and the green line is not shown over a punch the phone knows is
// missing, over a punch a full phone lost, over records that were never sent, or over last week's own hours. A date or
// job picked by hand stays, and a full phone says how many punches it lost, also while another punch waits.
// In English and Spanish, 360 and 390 pixels wide, with normal text and both kinds of large text.
//
//   node tests/browser/day-fixes.js                                  all of them
//   ONLY=es-360-large PARTS=log,job node tests/browser/day-fixes.js  some of them, so they can run at the same time
//   REPEAT=20 SLOW_MS=400 node tests/browser/day-fixes.js            again and again, with an office that answers slowly
//   DAY_FIXES_BUILD=<folder> node tests/browser/day-fixes.js         against a build that is already there
//
// It builds the app with the made-up worker, starts the stand-in gateway, and leaves its pictures in .run/day-fixes/.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { draftKey } from '../../src/field/draft.ts';
import { dayKey, dayStart, weekStart } from '../../src/field/worktime.ts';
import { formatter, translate } from '../../src/i18n/text.ts';
import { punch } from '../helpers.js';
import { testPerson } from './identity.js';
import { tapTwice } from './review.js';
import { STAND_IN_WORKER, createStandIn } from './stand-in-gateway.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ? join(process.env.PLAYWRIGHT, 'index.js') : 'playwright');

const FIRST_PORT = Number(process.env.DAY_FIXES_PORT) || 9381;
const GATEWAY = `http://127.0.0.1:${FIRST_PORT}`;
const APP = `http://127.0.0.1:${FIRST_PORT + 1}`;
const BUILD = process.env.DAY_FIXES_BUILD ? resolve(process.env.DAY_FIXES_BUILD) : resolve(root, `.run/day-fixes-app-${FIRST_PORT}`);
const SHOTS = resolve(root, process.env.SHOTS || '.run/day-fixes');
const REPEAT = Number(process.env.REPEAT) || 1;
const SLOW_MS = Number(process.env.SLOW_MS) || 0;
const LARGE = { normal: '', large: 'html { -webkit-text-size-adjust: 130% !important; }', iphone: 'html { font-size: 22px !important; }' };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Longer than the guard against clocking in and straight out again. */
const REST_MS = 3_200;
const PERSON = testPerson(STAND_IN_WORKER).id;
const PUNCHES = `phoenix-punches:${PERSON}`;
const DRAFT = draftKey(PERSON);
const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const stored = (id, more, flags = []) => punch({ id, state: 'stored', sentAt: more.at, officeId: `office-${id}`, officeFlags: flags, lookSent: null, ...more });
/** One whole day of last week, as this phone and the office both have it. */
function lastWeek(now = new Date()) {
  const monday = dayStart(weekStart(now), -7);
  const at = (day, hour) => new Date(dayStart(monday, day).getTime() + hour * HOUR).toISOString();
  return [stored('w-1', { at: at(1, 7) }), stored('w-2', { at: at(1, 15), action: 'out', reason: 'shift_end', inId: 'w-1', inIdSent: 'w-1' })];
}

/** One made-up phone. `seed` is what it kept before, `start` the moment its clock shows when that clock is the test's. */
async function phone(browser, standIn, { lang, width, text }, { seed = {}, start = null, init = null } = {}) {
  const height = width === 360 ? 640 : 844;
  const context = await browser.newContext({
    viewport: { width, height }, isMobile: true, hasTouch: true,
    timezoneId: 'America/Denver', locale: lang === 'es' ? 'es-MX' : 'en-US', colorScheme: 'light',
    geolocation: { latitude: 33.45, longitude: -112.07, accuracy: 9 }, permissions: ['geolocation'],
  });
  context.setDefaultTimeout(10_000);
  const faults = [];
  context.on('page', (each) => each.on('pageerror', (error) => faults.push(error.message)));
  if (start !== null) await context.clock.install({ time: start });
  await context.addInitScript((worker) => { globalThis.phoenixTestWorker = worker; }, STAND_IN_WORKER);
  await context.addInitScript((kept) => {
    if (location.protocol === 'about:' || localStorage.getItem('phoenix-test-seeded')) return;
    localStorage.setItem('phoenix-test-seeded', 'yes');
    for (const [key, value] of Object.entries(kept)) localStorage.setItem(key, JSON.stringify(value));
  }, seed);
  if (init) await context.addInitScript(init);
  await context.addInitScript((css) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    document.addEventListener('DOMContentLoaded', () => { document.adoptedStyleSheets = [sheet]; });
  }, LARGE[text]);
  if (SLOW_MS) {
    await context.route(`${GATEWAY}/**`, async (route) => {
      await new Promise((done) => { setTimeout(done, SLOW_MS); });
      await route.continue().catch(() => undefined);
    });
  }

  const t = (key, values) => translate(lang, key, values);
  const made = { context, faults, t, format: formatter(lang), height, page: null };
  const page = () => made.page;
  Object.assign(made, {
    button: (name) => page().getByRole('button', { name, exact: true }),
    open: async () => {
      made.page = await context.newPage();
      await page().goto(APP);
      await page().getByRole('button', { name: t('app.signIn'), exact: true }).tap();
      await page().locator('.timecard').waitFor();
    },
    tab: async (key, title) => {
      await page().getByRole('navigation').getByRole('button', { name: t(key), exact: true }).tap();
      if (title) await page().getByRole('heading', { level: 1, name: t(title), exact: true }).waitFor();
    },
    /** The phone's clock goes on by this much, and the office's with it. */
    later: async (ms) => {
      standIn.state.ahead += ms;
      await page().clock.fastForward(ms);
    },
    /** The line about what waits, in full, and whether it is the green one. */
    line: async (key, what, { green = key === 'atOffice' } = {}) => {
      const words = t(`way.${key}`, { what });
      await page().locator('.sync-way', { hasText: words }).waitFor().catch(async () => {
        assert.equal((await page().locator('.sync-way').allInnerTexts()).join(' | '), words, 'the line about what waits');
      });
      assert.equal(await page().locator('.sync-done').count(), green ? 1 : 0, `the green line with "${words}"`);
    },
    kept: (key) => page().evaluate((name) => localStorage.getItem(name), key),
    shot: (name) => page().screenshot({ path: join(SHOTS, `${name}.png`) }),
  });
  return made;
}

/** Whether a worker can see all of it: inside the screen and under nothing, neither the bars above nor the tabs below. */
const inView = (locator) => locator.evaluate((element) => {
  const box = element.getBoundingClientRect();
  const on = (x, y) => { const top = document.elementFromPoint(x, y); return top !== null && (top === element || element.contains(top) || top.contains(element)); };
  const bars = [...document.querySelectorAll('.bar, .sync, .unsigned')].map((bar) => bar.getBoundingClientRect().bottom);
  const tabs = document.querySelector('.tabs').getBoundingClientRect().top;
  return {
    top: Math.round(box.top), bottom: Math.round(box.bottom),
    seen: box.height > 0 && box.top >= Math.max(0, ...bars.filter((bottom) => bottom < innerHeight / 2)) - 1 && box.bottom <= tabs + 1
      && on(box.left + box.width / 2, box.top + 2) && on(box.left + box.width / 2, box.bottom - 2),
  };
});

const PARTS = {
  // 1. A log nobody has started takes today's date and the job of today, and opening it keeps no draft.
  log: async (browser, standIn, view) => {
    const start = dayStart(new Date()).getTime() + 9 * HOUR;
    standIn.state.ahead = start - Date.now();
    const { context, faults, t, format, open, tab, button, later, kept, shot } = await phone(browser, standIn, view, { start });
    const days = [0, 1, 2, 3, 4].map((more) => dayKey(new Date(start + more * DAY)));
    let page;
    const job = () => page.getByLabel(t('job.type')).inputValue();
    const date = () => page.locator('input[type=date]').inputValue();
    const shows = async (day, onJob, when) => {
      await page.waitForFunction(([wantDay, wantJob]) => document.querySelector('input[type=date]')?.value === wantDay
        && document.querySelector('.job-picker input')?.value === wantJob, [day, onJob]).catch(() => undefined);
      assert.deepEqual([await date(), await job()], [day, onJob], `${view.label}: ${when}`);
    };
    const clockIn = async (id) => {
      await tab('nav.clock', 'clock.title');
      await page.getByLabel(t('job.type')).fill(id);
      await button(t('clock.start')).tap();
      await page.locator('.face-in').waitFor();
    };
    const clockOut = async () => {
      await tab('nav.clock', 'clock.title');
      await tapTwice(page, t('clock.stop'), t('home.tapAgainOut'));
      await page.locator('.face-out').waitFor();
    };
    try {
      await open();
      page = context.pages().at(-1);
      await tab('nav.log', 'log.title');
      await shows(days[0], '', 'before any punch');
      assert.equal(await kept(DRAFT), null, `${view.label}: opening Log keeps no draft`);

      // Clocked in from another window while Log stays open: the log follows without being opened again.
      const other = await context.newPage();
      await other.goto(APP);
      await other.getByRole('button', { name: t('app.signIn'), exact: true }).tap();
      await other.getByRole('navigation').getByRole('button', { name: t('nav.clock'), exact: true }).tap();
      await other.getByLabel(t('job.type')).fill('TEST-1001');
      await other.getByRole('button', { name: t('clock.start'), exact: true }).tap();
      await other.locator('.face-in').waitFor();
      await other.close();
      await shows(days[0], 'TEST-1001', 'after clocking in, with Log left open');
      assert.equal(await kept(DRAFT), null, `${view.label}: and still keeps no draft`);
      await tab('nav.home');
      await tab('nav.log', 'log.title');
      await shows(days[0], 'TEST-1001', 'after clocking in');
      await later(REST_MS);
      await tab('nav.clock', 'clock.title');
      await button(t('clock.switch')).tap();
      await page.getByLabel(t('job.type')).fill('TEST-1002');
      await button(t('clock.switchTo')).tap();
      await page.locator('.face-job', { hasText: 'TEST-1002' }).waitFor();
      await tab('nav.log', 'log.title');
      await shows(days[0], 'TEST-1002', 'after a job switch');
      await later(REST_MS);
      await clockOut();
      await tab('nav.log', 'log.title');
      await shows(days[0], 'TEST-1002', 'after clocking out, the job of today');
      assert.equal(await kept(DRAFT), null, `${view.label}: still no draft, after four openings`);

      // Left open over midnight.
      await later(DAY);
      await shows(days[1], '', 'the screen was left open over midnight');
      // The next day, opened anew.
      await page.goto(APP);
      await page.locator('.timecard').waitFor();
      await tab('nav.log', 'log.title');
      await shows(days[1], '', 'the next day, before clocking in');
      await clockIn('TEST-1001');
      await tab('nav.log', 'log.title');
      await shows(days[1], 'TEST-1001', 'the next day, on another job');
      assert.equal(await kept(DRAFT), null, `${view.label}: no draft on the second day either`);
      // A date put in by hand is said too, before a word is written.
      await page.locator('input[type=date]').fill(days[0]);
      await page.getByText(t('log.notToday', { date: format.day(dayStart(new Date(start)).toISOString()) })).first().waitFor();
      await page.locator('input[type=date]').fill(days[1]);
      // A worker who empties the field to type another job is left alone.
      await page.getByLabel(t('job.type')).fill('');
      await page.waitForTimeout(300);
      assert.equal(await job(), '', `${view.label}: an emptied job stays empty`);
      await page.getByLabel(t('job.type')).fill('TEST-1001');

      // Started: it keeps its words, photo, date and job, and says when its date is not today.
      await page.getByLabel(t('log.work'), { exact: true }).fill('Sample words about the day.');
      await page.locator('input[type=file]').setInputFiles([{ name: 'panel.png', mimeType: 'image/png', buffer: PHOTO }]);
      await page.locator('.photos img').waitFor();
      await page.getByLabel(t('log.hours'), { exact: true }).fill('8');
      await page.getByLabel(t('log.techSign')).check();
      assert.equal(await page.getByText(t('log.notToday', { date: format.day(dayStart(new Date(start + DAY)).toISOString()) })).count(), 0, `${view.label}: nothing is said about a log of today`);
      await later(REST_MS);
      await clockOut();
      await later(DAY);
      await page.goto(APP);
      await page.locator('.timecard').waitFor();
      await clockIn('TEST-1002');
      await tab('nav.log', 'log.title');
      await shows(days[1], 'TEST-1001', 'a started log keeps its date and job');
      assert.equal(await page.getByLabel(t('log.work'), { exact: true }).inputValue(), 'Sample words about the day.', `${view.label}: and its words`);
      await page.locator('.photos img').waitFor();
      const said = page.getByText(t('log.notToday', { date: format.day(dayStart(new Date(start + DAY)).toISOString()) }));
      assert.equal(await said.count(), 2, `${view.label}: the screen says that the date is not today, at the top and at the button`);
      const first = await said.first().evaluate((words) => {
        const { top } = words.getBoundingClientRect();
        return { top, under: document.querySelector('.sync').getBoundingClientRect().bottom, tabs: document.querySelector('.tabs').getBoundingClientRect().top };
      });
      assert.ok(first.top >= first.under && first.top < first.tabs - 48, `${view.label}: said at the top when the log opens, at ${first.top} between ${first.under} and ${first.tabs}`);
      const send = button(t('log.send'));
      await send.scrollIntoViewIfNeeded();
      assert.equal(await send.evaluate((element) => element.previousElementSibling.classList.contains('message')), true, `${view.label}: said right above the button`);
      assert.equal(await said.last().evaluate((words) => words.closest('.message').nextElementSibling.textContent.trim()), t('log.send'));
      await shot(`${view.label}-log-not-today`);
      // The button under the words puts today in, and the words go.
      await button(t('log.useToday')).first().tap();
      await shows(days[2], 'TEST-1001', 'the date after "change the date to today"');
      assert.equal(await said.count(), 0);
      await page.locator('input[type=date]').fill(days[1]);
      assert.equal(await said.count(), 2);
      await send.tap();
      // Hours go first: behind a slow office the log waits for every punch before it.
      await page.locator('.message .badge-stored').waitFor({ timeout: 10_000 + 40 * SLOW_MS });
      const log = standIn.state.writes.filter((write) => write.path === '/v1/dailylog').map((write) => write.sent);
      assert.deepEqual(log.map((each) => [each.log_date, each.job_id]), [[days[1], 'TEST-1001']], `${view.label}: the log went with the day and job the worker gave it`);
      await shows(days[2], '', 'right after sending, an empty log of today');

      // After a log was sent, the next one is about today again.
      await tab('nav.home');
      await tab('nav.log', 'log.title');
      await shows(days[2], 'TEST-1002', 'after an earlier log was sent');
      await later(REST_MS);
      await clockOut();
      await later(DAY);
      await page.goto(APP);
      await page.locator('.timecard').waitFor();
      await tab('nav.log', 'log.title');
      await shows(days[3], '', 'the day after a log was sent');
      // Left open over midnight with nothing else changing.
      await later(DAY);
      await shows(days[4], '', 'left open over a midnight on which nothing else changed');
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-log-stopped-here`).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  },

  // 1b. A date or job the worker picked by hand stays, also with nothing else written. The rest is still renewed.
  picked: async (browser, standIn, view) => {
    const start = dayStart(new Date()).getTime() + 9 * HOUR;
    standIn.state.ahead = start - Date.now();
    const days = [-1, 0, 1, 2].map((more) => dayKey(new Date(start + more * DAY)));
    const [yesterday, today, tomorrow] = days;
    const { context, faults, t, format, open, tab, button, later, shot } = await phone(browser, standIn, view, { start });
    let page;
    const shows = async (day, onJob, when) => {
      await page.waitForFunction(([wantDay, wantJob]) => document.querySelector('input[type=date]')?.value === wantDay
        && document.querySelector('.job-picker input')?.value === wantJob, [day, onJob], { timeout: 4_000 }).catch(() => undefined);
      // Whatever the app changes, it changes in the moment after the screen is there.
      await page.waitForTimeout(200);
      assert.deepEqual([await page.locator('input[type=date]').inputValue(), await page.getByLabel(t('job.type')).inputValue()], [day, onJob], `${view.label}: ${when}`);
    };
    const said = (day) => page.getByText(t('log.notToday', { date: format.day(new Date(`${day}T18:00:00Z`).toISOString()) }));
    const away = async () => { await tab('nav.clock', 'clock.title'); await tab('nav.log', 'log.title'); };
    const reopen = async () => { await page.goto(APP); await page.locator('.timecard').waitFor(); await tab('nav.log', 'log.title'); };
    const switchTo = async (id) => {
      await tab('nav.clock', 'clock.title');
      await later(REST_MS);
      await button(t('clock.switch')).tap();
      await page.getByLabel(t('job.type')).fill(id);
      await button(t('clock.switchTo')).tap();
      await page.locator('.face-job', { hasText: id }).waitFor();
      await tab('nav.log', 'log.title');
    };
    try {
      await open();
      page = context.pages().at(-1);
      await tab('nav.clock', 'clock.title');
      await page.getByLabel(t('job.type')).fill('TEST-1001');
      await button(t('clock.start')).tap();
      await page.locator('.face-in').waitFor();
      await switchTo('TEST-1002');
      await shows(today, 'TEST-1002', 'what the app fills in');

      // Only the date: the job goes on following the clock.
      await page.locator('input[type=date]').fill(yesterday);
      await away();
      await shows(yesterday, 'TEST-1002', 'a picked date after a look at the clock');
      assert.equal(await said(yesterday).count(), 2, `${view.label}: and the screen says it is not today`);
      await switchTo('TEST-1003');
      await shows(yesterday, 'TEST-1003', 'a picked date after a job switch, with the new job');

      // The job too: nothing is the app's any more.
      await page.getByLabel(t('job.type')).fill('TEST-1001');
      await away();
      await shows(yesterday, 'TEST-1001', 'both picked, after a look at the clock');
      await reopen();
      await shows(yesterday, 'TEST-1001', 'both picked, after the app was closed and opened');
      await switchTo('TEST-1002');
      await shows(yesterday, 'TEST-1001', 'both picked, after a job switch');
      await later(DAY);
      await shows(yesterday, 'TEST-1001', 'both picked, with Log left open over midnight');
      await reopen();
      await shows(yesterday, 'TEST-1001', 'both picked, opened the next day');
      assert.equal(await said(yesterday).count(), 2);
      await shot(`${view.label}-log-picked-by-hand`);

      // Written and sent, the office gets the day and the job the worker picked. The next log is the app's again.
      await page.getByLabel(t('log.work'), { exact: true }).fill('Sample words about the day.');
      await page.getByLabel(t('log.hours'), { exact: true }).fill('8');
      await page.getByLabel(t('log.techSign')).check();
      await button(t('log.send')).tap();
      await page.locator('.message .badge-stored').waitFor({ timeout: 10_000 + 40 * SLOW_MS });
      const sent = standIn.state.writes.filter((write) => write.path === '/v1/dailylog').map((write) => write.sent);
      assert.deepEqual(sent.map((each) => [each.log_date, each.job_id]), [[yesterday, 'TEST-1001']], `${view.label}: the office got what the worker picked`);
      await away();
      await shows(tomorrow, 'TEST-1002', 'the log after a sent one starts clean');

      // Only the job: the date goes on following the day.
      await page.getByLabel(t('job.type')).fill('TEST-1001');
      await later(DAY);
      await shows(days[3], 'TEST-1001', 'a picked job over midnight, with the new day');
      assert.equal(await page.getByText(t('log.useToday')).count(), 0, `${view.label}: and nothing is said about today's date`);

      // A log an earlier version of the app kept has no marks. It loses nothing.
      await page.evaluate(([key, form]) => {
        const kept = JSON.parse(localStorage.getItem(key));
        delete kept.form.byHand;
        localStorage.setItem(key, JSON.stringify({ version: kept.version + 1, form: { ...kept.form, ...form } }));
      }, [DRAFT, { date: yesterday, job: { id: 'TEST-1003', title: '' } }]);
      await reopen();
      await shows(yesterday, 'TEST-1003', 'a log kept before there were marks');
      assert.equal(await said(yesterday).count(), 2);
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-picked-stopped-here`).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  },

  // 2. "Clock in" with no job chosen: the field and the words come into view, and a screen reader goes there.
  job: async (browser, standIn, view) => {
    const monday = dayStart(weekStart(new Date()), -7);
    const used = [1, 2, 3, 4, 5].flatMap((number) => {
      const at = (hour) => new Date(dayStart(monday, number - 1).getTime() + hour * HOUR).toISOString();
      const on = { id: `TEST-200${number}`, title: `Test Customer ${number}` };
      return [stored(`u-${number}-in`, { at: at(7), job: on }), stored(`u-${number}-out`, { at: at(15), action: 'out', reason: 'shift_end', job: on, inId: `u-${number}-in`, inIdSent: `u-${number}-in` })];
    });
    for (const [name, seed] of [['two scheduled and five used before', { [PUNCHES]: used }], ['two scheduled', {}]]) {
      const { context, faults, t, open, tab, button, shot, height } = await phone(browser, standIn, view, { seed });
      try {
        await open();
        const page = context.pages().at(-1);
        await tab('nav.clock', 'clock.title');
        await page.locator('.job-option').first().waitFor();
        const field = page.getByLabel(t('job.type'));
        const words = page.getByRole('alert').filter({ hasText: t('clock.rule.job_needed') });
        const pressWithoutJob = async (label, what) => {
          await button(label).scrollIntoViewIfNeeded();
          await page.evaluate(() => window.scrollBy(0, 400));
          await button(label).scrollIntoViewIfNeeded();
          await button(label).tap();
          await words.waitFor();
          await page.waitForTimeout(150);
          const [box, said] = [await inView(field), await inView(words)];
          assert.equal(box.seen, true, `${view.label}, ${name}, ${what}: the job field is in view, at ${box.top} to ${box.bottom} of ${height}`);
          assert.equal(said.seen, true, `${view.label}, ${name}, ${what}: "Choose a job first." is in view, at ${said.top} to ${said.bottom} of ${height}`);
          assert.equal(await words.evaluate((element) => element === document.activeElement), true, `${view.label}, ${name}, ${what}: a screen reader is taken to the words`);
          assert.equal(await field.getAttribute('aria-invalid'), 'true');
        };
        await pressWithoutJob(t('clock.start'), 'clock in');
        await shot(`${view.label}-choose-a-job`);
        // A second press, after scrolling away again, brings it back.
        await pressWithoutJob(t('clock.start'), 'clock in, pressed again');
        assert.equal(await page.locator('.face-out').count(), 1, 'still clocked out');
        assert.equal(standIn.state.writes.filter((write) => write.path.startsWith('/v1/timeclock')).length, 0, 'and nothing was sent');

        // The same field when switching jobs.
        await page.locator('.job-option').first().tap();
        assert.equal(await words.count(), 0, 'the words go when a job is chosen');
        await button(t('clock.start')).tap();
        await page.locator('.face-in').waitFor();
        await button(t('clock.switch')).tap();
        await pressWithoutJob(t('clock.switchTo'), 'switch job');
        assert.deepEqual(faults, []);
      } catch (error) {
        await shot(`${view.label}-job-stopped-here`).catch(() => undefined);
        throw error;
      } finally {
        await context.close();
      }
      standIn.reset();
      standIn.state.connected = true;
    }
  },

  // 3. "I went back to work and did not punch" is never sent. The green line does not stand over it.
  missed: async (browser, standIn, view) => {
    const yesterday = dayStart(new Date(), -1).getTime();
    const at = (hour) => new Date(yesterday + hour * HOUR).toISOString();
    const before = [...lastWeek(), stored('y-1', { at: at(7) }), stored('y-2', { at: at(12), action: 'out', reason: 'break_start', inId: 'y-1', inIdSent: 'y-1' })];
    for (const each of before) standIn.keep(each);
    standIn.state.lastPunch = { action: 'out', reason: 'break_start', punched_at: at(12), client_id: 'y-2' };
    const { context, faults, t, open, tab, button, line, shot } = await phone(browser, standIn, view, { seed: { [PUNCHES]: before } });
    try {
      await open();
      const page = context.pages().at(-1);
      await line('atOffice');
      await tab('nav.clock', 'clock.title');
      await button(t('clock.oldBreakMissed')).tap();
      await page.locator('.rows .look-line', { hasText: t('look.missed') }).first().waitFor();
      await line('notStored', t('count.punchOne', { count: 1 }));
      await shot(`${view.label}-missed-punch`);
      await tab('nav.home');
      await line('notStored', t('count.punchOne', { count: 1 }));
      await page.goto(APP);
      await page.locator('.timecard').waitFor();
      await line('notStored', t('count.punchOne', { count: 1 }));
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-missed-stopped-here`).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  },

  // 4a. A full phone lost a punch and the app was opened again: the phone still says so, until the worker told the office.
  full: async (browser, standIn, view) => {
    const before = lastWeek();
    for (const each of before) standIn.keep(each);
    // A phone with no room for a punch, nor for the room kept back for punches. The note of what was lost fits
    // only into the room kept back for that note.
    const full = () => {
      const { setItem } = Storage.prototype;
      Storage.prototype.setItem = function fullPhone(key, value) {
        const blocked = this === localStorage && sessionStorage.getItem('full') !== null && (
          /^phoenix-(punches|reserve)/.test(key)
          || (key.startsWith('phoenix-lost:') && (localStorage.getItem('phoenix-lost-room') ?? '').length > 0)
          || (key === 'phoenix-lost-room' && value.length > 0)
        );
        if (blocked) throw new DOMException('full', 'QuotaExceededError');
        return setItem.call(this, key, value);
      };
    };
    const { context, faults, t, format, open, tab, button, line, kept, shot } = await phone(browser, standIn, view, { seed: { [PUNCHES]: before }, init: full });
    try {
      await open();
      let page = context.pages().at(-1);
      await line('atOffice');
      await page.evaluate(() => sessionStorage.setItem('full', 'yes'));
      await context.setOffline(true);
      await tab('nav.clock', 'clock.title');
      await page.getByLabel(t('job.type')).fill('TEST-1001');
      await button(t('clock.start')).tap();
      await page.locator('.sync-unkept').waitFor();
      await page.getByText(t('clock.notSaved')).first().waitFor();
      await shot(`${view.label}-full-not-kept`);
      await page.waitForFunction((key) => localStorage.getItem(key) !== null, `phoenix-lost:${PERSON}`).catch(() => undefined);
      const lost = JSON.parse(await kept(`phoenix-lost:${PERSON}`) ?? '[]');
      assert.equal(lost.length, 1, `${view.label}: the phone wrote down that it holds a punch only in the open app`);
      // The app dies before there is a signal.
      await page.close();
      await context.setOffline(false);
      await open();
      page = context.pages().at(-1);
      await line('lost', t('count.punchOne', { count: 1 }));
      await page.locator('.sync-lost', { hasText: format.dayTime(lost[0].at) }).waitFor();
      await page.locator('.sync-lost', { hasText: 'TEST-1001' }).waitFor();
      await shot(`${view.label}-full-lost`);
      await tab('nav.clock', 'clock.title');
      await line('lost', t('count.punchOne', { count: 1 }));
      await button(t('way.lostTold')).tap();
      await line('atOffice');
      await page.goto(APP);
      await page.locator('.timecard').waitFor();
      await line('atOffice');
      assert.equal(await page.locator('.sync-lost').count(), 0);

      // With a signal, a punch the phone cannot keep goes straight to the office. That one is not lost.
      await page.evaluate(() => sessionStorage.setItem('full', 'yes'));
      await tab('nav.clock', 'clock.title');
      await page.getByLabel(t('job.type')).fill('TEST-1002');
      await button(t('clock.start')).tap();
      await page.getByText(t('sync.unkeptStored')).waitFor();
      await page.waitForFunction((key) => localStorage.getItem(key) === null, `phoenix-lost:${PERSON}`).catch(() => undefined);
      assert.equal(await kept(`phoenix-lost:${PERSON}`), null, `${view.label}: nothing is written down as lost once the office has it`);
      await page.close();
      await open();
      page = context.pages().at(-1);
      assert.equal(await page.locator('.sync-lost').count(), 0, `${view.label}: and nothing is said to be lost after the app was opened again`);
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-full-stopped-here`).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  },

  // 4b. A phone that is really full, its room for punches used up, loses three punches. It says three, and goes on saying
  // so while another punch waits. The office may have them, so the phone does not say that it does not.
  several: async (browser, standIn, view) => {
    const before = lastWeek();
    for (const each of before) standIn.keep(each);
    const { context, faults, t, format, open, tab, button, line, kept, shot } = await phone(browser, standIn, view, { seed: { [PUNCHES]: before } });
    const three = t('count.punchMany', { count: 3 });
    const NOT_KNOWN = { en: /may not have this/, es: /Puede que la oficina no tenga eso/ }[view.lang];
    let page;
    /** One press, and the phone says it could not keep it. Not a tap: on a small phone that says so with large text, the button is far down. */
    const press = async (count, name) => {
      await button(name).evaluate((element) => element.click());
      await page.waitForFunction((want) => document.querySelector('.sync-unkept .unkept-list')?.textContent.split('\n').length === want, count);
      await page.waitForTimeout(REST_MS);
    };
    try {
      await open();
      page = context.pages().at(-1);
      await line('atOffice');
      await tab('nav.clock', 'clock.title');
      await page.evaluate(() => {
        localStorage.setItem('phoenix-reserve', '');
        let count = 0;
        for (let size = 1 << 20; size >= 1; size >>= 1) {
          try {
            for (;;) { localStorage.setItem(`filler-${count}`, 'x'.repeat(size)); count += 1; }
          } catch {
            // No room for this much. A smaller piece may still fit.
          }
        }
      });
      // The office stores the first one, but its answer never reaches the phone.
      const stored = new Promise((done) => {
        void context.route(`${GATEWAY}/v1/timeclock`, async (route) => {
          if (route.request().method() === 'POST') { await route.fetch().catch(() => undefined); done(); }
          await route.abort().catch(() => undefined);
        });
      });
      await page.getByLabel(t('job.type')).fill('TEST-1001');
      await press(1, t('clock.start'));
      await stored;
      await context.setOffline(true);
      await press(2, t('clock.takeBreak'));
      await press(3, t('clock.resume'));
      // The app dies.
      await page.close();
      await context.unroute(`${GATEWAY}/v1/timeclock`);
      await context.setOffline(false);
      await open();
      page = context.pages().at(-1);
      await line('lost', three);
      const lost = page.locator('.sync-lost');
      const words = await lost.innerText();
      assert.match(words, NOT_KNOWN, `${view.label}: the office stored one of them, and the phone cannot know`);
      assert.doesNotMatch(words, /does NOT have|NO tiene/);
      const named = JSON.parse(await kept(`phoenix-lost:${PERSON}`)).filter((each) => each.id);
      assert.ok(named.length >= 1 && named.length < 3, `${view.label}: this phone had no room to name all three`);
      await page.locator('.sync-lost', { hasText: format.dayTime(named.at(-1).at) }).waitFor();
      const unnamed = 3 - named.length;
      await page.locator('.sync-lost', { hasText: t('way.lostMore', { what: t(unnamed === 1 ? 'count.punchOne' : 'count.punchMany', { count: unnamed }) }) }).waitFor();
      await shot(`${view.label}-several-lost`);

      // Another punch, kept this time, waits for a signal. Both are said.
      await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith('filler-')) localStorage.removeItem(key); });
      await context.setOffline(true);
      await tab('nav.clock', 'clock.title');
      await tapTwice(page, t('clock.stop'), t('home.tapAgainOut'));
      await page.locator('.face-out').waitFor();
      await line('noSignal', t('count.punchOne', { count: 1 }));
      await line('lost', three);
      const [top, bar, tabs] = await page.evaluate(() => ['.sync-lost', '.sync', '.tabs'].map((name) => document.querySelector(name).getBoundingClientRect()).map((box) => box.toJSON()));
      assert.ok(top.height > 0 && top.top < tabs.top, `${view.label}: the lost ones are on the screen, at ${top.top} to ${top.bottom} in ${bar.top} to ${bar.bottom}`);
      await shot(`${view.label}-lost-and-waiting`);
      await context.setOffline(false);
      await page.locator('.sync-way', { hasText: t('way.noSignal', { what: t('count.punchOne', { count: 1 }) }) }).waitFor({ state: 'detached' });
      await line('lost', three);
      await button(t('way.lostTold')).tap();
      await lost.waitFor({ state: 'detached' });
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-several-stopped-here`).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  },

  // 4c. Records an older app kept under a username are never sent. The green line does not stand over them.
  older: async (browser, standIn, view) => {
    const before = lastWeek();
    for (const each of before) standIn.keep(each);
    const old = [punch({ id: 'old-1', at: new Date(Date.now() - 30 * DAY).toISOString() })];
    const { context, faults, t, open, tab, line, shot } = await phone(browser, standIn, view, { seed: { [PUNCHES]: before, 'phoenix-punches:sample.tech@example.test': old } });
    try {
      await open();
      const page = context.pages().at(-1);
      await line('older', '');
      await page.getByRole('heading', { name: t('older.title') }).waitFor();
      await shot(`${view.label}-older`);
      await tab('nav.clock', 'clock.title');
      await line('older', '');
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-older-stopped-here`).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  },

  // 6. Last week's hours are the phone's own, and the screen says so. The green line is not shown over them.
  week: async (browser, standIn, view) => {
    const before = lastWeek();
    for (const each of before) standIn.keep(each);
    const { context, faults, t, open, tab, button, line, shot } = await phone(browser, standIn, view, { seed: { [PUNCHES]: before } });
    try {
      await open();
      const page = context.pages().at(-1);
      await line('atOffice');
      await tab('nav.clock', 'clock.title');
      await line('atOffice');
      assert.equal(await page.getByText(t('clock.lastWeekOwn')).count(), 0, 'nothing about last week on this week');
      await button(t('clock.lastWeek')).tap();
      await page.getByRole('heading', { name: t('clock.punchesLast') }).waitFor();
      const own = page.getByText(t('clock.lastWeekOwn'));
      await own.waitFor();
      assert.deepEqual(await page.locator('.week li strong').allInnerTexts(), ['0 h 00 m', '8 h 00 m', '0 h 00 m', '0 h 00 m', '0 h 00 m', '0 h 00 m', '0 h 00 m', '8 h 00 m']);
      assert.equal(await own.evaluate((words) => words.closest('.message').nextElementSibling.classList.contains('week')), true, `${view.label}: said right above the hours`);
      await page.waitForFunction(() => document.querySelector('.sync-done') === null).catch(() => undefined);
      assert.equal(await page.locator('.sync-done').count(), 0, `${view.label}: no green line over hours nobody checked with the office`);
      assert.equal(await page.getByText(t('way.atOffice')).count(), 0);
      await shot(`${view.label}-last-week`);
      await button(t('clock.week')).tap();
      await line('atOffice');
      await button(t('clock.lastWeek')).tap();
      await own.waitFor();
      await tab('nav.home');
      await line('atOffice');
      // With a log being written, the words about it stay over last week, and are not green there.
      await tab('nav.log', 'log.title');
      await page.getByLabel(t('log.work'), { exact: true }).fill('Sample words.');
      await tab('nav.clock', 'clock.title');
      await page.locator('.sync-done', { hasText: t('way.draft') }).waitFor();
      await button(t('clock.lastWeek')).tap();
      await own.waitFor();
      await page.waitForFunction(() => document.querySelector('.sync-done') === null).catch(() => undefined);
      assert.equal(await page.locator('.sync-way').innerText().then((words) => words.trim()), t('way.draft'), `${view.label}: only the words about the log`);
      assert.equal(await page.locator('.sync-done').count(), 0, `${view.label}: and they are not green over last week`);
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-week-stopped-here`).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  },
};

await mkdir(SHOTS, { recursive: true });
if (!process.env.DAY_FIXES_BUILD) {
  await rm(BUILD, { recursive: true, force: true });
  const built = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', 'tests/browser/vite.config.js'], {
    cwd: root, env: { ...process.env, TEST_API_BASE: GATEWAY, TEST_APP_DIR: BUILD }, encoding: 'utf8',
  });
  assert.equal(built.status, 0, built.stderr);
}
const standIn = createStandIn({ connected: true });
await standIn.listen(FIRST_PORT);
const server = spawn(process.execPath, ['tests/browser/serve.js', BUILD, String(FIRST_PORT + 1), GATEWAY], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((ready) => { server.stdout.once('data', ready); });
const only = process.env.ONLY?.split(',');
const parts = process.env.PARTS?.split(',') ?? Object.keys(PARTS);
const failed = [];
let passed = 0;
const browser = await chromium.launch();
for (let round = 1; round <= REPEAT; round += 1) {
  for (const text of Object.keys(LARGE)) {
    for (const lang of ['en', 'es']) {
      for (const width of [360, 390]) {
        const label = `${lang}-${width}${text === 'normal' ? '' : `-${text}`}`;
        if (only && !only.includes(label)) continue;
        for (const part of parts) {
          standIn.reset();
          standIn.state.connected = true;
          await PARTS[part](browser, standIn, { lang, width, text, label }).then(
            () => { passed += 1; },
            (error) => { failed.push(`${part} ${label} (round ${round})`); console.error(`FAILED: ${part} ${label}, round ${round}: ${error.message}`); },
          );
        }
      }
    }
  }
}
await browser.close();
server.kill();
await standIn.close();
console.log(`${passed} passed, ${failed.length} failed${SLOW_MS ? `, with answers ${SLOW_MS} ms late` : ''}${failed.length ? `: ${failed.join('; ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
