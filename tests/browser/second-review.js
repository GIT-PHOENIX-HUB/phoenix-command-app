// The second review's fixes that a person sees, in the real app in a browser at phone size, against a real local
// gateway with its next-morning clock-in. Needs: npm run build:test, tests/browser/serve.js and
// tests/live/serve_gateway.py running.
// PLAYWRIGHT=<folder of an installed playwright package> APP=http://127.0.0.1:9352
// GATEWAY=http://127.0.0.1:9351 DATA=<the gateway's data folder> SHOTS=<folder> node tests/browser/second-review.js
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { createGatewayClient } from '../../src/api/client.ts';
import { translate } from '../../src/i18n/text.ts';
import { JOB_A, JOB_B, punch } from '../helpers.js';
import { patient } from './patient.js';

const { PLAYWRIGHT, APP, GATEWAY, DATA, SHOTS } = process.env;
const { chromium } = (await import(pathToFileURL(join(PLAYWRIGHT, 'index.js')).href)).default;
await mkdir(SHOTS, { recursive: true });
const { workers } = JSON.parse(await readFile(join(DATA, 'tokens.json'), 'utf8'));
const office = createGatewayClient({ base: GATEWAY });
const ago = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
let used = 20; // The live checks and the full walk use the first ones.

const browser = patient(await chromium.launch());
try {
  for (const lang of ['en', 'es']) {
    const t = (key, values) => translate(lang, key, values);
    const phone = async () => {
      const worker = workers[used];
      used += 1;
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2, timezoneId: 'America/Denver',
        locale: lang === 'es' ? 'es-MX' : 'en-US', geolocation: { latitude: 39.7, longitude: -104.9, accuracy: 9 }, permissions: ['geolocation'],
      });
      await context.addInitScript((each) => { globalThis.phoenixTestWorker = each; }, worker);
      const page = await context.newPage();
      const open = async () => {
        await page.goto(APP);
        await page.getByRole('button', { name: t('app.signIn'), exact: true }).click();
        await page.getByRole('button', { name: t('nav.clock'), exact: true }).first().click();
      };
      return { worker, context, page, open, button: (name) => page.getByRole('button', { name, exact: true }) };
    };
    const shot = (page, name) => page.screenshot({ path: join(SHOTS, `${name}-${lang}.png`), fullPage: true });

    // Finding 8: the morning after a forgotten clock-out, both choices in plain words, and a new shift that starts.
    {
      const { worker, context, page, open, button } = await phone();
      const old = punch({ id: `forgot-${lang}`, at: ago(30) });
      assert.equal((await office.sendPunch(old, worker.token)).stored, true);
      await open();
      await page.getByRole('heading', { name: t('clock.restartTitle') }).waitFor();
      await button(t('clock.stop')).waitFor();
      await shot(page, 'morning-both-choices');
      // The buttons came with the office's word a moment ago, and take no press for a second: see src/field/steady.ts.
      await page.locator('.settling').first().waitFor({ state: 'detached' });
      await button(t('clock.forgotOut')).tap();
      await page.getByText(t('clock.restartHelp')).waitFor();
      await page.getByLabel(t('job.type')).fill(JOB_B.id);
      await shot(page, 'morning-new-shift');
      await button(t('clock.restart')).tap();
      await page.locator('.face-in').waitFor();
      await page.getByText(t('clock.leftOpen', { time: 'X' }).split('X')[0]).first().waitFor();
      await page.waitForTimeout(4_000);
      const status = await office.clockStatus(worker.token);
      assert.deepEqual([status.status, status.job, status.leftOpen.map((each) => each.id)], ['in', JOB_B.id, [old.id]]);
      await shot(page, 'morning-left-open');
      await context.close();
    }

    // Finding 4: the office has the worker on a break this phone knows nothing of. The phone says so and offers "Back to work".
    {
      const { worker, context, page, open, button } = await phone();
      await open();
      await page.getByLabel(t('job.type')).fill(JOB_A.id);
      await button(t('clock.start')).tap();
      await page.locator('.face-in').waitFor();
      await page.waitForTimeout(3_500);
      const status = await office.clockStatus(worker.token);
      assert.equal(status.status, 'in');
      // Pressed on another phone.
      await office.sendPunch(punch({ id: `elsewhere-${lang}`, action: 'out', reason: 'break_start', inId: status.inId, at: new Date().toISOString() }), worker.token);
      await page.reload();
      await page.getByRole('button', { name: t('nav.clock'), exact: true }).first().click();
      await page.locator('.face-break').waitFor();
      await button(t('clock.resume')).waitFor();
      assert.match(await page.locator('.clock-card').innerText(), new RegExp(t('clock.officeSays.break', { time: 'X' }).split('X')[0].slice(0, 20)));
      await shot(page, 'office-says-break');
      // Longer than the guard against two punches in a row.
      await page.waitForTimeout(3_300);
      await button(t('clock.resume')).tap();
      await page.locator('.face-in').waitFor();
      await page.waitForTimeout(3_500);
      assert.equal((await office.clockStatus(worker.token)).status, 'in');
      await context.close();
    }

    // Findings 2 and 6: each punch added without a sign-in is asked about by itself, with its time, kind and job.
    {
      const { worker, context, page, open, button } = await phone();
      await open();
      await page.getByLabel(t('job.type')).fill(JOB_A.id);
      await button(t('clock.start')).tap();
      await page.locator('.face-in').waitFor();
      await page.waitForTimeout(3_500);
      // The app is closed, not signed out. Somebody else takes a break and ends the day.
      const other = await context.newPage();
      await page.close();
      await other.goto(APP);
      await other.getByRole('button', { name: t('app.workOffline', { name: 'X' }).split('X')[0], exact: false }).click();
      await other.getByRole('button', { name: t('nav.clock'), exact: true }).first().click();
      await other.getByRole('button', { name: t('clock.takeBreak'), exact: true }).tap();
      await other.locator('.face-break').waitFor();
      await other.waitForTimeout(3_300);
      await other.getByRole('button', { name: t('clock.doneForDay'), exact: true }).tap();
      await other.waitForTimeout(800);
      await other.getByRole('button', { name: t('home.tapAgainOut'), exact: true }).tap();
      await other.locator('.face-out').waitFor();
      // The worker comes back and signs in.
      const back = await context.newPage();
      await other.close();
      await back.goto(APP);
      await back.getByRole('button', { name: t('app.signIn'), exact: true }).click();
      await back.getByRole('heading', { name: t('confirm.title') }).waitFor();
      const rows = back.locator('.confirm-one');
      assert.equal(await rows.count(), 2, 'both presses are asked about, each by itself');
      assert.match(await rows.nth(0).innerText(), new RegExp(t('reason.break_start')));
      assert.match(await rows.nth(1).innerText(), new RegExp(t('reason.shift_end')));
      await shot(back, 'was-this-you-each');
      await rows.nth(0).getByRole('button', { name: t('confirm.notMine'), exact: true }).tap();
      await back.locator('.confirm-one').nth(1).waitFor({ state: 'detached' });
      await back.locator('.confirm-one').getByRole('button', { name: t('confirm.notMine'), exact: true }).tap();
      await back.getByRole('heading', { name: t('confirm.title') }).waitFor({ state: 'detached' });
      await back.getByRole('button', { name: t('nav.clock'), exact: true }).first().click();
      await back.locator('.face-in').waitFor();
      await back.waitForTimeout(3_500);
      assert.equal((await office.clockStatus(worker.token)).status, 'in', 'the office has the worker clocked in, and so does the phone');
      await shot(back, 'not-me-still-working');
      await context.close();
    }
    console.log(`ok: the second review's fixes on the screen, ${lang}`);
  }
} finally {
  await browser.close();
}
