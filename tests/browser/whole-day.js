// One whole working day on the crew phone, as a worker would walk it: opened with no signal, clock in, switch job, lunch,
// a long daily log with a photo, the phone dies and is opened again, clock out, the signal returns, and last week.
// In English and Spanish, 360 and 390 pixels wide, with normal text, with large text as Android makes it (every size
// scaled, the space around it not), and with large text as an iPhone makes it (the root size, and all that follows it).
//
//   node tests/browser/whole-day.js                     all of them
//   ONLY=es-360-large node tests/browser/whole-day.js   one of them, so they can run at the same time
//
// It builds the app with the made-up worker, starts the stand-in gateway, and leaves its pictures in .run/whole-day/.
// The large text is put in by the test. Whether a real phone's setting reaches the app can only be seen on a phone.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SETTLE_MS } from '../../src/field/steady.ts';
import { dayStart, weekStart } from '../../src/field/worktime.ts';
import { formatter, translate } from '../../src/i18n/text.ts';
import { punch } from '../helpers.js';
import { testPerson } from './identity.js';
import { tapTwice } from './review.js';
import { STAND_IN_WORKER, createStandIn } from './stand-in-gateway.js';
import { patient } from './patient.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ? join(process.env.PLAYWRIGHT, 'index.js') : 'playwright');

const FIRST_PORT = Number(process.env.WHOLE_DAY_PORT) || 9371;
const GATEWAY = `http://127.0.0.1:${FIRST_PORT}`;
const APP = `http://127.0.0.1:${FIRST_PORT + 1}`;
const BUILD = resolve(root, `.run/whole-day-app-${FIRST_PORT}`);
const SHOTS = resolve(root, process.env.SHOTS || '.run/whole-day');
const SCALE = Number(process.env.SCALE) || 1;
const LARGE = { normal: '', large: 'html { -webkit-text-size-adjust: 130% !important; }', iphone: 'html { font-size: 22px !important; }' };
/** Longer than the guard against clocking in and straight out again. */
const REST_MS = 3_200;
const HOUR = 3_600_000;
const LOOK = process.env.LOOK === '1';

const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const LONG = {
  en: 'Pulled 12/2 to the kitchen and both baths. Set nine boxes on the second floor and drilled the top plates. Waited an hour for the plumber to move a drain. Panel is set and labeled, feeders are not landed yet. '.repeat(4).trim(),
  es: 'Jalé cable 12/2 a la cocina y a los dos baños. Puse nueve cajas en el segundo piso y taladré las soleras de arriba. Esperé una hora a que el plomero moviera un desagüe. El panel está puesto y marcado, faltan los alimentadores. '.repeat(4).trim(),
};

/** What this phone kept of last week: a whole day, and a day whose clock-out reached the office only this week. */
function lastWeek() {
  const monday = dayStart(weekStart(new Date()), -7);
  const at = (day, hour) => new Date(dayStart(monday, day).getTime() + hour * HOUR).toISOString();
  const stored = (id, more, flags = []) => punch({ id, state: 'stored', sentAt: at(6, 1), officeId: `office-${id}`, officeFlags: flags, lookSent: null, ...more });
  return [
    stored('w-1', { at: at(1, 7) }),
    stored('w-2', { at: at(1, 15.5), action: 'out', reason: 'shift_end', inId: 'w-1', inIdSent: 'w-1' }),
    stored('w-3', { at: at(4, 7) }),
    stored('w-4', { at: at(4, 16), action: 'out', reason: 'shift_end', inId: 'w-3', inIdSent: 'w-3' }, ['sent_late']),
  ];
}

async function day(browser, standIn, { lang, width, text, label }) {
  const t = (key, values) => translate(lang, key, values);
  const format = formatter(lang);
  const count = (kind, n) => t(`count.${kind}${n === 1 ? 'One' : 'Many'}`, { count: n });
  /** The one line about what waits, in full. */
  const line = async (key, what = '') => {
    const words = t(`way.${key}`, { what });
    await page.locator('.sync-way', { hasText: words }).waitFor({ timeout: 8_000 }).catch(async () => {
      assert.equal((await page.locator('.sync-way').allInnerTexts()).join(' | '), words, `${label}: the line about what waits`);
    });
  };
  const height = width === 360 ? 640 : 844;
  const faults = [];
  const kept = lastWeek();
  standIn.reset();
  standIn.state.connected = true;
  for (const each of kept) standIn.keep(each);

  const context = await browser.newContext({
    viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: SCALE,
    timezoneId: 'America/Denver', locale: lang === 'es' ? 'es-MX' : 'en-US', colorScheme: 'light',
    geolocation: { latitude: 33.45, longitude: -112.07, accuracy: 9 }, permissions: ['geolocation', 'clipboard-read', 'clipboard-write'],
  });
  await context.addInitScript((worker) => { globalThis.phoenixTestWorker = worker; }, STAND_IN_WORKER);
  await context.addInitScript(([key, value]) => { if (location.protocol !== 'about:' && !localStorage.getItem(key)) localStorage.setItem(key, value); }, [`phoenix-punches:${testPerson(STAND_IN_WORKER).id}`, JSON.stringify(kept)]);
  await context.addInitScript((css) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    document.addEventListener('DOMContentLoaded', () => { document.adoptedStyleSheets = [sheet]; });
  }, LARGE[text]);
  context.on('page', (each) => each.on('pageerror', (error) => faults.push(error.message)));

  context.setDefaultTimeout(8_000);
  let page;
  let shots = 0;
  const button = (name) => page.getByRole('button', { name, exact: true });
  const tab = async (key, title) => {
    await page.getByRole('navigation').getByRole('button', { name: t(key), exact: true }).tap();
    if (title) await page.getByRole('heading', { level: 1, name: t(title), exact: true }).waitFor();
  };
  /** Looks at the screen the way the brief asks: nothing cut off or too wide, and every target at least 48 pixels. */
  const look = async (name) => {
    shots += 1;
    const file = `${label}-${String(shots).padStart(2, '0')}-${name}`;
    await page.screenshot({ path: join(SHOTS, `${file}-top.png`) });
    await page.screenshot({ path: join(SHOTS, `${file}.png`), fullPage: true });
    const found = await page.evaluate(() => {
      const seen = (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
      const name = (element) => (element.textContent.trim() || element.getAttribute('aria-label') || element.type || element.tagName).slice(0, 40);
      const targets = [...document.querySelectorAll('button, a[href], input:not([type=radio]):not([type=checkbox]):not([type=file]), textarea, summary, .choice-row label, .check, .file-input')]
        .filter((element) => seen(element) && !element.classList.contains('skip'));
      const cut = [...document.querySelectorAll('button, h1, h2, .badge, .face-status, .timecard-status, .tab span')]
        .filter((element) => seen(element) && !element.classList.contains('sr-only') && element.clientWidth > 0 && getComputedStyle(element).display !== 'inline'
          && (element.scrollWidth > element.clientWidth + 1 || (element.matches('.face-status, .timecard-status') && element.scrollHeight > element.clientHeight + 6)));
      return {
        wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        small: targets.map((element) => ({ name: name(element), box: element.getBoundingClientRect() }))
          .filter(({ box }) => box.width > 1 && (box.height < 47.5 || box.width < 47.5))
          .map(({ name: text, box }) => `${text} ${Math.round(box.width)}x${Math.round(box.height)}`),
        cut: cut.map(name),
      };
    });
    const trouble = [found.wide > 0 && `${found.wide}px too wide`, found.small.length && `under 48px: ${found.small.join(', ')}`, found.cut.length && `cut off: ${found.cut.join(', ')}`].filter(Boolean);
    if (LOOK) { if (trouble.length) console.log(`${file}: ${trouble.join('; ')}`); return; }
    assert.deepEqual(trouble, [], file);
  };
  const rest = () => page.waitForTimeout(REST_MS);
  /** Opens the app anew, as after a dead battery: nothing of the sign-in is left. */
  const open = async ({ signal }) => {
    page = await context.newPage();
    await page.goto(APP);
    if (!signal) { await context.setOffline(false); await context.setOffline(true); }
  };

  try {
    // The day before: the app was opened once with a signal, so this phone knows the worker and can open without one.
    await open({ signal: true });
    await button(t('app.signIn')).tap();
    await page.locator('.timecard').waitFor();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    if (text === 'large') {
      const size = await page.locator('.date').evaluate((element) => { const range = document.createRange(); range.selectNodeContents(element); return range.getBoundingClientRect().height; });
      assert.ok(size > 24, `${label}: the text really is larger, ${size}px`);
    }
    await line('atOffice');
    await look('today-before-work');
    await tab('nav.clock', 'clock.title');
    await page.getByText(t('late.lastWeek')).waitFor();
    await page.waitForTimeout(SETTLE_MS + 300); // The day's jobs changed the button on Today, and no press is taken for a moment.
    await look('clock-this-week');
    await page.getByRole('button', { name: t('clock.lastWeek'), exact: true }).tap();
    await page.getByRole('heading', { name: t('clock.punchesLast') }).waitFor();
    assert.equal(await page.locator('.rows .row-top').count(), 4, `${label}: last week's punches`);
    assert.equal(await page.locator('.rows .late-line').count(), 1, `${label}: the late one is marked`);
    await page.getByText(t('late.help')).waitFor();
    assert.deepEqual(await page.locator('.week li strong').allInnerTexts(), ['0 h 00 m', '8 h 30 m', '0 h 00 m', '0 h 00 m', '9 h 00 m', '0 h 00 m', '0 h 00 m', '17 h 30 m']);
    assert.equal(await page.getByRole('button', { name: t('problem.retry') }).count(), 0, 'read only');
    await look('clock-last-week');
    await button(t('clock.copy')).tap();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.ok(copied.includes(format.dayMonth(dayStart(weekStart(new Date()), -7))), `${label}: a copy says which week`);
    await page.close();

    // Morning, no signal.
    await context.setOffline(true);
    await open({ signal: false });
    await button(t('app.workOffline', { name: 'Sample Tech' })).waitFor();
    await look('open-no-signal');
    await button(t('app.workOffline', { name: 'Sample Tech' })).tap();
    await page.locator('.timecard').waitFor();
    await look('today-no-signal');
    await page.locator('.timecard').getByRole('button', { name: t('clock.start'), exact: true }).tap();
    await page.getByRole('heading', { level: 1, name: t('clock.title') }).waitFor();
    await line('noSignalNothing');
    await button(t('clock.start')).tap();
    await page.getByText(t('clock.rule.job_needed')).waitFor();
    await look('clock-choose-job');
    await page.getByLabel(t('job.type')).fill('TEST-1001');
    await button(t('clock.start')).tap();
    await page.locator('.face-in').waitFor();
    await line('noSignalSignIn', count('punch', 1));
    assert.equal(await page.evaluate(() => document.activeElement.id), 'main', `${label}: a screen reader goes on from the new status`);
    await look('clocked-in');

    // Another job, then lunch.
    await rest();
    await button(t('clock.switch')).tap();
    const title = page.getByRole('heading', { name: t('job.choose') });
    assert.equal(await title.evaluate((element) => element === document.activeElement), true, `${label}: the choice of a job is read first`);
    const { y } = await title.boundingBox();
    const strip = await page.locator('.unsigned').boundingBox();
    assert.ok(y >= strip.y + strip.height - 1 && y < height / 2, `${label}: the choice of a job is in view, at ${y}`);
    await look('switch-job');
    await page.getByLabel(t('job.type')).fill('TEST-1002');
    await button(t('clock.switchTo')).tap();
    await page.locator('.face-job', { hasText: 'TEST-1002' }).waitFor();
    await rest();
    await tab('nav.home');
    await button(t('clock.takeBreak')).tap();
    await page.locator('.timecard-break').waitFor();
    await look('lunch');
    await rest();
    await button(t('clock.resume')).tap();
    await page.locator('.timecard-in').waitFor();
    await look('after-lunch');

    // The log, not finished when the phone dies.
    await tab('nav.log', 'log.title');
    assert.equal(await page.getByLabel(t('job.type')).inputValue(), 'TEST-1002', `${label}: the log is about the job worked on`);
    await look('log-empty');
    await page.getByLabel(t('log.work'), { exact: true }).fill(LONG[lang]);
    await page.locator('input[type=file]').setInputFiles([{ name: 'panel.png', mimeType: 'image/png', buffer: PHOTO }]);
    await page.locator('.photos img').waitFor();
    const box = await page.getByLabel(t('log.work'), { exact: true }).evaluate((area) => area.scrollHeight - area.clientHeight);
    assert.ok(box <= 1, `${label}: ${box}px of the log is out of sight`);
    await look('log-long');
    await page.close();

    // Opened again, still no signal.
    await open({ signal: false });
    await button(t('app.workOffline', { name: 'Sample Tech' })).tap();
    await page.locator('.timecard-in').waitFor();
    await line('noSignalSignIn', count('punch', 4));
    await page.getByText(t('log.hidden')).waitFor();
    await look('today-reopened');
    await tab('nav.log', 'log.title');
    await page.getByText(t('log.hidden')).waitFor();
    await look('log-reopened');
    await tab('nav.clock', 'clock.title');
    await rest();
    await tapTwice(page, t('clock.stop'), t('home.tapAgainOut'));
    await page.locator('.face-out').waitFor();
    await look('clocked-out');

    // The signal is back.
    await context.setOffline(false);
    await page.locator('.unsigned').getByRole('button').waitFor();
    await line('signIn', count('punch', 5));
    const whole = await page.locator('.unsigned-name').evaluate((name) => { const range = document.createRange(); range.selectNodeContents(name); return range.getClientRects().length; });
    assert.ok(whole <= 2, `${label}: the name is broken over ${whole} lines`);
    await look('signal-back');
    await page.locator('.unsigned').getByRole('button').tap();
    await page.getByRole('heading', { name: t('confirm.title') }).waitFor();
    await line('answer', count('punch', 5));
    await look('was-this-you');
    for (let left = await button(t('confirm.mine')).count(); left > 0; left -= 1) {
      await button(t('confirm.mine')).first().tap();
      await page.waitForFunction((count) => document.querySelectorAll('.confirm-one').length === count, left - 1);
    }
    await page.waitForFunction(() => document.querySelectorAll('.rows .badge-waiting').length === 0);
    await line('atOffice');
    await look('clock-at-the-office');
    await tab('nav.home');
    await page.locator('.tile-main', { hasText: t('home.finishLog') }).waitFor();
    await look('today-log-next');
    await tab('nav.log', 'log.title');
    await look('log-parked');
    await button(t('log.parkedOpen')).tap();
    assert.equal(await page.getByLabel(t('log.work'), { exact: true }).inputValue(), LONG[lang], `${label}: not a word of the log is lost`);
    await page.locator('.photos img').waitFor();
    await button(t('log.send')).tap();
    await page.getByText(t('log.needSigns')).waitFor();
    await look('log-missing');
    await page.getByLabel(t('log.hours'), { exact: true }).fill('8');
    await page.getByLabel(t('log.techSign')).check();
    await button(t('log.send')).tap();
    await page.locator('.message .badge-stored').waitFor();
    await look('log-sent');
    await line('atOffice');
    await tab('nav.home');
    await look('today-done');

    const sent = standIn.state.writes.filter((write) => write.path.startsWith('/v1/timeclock')).map((write) => write.sent);
    assert.deepEqual(sent.map((each) => each.reason ?? 'switch'), ['shift_start', 'switch', 'break_start', 'break_end', 'shift_end'], `${label}: every punch arrived once, in order`);
    assert.equal(standIn.state.writes.filter((write) => write.path === '/v1/dailylog').length, 1);
    assert.deepEqual(faults, []);
    console.log(`ok: ${label}, ${shots} screens`);
  } catch (error) {
    await page?.screenshot({ path: join(SHOTS, `${label}-stopped-here.png`), fullPage: true }).catch(() => undefined);
    throw new Error(`${label}: ${error.message}`, { cause: error });
  } finally {
    await context.close();
  }
}

await rm(BUILD, { recursive: true, force: true });
await mkdir(SHOTS, { recursive: true });
const built = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', 'tests/browser/vite.config.js'], {
  cwd: root, env: { ...process.env, TEST_API_BASE: GATEWAY, TEST_APP_DIR: BUILD }, encoding: 'utf8',
});
assert.equal(built.status, 0, built.stderr);
const standIn = createStandIn({ connected: true });
await standIn.listen(FIRST_PORT);
const server = spawn(process.execPath, ['tests/browser/serve.js', BUILD, String(FIRST_PORT + 1), GATEWAY], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((ready) => { server.stdout.once('data', ready); });
const only = process.env.ONLY?.split(',');
const failed = [];
const browser = patient(await chromium.launch());
for (const text of Object.keys(LARGE)) {
  for (const lang of ['en', 'es']) {
    for (const width of [360, 390]) {
      const label = `${lang}-${width}${text === 'normal' ? '' : `-${text}`}`;
      if (only && !only.includes(label)) continue;
      await day(browser, standIn, { lang, width, text, label }).catch((error) => { failed.push(label); console.error(error); });
    }
  }
}
await browser.close();
server.kill();
await standIn.close();
process.exit(failed.length ? 1 : 0);
