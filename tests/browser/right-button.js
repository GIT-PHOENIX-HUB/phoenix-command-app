// A press never lands on another button than the one the worker meant. Each walk makes the clock change by itself in the
// real app in a browser, at three phone sizes with touch, in English and Spanish: the office's word arrives on a second
// phone, a shift left open is named between the two taps of "Clock out", the office refuses a punch, a full phone hears
// that the office has its punch, midnight passes in a night shift or a break, the office has the worker out while the
// phone says in, and "Was this you?" or a held punch comes or goes. Three things are checked every time. The buttons that
// stay keep their places, to the pixel. A press in the second after the buttons changed is not taken. And the answer to a
// press stands in view just above the bottom menu, and moves no button.
//
// Other walks tap more often than the worker means to: the words that come are true, and one press makes one punch.
//
// The page's clock stands still around each change, so "the second after" is the same second on a slow machine.
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { ARMED_MS, PAUSE_MS } from '../../src/field/confirm.ts';
import { ANSWER_MS, SETTLE_MS } from '../../src/field/steady.ts';
import { DOUBLE_TAP_MS } from '../../src/field/timeclock.ts';
import { dayStart } from '../../src/field/worktime.ts';
import { translate } from '../../src/i18n/text.ts';
import { JOB_A, punch } from '../helpers.js';
import { testPerson } from './identity.js';
import { STAND_IN_WORKER, createStandIn } from './stand-in-gateway.js';

export const PRESS_SIZES = [{ name: 'android', width: 360, height: 640 }, { name: 'phone-bars', width: 390, height: 664 }, { name: 'phone', width: 390, height: 844 }];
const HOUR = 3_600_000;
/** What a full phone wrote down about a punch it lost. */
const LOST = { content: `if (location.protocol !== 'about:' && !sessionStorage.getItem('told')) { sessionStorage.setItem('told', 'yes'); localStorage.setItem('phoenix-lost:${testPerson(STAND_IN_WORKER).id}', '${JSON.stringify([{ id: 'gone', at: new Date(Date.now() - 5 * HOUR).toISOString(), reason: 'break_end', job: JOB_A.id }])}'); }` };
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
  // The office has the punches this phone says it has.
  const last = stored.filter((each) => each.state === 'stored').at(-1);
  if (last) office.state.lastPunch = { client_id: last.id, action: last.action, punched_at: last.at, job_id: last.job.id };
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
  /** The second after the screen was opened is over. */
  const ready = () => page.locator('.settling').first().waitFor({ state: 'detached' });
  const punchesSent = () => office.state.writes.filter((write) => write.path.startsWith('/v1/timeclock')).map((write) => write.sent.reason ?? write.sent.action);
  const still = async (before, when) => assert.deepEqual(moved(before, await placesOf(Object.keys(before))), [], `${size.name} ${lang}, ${when}: the buttons kept their places`);
  /** The answer to a press, in view just above the bottom menu with nothing over it. */
  const says = async (key) => {
    const words = page.getByText(t(key), { exact: true }).first();
    await words.waitFor();
    const seen = await words.evaluate((element) => {
      const row = element.closest('.sync-row');
      const box = row.getBoundingClientRect();
      const menu = document.querySelector('nav.tabs').getBoundingClientRect();
      const spots = [[box.left + 3, box.top + 3], [box.right - 3, box.top + 3], [box.left + 3, box.bottom - 3], [box.right - 3, box.bottom - 3], [box.left + box.width / 2, box.top + box.height / 2]];
      return { gap: Math.round(menu.top - box.bottom), top: box.top > document.querySelector('header.bar').getBoundingClientRect().bottom, bare: spots.every(([x, y]) => row.contains(document.elementFromPoint(x, y))) };
    });
    assert.ok(seen.gap >= 0 && seen.gap <= 12 && seen.top && seen.bare, `${size.name} ${lang}: "${t(key)}" is in view just above the menu: ${JSON.stringify(seen)}`);
    assert.equal(await page.getByText(t(key), { exact: true }).count(), 1, 'and is said once');
  };
  const moved = (before, after) => Object.keys(before).filter((key) => !same(before[key], after[key])).map((key) => `"${t(key)}" from ${before[key].top}/${before[key].height} to ${after[key].top}/${after[key].height}`);
  return {
    t, office, page, context, button, placeOf, placesOf, delay, ready,
    open: async (screen) => {
      await page.goto(screen === 'clock' ? `${app}/?screen=clock` : app);
      await button('app.signIn').tap();
      await page.locator('main#main').waitFor();
      await ready();
    },
    /** The buttons named are where they were, and as high. */
    still,
    says,
    /** A press just after the buttons changed by themselves: they look pale, the press is not taken, and the words about it move no button. */
    refused: async (keys, press) => {
      const pale = await page.locator('.settling .btn-big').evaluateAll((all) => all.map((element) => Number(getComputedStyle(element).opacity)));
      assert.ok(pale.length > 0 && pale.every((opacity) => opacity < 0.6), `the big buttons look pale: ${pale}`);
      const before = await placesOf(keys);
      await press();
      await says('clock.notTaken');
      await still(before, 'the words about a press that was not taken');
    },
    /** No words say that a press was lost, and no button waits. */
    noWait: async (when) => {
      assert.equal(await page.getByText(t('clock.notTaken'), { exact: true }).count(), 0, `${when}: the phone does not say that nothing was punched`);
      assert.equal(await page.locator('.settling').count(), 0, `${when}: no button waits`);
    },
    /** A finger put down on a place, whatever stands there now. */
    tapAt: ({ x, y }) => page.touchscreen.tap(x, y),
    /** Stops the page's clock, so the second after a change lasts until `pass`. */
    hold: async () => {
      // On a busy machine the time to stop at can be over before the browser is told, so then it is asked again for a later one.
      for (const ahead of [50, 100, 200, 400]) {
        try {
          return await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + ahead));
        } catch (error) {
          if (ahead === 400 || !error.message.includes('to the past')) throw error;
        }
      }
      return undefined;
    },
    pass: async (ms) => { await page.clock.runFor(ms); await page.clock.resume(); },
    punchesSent,
    /** Waits until the office has been sent that many punches, and gives them. */
    sent: async (count) => {
      for (let tries = 0; punchesSent().length < count && tries < 750; tries += 1) await page.waitForTimeout(20);
      assert.ok(punchesSent().length >= count, `the office was sent ${count}: ${punchesSent()}`);
      return punchesSent();
    },
    shot: (name) => page.screenshot({ path: join(shots, `press-${size.name}-${lang}-${name}.png`), fullPage: true }),
    /** What the worker sees without scrolling. */
    view: (name) => page.screenshot({ path: join(shots, `press-${size.name}-${lang}-${name}.png`) }),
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
/** Milliseconds between two taps nobody meant as two. */
const DOUBLE_TAPS = [150, 400];
const LAST_JOB = { id: 'TEST-0007', title: 'Test Customer Omega' };
const JSON_ANSWER = { contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' } };
/** With no schedule from the office, "Clock in" on Today starts the job worked last, in one tap. */
const NO_JOBS = (route) => route.fulfill({ ...JSON_ANSWER, status: 404, body: '{}' });
const ONE_JOB = { ...JSON_ANSWER, status: 200, body: JSON.stringify({ _readiness: 'live', items: [{ number: JOB_A.id, customer_name: JOB_A.title, description: 'Sample rough-in', status: 'Scheduled' }], _meta: { totalCount: 1 } }) };
/** The day before, on another job. */
const BEFORE = () => [
  punch({ id: 'before-in', at: ago(30 * HOUR), job: LAST_JOB, state: 'stored', officeId: 'punch-1', place: null }),
  punch({ id: 'before-out', inId: 'before-in', action: 'out', reason: 'shift_end', at: ago(22 * HOUR), job: LAST_JOB, state: 'stored', officeId: 'punch-2', place: null }),
];
/** A shift that began two hours ago. */
const IN = () => [punch({ id: 'here-in', at: ago(2 * HOUR), state: 'stored', officeId: 'punch-here', place: null })];
/** A shift with a break that began at `at` and has not ended. */
const BREAK = (at) => [
  punch({ id: 'break-in', at: ago(4 * HOUR, Date.parse(at)), state: 'stored', officeId: 'punch-1', place: null }),
  punch({ id: 'break-out', inId: 'break-in', action: 'out', reason: 'break_start', at, state: 'stored', officeId: 'punch-2', place: null }),
];
/** A note somebody added without a sign-in. It moves no clock, so only the question about it comes and goes. */
const NOT_SIGNED_IN = () => punch({ id: 'note', action: 'out', reason: 'note_missed', look: 'missed', at: ago(HOUR), place: null, unsigned: 'a-visit' });

const WALKS = {
  // Phone B is opened on Clock and shows the list of jobs. The office's word arrives: phone A clocked the worker in.
  async 'office-word'(make) {
    const { office, page, button, placeOf, open, tapAt, hold, pass, punchesSent, sent, refused, view, delay, ready, close, t } = await make({ at: new Date() });
    office.state.clock = elsewhere(ago(2 * HOUR));
    delay('/v1/timeclock/status', 3_000);
    await open('clock');
    const job = page.locator('.job-option', { hasText: 'Test Customer Alpha' }).first();
    await job.waitFor();
    const face = await placeOf(page.locator('.face'));
    const aimed = await placeOf(job);
    await hold();
    await button('clock.takeBreak').waitFor();
    await refused(CLOCK_BUTTONS, async () => { await tapAt(aimed); await button('clock.takeBreak').tap(); });
    await view('words-clock');
    assert.deepEqual(punchesSent(), [], 'the press that was aimed at a job stopped no hours');
    assert.ok(same(await placeOf(page.locator('.face')), face), 'what stands above the buttons is where it was, and as high');
    assert.equal(await page.locator('.clock-card.settling').count(), 1, 'the buttons show that they take no press yet');
    await pass(SETTLE_MS + 100);
    await page.locator('.clock-card:not(.settling)').waitFor();
    // The next press that is taken ends the words, also one that opens something and punches nothing.
    await button('clock.switch').tap();
    await button('clock.cancel').waitFor();
    assert.equal(await page.getByText(t('clock.notTaken')).count(), 0, 'the words are gone after a press that was taken');
    await ready();
    await button('clock.cancel').tap();
    await ready();
    await button('clock.takeBreak').tap();
    await button('clock.resume').waitFor();
    assert.deepEqual(await sent(1), ['break_start'], 'a press on purpose, a moment later, is taken');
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
    const { office, page, button, placeOf, open, hold, pass, punchesSent, says, delay, close, t } = await make({ at: new Date(), stored });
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
    // The punch was made a moment ago, so the phone does not say that nothing was punched.
    await says('clock.rule.too_soon');
    assert.equal(await page.getByText(t('clock.notTaken'), { exact: true }).count(), 0);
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
    const { page, context, open, hold, pass, punchesSent, sent, refused, close } = await make({ at: new Date(), stored: BEFORE() });
    await context.route('**/v1/sf/jobs**', async (route) => {
      await new Promise((done) => { setTimeout(done, 3_000); });
      await route.fulfill(ONE_JOB);
    });
    await open('home');
    const start = page.locator('.timecard .btn-start');
    await start.filter({ hasText: LAST_JOB.title }).waitFor();
    await hold();
    await start.filter({ hasText: JOB_A.title }).waitFor();
    await refused(['missed.open'], () => start.tap());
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
    const { office, page, context, button, placeOf, open, tapAt, hold, pass, punchesSent, sent, refused, delay, close } = await make({ at: new Date(), stored });
    await context.route('**/v1/sf/jobs**', NO_JOBS);
    office.state.clock = { status: 'out', since: ago(HOUR), job_id: null, in_client_id: null };
    delay('/v1/timeclock/status', 3_000);
    await open('home');
    await button('clock.takeBreak').waitFor();
    const above = await placeOf(page.locator('.timecard-top'));
    const aimed = await placeOf(button('clock.takeBreak'));
    const out = await placeOf(button('clock.stop'));
    await hold();
    const start = page.locator('.timecard .btn-start');
    await start.waitFor();
    await refused(['missed.open'], async () => { await tapAt(aimed); await tapAt(out); await start.tap(); });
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

  // Two quick taps on "Clock in". On Today the job stands on the button, so the first tap is the punch.
  async 'double-in'(make, screen) {
    for (const gap of DOUBLE_TAPS) {
      const { page, context, open, says, noWait, placeOf, tapAt, button, sent, punchesSent, close } = await make({ stored: screen === 'home' ? BEFORE() : [] });
      if (screen === 'home') await context.route('**/v1/sf/jobs**', NO_JOBS);
      await open(screen);
      if (screen === 'clock') await page.locator('.job-option', { hasText: JOB_A.title }).first().tap();
      const start = screen === 'home' ? page.locator('.timecard .btn-start') : button('clock.start');
      await start.waitFor();
      await page.waitForTimeout(SETTLE_MS + 200);
      await start.scrollIntoViewIfNeeded();
      const aimed = await placeOf(start);
      await tapAt(aimed);
      await page.waitForTimeout(gap);
      await noWait(`${screen}, ${gap} ms after the clock-in`);
      if (screen === 'home') {
        // "Clock out" or a break stands there now. A clock-out needs two taps, and a break this soon is not taken.
        await button('clock.takeBreak').tap();
        await says('clock.rule.too_soon');
      } else await tapAt(aimed);
      await page.waitForTimeout(300);
      await noWait(`${screen}, after the second tap`);
      await sent(1);
      await page.waitForTimeout(300);
      assert.deepEqual(punchesSent(), ['shift_start'], 'two taps are one clock-in');
      await close();
    }
  },

  // "Clock out", the tap that confirms it, and one more by accident where "Clock in" stands now.
  async 'extra-out'(make, screen) {
    for (const gap of DOUBLE_TAPS) {
      const { page, context, open, says, noWait, placeOf, tapAt, button, sent, punchesSent, view, close } = await make({ stored: IN() });
      await context.route('**/v1/sf/jobs**', NO_JOBS);
      await open(screen);
      await button('clock.stop').waitFor();
      await page.waitForTimeout(SETTLE_MS + 200);
      await button('clock.stop').tap();
      await page.waitForTimeout(PAUSE_MS + 100);
      const aimed = await placeOf(button('home.tapAgainOut'));
      await tapAt(aimed);
      await page.waitForTimeout(gap);
      await tapAt(aimed);
      if (screen === 'home') {
        await says('clock.rule.too_soon');
        await view('words-today');
      }
      await page.waitForTimeout(300);
      await noWait(`${screen}, a tap ${gap} ms after the clock-out`);
      await sent(1);
      await page.waitForTimeout(300);
      assert.deepEqual(punchesSent(), ['shift_end'], 'the extra tap started no new shift');
      await page.locator(screen === 'home' ? '.timecard-out' : '.face-out').waitFor();
      await close();
    }
  },

  // The worker answers for last night's break: "I was done for the day". Other buttons stand there now, by the worker's own press.
  async 'old-break'(make) {
    const { page, open, says, noWait, button, punchesSent, close } = await make({ stored: BREAK(ago(26 * HOUR)) });
    await open('clock');
    await button('clock.oldBreakDone').waitFor();
    await page.waitForTimeout(SETTLE_MS + 200);
    await button('clock.oldBreakDone').tap();
    await page.locator('.face-out').waitFor();
    await noWait('done for the day');
    await page.locator('.job-option', { hasText: JOB_A.title }).first().tap();
    await button('clock.start').tap();
    await says('clock.rule.too_soon');
    await noWait('a tap just after');
    assert.deepEqual(punchesSent(), [], 'nothing started, and "done for the day" on a break is not sent');
    await close();
  },

  // Midnight passes on a break while Clock is open: the buttons for a break of the day before stand there now.
  async 'break-grows-old'(make) {
    const night = new Date(dayStart(new Date(), 1).getTime() - 20_000);
    const { page, open, hold, refused, button, punchesSent, close } = await make({ at: night, stored: BREAK(ago(HOUR, night.getTime())) });
    await open('clock');
    await button('clock.resume').waitFor();
    await hold();
    for (let turn = 0; turn < 80 && await button('clock.oldBreakDone').count() === 0; turn += 1) await page.clock.runFor(500);
    await refused(['clock.oldBreakDone', 'clock.oldBreakMissed', 'clock.oldBreakNow'], () => button('clock.oldBreakDone').tap());
    assert.deepEqual(punchesSent(), []);
    await close();
  },

  // Another open tab adds a note nobody signed in for: "Was this you?" comes, and moves what stands below it.
  async 'was-this-you'(make) {
    const { page, t, open, hold, refused, button, close } = await make({ at: new Date(), stored: IN() });
    await open('clock');
    await button('clock.stop').waitFor();
    await page.waitForTimeout(SETTLE_MS + 200);
    await hold();
    await page.evaluate((note) => {
      const key = Object.keys(localStorage).find((name) => name.startsWith('phoenix-punches:'));
      localStorage.setItem(key, JSON.stringify([...JSON.parse(localStorage.getItem(key)), note]));
      window.dispatchEvent(new StorageEvent('storage', { key }));
    }, NOT_SIGNED_IN());
    await page.getByRole('heading', { name: t('confirm.title') }).waitFor();
    await refused(CLOCK_BUTTONS, () => button('clock.takeBreak').tap());
    await close();
  },

  // The worker's own answer to "Was this you?" takes the question away, and the clock's buttons move up under the finger. A
  // second tap punches nothing, and after a moment a press is taken again.
  async 'that-was-me'(make, screen) {
    const { page, t, open, hold, pass, refused, punchesSent, button, close } = await make({ at: new Date(), stored: [...IN(), NOT_SIGNED_IN()] });
    await open(screen);
    await page.getByRole('heading', { name: t('confirm.title') }).waitFor();
    await button('clock.stop').waitFor();
    await page.waitForTimeout(SETTLE_MS + 200);
    await hold();
    await button('confirm.mine').tap();
    await page.getByRole('heading', { name: t('confirm.title') }).waitFor({ state: 'detached' });
    await refused(CLOCK_BUTTONS, () => button('clock.takeBreak').tap());
    assert.ok(!punchesSent().includes('break_start'), 'and no break began');
    await pass(SETTLE_MS + 100);
    await page.locator('.settling').first().waitFor({ state: 'detached' });
    await button('missed.open').tap();
    await page.getByText(t('missed.title'), { exact: true }).waitFor();
    await close();
  },

  // Two punches nobody signed in for. Two taps on one answer give one answer: the next question lies under the finger then.
  async 'two-questions'(make) {
    for (const key of ['confirm.mine', 'confirm.notMine']) {
      for (const gap of DOUBLE_TAPS) {
        const stored = [punch({ id: 'q-in', at: ago(5 * HOUR), place: null, unsigned: 'a-visit' }), punch({ id: 'q-out', inId: 'q-in', action: 'out', reason: 'shift_end', at: ago(HOUR), place: null, unsigned: 'a-visit' })];
        const { page, open, button, placeOf, tapAt, close } = await make({ stored });
        await open('home');
        await page.locator('.confirm-one').nth(1).waitFor();
        await page.waitForTimeout(SETTLE_MS + 500);
        await button(key).evaluate((element) => element.scrollIntoView({ block: 'center' })); // Not under the menu.
        const aimed = await placeOf(button(key));
        await tapAt(aimed);
        await page.waitForTimeout(gap);
        await tapAt(aimed);
        await page.waitForTimeout(400);
        assert.equal(await page.locator('.confirm-one').count(), 1, `${key}, ${gap} ms apart: the second question still waits for an answer`);
        await page.waitForTimeout(SETTLE_MS);
        await button(key).tap();
        await page.locator('.confirm-one').waitFor({ state: 'detached' });
        await close();
      }
    }
  },

  // Words stand above the menu. The first tap on "Clock out" takes them away, and the second one still clocks out.
  async 'out-over-words'(make, screen) {
    const { page, open, says, button, sent, close } = await make({ stored: BREAK(ago(HOUR)) });
    await open(screen);
    await button('clock.resume').waitFor();
    await page.waitForTimeout(SETTLE_MS + 200);
    await button('clock.resume').tap();
    await button('clock.takeBreak').waitFor();
    await button('clock.takeBreak').tap();
    await says('clock.rule.too_soon');
    await page.waitForTimeout(DOUBLE_TAP_MS);
    await button('clock.stop').tap();
    await page.waitForTimeout(PAUSE_MS + 50);
    await button('home.tapAgainOut').tap();
    assert.deepEqual(await sent(2), ['break_end', 'shift_end'], 'two taps are a clock-out');
    await close();
  },

  // The office shows that it keeps the mark "not mine", so the held punch goes and its box with it.
  async 'held-goes'(make) {
    const { office, page, t, open, hold, refused, button, delay, close } = await make({ at: new Date(), stored: [...IN(), { ...NOT_SIGNED_IN(), claim: 'not_mine', state: 'held' }] });
    office.state.punches.push({ client_id: 'here-in', answer: { punch_id: 'punch-here', flags: [], on_hold: false }, sent: { client_id: 'here-in', punched_at: ago(2 * HOUR), without_sign_in: null } });
    delay('/v1/timeclock/punches', 3_000);
    await open('clock');
    await page.getByRole('heading', { name: t('held.title') }).waitFor();
    await button('clock.takeBreak').waitFor();
    await hold();
    await page.getByRole('heading', { name: t('held.title') }).waitFor({ state: 'detached' });
    await refused(CLOCK_BUTTONS, () => button('clock.takeBreak').tap());
    await close();
  },

  // The answer to a press lies over the page, and on a small phone over a button. Every button can be scrolled out from
  // under it, and it goes by itself after its time, at once with OK, and with the next press. No button moves when it goes, and
  // for a moment after it went, whichever way, no press is taken.
  async 'answer-goes'(make, screen) {
    const { page, t, open, says, still, placesOf, placeOf, hold, button, view, punchesSent, close } = await make({ at: new Date(), stored: IN() });
    const words = page.getByText(t('clock.rule.too_soon'), { exact: true });
    const gone = async (when) => {
      await words.waitFor({ state: 'detached' });
      assert.equal(await page.locator('.press-answer .sync-row').count(), 0, when);
    };
    await open(screen);
    await button('clock.stop').waitFor();
    await page.waitForTimeout(SETTLE_MS + 200);
    await hold();
    await button('clock.takeBreak').tap();
    await button('clock.resume').waitFor();
    await button('clock.resume').tap();
    await says('clock.rule.too_soon');
    const under = await page.evaluate(() => [...document.querySelectorAll('main button')].filter((each) => !each.closest('.press-answer')).flatMap((each) => {
      each.scrollIntoView({ block: 'center' });
      const bar = document.querySelector('.press-answer').getBoundingClientRect();
      const box = each.getBoundingClientRect();
      return box.bottom <= bar.top + 1 ? [] : [each.textContent.trim()];
    }));
    assert.deepEqual(under, [], `${screen}: every button can be scrolled out from under the words`);
    const end = await page.evaluate(() => { window.scrollTo(0, document.documentElement.scrollHeight); return window.scrollY; });
    await page.clock.runFor(2_000);
    const before = await placesOf(['clock.resume', 'clock.doneForDay']);
    // The same words for one more press get their whole time again.
    await button('clock.resume').tap();
    await page.waitForTimeout(200); // The page has begun to count.
    await page.clock.runFor(ANSWER_MS - 500);
    await says('clock.rule.too_soon');
    await view(`answer-${screen}`);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.clock.runFor(1_000);
    await gone('the words go by themselves');
    assert.equal(await page.evaluate(() => window.scrollY), end, 'at the end of the page nothing moves when they go');
    await still(before, 'the words are gone');
    await button('clock.resume').tap();
    await says('clock.notTaken');
    assert.deepEqual(punchesSent(), ['break_start'], 'a press just after they went by themselves is not taken');
    await page.clock.runFor(SETTLE_MS);

    await button('clock.resume').tap();
    await button('clock.takeBreak').waitFor();
    await button('clock.takeBreak').tap();
    await says('clock.rule.too_soon');
    await button('sync.ok').tap();
    await gone('OK takes them away at once');
    await button('clock.takeBreak').tap();
    await says('clock.rule.too_soon');
    await page.clock.runFor(SETTLE_MS);
    const face = await placeOf(page.locator(screen === 'home' ? '.timecard-top' : '.face'));
    await button('missed.open').tap();
    await gone('and so does the next press, also one that punches nothing');
    await button('clock.takeBreak').tap();
    assert.equal(await page.locator('.press-answer .sync-row').count(), 1, 'the press after that one is not taken either');
    assert.deepEqual(punchesSent(), ['break_start', 'break_end']);
    assert.ok(same(await placeOf(page.locator(screen === 'home' ? '.timecard-top' : '.face')), face));
    await close();
  },

  // A full phone lost a punch before the app was closed. The red words are the first thing on the screen, above the clock.
  // "I told the office" asks once more, because they are the only note of that punch, and a double tap does not count as
  // two. Asking moves no button. The words go with the second press and the buttons move up, so for a moment no press there is taken.
  async 'lost-told'(make, screen) {
    const { page, t, open, hold, pass, refused, still, button, placeOf, placesOf, tapAt, punchesSent, sent, view, close } = await make({ at: new Date(), stored: IN(), prepare: LOST });
    await open(screen);
    const words = page.locator('.sync-lost');
    await words.waitFor();
    await button('clock.takeBreak').waitFor();
    await page.waitForTimeout(SETTLE_MS + 200);
    await view(`lost-${screen}`);
    assert.equal(await words.count(), 1, 'said once');
    const told = await placeOf(button('way.lostTold'));
    assert.ok(told.top + told.height < (await placeOf(page.locator(screen === 'home' ? '.timecard' : '.clock-card'))).top, 'it stands above the clock');
    await button('clock.takeBreak').scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, 0));
    await hold();
    const before = await placesOf(CLOCK_BUTTONS);
    await tapAt(told);
    await button('way.lostAgain').waitFor();
    await tapAt(told);
    await page.waitForTimeout(100);
    assert.equal(await words.count(), 1, 'a double tap does not take the note away');
    await still(before, 'the phone asks once more');
    const edge = await button('way.lostAgain').evaluate((element) => ({ right: element.getBoundingClientRect().right, screen: document.documentElement.clientWidth, cut: element.scrollWidth - element.clientWidth }));
    assert.ok(edge.right <= edge.screen - 8 && edge.cut <= 1, `the question is whole inside the screen: ${JSON.stringify(edge)}`);
    await view(`lost-again-${screen}`);
    await page.clock.runFor(ARMED_MS + 100);
    await button('way.lostTold').waitFor();
    await still(before, 'and the question goes by itself');
    await tapAt(told);
    await page.clock.runFor(PAUSE_MS + 100);
    assert.notEqual(await page.evaluate(() => Object.keys(localStorage).find((key) => key.startsWith('phoenix-lost:')) ?? null), null, 'the note is still there');
    await tapAt(await placeOf(button('way.lostAgain')));
    await words.waitFor({ state: 'detached' });
    await refused(CLOCK_BUTTONS, () => button('clock.takeBreak').tap());
    assert.deepEqual(punchesSent(), [], `${t('way.lostTold')}: a second tap makes no punch`);
    await pass(SETTLE_MS + 100);
    await page.locator('.settling').first().waitFor({ state: 'detached' });
    await button('clock.takeBreak').tap();
    assert.deepEqual(await sent(1), ['break_start']);
    await close();
  },

  // The day's schedule arrives while Clock is open. Back on Today the button waits the one second every opened screen does,
  // and the schedule adds nothing to it.
  async 'screen-left'(make) {
    const { page, context, t, open, ready, noWait, close } = await make({ stored: BEFORE() });
    let answer;
    const asked = new Promise((done) => { answer = done; });
    await context.route('**/v1/sf/jobs**', async (route) => { await asked; await route.fulfill(ONE_JOB); });
    const to = (key) => page.getByRole('navigation').getByRole('button', { name: t(key), exact: true }).tap();
    await open('home');
    const start = page.locator('.timecard .btn-start');
    await start.filter({ hasText: LAST_JOB.title }).waitFor();
    await to('nav.clock');
    await page.locator('.clock-card').waitFor();
    answer();
    await page.locator('.job-option', { hasText: JOB_A.title }).first().waitFor();
    await page.waitForTimeout(SETTLE_MS + 200);
    await to('nav.home');
    await start.filter({ hasText: JOB_A.title }).waitFor();
    await ready();
    await page.waitForTimeout(300);
    await noWait('Today is opened again');
    await close();
  },

  // "Switch job" on Today opens Clock, where "Take a break" can lie under the finger. A second tap starts no break. The same
  // when a worker who forgot to clock out starts a new shift from Today, and for the menu.
  async 'opens-clock'(make, way) {
    const began = new Date(dayStart(new Date()).getTime() - 3 * HOUR);
    const stored = way === 'clock.forgotOut' ? [punch({ id: 'here-in', at: began.toISOString(), state: 'stored', officeId: 'punch-here', place: null })] : IN();
    const { page, t, open, hold, pass, refused, button, punchesSent, sent, close } = await make({ at: new Date(), stored });
    await open('home');
    await button('clock.stop').waitFor();
    await page.waitForTimeout(SETTLE_MS + 200);
    const to = way === 'nav.clock' ? page.getByRole('navigation').getByRole('button', { name: t(way), exact: true }) : button(way);
    await hold();
    await to.tap();
    await page.locator('.clock-card').waitFor();
    await refused(CLOCK_BUTTONS, () => button('clock.takeBreak').tap());
    assert.deepEqual(punchesSent(), [], 'no break began');
    await pass(SETTLE_MS + 100);
    await page.locator('.settling').first().waitFor({ state: 'detached' });
    await button('clock.takeBreak').tap();
    assert.deepEqual(await sent(1), ['break_start'], 'a moment later a press is taken');
    await close();
  },

  // A press that is refused leaves the page where the worker scrolled it: a jump would bring other buttons under the finger.
  // One that is taken goes up to the new status.
  async 'stays-put'(make, screen) {
    const { page, open, says, button, pass, hold, close } = await make({ at: new Date(), stored: IN() });
    const down = () => page.evaluate(() => { window.scrollTo(0, 90); return window.scrollY; });
    await open(screen);
    await button('clock.takeBreak').waitFor();
    await page.waitForTimeout(SETTLE_MS + 200);
    await hold();
    assert.equal(await down(), 90, 'the page can be scrolled');
    await button('clock.takeBreak').tap();
    await button('clock.resume').waitFor();
    await page.waitForFunction(() => window.scrollY === 0);
    await down();
    await button('clock.resume').tap();
    await says('clock.rule.too_soon');
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => window.scrollY), 90, `${screen}: a refused press moves nothing`);
    await pass(DOUBLE_TAP_MS + 100);
    await close();
  },

  // The worker signs out while the office's list is on its way. It is not kept on the phone after that.
  async 'sign-out'(make) {
    const { page, t, open, button, delay, close } = await make({ stored: IN() });
    const kept = () => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('phoenix-office-punches')));
    const path = (each) => new URL(each.url()).pathname === '/v1/timeclock/punches' && each.method() === 'GET';
    delay('/v1/timeclock/punches', 2_500);
    const asked = page.waitForRequest(path);
    await open('home');
    const answered = (await asked).response();
    await button('settings.title').tap();
    await button('settings.signOut').tap();
    await button('leave.signOut').tap();
    await button('app.signIn').waitFor();
    assert.deepEqual(await kept(), [], 'the office had not answered yet');
    assert.equal((await answered).status(), 200);
    await page.waitForTimeout(400);
    assert.deepEqual(await kept(), [], `${t('settings.signOut')}: an answer that comes after it is not kept`);
    await close();
  },
};

export const PRESS_STEPS = [['job-arrives'], ['office-word'], ['left-open', 'clock'], ['left-open', 'home'], ['refused'], ['full-phone', 'clock'], ['full-phone', 'home'], ['midnight', 'clock'], ['midnight', 'home'], ['office-out'],
  ['double-in', 'home'], ['double-in', 'clock'], ['extra-out', 'home'], ['extra-out', 'clock'], ['old-break'], ['break-grows-old'], ['was-this-you'],
  ['that-was-me', 'home'], ['that-was-me', 'clock'], ['held-goes'], ['two-questions'], ['out-over-words', 'home'], ['out-over-words', 'clock'], ['answer-goes', 'home'], ['answer-goes', 'clock'], ['lost-told', 'home'], ['lost-told', 'clock'], ['screen-left'], ['sign-out'],
  ['opens-clock', 'clock.switch'], ['opens-clock', 'clock.forgotOut'], ['opens-clock', 'nav.clock'], ['stays-put', 'home'], ['stays-put', 'clock']];

/** Every walk at each phone size in both languages, `times` over. `steps` names the walks to take. */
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
