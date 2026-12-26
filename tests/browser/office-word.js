// The phone says what the office says: a shift left open from another phone, and a punch the office set aside, corrected or
// added, in the real app in a browser at phone size with touch, in English and Spanish, against a real local gateway.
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
import { punch } from '../helpers.js';
import { testPerson } from './identity.js';

const { PLAYWRIGHT, APP, GATEWAY, DATA, SHOTS } = process.env;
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
  const [one, two, three, four] = workers.slice(workersFrom);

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
  console.log(`ok: the phone says what the office says, ${lang}`);
}

const browser = await chromium.launch();
try {
  await Promise.all([walk(browser, 'en', 4), walk(browser, 'es', 8)]);
} finally {
  await browser.close();
}
