// A press never lands on another button than the one the worker meant. Each walk makes the clock change by itself in the
// real app in a browser, at two phone sizes with touch, in English and Spanish: the office's word arrives on a second
// phone, a shift left open is named between the two taps of "Clock out", the office refuses a punch, a full phone hears
// that the office has its punch, midnight passes in a night shift, and the office has the worker out while the phone
// says in. Two things are checked every time. The buttons that stay keep their places, to the pixel. And a press in the
// second after the buttons changed is not taken, and the screen says so.
//
// The page's clock stands still around each change, so "the second after" is the same second on a slow machine.
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { PAUSE_MS } from '../../src/field/confirm.ts';
import { SETTLE_MS } from '../../src/field/steady.ts';
import { dayStart } from '../../src/field/worktime.ts';
import { translate } from '../../src/i18n/text.ts';
import { JOB_A, punch } from '../helpers.js';
import { testPerson } from './identity.js';
import { STAND_IN_WORKER, createStandIn } from './stand-in-gateway.js';

export const PRESS_SIZES = [{ name: 'android', width: 360, height: 640 }, { name: 'phone', width: 390, height: 844 }];
const HOUR = 3_600_000;
const FULL = () => {
  const { setItem } = Storage.prototype;
  Storage.prototype.setItem = function full(key, value) {
    if (sessionStorage.getItem('full') && /^phoenix-(punches|reserve|carried)/.test(key)) throw new DOMException('full', 'QuotaExceededError');
    return setItem.call(this, key, value);
  };
};

/** One phone with an office of its own. `slow` adds up to that many milliseconds to every answer. */
async function phone(browser, { app, gateway, shots, size, lang, slow = 0, stored = [], at = null, prepare = null }) {
  const t = (key, values) => translate(lang, key, values);
  const office = createStandIn({ connected: true });
  const port = await office.listen(0);
  const wait = {};
  /** How long the answers on a path take, besides the delay every answer has in a slow run. */
  const delay = (path, ms) => { wait[path] = ms; };
  for (const path of ['/v1/timeclock', '/v1/timeclock/status', '/v1/timeclock/punches', '/v1/sf/jobs']) {
    office.state.slow[path] = () => (wait[path] ?? 0) + Math.random() * slow;
  }
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height }, isMobile: true, hasTouch: true, timezoneId: 'America/Denver', serviceWorkers: 'block',
    locale: lang === 'es' ? 'es-MX' : 'en-US', geolocation: { latitude: 33.45, longitude: -112.07, accuracy: 9 }, permissions: ['geolocation'],
  });
  const faults = [];
  context.on('page', (opened) => opened.on('pageerror', (error) => faults.push(error.message)));
  await context.addInitScript((worker) => { globalThis.phoenixTestWorker = worker; }, STAND_IN_WORKER);
  if (prepare) await context.addInitScript(prepare);
  if (stored.length > 0) {
    await context.addInitScript(([key, value]) => { if (location.protocol !== 'about:' && !localStorage.getItem(key)) localStorage.setItem(key, value); }, [`phoenix-punches:${testPerson(STAND_IN_WORKER).id}`, JSON.stringify(stored)]);
  }
  await context.route(`${gateway}/**`, (route) => route.continue({ url: route.request().url().replace(gateway, `http://127.0.0.1:${port}`) }));
  const page = await context.newPage();
  if (at) {
    await page.clock.install({ time: at });
    office.state.clockOff = at.getTime() - Date.now();
  }
  const button = (key) => page.getByRole('button', { name: t(key), exact: true }).first();
  /** The place of a button on the page, whatever the page is scrolled to, read in one look so that no scrolling falls between. */
  const placeOf = (locator) => locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { top: box.top + window.scrollY, height: box.height, x: box.left + box.width / 2, y: box.top + box.height / 2 };
  });
  const placesOf = async (keys) => Object.fromEntries(await Promise.all(keys.map(async (key) => [key, await placeOf(button(key))])));
  const punchesSent = () => office.state.writes.filter((write) => write.path.startsWith('/v1/timeclock')).map((write) => write.sent.reason ?? write.sent.action);
  const moved = (before, after) => Object.keys(before).filter((key) => !same(before[key], after[key])).map((key) => `"${t(key)}" from ${before[key].top}/${before[key].height} to ${after[key].top}/${after[key].height}`);
  return {
    t, office, page, context, button, placeOf, placesOf, delay,
    open: async (screen) => {
      await page.goto(screen === 'clock' ? `${app}/?screen=clock` : app);
      await button('app.signIn').tap();
      await page.locator('main#main').waitFor();
    },
    /** The buttons named are where they were, and as high. */
    still: async (before, when) => assert.deepEqual(moved(before, await placesOf(Object.keys(before))), [], `${size.name} ${lang}, ${when}: the buttons kept their places`),
    /** A finger put down on a place, whatever stands there now. */
    tapAt: ({ x, y }) => page.touchscreen.tap(x, y),
    /** Stops the page's clock, so the second after a change lasts until `pass`. */
    hold: async () => page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 50)),
    pass: async (ms) => { await page.clock.runFor(ms); await page.clock.resume(); },
    punchesSent,
    /** Waits until the office has been sent that many punches, and gives them. */
    sent: async (count) => {
      while (punchesSent().length < count) await page.waitForTimeout(20);
      return punchesSent();
    },
    notTaken: () => page.locator('.sync-row', { hasText: t('clock.notTaken') }),
    shot: (name) => page.screenshot({ path: join(shots, `press-${size.name}-${lang}-${name}.png`), fullPage: true }),
    close: async () => {
      await context.close();
      await office.close();
      assert.deepEqual(faults, []);
    },
  };
}

/**
 * Two places on the page are one. A button that begins on half a pixel is drawn a pixel higher or lower once the page is
 * scrolled, so one pixel is no move. Every move this test was written for is nine pixels or more.
 */
const NO_MOVE = 1.5;
const same = (one, other) => Math.abs(one.top - other.top) < NO_MOVE && Math.abs(one.height - other.height) < NO_MOVE;
const ago = (ms, from = Date.now()) => new Date(from - ms).toISOString();
const elsewhere = (since) => ({ status: 'in', since, job_id: JOB_A.id, in_client_id: 'on-another-phone' });
const CLOCK_BUTTONS = ['clock.takeBreak', 'clock.switch', 'clock.stop'];

const WALKS = {
  // Phone B is opened on Clock and shows the list of jobs. The office's word arrives: phone A clocked the worker in.
  async 'office-word'(make) {
    const { office, page, button, placeOf, open, tapAt, hold, pass, punchesSent, sent, notTaken, delay, close, t } = await make({ at: new Date() });
    office.state.clock = elsewhere(ago(2 * HOUR));
    delay('/v1/timeclock/status', 1_500);
    await open('clock');
    const job = page.locator('.job-option', { hasText: 'Test Customer Alpha' }).first();
    await job.waitFor();
    const face = await placeOf(page.locator('.face'));
    const aimed = await placeOf(job);
    await hold();
    await button('clock.takeBreak').waitFor();
    await tapAt(aimed);
    await button('clock.takeBreak').tap();
    await notTaken().waitFor();
    assert.deepEqual(punchesSent(), [], 'the press that was aimed at a job stopped no hours');
    assert.ok(same(await placeOf(page.locator('.face')), face), 'what stands above the buttons is where it was, and as high');
    assert.equal(await page.locator('.clock-card.settling').count(), 1, 'the buttons show that they take no press yet');
    await pass(SETTLE_MS + 100);
    await page.locator('.clock-card:not(.settling)').waitFor();
    await button('clock.takeBreak').tap();
    await button('clock.resume').waitFor();
    assert.deepEqual(await sent(1), ['break_start'], 'a press on purpose, a moment later, is taken');
    assert.equal(await page.getByText(t('clock.notTaken')).count(), 0);
    await close();
  },

  // A shift was left open on another phone. Between the two taps of "Clock out" the office names it, and the warning comes.
  async 'left-open'(make, screen) {
    const { office, page, button, placeOf, open, still, placesOf, tapAt, sent, close, t } = await make({});
    office.state.clock = elsewhere(ago(2 * HOUR));
    await open(screen);
    await button('clock.stop').waitFor();
    await page.waitForTimeout(SETTLE_MS + 200);
    const aimed = await placeOf(button('clock.stop'));
    await button('clock.stop').tap();
    await button('home.tapAgainOut').waitFor();
    const before = await placesOf(['clock.takeBreak', 'clock.switch', 'home.tapAgainOut', 'missed.open']);
    office.state.clock = { ...office.state.clock, left_open: [{ client_id: 'never-ended', punched_at: ago(50 * HOUR), job_id: null }] };
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.getByText(t('clock.leftOpen', { time: '|' }).split('|')[0].trim(), { exact: false }).first().waitFor();
    await page.waitForTimeout(PAUSE_MS);
    assert.ok(Math.abs(before['home.tapAgainOut'].top - aimed.top) < NO_MOVE, 'the armed button begins where "Clock out" did');
    await still(before, `${screen}, a shift left open is named`);
    await tapAt(aimed);
    assert.deepEqual(await sent(1), ['shift_end'], 'the second tap was the clock-out, and no break');
    await close();
  },

  // The office refuses a clock-in: it has the worker clocked in since the morning. The same buttons stand there, and stay.
  async refused(make) {
    const first = await make({});
    const since = ago(3 * HOUR);
    await first.open('clock');
    await first.page.locator('.job-option', { hasText: 'Test Customer Alpha' }).first().tap();
    first.office.state.refuses = { action: 'in', punched_at: since, job_id: JOB_A.id, client_id: 'on-another-phone' };
    first.office.state.clock = elsewhere(since);
    first.delay('/v1/timeclock', 900);
    await first.button('clock.start').tap();
    await first.button('clock.takeBreak').waitFor();
    const before = await first.placesOf([...CLOCK_BUTTONS, 'missed.open']);
    const face = await first.placeOf(first.page.locator('.face'));
    await first.page.locator('.hand-in .message-warn').waitFor();
    await first.still({ 'clock.takeBreak': before['clock.takeBreak'], 'clock.switch': before['clock.switch'], 'clock.stop': before['clock.stop'] }, 'a refused clock-in');
    assert.ok(Math.abs((await first.placeOf(first.button('missed.open'))).top - before['missed.open'].top) < NO_MOVE, 'and so did "A break or a punch is missing"');
    assert.ok(same(await first.placeOf(first.page.locator('.face')), face), 'what stands above the buttons is where it was, and as high');
    await first.close();

    // The office refuses a break: it has the worker clocked out. Other buttons stand there now, and take no press at first.
    const began = ago(2 * HOUR);
    const stored = [punch({ id: 'here-in', at: began, state: 'stored', officeId: 'punch-here', place: null })];
    const { office, page, button, placeOf, open, hold, pass, punchesSent, notTaken, delay, close, t } = await make({ at: new Date(), stored });
    office.state.clock = { status: 'in', since: began, job_id: JOB_A.id, in_client_id: 'here-in' };
    await open('clock');
    await button('clock.takeBreak').waitFor();
    await page.waitForTimeout(SETTLE_MS + 200);
    const above = await placeOf(page.locator('.face'));
    office.state.refuses = { action: 'out', punched_at: ago(HOUR), job_id: null, client_id: 'on-another-phone' };
    office.state.clock = { status: 'out', since: ago(HOUR), job_id: null, in_client_id: null };
    delay('/v1/timeclock', 900);
    await button('clock.takeBreak').tap();
    await button('clock.resume').waitFor();
    await hold();
    await page.locator('.face-out').waitFor();
    await button('missed.open').tap();
    await notTaken().waitFor();
    assert.equal(await page.getByText(t('missed.title'), { exact: true }).count(), 0, 'the press opened nothing');
    assert.deepEqual(punchesSent(), ['break_start'], 'and sent nothing');
    assert.ok(same(await placeOf(page.locator('.face')), above), 'what stands above the buttons is where it was, and as high');
    await pass(SETTLE_MS + 100);
    await page.locator('.clock-card:not(.settling)').waitFor();
    await button('missed.open').tap();
    await page.getByText(t('missed.title'), { exact: true }).waitFor();
    await close();
  },

  // A full phone could not keep the clock-in. Then the office says it has it, and the red words become calm ones.
  async 'full-phone'(make, screen) {
    const { page, button, open, still, placesOf, placeOf, shot, delay, close } = await make({ prepare: FULL });
    await open('clock');
    await page.locator('.job-option', { hasText: 'Test Customer Alpha' }).first().tap();
    await page.evaluate(() => sessionStorage.setItem('full', 'yes'));
    delay('/v1/timeclock', 2_500);
    await button('clock.start').tap();
    await page.locator('.face-unsaved').waitFor();
    if (screen === 'home') await page.getByRole('navigation').getByRole('button', { name: translate(make.lang, 'nav.home'), exact: true }).tap();
    const top = screen === 'home' ? '.timecard-top' : '.face';
    await page.locator(`${screen === 'home' ? '.timecard-unsaved' : '.face-unsaved'}`).waitFor();
    await page.locator('.sync-unkept.sync-alert').waitFor();
    const before = await placesOf([...CLOCK_BUTTONS, 'missed.open']);
    const above = await placeOf(page.locator(top));
    await shot(`full-${screen}`);
    await page.locator('.sync-unkept.sync-note').waitFor();
    await page.locator(screen === 'home' ? '.timecard-in' : '.face-in').waitFor();
    await still(before, `${screen}, the office has the punch of a full phone`);
    assert.ok(same(await placeOf(page.locator(top)), above), 'what stands above the buttons is where it was, and as high');
    const bar = await placeOf(page.locator('.sync-unkept'));
    assert.ok(bar.top > before['clock.stop'].top && bar.top > before['clock.takeBreak'].top, 'the words about the full phone stand below the buttons');
    await close();
  },

  // A night shift that began at nine in the evening. Midnight passes while the screen is open.
  async midnight(make, screen) {
    const night = new Date(dayStart(new Date(), 1).getTime() - 40_000);
    const began = ago(3 * HOUR, night.getTime());
    const stored = [punch({ id: 'night-in', at: began, state: 'stored', officeId: 'punch-night', place: null })];
    const { office, page, button, open, still, placesOf, placeOf, shot, close } = await make({ at: night, stored });
    office.state.clock = { status: 'in', since: began, job_id: JOB_A.id, in_client_id: 'night-in' };
    await open(screen);
    await button('clock.stop').waitFor();
    const top = screen === 'home' ? '.timecard-top' : '.face';
    const before = await placesOf([...CLOCK_BUTTONS, 'missed.open']);
    const above = await placeOf(page.locator(top));
    await page.clock.runFor(70_000);
    await button('clock.forgotOut').waitFor();
    await shot(`midnight-${screen}`);
    await still(before, `${screen}, midnight in a night shift`);
    assert.ok(same(await placeOf(page.locator(top)), above), 'what stands above the buttons is where it was, and as high');
    await close();
  },

  // Today offers "Clock in" on the job worked last. Then the day's schedule arrives with one other job, and the same button
  // would start that one.
  async 'job-arrives'(make) {
    const last = { id: 'TEST-0007', title: 'Test Customer Omega' };
    const stored = [
      punch({ id: 'before-in', at: ago(30 * HOUR), job: last, state: 'stored', officeId: 'punch-1', place: null }),
      punch({ id: 'before-out', inId: 'before-in', action: 'out', reason: 'shift_end', at: ago(22 * HOUR), job: last, state: 'stored', officeId: 'punch-2', place: null }),
    ];
    const { page, context, open, hold, pass, punchesSent, sent, notTaken, close } = await make({ at: new Date(), stored });
    const answer = { _readiness: 'live', items: [{ number: JOB_A.id, customer_name: JOB_A.title, description: 'Sample rough-in', status: 'Scheduled' }], _meta: { totalCount: 1 } };
    await context.route('**/v1/sf/jobs**', async (route) => {
      await new Promise((done) => { setTimeout(done, 1_500); });
      await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(answer) });
    });
    await open('home');
    const start = page.locator('.timecard .btn-start');
    await start.filter({ hasText: last.title }).waitFor();
    await hold();
    await start.filter({ hasText: JOB_A.title }).waitFor();
    await start.tap();
    await notTaken().waitFor();
    assert.deepEqual(punchesSent(), [], 'a press aimed at the job worked last started no other job');
    await pass(SETTLE_MS + 100);
    await page.locator('.timecard:not(.settling)').waitFor();
    await start.tap();
    await sent(1);
    assert.equal(make.office().state.writes.at(-1).sent.job_id, JOB_A.id, 'a press on purpose, a moment later, starts the job that stands there');
    await close();
  },

  // This phone says the worker is in. The office has the worker out, and Today goes by the office: "Clock in" stands there.
  async 'office-out'(make) {
    const stored = [punch({ id: 'here-in', at: ago(2 * HOUR), state: 'stored', officeId: 'punch-here', place: null })];
    const { office, page, context, button, placeOf, open, tapAt, hold, pass, punchesSent, sent, notTaken, delay, close } = await make({ at: new Date(), stored });
    // With no schedule from the office, "Clock in" on Today starts the job worked last, in one tap.
    await context.route('**/v1/sf/jobs**', (route) => route.fulfill({ status: 404, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' }));
    office.state.clock = { status: 'out', since: ago(HOUR), job_id: null, in_client_id: null };
    delay('/v1/timeclock/status', 1_500);
    await open('home');
    await button('clock.takeBreak').waitFor();
    const above = await placeOf(page.locator('.timecard-top'));
    const aimed = await placeOf(button('clock.takeBreak'));
    const out = await placeOf(button('clock.stop'));
    await hold();
    const start = page.locator('.timecard .btn-start');
    await start.waitFor();
    await tapAt(aimed);
    await tapAt(out);
    await start.tap();
    await notTaken().waitFor();
    assert.equal(await page.locator('.timecard').count(), 1, 'and opened no other screen');
    assert.deepEqual(punchesSent(), [], 'a press aimed at "Take a break" clocked nobody in');
    assert.ok(same(await placeOf(page.locator('.timecard-top')), above), 'what stands above the buttons is where it was, and as high');
    await pass(SETTLE_MS + 100);
    await page.locator('.timecard:not(.settling)').waitFor();
    await start.tap();
    await button('clock.takeBreak').waitFor();
    assert.deepEqual(await sent(1), ['shift_start'], 'a press on purpose, a moment later, is taken');
    await close();
  },
};

export const PRESS_STEPS = [['job-arrives'], ['office-word'], ['left-open', 'clock'], ['left-open', 'home'], ['refused'], ['full-phone', 'clock'], ['full-phone', 'home'], ['midnight', 'clock'], ['midnight', 'home'], ['office-out']];

/** Every walk at both phone sizes in both languages, `times` over. `steps` names the walks to take. */
export async function rightButton(browser, { app, gateway, shots, times = 1, slow = 0, steps = null }) {
  const failed = [];
  let ran = 0;
  for (let turn = 0; turn < times; turn += 1) {
    for (const [name, screen] of PRESS_STEPS) {
      if (steps && !steps.includes(name)) continue;
      const runs = PRESS_SIZES.flatMap((size) => ['en', 'es'].map(async (lang) => {
        let made = null;
        const make = Object.assign(async (options) => { made = await phone(browser, { app, gateway, shots, size, lang, slow, ...options }); return made; }, { lang, office: () => made.office });
        try {
          await WALKS[name](make, screen);
        } catch (error) {
          failed.push(`${name}${screen ? ` ${screen}` : ''}, ${size.name} ${lang}, turn ${turn + 1}: ${error.message.split('\n').slice(0, 12).join('\n')}`);
          await made?.page.screenshot({ path: join(shots, `press-failed-${name}-${size.name}-${lang}.png`) }).catch(() => undefined);
        }
      }));
      await Promise.all(runs);
      ran += runs.length;
      // A page a failed walk left open is closed before the next one.
      if (failed.length > 0) await Promise.all(browser.contexts().map((context) => context.close()));
    }
  }
  assert.deepEqual(failed, [], `presses that went wrong:\n${failed.join('\n')}`);
  return ran;
}
