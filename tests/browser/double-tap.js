// A second tap nobody meant never punches. Every button of Today, Clock and Log is tapped twice, 150 and 300 ms apart, on
// a phone 360 pixels wide, in English and Spanish, with normal text and both kinds of large text, in every state the clock
// can be in. After the first tap the walk looks where the buttons that punch stand now, scrolls the page so that one of
// them comes to lie under the finger, and taps twice again there. Each button that punches may make its own one punch,
// and nothing else may.
//
//   node tests/browser/double-tap.js                                       all of them
//   ONLY=es-large STATES=in,answer node tests/browser/double-tap.js        some of them, so they can run at the same time
//   DOUBLE_TAP_BUILD=<folder> node tests/browser/double-tap.js             against a build made for DOUBLE_TAP_PORT
//
// It builds the app with the made-up worker and starts a stand-in gateway for each phone.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PAUSE_MS } from '../../src/field/confirm.ts';
import { ANSWER_MS, SETTLE_MS } from '../../src/field/steady.ts';
import { DOUBLE_TAP_MS } from '../../src/field/timeclock.ts';
import { translate } from '../../src/i18n/text.ts';
import { JOB_A, punch } from '../helpers.js';
import { testPerson } from './identity.js';
import { STAND_IN_WORKER, createStandIn } from './stand-in-gateway.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ? join(process.env.PLAYWRIGHT, 'index.js') : 'playwright');

const PORT = Number(process.env.DOUBLE_TAP_PORT) || 9391;
const GATEWAY = `http://127.0.0.1:${PORT}`;
const APP = `http://127.0.0.1:${PORT + 1}`;
const BUILD = process.env.DOUBLE_TAP_BUILD ? resolve(process.env.DOUBLE_TAP_BUILD) : resolve(root, `.run/double-tap-app-${PORT}`);
const SHOTS = resolve(root, process.env.SHOTS || '.run/double-tap');
const SIZE = { width: 360, height: 640 };
const LARGE = { normal: '', large: 'html { -webkit-text-size-adjust: 130% !important; }', iphone: 'html { font-size: 22px !important; }' };
const GAPS = [150, 300];
const HOUR = 3_600_000;
const PERSON = testPerson(STAND_IN_WORKER).id;
const PUNCHES = `phoenix-punches:${PERSON}`;
const JSON_ANSWER = { contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' } };

const ago = (hours) => new Date(Date.now() - hours * HOUR).toISOString();
const stored = (id, more) => punch({ id, state: 'stored', officeId: `office-${id}`, sentAt: more.at, lookSent: null, place: null, ...more });
const shiftIn = (hours) => stored('in', { at: ago(hours) });
const out = (hours, reason = 'shift_end') => stored('out', { at: ago(hours), action: 'out', reason, inId: 'in', inIdSent: 'in' });
const NOTE = () => punch({ id: 'note', action: 'out', reason: 'note_missed', look: 'missed', at: ago(1), place: null, unsigned: 'a-visit' });
const LOST = () => ({ [`phoenix-lost:${PERSON}`]: [{ id: 'gone', at: ago(5), reason: 'break_end', job: JOB_A.id }] });

/** The buttons that make a punch with one tap, and the punch each makes. "Clock out" and what else asks twice make none. */
const ONE_TAP = {
  'clock.start': 'shift_start', 'clock.takeBreak': 'break_start', 'clock.resume': 'break_end', 'clock.restart': 'shift_start', 'clock.switchTo': 'switch',
  'clock.oldBreakDone': 'shift_end', 'clock.oldBreakMissed': 'shift_end', 'clock.oldBreakNow': 'break_end', 'missed.break': 'note_break', 'missed.other': 'note_missed',
};

/** `jobs`: the day's schedule. Without one, "Clock in" on Today starts the job worked last. `then`: what the worker did before the double tap. */
const STATES = {
  in: { screens: ['home', 'clock', 'log'], punches: () => [shiftIn(2)] },
  out: { screens: ['home', 'clock', 'log'], punches: () => [shiftIn(30), out(22)] },
  scheduled: { screens: ['home', 'clock'], punches: () => [], jobs: true },
  break: { screens: ['home', 'clock'], punches: () => [shiftIn(4), out(0.2, 'break_start')] },
  earlier: { screens: ['home', 'clock'], punches: () => [shiftIn(25)] },
  'old-break': { screens: ['home', 'clock'], punches: () => [shiftIn(30), out(26, 'break_start')] },
  elsewhere: { screens: ['home', 'clock'], punches: () => [], clock: () => ({ status: 'in', since: ago(2), job_id: JOB_A.id, in_client_id: 'on-another-phone' }) },
  confirm: { screens: ['home', 'clock', 'log'], punches: () => [shiftIn(2), NOTE()] },
  lost: { screens: ['home', 'clock', 'log'], punches: () => [shiftIn(2)], kept: LOST },
  switching: { screens: ['clock'], punches: () => [shiftIn(2)], then: ({ press }) => press('clock.switch') },
  'switching-on-break': { screens: ['clock'], punches: () => [shiftIn(4), out(0.2, 'break_start')], then: ({ press }) => press('clock.resumeOther') },
  restarting: { screens: ['clock'], punches: () => [shiftIn(25)], then: ({ press }) => press('clock.forgotOut') },
  'job-chosen': { screens: ['clock'], punches: () => [shiftIn(30), out(22)], then: ({ page, t }) => page.getByLabel(t('job.type')).fill('TEST-1002') },
  'missed-open': { screens: ['home', 'clock'], punches: () => [shiftIn(2)], then: ({ press }) => press('missed.open') },
  'missed-told': { screens: ['home', 'clock'], punches: () => [shiftIn(2)], then: async ({ press, pass }) => { await press('missed.open'); await pass(SETTLE_MS); await press('missed.break'); await pass(DOUBLE_TAP_MS); } },
  settings: { screens: ['home', 'clock', 'log'], punches: () => [shiftIn(2)], then: ({ press }) => press('settings.title') },
  'settings-out': { screens: ['home', 'clock'], punches: () => [shiftIn(30), out(22)], then: ({ press }) => press('settings.title') },
  // The words above the menu, each time over a different set of buttons. They are there because the punch before was a moment ago.
  'answer-in': { screens: ['home', 'clock'], punches: () => [shiftIn(4), out(1, 'break_start')], then: ({ words }) => words('clock.resume', 'clock.takeBreak'), only: 'sync.ok' },
  'answer-break': { screens: ['home', 'clock'], punches: () => [shiftIn(2)], then: ({ words }) => words('clock.takeBreak', 'clock.resume'), only: 'sync.ok' },
  'answer-out': {
    screens: ['home'], punches: () => [shiftIn(2)], only: 'sync.ok',
    then: async ({ press, pass, words }) => { await press('clock.stop'); await pass(PAUSE_MS); await words('home.tapAgainOut', 'clock.start'); },
  },
};

async function phone(browser, { lang, text }) {
  const t = (key, values) => translate(lang, key, values);
  const office = createStandIn({ connected: true });
  const port = await office.listen(0);
  const context = await browser.newContext({
    viewport: SIZE, isMobile: true, hasTouch: true, timezoneId: 'America/Denver', serviceWorkers: 'block', locale: lang === 'es' ? 'es-MX' : 'en-US',
    geolocation: { latitude: 33.45, longitude: -112.07, accuracy: 9 }, permissions: ['geolocation'],
  });
  context.setDefaultTimeout(15_000);
  const faults = [];
  await context.addInitScript((worker) => { globalThis.phoenixTestWorker = worker; }, STAND_IN_WORKER);
  await context.addInitScript((css) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    document.addEventListener('DOMContentLoaded', () => { document.adoptedStyleSheets = [sheet]; });
  }, LARGE[text]);
  let scheduled = false;
  await context.route(`${GATEWAY}/**`, (route) => (
    route.request().url().includes('/v1/sf/jobs') && !scheduled && route.request().method() === 'GET'
      ? route.fulfill({ ...JSON_ANSWER, status: 404, body: '{}' })
      : route.continue({ url: route.request().url().replace(GATEWAY, `http://127.0.0.1:${port}`) })
  ));
  const page = await context.newPage();
  page.on('pageerror', (error) => faults.push(error.message));
  await page.clock.install();
  await page.goto(APP);

  const pass = async (ms) => {
    await page.clock.fastForward(ms + 50);
    await page.waitForTimeout(30);
  };
  const named = (key) => page.locator('button:visible').filter({ hasText: t(key) }).or(page.getByRole('button', { name: t(key), exact: true })).first();
  const press = async (key) => { await named(key).tap(); };
  const did = async () => (await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]'), PUNCHES)).filter(({ id }) => !['in', 'out', 'note'].includes(id)).map(({ reason }) => reason);
  const words = async (first, next) => {
    await press(first);
    await named(next).waitFor();
    await press(next);
    await page.locator('.press-answer .sync-row').waitFor();
    // The rule against two punches in a row is over, and the words still stand.
    await pass(DOUBLE_TAP_MS);
  };

  /** Opens the app in that state, with nothing on its way and the buttons ready to take a press. */
  const open = async (state, screen) => {
    const { punches, kept = () => ({}), clock = null, jobs = false, then } = STATES[state];
    const seed = punches();
    office.reset();
    office.state.connected = true;
    scheduled = jobs;
    const last = seed.filter((each) => each.state === 'stored').at(-1);
    if (last) office.state.lastPunch = { client_id: last.id, action: last.action, punched_at: last.at, job_id: last.job.id };
    office.state.clock = clock?.() ?? null;
    for (const each of seed) if (each.state === 'stored') office.keep(each);
    office.state.clockOff = await page.evaluate(() => Date.now()) - Date.now();
    await page.evaluate((all) => {
      localStorage.clear();
      sessionStorage.clear();
      sessionStorage.setItem('phoenix-test-identity', 'yes');
      for (const [key, value] of Object.entries(all)) localStorage.setItem(key, JSON.stringify(value));
    }, { [PUNCHES]: seed, ...kept() });
    const listed = page.waitForResponse((response) => response.url().includes('/v1/timeclock/punches'));
    await page.goto(screen === 'home' ? APP : `${APP}/?screen=${screen}`);
    await page.locator('main#main h1').first().waitFor();
    await listed;
    if (jobs) await page.getByText('Test Customer Beta').first().waitFor();
    if (clock) await page.locator('.missed-large').waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(40);
    await pass(SETTLE_MS);
    if (then) {
      await then({ page, t, press, pass, words });
      if (!STATES[state].only) await pass(SETTLE_MS);
    }
    return did();
  };

  /** Every button a finger can reach, in the order they stand in the page. */
  const buttons = () => page.evaluate(() => {
    const inside = document.querySelector('dialog[open]') ?? document;
    return [...inside.querySelectorAll('button, summary')].flatMap((element, index) => {
      const box = element.getBoundingClientRect();
      return element.disabled || box.width === 0 ? [] : [{ index, left: box.left, right: box.right, words: element.getAttribute('aria-label') ?? element.textContent.replace(/\s+/g, ' ').trim(), answer: element.closest('.press-answer') !== null, still: element.closest('.press-answer, dialog') !== null }];
    });
  });
  /** Puts a button on the screen, at `top` when that is asked for, and says where a finger meets it. */
  const reach = (index, top = null, x = null) => page.evaluate(([at, want, across]) => {
    const inside = document.querySelector('dialog[open]') ?? document;
    const element = [...inside.querySelectorAll('button, summary')][at];
    const middle = () => { const box = element.getBoundingClientRect(); return { x: across ?? box.left + box.width / 2, y: box.top + box.height / 2 }; };
    const free = ({ x: left, y }) => { const on = document.elementFromPoint(left, y); return on !== null && (on === element || element.contains(on)); };
    if (want !== null) window.scrollBy(0, middle().y - want);
    else if (!free(middle())) element.scrollIntoView({ block: 'center' });
    const place = middle();
    return free(place) && (want === null || Math.abs(place.y - want) < 20) ? place : null;
  }, [index, top, x]);
  /** Where the buttons that punch stand now. */
  const punching = () => page.evaluate((names) => [...document.querySelectorAll('main button')].flatMap((element) => {
    const first = element.querySelector('.btn-lines')?.firstChild?.textContent ?? element.textContent;
    const box = element.getBoundingClientRect();
    return names.includes(first.trim()) ? [{ words: first.trim(), left: box.left, right: box.right, y: box.top + box.height / 2 }] : [];
  }), Object.keys(ONE_TAP).map((key) => t(key)));
  const twice = async ({ x, y }, gap) => {
    await page.touchscreen.tap(x, y);
    await page.waitForTimeout(gap);
    const now = await punching();
    await page.touchscreen.tap(x, y);
    await page.waitForTimeout(200);
    return now;
  };
  return { t, page, faults, open, buttons, reach, twice, did, pass, press, punching, close: async () => { await context.close(); await office.close(); } };
}

/** What one tap on a button with these words may punch. */
const mayPunch = (t, words, before) => {
  const key = Object.keys(ONE_TAP).find((each) => words === t(each) || (each === 'clock.start' && words.startsWith(t(each)) && words !== t(each)));
  return key ? [...before, ONE_TAP[key]] : before;
};

/** Two taps on every button of one screen in one state. Gives how many were made, and what went wrong. */
async function walk(made, state, screen, label) {
  const { t, page, open, buttons, reach, twice, did, punching } = made;
  const wrong = [];
  let taps = 0;
  await open(state, screen);
  const all = (await buttons()).filter(({ words, answer }) => (STATES[state].only ? answer && words === t(STATES[state].only) : !answer));
  assert.ok(all.length > 0, `${label}: there are buttons`);
  const one = async (button, gap, target) => {
    const before = await open(state, screen);
    let place = await reach(button.index, target?.y ?? null, target?.x ?? null);
    if (target?.under) {
      // The words and the settings stay where they are, and the page is scrolled until the button lies under them.
      place = await reach(button.index);
      const lies = await page.evaluate(([y, name]) => {
        const find = () => [...document.querySelectorAll('main button')].find((each) => each.textContent.trim().startsWith(name))?.getBoundingClientRect();
        const box = find();
        if (!box) return false;
        window.scrollBy(0, box.top + box.height / 2 - y);
        const after = find();
        return after.top < y && after.bottom > y;
      }, [place.y, target.under]);
      if (!lies) return [];
    }
    if (!place) return [];
    const now = await twice(place, gap);
    taps += 1;
    const after = await did();
    const may = mayPunch(t, button.words, before);
    if (after.length > may.length || (after.length > before.length && String(after) !== String(may))) {
      wrong.push(`${label}: two taps on "${button.words}", ${gap} ms apart${target ? `, with "${target.words}" where the second lands` : ''}: ${after.slice(before.length).join(', ')}`);
      await page.screenshot({ path: join(SHOTS, `${label.replaceAll(' ', '-')}-${taps}.png`) });
    }
    return now;
  };
  for (const button of all) {
    const now = await one(button, GAPS[0], null);
    if (button.still) {
      await open(state, screen);
      for (const target of await punching()) for (const gap of GAPS) await one(button, gap, { under: target.words, words: target.words });
      continue;
    }
    for (const target of now) {
      const [left, right] = [Math.max(button.left, target.left) + 6, Math.min(button.right, target.right) - 6];
      if (left >= right) continue;
      for (const gap of GAPS) await one(button, gap, { words: target.words, y: target.y, x: (left + right) / 2 });
    }
  }
  return { taps, wrong };
}

/** One tap where OK was, just after the words went by themselves. */
async function late(made, state, screen, label) {
  const { page, open, did, pass, punching, press, t } = made;
  const wrong = [];
  let taps = 0;
  await open(state, screen);
  for (const target of await punching()) {
    const before = await open(state, screen);
    const ok = await page.locator('.press-answer button').boundingBox();
    const y = ok.y + ok.height / 2;
    const place = await page.evaluate(([at, name]) => {
      const find = () => [...document.querySelectorAll('main button')].find((each) => each.textContent.trim().startsWith(name)).getBoundingClientRect();
      window.scrollBy(0, find().top + find().height / 2 - at);
      const box = find();
      return box.top < at && box.bottom > at ? { x: box.left + box.width / 2, y: at } : null;
    }, [y, target.words]);
    if (!place) continue;
    await pass(ANSWER_MS - DOUBLE_TAP_MS);
    await page.locator('.press-answer .sync-row').waitFor({ state: 'detached' });
    await page.touchscreen.tap(place.x, place.y);
    await page.waitForTimeout(200);
    taps += 1;
    const after = await did();
    if (after.length > before.length) wrong.push(`${label}: a tap just after the words went by themselves, on "${target.words}": ${after.slice(before.length).join(', ')}`);
    else {
      await page.getByText(t('clock.notTaken')).waitFor();
      await pass(SETTLE_MS);
      const key = Object.keys(ONE_TAP).find((each) => t(each) === target.words);
      await press(key);
      await page.waitForTimeout(200);
      if ((await did()).length !== before.length + 1) wrong.push(`${label}: a press on purpose on "${target.words}", a second later, was not taken`);
    }
  }
  return { taps, wrong };
}

await mkdir(SHOTS, { recursive: true });
if (!process.env.DOUBLE_TAP_BUILD) {
  await rm(BUILD, { recursive: true, force: true });
  const built = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', 'tests/browser/vite.config.js'], {
    cwd: root, env: { ...process.env, TEST_API_BASE: GATEWAY, TEST_APP_DIR: BUILD }, encoding: 'utf8',
  });
  assert.equal(built.status, 0, built.stderr);
}
const server = spawn(process.execPath, ['tests/browser/serve.js', BUILD, String(PORT + 1), GATEWAY], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((ready) => { server.stdout.once('data', ready); });
const only = process.env.ONLY?.split(',');
const states = process.env.STATES?.split(',') ?? Object.keys(STATES);
const browser = await chromium.launch();
const failed = [];
let taps = 0;
const plan = Object.keys(LARGE).flatMap((text) => ['en', 'es'].map((lang) => ({ text, lang, name: text === 'normal' ? lang : `${lang}-${text}` })))
  .filter(({ name }) => !only || only.includes(name))
  .flatMap((view) => states.flatMap((state) => STATES[state].screens.flatMap((screen) => [walk, ...(STATES[state].only ? [late] : [])].map((run) => ({ ...view, state, screen, run })))));
/** Each walk has a phone of its own, a few at a time. */
await Promise.all(Array.from({ length: Number(process.env.AT_ONCE) || 4 }, async () => {
  for (let next = plan.shift(); next; next = plan.shift()) {
    const { name, lang, text, state, screen, run } = next;
    const label = `${name} ${state} ${screen}`;
    const made = await phone(browser, { lang, text });
    try {
      const result = await run(made, state, screen, label);
      taps += result.taps;
      failed.push(...result.wrong, ...made.faults.map((fault) => `${label}: ${fault}`));
    } catch (error) {
      failed.push(`${label} stopped: ${error.message.split('\n')[0]}`);
      await made.page.screenshot({ path: join(SHOTS, `${label.replaceAll(' ', '-')}-stopped.png`) }).catch(() => undefined);
    } finally {
      await made.close();
    }
  }
}));
await browser.close();
server.kill();
console.log(`${taps} double taps, ${failed.length} went wrong${failed.length ? `:\n${failed.join('\n')}` : ''}`);
process.exit(failed.length ? 1 : 0);
