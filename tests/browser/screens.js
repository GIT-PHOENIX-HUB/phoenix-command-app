// Opens every screen of the real app in a browser, at two phone sizes, a small
// Android size and desktop size, in English and Spanish, light and dark, twice:
// with the office's system as it is today (nothing stored, the new services not
// connected) and with everything connected (made-up records from the stand-in
// gateway).
//
//   npm run test:screens
//
// ONLY=phone-en-today,review-es runs some of them. With their own STAND_IN_PORT and SCREENS_PORT several runs can go at the same time.
//
// It builds the app with the made-up worker of tests/browser/, starts the
// stand-in gateway and a server with the production security headers, and
// leaves its pictures in .run/screens/. Needs Playwright and its browser:
// either installed where Node finds it, or PLAYWRIGHT=<folder of the package>.
// ONLY=still or ONLY=review-en runs one part. ONLY=steady with TIMES=30 and SLOW=200 repeats the steps that leave a page,
// with answers up to that many milliseconds late. ONLY=press with TIMES and SLOW does the same for the walks of right-button.js. For parts at the same time give each its own STAND_IN_PORT, SCREENS_PORT
// and SCREENS_APP.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { translate } from '../../src/i18n/text.ts';
import { reviewFixes, tapTwice } from './review.js';
import { patient } from './patient.js';
import { rightButton } from './right-button.js';
import { devMode } from './dev-mode.js';
import { fontButtons, stillButtons } from './still-buttons.js';
import { STAND_IN_WORKER, createStandIn } from './stand-in-gateway.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ? join(process.env.PLAYWRIGHT, 'index.js') : 'playwright');

const GATEWAY_PORT = Number(process.env.STAND_IN_PORT) || 9361;
const APP_PORT = Number(process.env.SCREENS_PORT) || 9362;
const GATEWAY = `http://127.0.0.1:${GATEWAY_PORT}`;
const APP = `http://127.0.0.1:${APP_PORT}`;
const BUILD = resolve(root, process.env.SCREENS_APP || `.run/screens-app-${APP_PORT}`);
const SHOTS = resolve(root, process.env.SHOTS || '.run/screens');

const VIEWS = [
  { name: 'phone', width: 390, height: 844, touch: true },
  { name: 'android', width: 360, height: 640, touch: true },
  { name: 'small-phone', width: 320, height: 568, touch: true },
  { name: 'desktop', width: 1280, height: 800, touch: false },
];
const SCALE = Number(process.env.SCALE) || 1;
const TABS = ['home', 'clock', 'log', 'ask', 'more'];
const SCREENS = [...TABS, 'files', 'team', 'chat', 'learn', 'me', 'notes', 'private', 'office', 'inbox', 'sign', 'brief', 'connected'];
const TITLES = {
  clock: 'clock.title', log: 'log.title', ask: 'ask.needTitle', more: 'more.title', files: 'files.title', team: 'team.title', chat: 'chat.title',
  learn: 'learn.title', me: 'me.title', notes: 'notes.title', private: 'private.title', office: 'desk.title',
  inbox: 'inbox.title', sign: 'sign.title', brief: 'brief.title', connected: 'link.title',
};
/** Screens that ask for something the gateway does not have yet. */
const ASKS_OFFICE = ['home', 'learn', 'me', 'office', 'inbox', 'sign', 'brief'];
const PLACE = { latitude: 33.45, longitude: -112.07, accuracy: 9 };

function run(command, args, env = {}) {
  return new Promise((done, failed) => {
    const child = spawn(command, args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('exit', (code) => (code === 0 ? done(output) : failed(new Error(`${command} ${args.join(' ')} failed:\n${output}`))));
  });
}

async function reachable(url) {
  for (let tries = 0; tries < 50; tries += 1) {
    try {
      await fetch(url);
      return;
    } catch {
      await new Promise((wait) => setTimeout(wait, 100));
    }
  }
  throw new Error(`${url} did not start`);
}

async function walk(browser, standIn, { view, lang, connected, deep, dark = false }) {
  standIn.reset();
  standIn.state.connected = connected;
  const t = (key, values) => translate(lang, key, values);
  const label = `${view.name}-${lang}-${connected ? 'connected' : 'today'}${dark ? '-dark' : ''}`;
  const context = await browser.newContext({
    viewport: { width: view.width, height: view.height },
    locale: lang === 'es' ? 'es-MX' : 'en-US',
    timezoneId: 'America/Denver',
    isMobile: view.touch,
    hasTouch: view.touch,
    deviceScaleFactor: SCALE,
    geolocation: PLACE,
    permissions: ['geolocation', 'clipboard-read', 'clipboard-write', 'microphone'],
    colorScheme: dark ? 'dark' : 'light',
  });
  await context.addInitScript((worker) => { globalThis.phoenixTestWorker = worker; }, STAND_IN_WORKER);
  const page = await context.newPage();
  const faults = [];
  const outside = [];
  page.on('pageerror', (error) => faults.push(`page: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    // A route the gateway does not have answers 404, and the browser notes that itself. The deep walk also makes chat fail once.
    const expected = !connected && message.location().url.startsWith(GATEWAY) && /404|502/.test(message.text());
    if (!expected) faults.push(`console: ${message.text()} ${message.location().url}`);
  });
  page.on('request', (request) => {
    const { hostname, protocol } = new URL(request.url());
    if (protocol.startsWith('http') && hostname !== '127.0.0.1') outside.push(request.url());
  });

  let shot = 0;
  const check = async (name) => {
    const { wide, small } = await page.evaluate(() => {
      const visible = (element) => element.getClientRects().length > 0;
      return {
        wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        small: [...document.querySelectorAll('button, a[href], input:not([type=radio]):not([type=checkbox]):not([type=file]), textarea, summary, .choice-row label, .check')]
          .filter(visible)
          .map((element) => ({ text: element.textContent.trim().slice(0, 30) || element.getAttribute('aria-label') || element.type, box: element.getBoundingClientRect() }))
          .filter(({ box }) => box.width > 1 && (box.height < 47.5 || box.width < 47.5))
          .map(({ text, box }) => `${text} ${Math.round(box.width)}x${Math.round(box.height)}`),
      };
    });
    assert.ok(wide <= 0, `${label} ${name}: the page is ${wide}px too wide`);
    assert.deepEqual(small.filter((text) => !text.startsWith(t('app.skip'))), [], `${label} ${name}: touch targets under 48px`);
    shot += 1;
    await page.screenshot({ path: join(SHOTS, `${label}-${String(shot).padStart(2, '0')}-${name}.png`), fullPage: !process.env.VIEW_ONLY });
  };
  const open = async (screen) => {
    await page.goto(screen === 'home' ? APP : `${APP}/?screen=${screen}`);
    await page.locator('h1').first().waitFor();
    if (TITLES[screen]) await page.getByRole('heading', { level: 1, name: t(TITLES[screen]), exact: true }).waitFor();
    await page.waitForLoadState('networkidle');
  };
  const button = (name) => page.getByRole('button', { name, exact: true });

  try {
    await page.goto(APP);
    await button(t('app.signIn')).click();
    await page.getByText('Test Customer Alpha').first().waitFor();

    for (const screen of SCREENS) {
      await open(screen);
      const body = await page.locator('body').innerText();
      if (ASKS_OFFICE.includes(screen)) {
        assert.equal(body.includes(t('connect.not')), !connected, `${label} ${screen}: "not connected" is said exactly when it is true`);
      }
      if (!connected) {
        for (const made of ['Sample lesson', 'Sample forecast', 'Sample note', 'Sample task']) {
          assert.equal(body.includes(made), false, `${label} ${screen}: nothing is shown in place of what is not connected`);
        }
      }
      if (!TABS.includes(screen)) {
        assert.equal((await page.locator('.tab[aria-current="page"]').innerText()).trim().toLowerCase(), t('nav.more').toLowerCase(), `${label} ${screen}: sits under More`);
      }
      await check(screen);
    }

    if (deep && connected) {
      // The lesson: answer it, find the answer still there after a reload, then ask chat about it.
      await open('learn');
      await page.getByText('Sample lesson A').first().waitFor();
      await button('The first sample choice').first().click();
      await page.getByText(t('learn.notYet')).waitFor();
      await page.reload();
      await page.getByText(t('learn.notYet')).waitFor();
      assert.equal(await button('The second sample choice').first().isDisabled(), true, 'a second try is not offered');
      await check('lesson-answered');
      await page.locator('details.past').first().locator('summary').click();
      await page.locator('details.past').first().getByRole('button', { name: 'The first sample choice', exact: true }).click();
      await page.getByText(t('learn.right')).waitFor();
      await button(t('learn.goDeeper')).first().click();
      await page.getByRole('heading', { level: 1, name: t('chat.title') }).waitFor();
      await page.getByText(/Stand-in answer\./).waitFor();
      await check('lesson-to-chat');

      // Goals, and the morning card that counts them.
      await open('me');
      const review = await page.locator('.card', { hasText: t('review.title') }).innerText();
      assert.ok(review.indexOf('something going well') < review.indexOf('one thing to work on'), 'the good note is read first');
      await page.getByLabel(t('goals.new')).fill('Sample goal for today');
      await button(t('goals.add')).click();
      await page.getByRole('checkbox', { name: 'Sample goal for today' }).check();
      await check('goal-met');
      await open('home');
      await page.getByText(t('morning.goals', { met: 1, set: 1 })).waitFor();
      await page.getByText('Sample forecast: cold and clear').waitFor();

      // A note for the next crew.
      await open('notes');
      await page.getByRole('button', { name: /Test Customer Alpha/ }).first().click();
      await page.getByLabel(t('notes.text'), { exact: true }).fill('Sample note for whoever comes next');
      await page.getByLabel(t('notes.forNextCrew')).check();
      await button(t('notes.keep')).click();
      await page.getByText(t('notes.nextCrew'), { exact: true }).waitFor();
      await page.getByText(t('notes.handoff', { job: 'TEST-1001 · Test Customer Alpha' })).or(page.locator('.handoff')).first().waitFor();
      await check('note-kept');

      // An idea goes out without the sign-in and without a name.
      await open('private');
      const before = standIn.state.writes.length;
      await page.getByLabel(t('ideas.issue')).fill('Sample problem');
      await page.getByLabel(t('ideas.solution')).fill('Sample fix');
      await button(t('ideas.send')).click();
      await page.getByText(t('ideas.sent'), { exact: true }).waitFor();
      const [idea] = standIn.state.writes.slice(before);
      assert.equal(idea.path, '/v1/improvements');
      assert.equal(idea.signedIn, false, 'the idea was sent without the sign-in');
      assert.deepEqual(Object.keys(idea.sent).sort(), ['client_id', 'issue', 'solution']);

      // The journal: locked on the device, shut by a wrong passcode, open with the right one.
      await page.getByLabel(t('journal.newPasscode')).fill('sample passcode');
      await page.getByLabel(t('journal.again')).fill('sample passcode');
      await button(t('journal.start')).click();
      await page.getByLabel(t('journal.entry')).fill('Sample journal words nobody else reads');
      await button(t('journal.keep')).click();
      await page.getByText('Sample journal words nobody else reads').waitFor();
      const stored = await page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('phoenix-journal:')).map(([, value]) => value).join(''));
      assert.ok(stored.length > 0 && !stored.includes('Sample journal') && !stored.includes('sample passcode'), 'the journal is unreadable on the device');
      await button(t('journal.lock')).click();
      assert.equal(await page.getByText('Sample journal words nobody else reads').count(), 0);
      await page.getByLabel(t('journal.passcode')).fill('wrong passcode');
      await button(t('journal.open')).click();
      await page.getByText(t('journal.wrong')).waitFor();
      await page.getByLabel(t('journal.passcode')).fill('sample passcode');
      await button(t('journal.open')).click();
      await page.getByText('Sample journal words nobody else reads').waitFor();
      await check('idea-and-journal');

      // The billing check flags what differs.
      await open('office');
      await page.getByText(t('desk.over', { count: 20 })).waitFor();
      await page.getByText(t('desk.under', { count: 2 })).waitFor();
      await page.getByText(t('desk.differ', { count: 2 })).waitFor();
      await page.getByRole('radio', { name: t('desk.lastWeek') }).check();
      await page.getByText(t('desk.over', { count: 20 })).waitFor();

      // The clock still reaches the office.
      await open('clock');
      await page.getByRole('button', { name: /Test Customer Alpha/ }).first().click();
      await button(t('clock.start')).click();
      await page.locator('.badge-stored').first().waitFor();
      await check('clocked-in');
      await open('home');
      await page.locator('.timecard-in').waitFor();
      await check('today-on-the-clock');

      // A request: a few taps, sent once, and the office's answer comes back to the phone.
      await open('ask');
      await button(t('cat.material.wire')).click();
      await button(t('ask.more')).click();
      await page.getByRole('radio', { name: t('urgency.now') }).check();
      await page.getByLabel(t('ask.words')).fill('Sample request: two rolls of 12/2');
      // A voice note: tap, talk, and leave the screen without tapping stop. What was said is kept.
      await page.locator('.rec').click();
      await page.locator('.rec-on').waitFor();
      await page.waitForTimeout(1_300);
      await page.screenshot({ path: join(SHOTS, `${label}-recording.png`) });
      await page.getByRole('navigation').getByRole('button', { name: t('nav.clock'), exact: true }).click();
      await page.getByRole('heading', { level: 1, name: t('clock.title'), exact: true }).waitFor();
      await page.getByRole('navigation').getByRole('button', { name: t('nav.ask'), exact: true }).click();
      await page.locator('.note-list li').waitFor();
      assert.equal(await page.locator('.note-list li').count(), 1, 'leaving in the middle of a recording keeps it');
      assert.equal(await page.getByLabel(t('ask.words')).inputValue(), 'Sample request: two rolls of 12/2', 'and the words written so far');
      await check('request-form');
      await button(t('ask.sendNeed')).click();
      await page.getByText(t('track.sentNow')).first().waitFor();
      await check('request-sent');
      const asked = standIn.state.writes.filter((write) => write.path === '/v1/requests');
      assert.equal(asked.length, 1, 'the request was sent once');
      await page.getByText(t('ask.voiceAtOffice', { count: 1, total: 1 })).waitFor();
      assert.equal(standIn.state.writes.filter((write) => /^\/v1\/requests\/[^/]+\/voice$/.test(write.path)).length, 1, 'the voice note followed, once');
      assert.equal(asked[0].sent.voice_notes, 1);
      assert.deepEqual([asked[0].sent.kind, asked[0].sent.category, asked[0].sent.qty, asked[0].sent.urgency, asked[0].sent.job_id], ['material', 'wire', 2, 'now', 'TEST-1001']);

      // The office answers from its inbox, and a decision takes one tap.
      await open('inbox');
      const mine = page.locator('.ticket', { hasText: 'Sample request: two rolls of 12/2' });
      await mine.getByLabel(t('inbox.reply', { name: 'Sample Tech' })).fill('Sample answer: on the truck today');
      await mine.getByRole('button', { name: t('inbox.onIt'), exact: true }).click();
      await mine.locator('.answer', { hasText: 'Sample answer: on the truck today' }).waitFor();
      await check('inbox');
      await page.locator('.ticket-decide').getByRole('button', { name: t('decision.yes'), exact: true }).click();
      await page.locator('.ticket .answer', { hasText: t('decision.yes') }).waitFor();
      assert.equal(await page.locator('.ticket-decide').count(), 0, 'a decided request no longer asks for a decision');

      await open('ask');
      await page.locator('.seg button').nth(2).click();
      await page.getByText('Sample answer: on the truck today').waitFor();
      await page.getByText(t('track.workingNow')).waitFor();
      await check('request-answered');
      await open('home');
      await page.getByText(t('home.answers')).waitFor();
      await check('today-with-an-answer');

      // The lead signs with their own sign-in. There is no name to type.
      await open('sign');
      assert.equal(await page.locator('.ticket input, .ticket textarea').count(), 0, 'nothing to type a name into');
      await check('sign-logs');
      await button(t('sign.sign', { name: 'Sample Tech' })).click();
      await page.getByText(t('sign.signedBy', { name: 'Sample Tech' })).waitFor();

      await open('brief');
      await page.getByText(translate(lang, 'brief.crewWorked', { worked: 3, total: 3 }), { exact: false }).waitFor();
      await page.getByText(t('brief.stuckNone')).or(page.locator('.brief-stuck p').first()).first().waitFor();
      await check('brief');

      await open('connected');
      await page.locator('.link-yes', { hasText: t('link.punches') }).waitFor();
      await page.locator('.link-yes', { hasText: t('link.requests') }).waitFor();
      await page.locator('.link', { hasText: t('link.switches') }).getByText(t('link.notTried')).waitFor();
      await page.waitForFunction((asking) => !document.body.innerText.includes(asking), t('link.asking'));
      await check('what-is-connected');

      // Somebody else opens the phone without signing in and clocks out. At the next sign-in the worker is asked.
      const reopened = await context.newPage();
      await reopened.goto(`${APP}/?screen=clock`);
      await reopened.getByRole('button', { name: t('app.workOffline', { name: 'Sample Tech' }), exact: true }).click();
      await reopened.waitForTimeout(3_200);
      await tapTwice(reopened, t('clock.stop'), t('home.tapAgainOut'));
      await reopened.locator('.rows .badge-waiting').waitFor();
      await reopened.locator('.unsigned').getByRole('button').click();
      await reopened.getByRole('heading', { name: t('confirm.title') }).waitFor();
      await reopened.waitForTimeout(1_500);
      assert.equal(standIn.state.writes.filter((write) => write.path === '/v1/timeclock').length, 1, 'the punch waits for the answer');
      await reopened.goto(APP);
      await reopened.getByRole('heading', { name: t('confirm.title') }).waitFor();
      await reopened.screenshot({ path: join(SHOTS, `${label}-was-this-you.png`), fullPage: true });
      await reopened.getByRole('button', { name: t('confirm.notMine'), exact: true }).click();
      await reopened.getByRole('heading', { name: t('confirm.title') }).waitFor({ state: 'detached' });
      await reopened.goto(`${APP}/?screen=clock`);
      await reopened.getByText(`${t('mark.unsignedNotMine')} ${t('mark.kept')}`).waitFor();
      const marked = standIn.state.writes.filter((write) => write.path === '/v1/timeclock').at(-1).sent;
      assert.deepEqual([marked.action, marked.without_sign_in], ['out', 'not_mine'], 'the mark and the answer went to the office');
      await reopened.close();
    }

    if (deep && !connected) {
      // With no route for ideas, the idea stays on the phone and the screen says so.
      await open('private');
      await page.getByLabel(t('ideas.issue')).fill('Sample problem');
      await page.getByLabel(t('ideas.solution')).fill('Sample fix');
      await button(t('ideas.send')).click();
      await page.getByText(t('ideas.notConnected')).waitFor();
      await page.getByText(t('ideas.here'), { exact: true }).waitFor();
      await check('idea-not-connected');

      // The gateway as it is today: a clock-in is answered and not stored, and the screen says exactly that.
      const rest = () => page.waitForTimeout(3_200); // longer than the double-tap guard
      await open('clock');
      await page.getByRole('button', { name: /Test Customer Alpha/ }).first().click();
      await button(t('clock.start')).click();
      await page.locator('.rows .badge-received').first().waitFor();
      assert.equal(await page.locator('.badge-stored').count(), 0, 'nothing is called stored');
      await page.getByText(t('clock.handIn')).first().waitFor();
      // No route for a job switch: it stays here, and the clock-out behind it still goes.
      await rest();
      await button(t('clock.switch')).click();
      await page.getByRole('button', { name: /Test Customer Beta/ }).first().click();
      await button(t('clock.switchTo')).click();
      await page.getByText(t('clock.noRoute')).waitFor();
      await rest();
      await tapTwice(page, t('clock.stop'), t('home.tapAgainOut'));
      await page.waitForFunction(() => document.querySelectorAll('.rows .badge-received').length === 2);
      await check('today-switch-has-no-route');
      const tried = standIn.state.writes.filter((write) => write.path.startsWith('/v1/timeclock'));
      assert.ok(tried.some((write) => write.path === '/v1/timeclock/switch'), 'the switch was tried');
      const punches = tried.filter((write) => write.path === '/v1/timeclock');
      assert.deepEqual(punches.map((write) => write.sent.action), ['in', 'out'], 'the clock-out was not held back');
      assert.equal(punches[1].sent.in_client_id, punches[0].sent.client_id, 'the clock-out ends the clock-in the office answered for');
      assert.equal(punches[1].sent.needs_look, 'missed');

      // A log written alone goes without anybody signing as a lead.
      await open('log');
      assert.equal(await page.locator('.log input[type=text]').count(), 2, 'no name to type: only the job and the crew');
      assert.equal(await page.locator('input[type=checkbox]').count(), 1, 'one signature: the worker\'s own');
      await page.getByRole('button', { name: /Test Customer Alpha/ }).first().click();
      await page.getByLabel(t('log.hours'), { exact: true }).fill('8');
      await page.getByLabel(t('log.work'), { exact: true }).fill('Sample work done alone');
      await page.getByLabel(t('log.techSign')).check();
      await check('log-alone');
      await button(t('log.send')).click();
      await page.getByText(t('log.kept')).or(page.getByText(t('log.atOffice'))).first().waitFor();
      await page.locator('.message .badge-received').waitFor();
      const [log] = standIn.state.writes.filter((write) => write.path === '/v1/dailylog');
      assert.match(log.sent.flags, /Lead has not signed/);
      assert.doesNotMatch(log.sent.flags, /Signed by lead/);

      // A request with nowhere to go stays on the phone and says so.
      await open('ask');
      await button(t('cat.material.boxes')).click();
      await button(t('ask.sendNeed')).click();
      await page.getByText(t('ask.noRoute')).waitFor();
      await page.getByText(t('track.hereNow')).waitFor();
      await check('request-has-no-route');
      await open('connected');
      await page.locator('.link-not_stored', { hasText: t('link.punches') }).waitFor();
      await page.locator('.link', { hasText: t('link.switches') }).getByText(t('link.noRoute')).waitFor();
      await page.waitForFunction((asking) => !document.body.innerText.includes(asking), t('link.asking'));
      await check('what-is-connected');

      // When chat fails, the reason is on the screen and the question box does not cover it.
      await open('chat');
      await page.getByLabel(t('chat.input'), { exact: true }).fill('force upstream error');
      await button(t('chat.send')).click();
      await page.locator('.message-warn').waitFor();
      await page.waitForTimeout(300);
      const [failure, form] = await Promise.all([page.locator('.message-warn').boundingBox(), page.locator('.chat-form').boundingBox()]);
      assert.ok(failure.y + failure.height <= form.y + 1, `${label}: the question box covers what went wrong`);
      assert.ok(failure.y >= 0 && failure.y + failure.height <= view.height, `${label}: what went wrong is in view`);
      await check('chat-failed');
    }

    if (deep) {
      // Location refused: the punch still goes, marked "no location", and holds nothing back.
      const blind = await browser.newContext({ viewport: { width: view.width, height: view.height }, isMobile: true, hasTouch: true, timezoneId: 'America/Denver', deviceScaleFactor: SCALE });
      await blind.addInitScript((worker) => { globalThis.phoenixTestWorker = worker; }, { ...STAND_IN_WORKER, id: '99999999-8888-7777-6666-000000000002' });
      const second = await blind.newPage();
      // The office has nobody clocked in: the held punch above ended no shift there.
      standIn.state.lastPunch = null;
      const before = standIn.state.writes.length;
      await second.goto(`${APP}/?screen=clock`);
      await second.getByRole('button', { name: t('app.signIn'), exact: true }).click();
      await second.getByRole('button', { name: /Test Customer Alpha/ }).first().click();
      await second.getByRole('button', { name: t('clock.start'), exact: true }).click();
      await second.getByText(t('clock.placeDenied')).waitFor();
      // An office that refuses the punch refuses the note about it too, so there may be two.
      await second.locator(connected ? '.rows .badge-stored' : '.rows .badge-refused').first().waitFor();
      await second.getByText(t('mark.noPlaceDenied'), { exact: false }).waitFor();
      if (connected) await second.getByText(t('mark.kept')).waitFor();
      await second.screenshot({ path: join(SHOTS, `${label}-no-location.png`), fullPage: true });
      const [punch] = standIn.state.writes.slice(before).filter((write) => write.path === '/v1/timeclock');
      assert.deepEqual(['lat' in punch.sent, 'lng' in punch.sent], [false, false], 'sent without a made-up place');
      await blind.close();
    }

    assert.deepEqual(faults, [], `${label}: errors in the page`);
    assert.deepEqual(outside, [], `${label}: requests that left this machine`);
    return shot;
  } catch (error) {
    await page.screenshot({ path: join(SHOTS, `${label}-stopped-here.png`), fullPage: true }).catch(() => undefined);
    throw error;
  } finally {
    await context.close();
  }
}

await rm(BUILD, { recursive: true, force: true });
await mkdir(SHOTS, { recursive: true });
await run(process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js'), 'build', '--config', 'tests/browser/vite.config.js'], { TEST_API_BASE: GATEWAY, TEST_APP_DIR: BUILD });

const standIn = createStandIn();
await standIn.listen(GATEWAY_PORT);
const server = spawn(process.execPath, [resolve(root, 'tests/browser/serve.js'), BUILD, String(APP_PORT), GATEWAY], { stdio: 'ignore' });
let launched;
let failed = false;
try {
  await reachable(APP);
  // A made-up microphone, so a voice note can be recorded without a person.
  launched = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const browser = patient(launched);
  let pictures = 0;
  let walks = 0;
  const only = process.env.ONLY?.split(',');
  const plan = [];
  for (const view of VIEWS) {
    for (const lang of ['en', 'es']) {
      for (const connected of [false, true]) plan.push({ view, lang, connected, deep: view.name === 'phone' && lang === 'en' });
    }
  }
  // The same screens in the dark, at both phone sizes a crew is likely to carry.
  plan.push({ view: VIEWS[0], lang: 'en', connected: true, dark: true }, { view: VIEWS[0], lang: 'es', connected: false, dark: true }, { view: VIEWS[1], lang: 'es', connected: true, dark: true }, { view: VIEWS[1], lang: 'en', connected: false, dark: true });
  for (const each of plan) {
    const name = `${each.view.name}-${each.lang}-${each.connected ? 'connected' : 'today'}${each.dark ? '-dark' : ''}`;
    if (only && !only.includes(name)) continue;
    pictures += await walk(browser, standIn, each);
    walks += 1;
  }
  for (const lang of ['en', 'es']) {
    if (only && !only.includes(`review-${lang}`)) continue;
    await reviewFixes(browser, standIn, { lang, app: APP, shots: SHOTS, scale: SCALE });
    console.log(`ok: the review's fixes at phone size with touch, ${lang}`);
  }
  if (only?.includes('steady')) {
    const slow = Number(process.env.SLOW) || 0;
    const tally = {};
    const { reset } = standIn;
    standIn.reset = () => { reset(); if (slow) standIn.state.slow['/v1/timeclock'] = () => Math.random() * slow; };
    for (let turn = 0; turn < (Number(process.env.TIMES) || 30); turn += 1) {
      for (const [name, step] of [['"Not me"', 2], ['double tap', 3], ['the same punch twice', 9]]) {
        tally[name] ??= { ran: 0, failed: 0 };
        tally[name].ran += 1;
        try {
          await reviewFixes(browser, standIn, { lang: turn % 2 ? 'es' : 'en', app: APP, shots: SHOTS, scale: SCALE, only: [step] });
        } catch (error) {
          failed = true;
          tally[name].failed += 1;
          // A page a failed step left open would send its punches into the next one.
          await Promise.all(browser.contexts().map((context) => context.close()));
          console.error(`${name}, turn ${turn + 1}: ${error.message.split('\n')[0]}`);
        }
      }
    }
    console.log(`answers up to ${slow} ms late:`, JSON.stringify(tally));
  }
  if (!only || only.includes('still')) {
    await stillButtons(browser, { app: APP, gateway: GATEWAY, shots: SHOTS });
    console.log('ok: the clock\'s buttons stay where they are while something loads or is sent, on phones and tablets, in both languages');
  }
  if (!only || only.includes('font')) {
    await fontButtons(browser, { app: APP, gateway: GATEWAY, shots: SHOTS });
    console.log('ok: "Clock in" stays where it is when the heading font arrives late');
  }
  if (!only || only.includes('dev')) {
    await devMode(browser, { root, gateway: GATEWAY, port: APP_PORT + 1_000 });
    console.log('ok: npm run dev shows the office\'s word');
  }
  if (!only || only.includes('press')) {
    const ran = await rightButton(launched, { app: APP, gateway: GATEWAY, shots: SHOTS, times: only ? Number(process.env.TIMES) || 1 : 1, slow: Number(process.env.SLOW) || 0, steps: process.env.STEPS?.split(',') });
    console.log(`ok: ${ran} walks in which the clock changes by itself: the buttons kept their places and no press landed on another one`);
  }
  console.log(`ok: ${walks} walks of ${SCREENS.length} screens, ${pictures} pictures in ${SHOTS}`);
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await launched?.close();
  server.kill();
  await standIn.close();
}
process.exit(failed ? 1 : 0);
