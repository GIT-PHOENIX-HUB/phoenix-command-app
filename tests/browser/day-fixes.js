// What the check of the whole day found, on the screen: a log that nobody started always opens on today and on the
// job of today, "Choose a job first." comes into view, and the green line is not shown over a punch the phone knows is
// missing, over a punch a full phone lost, over records that were never sent, or over last week's own hours. A date
// picked by hand stays, a job picked by hand ends with its day, a job that was not clocked that day, on this phone or any
// other, is said in red, and midnight changes nothing on an open log. A full phone says how many punches it lost, also
// while another punch waits, and its red bar covers none of the clock's buttons.
// A night shift's log keeps its day, a phone opened the next morning without a signal says since when it has the worker
// clocked in, what only the office knows is shown in its own week, and no word is split.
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
import { SETTLE_MS } from '../../src/field/steady.ts';
import { formatter, translate } from '../../src/i18n/text.ts';
import { punch } from '../helpers.js';
import { testPerson } from './identity.js';
import { tapTwice } from './review.js';
import { STAND_IN_WORKER, createStandIn } from './stand-in-gateway.js';
import { patient } from './patient.js';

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
const MINUTE = 60_000;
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
      await ready(page());
    },
    tab: async (key, title) => {
      await page().getByRole('navigation').getByRole('button', { name: t(key), exact: true }).tap();
      if (title) await page().getByRole('heading', { level: 1, name: t(title), exact: true }).waitFor();
    },
    /** The phone's clock goes on by this much, and the office's with it. */
    later: async (ms) => {
      standIn.state.clockOff += ms;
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

/** Today is open and its buttons take a press: the day's jobs have come in, and the second in which none is taken is over. */
const ready = async (page) => {
  await page.locator('.timecard').waitFor();
  await page.waitForTimeout(SETTLE_MS + 300 + 2 * SLOW_MS);
};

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

/** Fills this browser's storage to the last character, with the room kept back for punches used up too. */
const fillPhone = () => {
  localStorage.setItem('phoenix-reserve', '');
  let count = 0;
  for (let size = 1 << 20; size >= 1; size >>= 1) {
    try {
      for (;;) { localStorage.setItem(`filler-${size}-${count}-${Date.now()}`, 'x'.repeat(size)); count += 1; }
    } catch {
      // No room for this much. A smaller piece may still fit.
    }
  }
};

const PARTS = {
  // 1. A log nobody has started takes today's date and the job of today, and opening it keeps no draft.
  log: async (browser, standIn, view) => {
    const start = dayStart(new Date()).getTime() + 9 * HOUR;
    standIn.state.clockOff = start - Date.now();
    const { context, faults, t, format, open, tab, button, later, line, kept, shot } = await phone(browser, standIn, view, { start });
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
      await line('atOffice'); // Before the clocks are moved on: an answer from the other side of that makes the phone's clock look wrong.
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
      await ready(other);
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

      // Left open over midnight: nothing changes without a word.
      await later(DAY);
      const evening = page.getByText(t('log.notToday', { date: format.day(dayStart(new Date(start)).toISOString()) }));
      await evening.first().waitFor();
      await shows(days[0], 'TEST-1002', 'the screen was left open over midnight');
      assert.equal(await kept(DRAFT), null, `${view.label}: and midnight keeps no draft`);
      // The next day, opened anew.
      await page.goto(APP);
      await ready(page);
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
      await ready(page);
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
      await ready(page);
      await tab('nav.log', 'log.title');
      await shows(days[3], '', 'the day after a log was sent');
      // Left open over midnight with nothing else changing.
      await later(DAY);
      await page.getByText(t('log.useToday')).first().waitFor();
      await shows(days[3], '', 'left open over a midnight on which nothing else changed');
      await button(t('log.useToday')).first().tap();
      await shows(days[4], '', 'and the button puts the new day in');
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-log-stopped-here`).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  },

  // 1b. A date the worker picked by hand stays, also with nothing else written, and a job stays with it. A job picked on
  // a log whose date the app filled in ends with that day.
  picked: async (browser, standIn, view) => {
    const start = dayStart(new Date()).getTime() + 9 * HOUR;
    standIn.state.clockOff = start - Date.now();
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
    const reopen = async () => { await page.goto(APP); await ready(page); await tab('nav.log', 'log.title'); };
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

      // Only the job: it stays all day and over a midnight on the open screen, and ends when the date moves on.
      await page.getByLabel(t('job.type')).fill('TEST-1001');
      await away();
      await shows(tomorrow, 'TEST-1001', 'a picked job after a look at the clock');
      await later(DAY);
      await said(tomorrow).first().waitFor();
      await shows(tomorrow, 'TEST-1001', 'a picked job with Log left open over midnight, with its own day');
      await away();
      await shows(days[3], 'TEST-1002', 'the new day, with the job of the clock');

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

  // 1c. The job of a log is the job of its day: a job picked and left there does not go out with the next day, and a job
  // the worker did not clock on the day of the log is said in red. The log can be sent all the same.
  nextday: async (browser, standIn, view) => {
    const start = dayStart(new Date()).getTime() + 9 * HOUR;
    standIn.state.clockOff = start - Date.now();
    const days = [0, 1, 2, 3].map((more) => dayKey(new Date(start + more * DAY)));
    const { context, faults, t, format, open, tab, button, later, line, shot } = await phone(browser, standIn, view, { start });
    let page;
    const shows = async (day, onJob, when) => {
      await page.waitForFunction(([wantDay, wantJob]) => document.querySelector('input[type=date]')?.value === wantDay
        && document.querySelector('.job-picker input')?.value === wantJob, [day, onJob], { timeout: 4_000 }).catch(() => undefined);
      await page.waitForTimeout(200);
      assert.deepEqual([await page.locator('input[type=date]').inputValue(), await page.getByLabel(t('job.type')).inputValue()], [day, onJob], `${view.label}: ${when}`);
    };
    const dated = (day) => format.day(new Date(`${day}T18:00:00Z`).toISOString());
    /** Said at the job and right above the button that sends, or nowhere. */
    const red = async (day, times, when) => {
      const words = page.locator('.message-warn', { hasText: t('log.notClocked', { date: dated(day) }) });
      await page.waitForTimeout(200);
      assert.equal(await words.count(), times, `${view.label}: ${when}`);
    };
    const clockIn = async (id) => {
      await tab('nav.clock', 'clock.title');
      await page.getByLabel(t('job.type')).fill(id);
      await button(t('clock.start')).tap();
      await page.locator('.face-in').waitFor();
      await later(REST_MS);
    };
    const switchTo = async (id) => {
      await tab('nav.clock', 'clock.title');
      await button(t('clock.switch')).tap();
      await page.getByLabel(t('job.type')).fill(id);
      await button(t('clock.switchTo')).tap();
      await page.locator('.face-job', { hasText: id }).waitFor();
      await later(REST_MS);
    };
    const clockOut = async () => {
      await tab('nav.clock', 'clock.title');
      await tapTwice(page, t('clock.stop'), t('home.tapAgainOut'));
      await page.locator('.face-out').waitFor();
      await line('atOffice'); // Before the clocks are moved on: an answer from the other side of that makes the phone's clock look wrong.
    };
    const log = () => tab('nav.log', 'log.title');
    const reopen = async () => { await page.goto(APP); await ready(page); };
    const write = async () => {
      await page.getByLabel(t('log.work'), { exact: true }).fill('Sample words about the day.');
      await page.getByLabel(t('log.hours'), { exact: true }).fill('8');
      await page.getByLabel(t('log.techSign')).check();
    };
    const send = async (day, onJob, when) => {
      const logsSent = () => standIn.state.writes.filter((each) => each.path === '/v1/dailylog').map((each) => [each.sent.log_date, each.sent.job_id]);
      const before = logsSent().length;
      await button(t('log.send')).tap();
      await page.locator('.message .badge-stored').waitFor({ timeout: 10_000 + 40 * SLOW_MS });
      assert.deepEqual(logsSent().slice(before), [[day, onJob]], `${view.label}: ${when}`);
    };
    try {
      await open();
      page = context.pages().at(-1);
      await clockIn('TEST-1001');
      await log();
      // The job that is already chosen, tapped, is not a pick.
      await page.locator('.job-option.on', { hasText: 'TEST-1001' }).tap();
      await switchTo('TEST-1002');
      await log();
      await shows(days[0], 'TEST-1002', 'the job tapped was chosen already, so the log follows the switch');
      await red(days[0], 0, 'nothing is said about the job on the clock');

      // Another job, never clocked, and nothing written.
      await page.getByLabel(t('job.type')).fill('TEST-1003');
      await red(days[0], 2, 'a job not clocked today is said in red');
      await shot(`${view.label}-job-not-clocked`);
      await page.getByLabel(t('job.type')).fill('TEST-1001');
      await red(days[0], 0, 'an earlier job of today is right');
      await page.getByLabel(t('job.type')).fill('TEST-1003');
      await clockOut();
      await later(DAY);
      await reopen();
      await clockIn('TEST-1002');
      await log();
      await shows(days[1], 'TEST-1002', 'the next day, with the job of that day');
      await red(days[1], 0, 'and nothing to say');
      await write();
      await send(days[1], 'TEST-1002', 'the office got the job of the day');

      // A written log a day late: the button puts the date right, the job is the worker's, in red, and it can be sent.
      await log();
      await page.getByLabel(t('job.type')).fill('TEST-1003');
      await write();
      await clockOut();
      await later(DAY);
      await reopen();
      await clockIn('TEST-1001');
      await log();
      await shows(days[1], 'TEST-1003', 'a written log keeps its day and job');
      await red(days[1], 2, 'said for the day of the log');
      await button(t('log.useToday')).first().tap();
      await shows(days[2], 'TEST-1003', 'a written log with the date changed to today');
      await red(days[2], 2, 'and the job is said in red for today');
      await send(days[2], 'TEST-1003', 'the worker may send it all the same');

      // An unwritten log with an old date and job: the button puts both right, and the date is then the worker's.
      await log();
      await page.locator('input[type=date]').fill(days[0]);
      await page.getByLabel(t('job.type')).fill('TEST-1003');
      await red(days[0], 2, 'an old day and a job not clocked on it');
      await button(t('log.useToday')).first().tap();
      await shows(days[2], 'TEST-1001', 'the date and the job of today');
      await red(days[2], 0, 'and nothing left to say');
      await later(DAY);
      await reopen();
      await log();
      await shows(days[2], 'TEST-1001', 'a date the worker changed to today does not move by itself');
      await page.getByText(t('log.notToday', { date: dated(days[2]) })).first().waitFor();
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-nextday-stopped-here`).catch(() => undefined);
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

  // 1c. Yesterday was clocked in and out on another phone. The office's list says so, so the log of that day and job gets no
  // red line, and one for another job does.
  elsewhere: async (browser, standIn, view) => {
    const yesterday = dayStart(new Date(), -1);
    const at = (hour) => new Date(yesterday.getTime() + hour * HOUR).toISOString();
    standIn.keep(stored('other-1', { at: at(7) }));
    standIn.keep(stored('other-2', { at: at(15), action: 'out', reason: 'shift_end', inId: 'other-1' }));
    const { context, faults, t, format, open, tab, shot } = await phone(browser, standIn, view);
    try {
      const list = context.waitForEvent('response', (response) => new URL(response.url()).pathname === '/v1/timeclock/punches' && response.request().method() === 'GET');
      await open();
      await list;
      const page = context.pages().at(-1);
      await tab('nav.log', 'log.title');
      const said = page.getByText(t('log.notClocked', { date: format.day(yesterday.toISOString()) }));
      await page.locator('input[type=date]').fill(dayKey(yesterday));
      await page.getByLabel(t('job.type')).fill('TEST-1002');
      await said.first().waitFor();
      assert.equal(await said.count(), 2, `${view.label}: a job nobody clocked is said at the list and at the button`);
      await page.getByLabel(t('job.type')).fill('TEST-1001');
      await said.first().waitFor({ state: 'detached' });
      await page.waitForTimeout(300);
      assert.equal(await said.count(), 0, `${view.label}: the job clocked on the other phone is not called wrong`);
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-elsewhere-stopped-here`).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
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
      await ready(page);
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
      await tapTwice(page, t('way.lostTold'), t('way.lostAgain'));
      await line('atOffice');
      await page.goto(APP);
      await ready(page);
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
    let all = t('count.punchMany', { count: 3 });
    const NOT_KNOWN = { en: /may not have this/, es: /Puede que la oficina no tenga eso/ }[view.lang];
    let page;
    /** One tap, and the phone says it could not keep it. */
    const press = async (count, name) => {
      await button(name).tap();
      await page.waitForFunction((want) => document.querySelector('.sync-unkept .unkept-list')?.textContent.split('\n').length === want, count);
      await page.waitForTimeout(REST_MS);
    };
    try {
      await open();
      page = context.pages().at(-1);
      await line('atOffice');
      await tab('nav.clock', 'clock.title');
      await page.evaluate(fillPhone);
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
      await line('lost', all);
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

      // This opening loses one more. The ones of before that were only counted are still counted.
      await tab('nav.clock', 'clock.title');
      await page.evaluate(fillPhone);
      await context.setOffline(true);
      await press(1, t('clock.takeBreak'));
      await page.close();
      await context.setOffline(false);
      await open();
      page = context.pages().at(-1);
      all = t('count.punchMany', { count: 4 });
      await line('lost', all);

      // Another punch, kept this time, waits for a signal. Both are said.
      await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith('filler-')) localStorage.removeItem(key); });
      await context.setOffline(true);
      await tab('nav.clock', 'clock.title');
      await tapTwice(page, t('clock.stop'), t('home.tapAgainOut'));
      await page.locator('.face-out').waitFor();
      await line('noSignal', t('count.punchOne', { count: 1 }));
      await line('lost', all);
      const [top, bar, tabs] = await page.evaluate(() => ['.sync-lost', '.sync', '.tabs'].map((name) => document.querySelector(name).getBoundingClientRect()).map((box) => box.toJSON()));
      assert.ok(top.height > 0 && top.top < tabs.top, `${view.label}: the lost ones are on the screen, at ${top.top} to ${top.bottom} in ${bar.top} to ${bar.bottom}`);
      await shot(`${view.label}-lost-and-waiting`);
      await context.setOffline(false);
      await page.locator('.sync-way', { hasText: t('way.noSignal', { what: t('count.punchOne', { count: 1 }) }) }).waitFor({ state: 'detached' });
      await line('lost', all);
      await tapTwice(page, t('way.lostTold'), t('way.lostAgain'));
      await page.locator('.sync-lost').waitFor({ state: 'detached' });
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-several-stopped-here`).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  },

  // 4b2. A full phone holds punches only in the open app, and says so in red. The bar covers none of the clock's buttons,
  // however many it holds and however large the text: every one of them is seen whole and pressed with a finger.
  buttons: async (browser, standIn, view) => {
    const before = lastWeek();
    for (const each of before) standIn.keep(each);
    const { context, faults, t, open, tab, button, line, shot } = await phone(browser, standIn, view, { seed: { [PUNCHES]: before } });
    let page;
    const free = async (name) => {
      // The answer to a press may lie over the lower part of the screen, and then the worker scrolls on until the button is free.
      await button(name).evaluate((element) => {
        element.scrollIntoView({ block: 'center' });
        const answer = document.querySelector('.press-answer .sync-row');
        if (answer) window.scrollBy(0, Math.max(0, element.getBoundingClientRect().bottom + 8 - answer.getBoundingClientRect().top));
      });
      await page.waitForTimeout(100);
      const box = await inView(button(name));
      assert.equal(box.seen, true, `${view.label}: "${name}" can be seen whole, at ${box.top} to ${box.bottom}`);
    };
    let count = 0;
    const holds = async () => {
      count += 1;
      await page.waitForFunction((want) => document.querySelector('.sync-unkept .unkept-list')?.textContent.split('\n').length === want, count);
      await page.waitForTimeout(REST_MS);
    };
    try {
      await open();
      page = context.pages().at(-1);
      await line('atOffice');
      await page.evaluate(fillPhone);
      await context.setOffline(true);
      await tab('nav.clock', 'clock.title');
      await page.getByLabel(t('job.type')).fill('TEST-1001');
      await button(t('clock.start')).tap();
      await holds();
      await shot(`${view.label}-held-1`);
      for (const [screen, title] of [['nav.clock', 'clock.title'], ['nav.home', null]]) {
        await tab(screen, title);
        for (const name of ['clock.takeBreak', 'clock.switch', 'clock.stop']) await free(t(name));
        await button(t('clock.takeBreak')).tap();
        await holds();
        for (const name of ['clock.resume', 'clock.doneForDay']) await free(t(name));
        await button(t('clock.resume')).tap();
        await holds();
      }
      // From Today, the button to switch jobs opens the clock.
      await button(t('clock.switch')).tap();
      await page.getByRole('heading', { level: 1, name: t('clock.title'), exact: true }).waitFor();
      await button(t('clock.switch')).tap();
      await page.getByLabel(t('job.type')).fill('TEST-1002');
      await free(t('clock.switchTo'));
      await button(t('clock.switchTo')).tap();
      await holds();
      // Still full: "try to keep it again" says so, with one more red line.
      await button(t('sync.keepAgain')).tap();
      await page.getByText(t('sync.deviceFull')).waitFor();
      await shot(`${view.label}-held-6-answer`);
      for (const name of ['clock.takeBreak', 'clock.switch', 'clock.stop']) await free(t(name));
      await shot(`${view.label}-held-6`);
      await tapTwice(page, t('clock.stop'), t('home.tapAgainOut'));
      await holds();
      await shot(`${view.label}-held-7`);

      // The bar scrolls away now, so what a press on Log could not keep takes the worker up to the words.
      await tab('nav.log', 'log.title');
      await page.getByLabel(t('log.work'), { exact: true }).fill('Sample words.');
      await page.getByLabel(t('log.hours'), { exact: true }).fill('8');
      await page.getByLabel(t('log.techSign')).check();
      await button(t('log.send')).tap();
      await page.getByText(t('sync.deviceFull')).waitFor();
      await page.waitForFunction(() => window.scrollY === 0);
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-buttons-stopped-here`).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  },

  // 4b3. The office cannot be reached or fails while the phone has a signal, so "Send now" stands beside the words about
  // what waits, inside the clock's card. Nothing is wider than the screen, on Today, Clock and Log.
  waits: async (browser, standIn, view) => {
    const { context, faults, t, open, tab, button, shot } = await phone(browser, standIn, view);
    try {
      await context.route(`${GATEWAY}/v1/timeclock`, (route) => route.fulfill({ status: 500, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' }));
      await open();
      const page = context.pages().at(-1);
      await tab('nav.clock', 'clock.title');
      await page.getByLabel(t('job.type')).fill('TEST-1001');
      await button(t('clock.start')).tap();
      for (const [screen, title] of [['nav.clock', 'clock.title'], ['nav.home', null], ['nav.log', 'log.title']]) {
        await tab(screen, title);
        await button(t('sync.sendNow')).waitFor();
        const wide = await page.evaluate(() => {
          const row = document.querySelector('.sync-way').getBoundingClientRect();
          const inside = [...document.querySelectorAll('.sync-way *')].every((each) => each.getBoundingClientRect().right <= row.right + 1);
          return [document.documentElement.scrollWidth - document.documentElement.clientWidth, inside];
        });
        assert.deepEqual(wide, [0, true], `${view.label}, ${screen}: nothing is too wide`);
        await button(t('sync.sendNow')).scrollIntoViewIfNeeded();
        await shot(`${view.label}-waits-${screen.slice(4)}`);
      }
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-waits-stopped-here`).catch(() => undefined);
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

  // 6. While the office has given no list of punches, last week's hours are the phone's own: the screen says so, and the
  // green line is not shown over them. With the list they are the office's hours, also for a day another phone punched.
  week: async (browser, standIn, view) => {
    const before = lastWeek();
    for (const each of before) standIn.keep(each);
    const { context, faults, t, open, tab, button, line, shot } = await phone(browser, standIn, view, { seed: { [PUNCHES]: before } });
    const list = (url) => url.pathname === '/v1/timeclock/punches';
    try {
      await context.route(list, (route) => route.fulfill({ status: 404, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' }));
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

      // The office gives its list. On Wednesday of last week it has a shift from another phone.
      const wednesday = dayStart(weekStart(new Date()), -5).getTime();
      const there = (id, hour, more) => standIn.keep(stored(id, { at: new Date(wednesday + hour * HOUR).toISOString(), ...more }));
      there('other-1', 7, {});
      there('other-2', 13, { action: 'out', reason: 'shift_end', inId: 'other-1' });
      await context.unroute(list);
      await page.goto(APP);
      await ready(page);
      await tab('nav.clock', 'clock.title');
      await button(t('clock.lastWeek')).tap();
      await page.getByText(t('office.counted')).waitFor();
      assert.deepEqual(await page.locator('.week li strong').allInnerTexts(), ['0 h 00 m', '8 h 00 m', '6 h 00 m', '0 h 00 m', '0 h 00 m', '0 h 00 m', '0 h 00 m', '14 h 00 m'], `${view.label}: the hours the office counts`);
      assert.equal(await own.count(), 0, `${view.label}: nothing says that the office was not asked`);
      await page.locator('.sync-done').waitFor();
      await shot(`${view.label}-last-week-office`);
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-week-stopped-here`).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  },

  // 7. A night shift: a log nobody wrote keeps the day the shift began, over midnight and for four hours after the clock-out,
  // with the red line that its date is not today. Then the log is about the new day.
  night: async (browser, standIn, view) => {
    const start = dayStart(new Date()).getTime() + 17 * HOUR;
    standIn.state.clockOff = start - Date.now();
    const [first, second] = [0, 1].map((more) => dayKey(new Date(start + more * DAY)));
    const { context, faults, t, format, open, tab, button, later, line, shot } = await phone(browser, standIn, view, { start });
    let page;
    const shows = async (day, onJob, when) => {
      await page.waitForFunction(([wantDay, wantJob]) => document.querySelector('input[type=date]')?.value === wantDay
        && document.querySelector('.job-picker input')?.value === wantJob, [day, onJob], { timeout: 4_000 }).catch(() => undefined);
      await page.waitForTimeout(200);
      assert.deepEqual([await page.locator('input[type=date]').inputValue(), await page.getByLabel(t('job.type')).inputValue()], [day, onJob], `${view.label}: ${when}`);
    };
    const red = async (times, when) => {
      const words = page.locator('.message-warn', { hasText: t('log.notToday', { date: format.day(new Date(`${first}T18:00:00Z`).toISOString()) }) });
      if (times > 0) await words.first().waitFor();
      assert.equal(await words.count(), times, `${view.label}: ${when}`);
    };
    const away = async () => { await tab('nav.clock', 'clock.title'); await tab('nav.log', 'log.title'); };
    try {
      await open();
      page = context.pages().at(-1);
      await tab('nav.clock', 'clock.title');
      await page.getByLabel(t('job.type')).fill('TEST-1001');
      await button(t('clock.start')).tap();
      await page.locator('.face-in').waitFor();
      await line('atOffice');
      await tab('nav.log', 'log.title');
      await shows(first, 'TEST-1001', 'at five in the afternoon');
      await red(0, 'nothing to say yet');
      await later(8 * HOUR);
      await red(2, 'at one in the morning, on the open screen');
      await away();
      await shows(first, 'TEST-1001', 'at one in the morning, opened again');
      await red(2, 'and the red line says so');
      await shot(`${view.label}-night-log`);
      await tab('nav.clock', 'clock.title');
      await tapTwice(page, t('clock.stop'), t('home.tapAgainOut'));
      await page.locator('.face-out').waitFor();
      await line('atOffice');
      await tab('nav.log', 'log.title');
      await shows(first, 'TEST-1001', 'just after the clock-out');
      await later(3 * HOUR);
      await away();
      await shows(first, 'TEST-1001', 'three hours after the clock-out');
      // Written, it goes out for that day, and Today does not ask for it again.
      await page.getByLabel(t('log.work'), { exact: true }).fill('Sample words about the night.');
      await page.getByLabel(t('log.hours'), { exact: true }).fill('8');
      await page.getByLabel(t('log.techSign')).check();
      await button(t('log.send')).tap();
      await page.locator('.message .badge-stored').waitFor({ timeout: 10_000 + 40 * SLOW_MS });
      assert.deepEqual(standIn.state.writes.filter((write) => write.path === '/v1/dailylog').map(({ sent }) => [sent.log_date, sent.job_id]), [[first, 'TEST-1001']]);
      await shows(first, '', 'the next log of the same night');
      await tab('nav.home');
      await page.getByText(t('tile.logDone')).waitFor();
      assert.equal(await page.locator('.tile-main').count(), 0, `${view.label}: the log is written, so it is not asked for in red`);
      await later(1.5 * HOUR);
      await tab('nav.log', 'log.title');
      await shows(second, 'TEST-1001', 'more than four hours after the clock-out');
      await red(0, 'the new day is today');
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-night-stopped-here`).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  },

  // 8. The next morning, still clocked in, without a signal. Without a sign-in the phone says since when, and that the
  // office may already know better. It says that too while a signed-in phone cannot ask, and stops once the office answers.
  morning: async (browser, standIn, view) => {
    const start = dayStart(new Date()).getTime() + 7 * HOUR;
    const began = new Date(start - 21 * HOUR).toISOString();
    standIn.state.clockOff = start - Date.now();
    const shift = stored('y-1', { at: began });
    standIn.keep(shift);
    standIn.state.lastPunch = { action: 'in', punched_at: began, client_id: 'y-1', job_id: shift.job.id };
    const { context, faults, t, format, open, tab } = await phone(browser, standIn, view, { start, seed: { [PUNCHES]: [shift] } });
    const mayKnow = (page) => page.getByText(t('clock.officeMayKnow'));
    const since = t('clock.since', { time: format.dayTime(began) });
    let page;
    try {
      await open();
      page = context.pages().at(-1);
      await page.getByText(t('clock.earlier', { time: format.dayTime(began) })).waitFor();
      assert.equal(await mayKnow(page).count(), 0, `${view.label}: the office was asked, so its word stands`);
      await context.setOffline(true);
      await mayKnow(page).waitFor();
      await tab('nav.clock', 'clock.title');
      await mayKnow(page).waitFor();
      await context.setOffline(false);
      await mayKnow(page).waitFor({ state: 'detached' });
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
      await page.close();

      // The battery died in the night. Nobody can sign in without a signal.
      page = await context.newPage();
      await page.goto(APP);
      await context.setOffline(true);
      await page.getByRole('button', { name: t('app.workOffline', { name: 'Sample Tech' }), exact: true }).tap();
      await page.locator('.timecard-in').waitFor();
      for (const [screen, row] of [[null, '.timecard-since'], ['nav.clock', '.face-since']]) {
        if (screen) await page.getByRole('navigation').getByRole('button', { name: t(screen), exact: true }).tap();
        await page.locator(row).waitFor();
        assert.equal((await page.locator(row).innerText()).trim(), since, `${view.label}: ${row} says since when`);
        await page.getByText(t('clock.sinceHere', { time: format.dayTime(began) })).waitFor();
        assert.equal(await mayKnow(page).count(), 1, `${view.label}: and that the office may know better`);
        assert.equal(await page.getByText(shift.job.title).count(), 0, `${view.label}: the job is not told without a sign-in`);
        await mayKnow(page).scrollIntoViewIfNeeded();
        await page.screenshot({ path: join(SHOTS, `${view.label}-morning${row}.png`) });
      }
      assert.deepEqual(faults, []);
    } catch (error) {
      await page?.screenshot({ path: join(SHOTS, `${view.label}-morning-stopped-here.png`) }).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  },

  // 8b. One in the morning on a night shift, opened without a sign-in. The log has the day the shift began, though the phone
  // does not show the punches, and keeps it after the clock-out.
  hiddenNight: async (browser, standIn, view) => {
    const start = dayStart(new Date(), 1).getTime() + HOUR;
    const began = new Date(start - 4 * HOUR);
    standIn.state.clockOff = start - Date.now();
    const shift = stored('n-1', { at: began.toISOString() });
    standIn.keep(shift);
    const { context, faults, t, format, open } = await phone(browser, standIn, view, { start, seed: { [PUNCHES]: [shift] } });
    let page;
    try {
      await open();
      await context.pages().at(-1).evaluate(() => navigator.serviceWorker.ready);
      await context.pages().at(-1).waitForFunction(() => navigator.serviceWorker.controller !== null);
      await context.pages().at(-1).close();
      page = await context.newPage();
      await page.goto(APP);
      await context.setOffline(true);
      await page.getByRole('button', { name: t('app.workOffline', { name: 'Sample Tech' }), exact: true }).tap();
      await page.locator('.timecard-in').waitFor();
      await page.waitForTimeout(SETTLE_MS + 300);
      await page.getByRole('navigation').getByRole('button', { name: t('nav.log'), exact: true }).tap();
      const date = page.locator('input[type=date]');
      await date.waitFor();
      assert.equal(await date.inputValue(), dayKey(began), `${view.label}: the log has the day the shift began`);
      await page.locator('.message-warn', { hasText: t('log.notToday', { date: format.day(began.toISOString()) }) }).first().waitFor();
      await page.getByRole('navigation').getByRole('button', { name: t('nav.clock'), exact: true }).tap();
      await tapTwice(page, t('clock.stop'), t('home.tapAgainOut'));
      await page.locator('.face-out').waitFor();
      await page.getByRole('navigation').getByRole('button', { name: t('nav.log'), exact: true }).tap();
      await date.waitFor();
      assert.equal(await date.inputValue(), dayKey(began), `${view.label}: also just after the clock-out`);
      assert.deepEqual(faults, []);
    } catch (error) {
      await page?.screenshot({ path: join(SHOTS, `${view.label}-hiddenNight-stopped-here.png`) }).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  },

  // 8c. A full phone holds a punch only in the open app, and the worker looks at the office's answers. The screen does not
  // break, so the punch is still there and goes when the signal is back.
  fullAnswers: async (browser, standIn, view) => {
    const when = new Date(Date.now() - 2 * HOUR).toISOString();
    const asked = {
      id: 'r-1', writtenAt: when, lang: view.lang, state: 'stored', tries: 1, lastTryAt: when, sentAt: when, officeId: 'request-1', officeTime: null, problem: null,
      form: { kind: 'material', category: 'wire', urgency: 'today', job: null, qty: 1, text: 'Sample words.', needsDecision: false, photos: [], voice: [] },
      answer: { progress: 'done', reply: 'Sample answer.', by: 'Sample Office', decision: null, at: when },
    };
    const { context, faults, t, open, tab, button, shot } = await phone(browser, standIn, view, { seed: { [`phoenix-requests:${PERSON}`]: [asked] } });
    try {
      await open();
      const page = context.pages().at(-1);
      await page.evaluate(fillPhone);
      await context.setOffline(true);
      await tab('nav.clock', 'clock.title');
      await page.getByLabel(t('job.type')).fill('TEST-1001');
      await button(t('clock.start')).tap();
      await page.locator('.sync-unkept').waitFor();
      await tab('nav.home');
      await page.locator('.tile', { hasText: t('tile.need') }).tap();
      await page.getByText('Sample answer.').first().waitFor();
      await tab('nav.home');
      await page.locator('.timecard-unsaved').waitFor();
      await context.setOffline(false);
      await page.locator('.timecard-in').waitFor({ timeout: 40_000 });
      assert.deepEqual(standIn.state.writes.filter((write) => write.path === '/v1/timeclock').map(({ sent }) => sent.reason), ['shift_start'], `${view.label}: the punch reached the office`);
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-fullAnswers-stopped-here`).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  },

  // 9. Today and Clock with what only the office knows, on a Wednesday afternoon: hours from another phone make the log the
  // one red button, last week shows last week's punches and no others, and a doubt only the office has is named.
  office: async (browser, standIn, view) => {
    const start = dayStart(weekStart(new Date()), 2).getTime() + 15 * HOUR;
    const at = (day, hour) => new Date(dayStart(weekStart(new Date(start)), day).getTime() + hour * HOUR).toISOString();
    standIn.state.clockOff = start - Date.now();
    const shift = (name, day, from, to, flags = []) => [
      stored(`${name}-in`, { at: at(day, from) }, flags),
      stored(`${name}-out`, { at: at(day, to), action: 'out', reason: 'shift_end', inId: `${name}-in` }),
    ];
    // Last week: a clock-in nobody ended before the next one. This week: one sent late, one the office corrected, and today.
    for (const each of [stored('open', { at: at(-6, 7) }), ...shift('last', -5, 7, 15), ...shift('late', 0, 7, 15, ['sent_late']), ...shift('moved', 1, 8, 15, ['corrected']), ...shift('today', 2, 7, 14)]) standIn.keep(each);
    const { context, faults, t, format, open, tab, button, shot } = await phone(browser, standIn, view, { start });
    try {
      await open();
      const page = context.pages().at(-1);
      await page.waitForFunction(() => document.querySelector('.timecard-number')?.getAttribute('aria-label')?.startsWith('7'));
      assert.equal(await page.locator('.tile-main').count(), 1, `${view.label}: after a day on another phone the log is the red button`);
      assert.equal(await page.locator('.timecard .btn-primary').count(), 0, `${view.label}: and the only one`);
      await shot(`${view.label}-office-today`);

      await tab('nav.clock', 'clock.title');
      await page.getByText(t('late.lastWeek')).waitFor();
      const elsewhere = page.locator('.late-elsewhere li');
      const times = async () => (await elsewhere.locator('strong').allInnerTexts()).sort();
      assert.deepEqual(await times(), [at(0, 7), at(1, 8)].map((each) => format.dayTime(each)).sort(), `${view.label}: this week's late and corrected punches`);
      await button(t('clock.lastWeek')).tap();
      await page.getByRole('heading', { name: t('clock.punchesLast') }).waitFor();
      assert.deepEqual(await times(), [], `${view.label}: last week shows none of this week's`);
      assert.equal(await page.locator('.week li.late').count(), 0);

      // The office's words have a line of their own, and the hours stay whole beside the day.
      const doubted = page.locator('.week li').nth(1);
      await doubted.getByText(t('office.doubt.open')).waitFor();
      const shape = await doubted.evaluate((row) => {
        const box = (element) => element.getBoundingClientRect();
        const lines = (element) => { const range = document.createRange(); range.selectNodeContents(element); return new Set([...range.getClientRects()].map((each) => Math.round(each.top))).size; };
        const padding = Number.parseFloat(getComputedStyle(row).paddingLeft) * 2;
        return { wide: box(row.querySelector('.office-line')).width / (box(row).width - padding), hours: lines(row.querySelector('strong')), day: lines(row.querySelector('span')) };
      });
      assert.ok(shape.wide > 0.98, `${view.label}: the office's words have the whole width, not ${Math.round(shape.wide * 100)}%`);
      assert.deepEqual([shape.hours, shape.day], [1, 1], `${view.label}: the hours and the day are on one line each`);
      await doubted.scrollIntoViewIfNeeded();
      await shot(`${view.label}-office-last-week`);
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-office-stopped-here`).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  },

  // 10. The office refused a punch. The red "hand in these hours" stands there, and the calm one does not stand beside it.
  handin: async (browser, standIn, view) => {
    const refused = punch({ id: 'r-1', at: new Date(Date.now() - 20 * MINUTE).toISOString(), state: 'refused', problem: { kind: 'invalid', status: 422, code: 'VALIDATION_ERROR', detail: '', requestId: 'made-up' } });
    const { context, faults, t, open, tab, shot } = await phone(browser, standIn, view, { seed: { [PUNCHES]: [refused] } });
    try {
      // Nothing gets stored, so the calm words would have a reason to be there.
      await context.route(`${GATEWAY}/v1/timeclock`, (route) => route.fulfill({ status: 500, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' }));
      await open();
      const page = context.pages().at(-1);
      for (const screen of [null, 'nav.clock']) {
        if (screen) await tab(screen, 'clock.title');
        await page.locator('.hand-in .message-warn').waitFor();
        assert.equal(await page.getByText(t('clock.handIn'), { exact: true }).count(), 0, `${view.label}, ${screen ?? 'Today'}: one of the two, and the red one`);
      }
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-handin-stopped-here`).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  },

  // 11. The tiles on Today: every word is whole, with a log to finish as well, and nothing is wider than the screen.
  tiles: async (browser, standIn, view) => {
    const { context, faults, t, open, tab, shot } = await phone(browser, standIn, view);
    try {
      await open();
      const page = context.pages().at(-1);
      const split = () => page.evaluate(() => [...document.querySelectorAll('.tile strong, .tile > span')].flatMap((element) => {
        const words = element.firstChild;
        return [...words.data.matchAll(/\S+/g)].filter(({ index, 0: word }) => {
          const range = document.createRange();
          range.setStart(words, index);
          range.setEnd(words, index + word.length);
          return new Set([...range.getClientRects()].map((each) => Math.round(each.top))).size > 1;
        }).map(([word]) => word);
      }));
      const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      await page.evaluate(() => document.fonts.ready);
      assert.deepEqual([await split(), await wide()], [[], 0], `${view.label}: no word is split`);
      await page.locator('.tiles').scrollIntoViewIfNeeded();
      await shot(`${view.label}-tiles`);
      await tab('nav.log', 'log.title');
      await page.getByLabel(t('log.work'), { exact: true }).fill('Sample words.');
      await tab('nav.home');
      await page.getByText(t('home.finishLog')).waitFor();
      assert.deepEqual([await split(), await wide()], [[], 0], `${view.label}: nor with a log to finish`);
      assert.deepEqual(faults, []);
    } catch (error) {
      await shot(`${view.label}-tiles-stopped-here`).catch(() => undefined);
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
const browser = patient(await chromium.launch());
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
