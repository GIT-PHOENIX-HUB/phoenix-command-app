// The third review's fixes that a person sees, in the real app in a browser at phone size with touch, in English and
// Spanish, against a real local gateway. The full phone here is a browser whose storage really is full.
// Needs: npm run build:test, tests/browser/serve.js and tests/live/serve_gateway.py running.
// PLAYWRIGHT=<folder of an installed playwright package> APP=http://127.0.0.1:9352
// GATEWAY=http://127.0.0.1:9351 DATA=<the gateway's data folder> SHOTS=<folder> node tests/browser/third-review.js
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { createGatewayClient } from '../../src/api/client.ts';
import { dayKey } from '../../src/field/worktime.ts';
import { translate } from '../../src/i18n/text.ts';
import { JOB_A, punch } from '../helpers.js';
import { patient } from './patient.js';

const { PLAYWRIGHT, APP, GATEWAY, DATA, SHOTS } = process.env;
const { chromium } = (await import(pathToFileURL(join(PLAYWRIGHT, 'index.js')).href)).default;
await mkdir(SHOTS, { recursive: true });
const { workers, reviewer } = JSON.parse(await readFile(join(DATA, 'tokens.json'), 'utf8'));
const office = createGatewayClient({ base: GATEWAY });
const HOUR = 3_600_000;
const ago = (hours) => new Date(Date.now() - hours * HOUR).toISOString();
/** Longer than the guard against two punches in a row. */
const REST_MS = 3_300;

/** The flags beside this worker in the office's own list. */
async function officeFlags(worker) {
  const answer = await fetch(`${GATEWAY}/v1/field/export?from=${dayKey(new Date(Date.now() - 48 * HOUR))}&to=${dayKey(new Date(Date.now() + 24 * HOUR))}`, { headers: { Authorization: `Bearer ${reviewer.token}` } });
  return (await answer.json()).rows.filter((row) => row.worker_id.endsWith(worker.id)).flatMap((row) => row.flags);
}
async function until(check, what) {
  for (let tries = 0; tries < 40; tries += 1) {
    if (await check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 250); });
  }
  assert.fail(what);
}

/** Fills this browser's storage to the last character, as photos and notes of other apps would. */
const fillStorage = () => {
  let count = 0;
  for (let size = 1 << 20; size >= 1; size >>= 1) {
    try {
      for (;;) { localStorage.setItem(`filler-${count}`, 'x'.repeat(size)); count += 1; }
    } catch {
      // No room for this much. A smaller piece may still fit.
    }
  }
};

async function walk(browser, lang, workersFrom) {
  const t = (key, values) => translate(lang, key, values);
  const before = (key, mark) => t(key, { [mark]: 'X#X' }).split('X#X')[0];
  let used = workersFrom;
  const phone = async (prepare, given) => {
    const worker = workers[used];
    used += 1;
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, timezoneId: 'America/Denver',
      locale: lang === 'es' ? 'es-MX' : 'en-US', geolocation: { latitude: 39.7, longitude: -104.9, accuracy: 9 }, permissions: ['geolocation'],
    });
    await context.addInitScript((each) => { globalThis.phoenixTestWorker = each; }, worker);
    if (prepare) await context.addInitScript(prepare, given);
    const faults = [];
    context.on('page', (page) => page.on('pageerror', (error) => faults.push(error.message)));
    const page = await context.newPage();
    const open = async (on = page) => {
      await on.goto(APP);
      await on.getByRole('button', { name: t('app.signIn'), exact: true }).tap();
      await on.getByRole('button', { name: t('nav.clock'), exact: true }).first().tap();
    };
    const close = async () => { await context.close(); assert.deepEqual(faults, []); };
    return { worker, context, page, open, close, button: (name, on = page) => on.getByRole('button', { name, exact: true }) };
  };
  const shot = (page, name) => page.screenshot({ path: join(SHOTS, `third-${lang}-${name}.png`), fullPage: true });
  const clockIn = async (page) => {
    await page.getByLabel(t('job.type')).fill(JOB_A.id);
    await page.getByRole('button', { name: t('clock.start'), exact: true }).tap();
    await page.locator('.face-in').waitFor();
  };
  const clockOut = async (page) => {
    // Buttons that have just changed by themselves take no press for a second: see src/field/steady.ts.
    await page.locator('.settling').first().waitFor({ state: 'detached' });
    await page.getByRole('button', { name: t('clock.stop'), exact: true }).tap();
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: t('home.tapAgainOut'), exact: true }).tap();
  };
  const noSignal = (context) => context.route(`${GATEWAY}/**`, (route) => route.abort());
  const signal = (context) => context.unroute(`${GATEWAY}/**`);

  const parts = {
    // 1. Clocked in on one phone, out on another that was never used and is three hours slow.
    'slow-clock': async () => {
      const slow = (ms) => {
        const Real = Date;
        globalThis.Date = class extends Real {
          constructor(...given) { if (given.length === 0) super(Real.now() - ms); else super(...given); }

          static now() { return Real.now() - ms; }
        };
      };
      const { worker, page, open, close } = await phone(slow, 3 * HOUR);
      await office.sendPunch(punch({ id: `slow-in-${lang}`, at: ago(9), place: null }), worker.token);
      await open();
      await page.locator('.face-in').waitFor();
      await clockOut(page);
      await until(async () => (await officeFlags(worker)).includes('phone_clock'), 'the office gets the "phone clock" mark');
      await page.getByText(t('reason.note_clock')).first().waitFor();
      await shot(page, 'slow-clock');
      await close();
    },

    // 2. A second phone with old information and no signal says "Clocked out". The worker says a break was missed.
    'second-phone': async () => {
      const { worker, context, page, open, close, button } = await phone();
      await open();
      await page.locator('.face-out').waitFor();
      await office.sendPunch(punch({ id: `other-in-${lang}`, at: ago(3), place: null }), worker.token);
      await noSignal(context);
      await button(t('missed.open')).tap();
      await shot(page, 'what-is-missing');
      await button(t('missed.break')).tap();
      await page.getByText(before('missed.done', 'time')).first().waitFor();
      await page.locator('.face-out').waitFor();
      await shot(page, 'break-noted');
      await signal(context);
      await page.reload();
      await until(async () => (await officeFlags(worker)).includes('phone_missed'), 'the office sees that a break was missed');
      const status = await office.clockStatus(worker.token);
      assert.deepEqual([status.status, status.inId], ['in', `other-in-${lang}`], 'the note ends no shift');
      await page.getByRole('button', { name: t('nav.home'), exact: true }).first().tap();
      await button(t('missed.open')).waitFor();
      await shot(page, 'today');
      await close();
    },

    // 3. A phone whose storage is full keeps the shift, and a punch made without a signal, over the app being closed.
    'full-phone': async () => {
      const { worker, context, page, open, close, button } = await phone();
      await open();
      await page.evaluate(fillStorage);
      assert.equal(await page.evaluate(() => { try { localStorage.setItem('one-more', 'x'.repeat(200)); return 'room'; } catch (error) { return error.name; } }), 'QuotaExceededError');
      await clockIn(page);
      await until(async () => (await office.clockStatus(worker.token)).status === 'in', 'the clock-in reached the office');
      await noSignal(context);
      await page.waitForTimeout(REST_MS);
      await button(t('clock.takeBreak')).tap();
      await page.locator('.face-break').waitFor();
      assert.equal(await page.locator('.sync-unkept').count(), 0, 'the phone kept it');
      await page.close();
      const again = await context.newPage();
      await open(again);
      await again.locator('.face-break').waitFor();
      await shot(again, 'full-phone-still-knows');
      await signal(context);
      await again.reload();
      await until(async () => (await office.clockStatus(worker.token)).status === 'break', 'the break reached the office after all');
      await close();
    },

    // 4. A phone that takes no write at all: nothing on the screen looks finished until the punch is saved.
    'not-saved': async () => {
      const { context, page, open, close } = await phone(() => {
        const { setItem } = Storage.prototype;
        Storage.prototype.setItem = function dead(key, value) {
          if (sessionStorage.getItem('dead') && /^phoenix-(punches|reserve)/.test(key)) throw new DOMException('full', 'QuotaExceededError');
          return setItem.call(this, key, value);
        };
      });
      await open();
      await clockIn(page);
      await page.waitForTimeout(REST_MS);
      await page.evaluate(() => sessionStorage.setItem('dead', 'yes'));
      await noSignal(context);
      await clockOut(page);
      await page.locator('.face-unsaved').waitFor();
      assert.equal(await page.getByText(t('clock.out'), { exact: true }).count(), 0, 'no finished-looking "Clocked out"');
      await shot(page, 'not-saved-clock');
      await page.getByRole('button', { name: t('nav.home'), exact: true }).first().tap();
      await page.locator('.timecard-unsaved').waitFor();
      assert.equal(await page.getByText(t('clock.out'), { exact: true }).count(), 0);
      await shot(page, 'not-saved-today');
      await signal(context);
      await page.getByRole('button', { name: t('sync.sendNow'), exact: true }).tap();
      await page.locator('.timecard-out').waitFor();
      await close();
    },

    // 5. The office fails on one punch every time, and will not take another as written.
    'office-fails': async () => {
      const { worker, context, page, open, close, button } = await phone();
      let status = 500;
      await context.route(`${GATEWAY}/v1/timeclock`, async (route) => {
        const sent = route.request().postDataJSON();
        if (sent?.reason !== 'break_start') return route.continue();
        return route.fulfill({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ error: { code: 'MADE_UP', message: 'made up' } }) });
      });
      await open();
      await clockIn(page);
      await page.locator('.rows .badge-stored').waitFor();
      assert.equal(await page.locator('.hand-in').count(), 0, 'everything is stored');
      await page.waitForTimeout(REST_MS);
      await button(t('clock.takeBreak')).tap();
      for (let round = 0; round < 3; round += 1) {
        await page.waitForTimeout(700);
        if (await page.locator('.hand-in').count()) break;
        await button(t('sync.sendNow')).tap();
      }
      await page.locator('.hand-in').getByText(before('clock.handInNow', 'times')).waitFor();
      await shot(page, 'office-keeps-failing');
      status = 422;
      await button(t('sync.sendNow')).tap();
      await until(async () => (await officeFlags(worker)).includes('phone_missed'), 'the office gets a note about the punch it would not take');
      await page.locator('.hand-in').getByText(before('clock.handInNow', 'times')).waitFor();
      await shot(page, 'office-refused');
      await close();
    },
  };
  await Promise.all(Object.entries(parts).map(async ([name, part]) => {
    try {
      await part();
    } catch (error) {
      error.message = `${lang}, ${name}: ${error.message}`;
      throw error;
    }
  }));
  console.log(`ok: the third review's fixes on the screen, ${lang}`);
}

const browser = patient(await chromium.launch());
try {
  await walk(browser, 'en', 30);
  await walk(browser, 'es', 35);
} finally {
  await browser.close();
}
