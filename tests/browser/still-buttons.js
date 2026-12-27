// The clock's buttons keep their places while the jobs load and while a punch is on its way: a worker with gloves on aims
// once. Every place a button had is written down at every frame, so a jump that is over again is seen too.
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { translate } from '../../src/i18n/text.ts';
import { JOB_A, punch } from '../helpers.js';
import { testPerson } from './identity.js';
import { STAND_IN_WORKER, createStandIn } from './stand-in-gateway.js';

const SIZES = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'android', width: 360, height: 640 },
  { name: 'small-phone', width: 320, height: 568 },
  { name: 'ipad', width: 820, height: 1180 },
  { name: 'ipad-wide', width: 1180, height: 820 },
];
const FONT_SIZES = [...SIZES, { name: 'phone-wide', width: 412, height: 915 }];
/** No second press within three seconds of the last. */
const REST_MS = 3_200;
const LOAD_MS = 900;

/** Watches the top and the height of the buttons with these words, counted from the top of the page. */
export const watch = (page, names) => page.evaluate((wanted) => {
  const seen = Object.fromEntries(wanted.map((name) => [name, []]));
  globalThis.placesSeen = seen;
  const look = () => {
    if (globalThis.placesSeen !== seen) return;
    for (const button of document.querySelectorAll('main button')) {
      // The button on Today names the job behind its own words.
      const places = seen[wanted.find((name) => button.textContent.trim().startsWith(name))];
      if (!places) continue;
      const box = button.getBoundingClientRect();
      const place = [Math.round(box.top + window.scrollY), Math.round(box.height)];
      if (String(places.at(-1)) !== String(place)) places.push(place);
    }
    requestAnimationFrame(look);
  };
  look();
}, names);
export const places = (page) => page.evaluate(() => { const seen = globalThis.placesSeen; globalThis.placesSeen = null; return seen; });

async function walk(browser, { app, gateway, shots, size, lang }) {
  const t = (key) => translate(lang, key);
  const office = createStandIn({ connected: true });
  const port = await office.listen(0);
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height }, isMobile: true, hasTouch: true, timezoneId: 'America/Denver', serviceWorkers: 'block',
    locale: lang === 'es' ? 'es-MX' : 'en-US', geolocation: { latitude: 33.45, longitude: -112.07, accuracy: 9 }, permissions: ['geolocation'],
  });
  const moved = [];
  try {
    await context.addInitScript((worker) => { globalThis.phoenixTestWorker = worker; }, STAND_IN_WORKER);
    // Each walk has an office of its own.
    await context.route(`${gateway}/**`, (route) => route.continue({ url: route.request().url().replace(gateway, `http://127.0.0.1:${port}`) }));
    const page = await context.newPage();
    const button = (key) => page.getByRole('button', { name: t(key), exact: true }).first();
    const still = async (when, keys, work) => {
      await watch(page, keys.map(t));
      await work();
      await page.waitForTimeout(250);
      const seen = await places(page);
      for (const key of keys) {
        const all = seen[t(key)];
        assert.ok(all.length > 0, `${size.name} ${lang}, ${when}: "${t(key)}" was on the screen`);
        const tops = all.map(([top]) => top);
        if (all.length > 1) moved.push(`${size.name} ${lang}, ${when}: "${t(key)}" ${Math.max(...tops) - Math.min(...tops)} px, ${all.map((place) => place.join('/')).join(' then ')}`);
      }
    };
    const loaded = () => page.locator('.job-option', { hasText: 'Test Customer Beta' }).first().waitFor();
    const nothingOnItsWay = async () => {
      await page.locator('.sync-done').waitFor(); // The office has all of it.
      await page.waitForLoadState('networkidle');
    };
    const sent = (count) => async () => {
      while (office.state.punches.length < count) await page.waitForTimeout(20);
      await nothingOnItsWay();
    };

    office.state.slow = { '/v1/sf/jobs': LOAD_MS, '/v1/timeclock': LOAD_MS };
    await page.goto(`${app}/?screen=clock`);
    await button('app.signIn').tap();
    await button('clock.start').waitFor();
    await still('Clock, the jobs load', ['clock.start'], loaded);
    await page.getByRole('button', { name: /Test Customer Alpha/ }).first().tap();
    await button('clock.start').tap();
    await button('clock.stop').waitFor();
    await still('Clock, the clock-in is sent', ['clock.stop', 'clock.takeBreak', 'clock.switch'], sent(1));

    // A break and back to work on Today, then a signal that comes and goes.
    await page.waitForTimeout(REST_MS);
    await page.getByRole('navigation').getByRole('button', { name: t('nav.home'), exact: true }).tap();
    await button('clock.takeBreak').tap();
    await button('clock.resume').waitFor();
    await still('Today, the break is sent', ['clock.resume', 'clock.doneForDay'], sent(2));
    await page.waitForTimeout(REST_MS);
    await button('clock.resume').tap();
    await button('clock.stop').waitFor();
    await page.screenshot({ path: join(shots, `still-${size.name}-${lang}-today-sending.png`) });
    await still('Today, back to work is sent', ['clock.stop', 'clock.takeBreak', 'clock.switch'], sent(3));
    await still('Today, no signal and back', ['clock.stop', 'clock.takeBreak', 'clock.switch'], async () => {
      await context.setOffline(true);
      await page.getByText(t('way.noSignalNothing')).first().waitFor();
      await context.setOffline(false);
      await nothingOnItsWay();
    });

    // With a job used before on the list, which stays where it is too.
    await page.goto(`${app}/?screen=clock`);
    await button('clock.switch').waitFor();
    office.state.lastPunch = null;
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((name) => name.startsWith('phoenix-punches:'));
      const punches = JSON.parse(localStorage.getItem(key));
      const last = punches.at(-1);
      localStorage.setItem(key, JSON.stringify([...punches, { ...last, id: 'made-up-out', action: 'out', reason: 'shift_end', at: new Date(Date.parse(last.at) + 1_000).toISOString() }]));
    });
    await page.goto(`${app}/?screen=clock`);
    await page.getByText(t('job.recent')).waitFor();
    await page.screenshot({ path: join(shots, `still-${size.name}-${lang}-clock-loading.png`), fullPage: true });
    await still('Clock, the jobs load below a job used before', ['clock.start'], loaded);
    await page.screenshot({ path: join(shots, `still-${size.name}-${lang}-clock-loaded.png`), fullPage: true });
    await page.goto(app);
    await page.locator('.timecard .btn-start').waitFor();
    await still('Today, the jobs load', ['clock.start'], () => page.getByText('Sample rough-in').first().waitFor());
    return moved;
  } finally {
    await context.close();
    await office.close();
  }
}

/** The heading font arrives late, as on a slow line. "Clock in" on Today and what stands below it stay where they are. */
async function fontArrives(browser, { app, gateway, shots, size, lang, job }) {
  const t = (key) => translate(lang, key);
  const office = createStandIn({ connected: true });
  const port = await office.listen(0);
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, isMobile: true, hasTouch: true, timezoneId: 'America/Denver', serviceWorkers: 'block', locale: lang === 'es' ? 'es-MX' : 'en-US' });
  try {
    await context.addInitScript((worker) => { globalThis.phoenixTestWorker = worker; }, STAND_IN_WORKER);
    const at = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
    const stored = job ? [
      punch({ id: 'before-in', at: at(30), job, state: 'stored', officeId: 'punch-1', place: null }),
      punch({ id: 'before-out', inId: 'before-in', action: 'out', reason: 'shift_end', at: at(22), job, state: 'stored', officeId: 'punch-2', place: null }),
    ] : [];
    await context.addInitScript(([key, value]) => { if (location.protocol !== 'about:') localStorage.setItem(key, value); }, [`phoenix-punches:${testPerson(STAND_IN_WORKER).id}`, JSON.stringify(stored)]);
    await context.route(`${gateway}/**`, (route) => route.continue({ url: route.request().url().replace(gateway, `http://127.0.0.1:${port}`) }));
    await context.route('**/v1/sf/jobs**', (route) => route.fulfill({ status: 404, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' }));
    let release;
    const held = new Promise((done) => { release = done; });
    await context.route('**/*.woff2', async (route) => { await held; await route.continue(); });
    const page = await context.newPage();
    await page.goto(app);
    await page.getByRole('button', { name: t('app.signIn'), exact: true }).tap();
    await page.locator('.timecard .btn-start').waitFor();
    await page.waitForTimeout(500);
    const names = [t('clock.start'), t('missed.open')];
    const label = `font-${size.name}-${lang}-${job ? job.title.length : 'no-job'}`;
    await watch(page, names);
    release();
    await page.waitForFunction(() => [...document.fonts].some((font) => font.status === 'loaded'));
    await page.waitForTimeout(300);
    const seen = await places(page);
    const inside = await page.locator('.timecard .btn-start').evaluate((button) => [button, ...button.querySelectorAll('span, small')].every((part) => part.scrollHeight <= part.clientHeight + 1 || getComputedStyle(part).overflow === 'hidden'));
    await page.screenshot({ path: join(shots, `${label}.png`) });
    assert.ok(inside, `${label}: the words fit into the button`);
    return names.flatMap((name) => {
      assert.ok(seen[name].length > 0, `${label}: "${name}" was on the screen`);
      return seen[name].length > 1 ? [`${label}, the font arrives: "${name}" ${seen[name].map((place) => place.join('/')).join(' then ')}`] : [];
    });
  } finally {
    await context.close();
    await office.close();
  }
}

const LONG_JOB = { id: 'TEST-0009', title: 'Test Customer Epsilon, second house behind the barn, panel change and rough-in for the kitchen' };

export async function fontButtons(browser, { app, gateway, shots }) {
  const moved = [];
  for (const lang of ['en', 'es']) {
    for (const job of [null, JOB_A, LONG_JOB]) {
      moved.push(...(await Promise.all(FONT_SIZES.map((size) => fontArrives(browser, { app, gateway, shots, size, lang, job })))).flat());
    }
  }
  assert.deepEqual(moved, [], `buttons that moved when the font arrived:\n${moved.join('\n')}`);
}

export async function stillButtons(browser, { app, gateway, shots }) {
  const moved = [];
  for (const lang of ['en', 'es']) {
    moved.push(...(await Promise.all(SIZES.map((size) => walk(browser, { app, gateway, shots, size, lang })))).flat());
  }
  assert.deepEqual(moved, [], `buttons that moved:\n${moved.join('\n')}`);
}
