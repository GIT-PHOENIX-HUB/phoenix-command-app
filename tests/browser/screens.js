// Opens every screen of the real app in a browser, at phone and desktop sizes, in
// English and Spanish, twice: with the office's new services not connected (as
// they are today) and connected (made-up records from the stand-in gateway).
//
//   npm run test:screens
//
// It builds the app with the made-up worker of tests/browser/, starts the
// stand-in gateway and a server with the production security headers, and
// leaves its pictures in .run/screens/. Needs Playwright and its browser:
// either installed where Node finds it, or PLAYWRIGHT=<folder of the package>.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { translate } from '../../src/i18n/text.ts';
import { STAND_IN_WORKER, createStandIn } from './stand-in-gateway.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ? join(process.env.PLAYWRIGHT, 'index.js') : 'playwright');

const GATEWAY_PORT = Number(process.env.STAND_IN_PORT) || 9361;
const APP_PORT = Number(process.env.SCREENS_PORT) || 9362;
const GATEWAY = `http://127.0.0.1:${GATEWAY_PORT}`;
const APP = `http://127.0.0.1:${APP_PORT}`;
const BUILD = resolve(root, '.run/screens-app');
const SHOTS = resolve(root, process.env.SHOTS || '.run/screens');

const VIEWS = [
  { name: 'phone', width: 390, height: 844, touch: true },
  { name: 'small-phone', width: 320, height: 568, touch: true },
  { name: 'desktop', width: 1280, height: 800, touch: false },
];
const SCREENS = ['home', 'clock', 'log', 'files', 'team', 'chat', 'learn', 'me', 'notes', 'private', 'office'];
const TITLES = {
  clock: 'clock.title', log: 'log.title', files: 'files.title', team: 'team.title', chat: 'chat.title',
  learn: 'learn.title', me: 'me.title', notes: 'notes.title', private: 'private.title', office: 'desk.title',
};
/** Screens that ask for something the gateway does not have yet. */
const ASKS_OFFICE = ['home', 'learn', 'me', 'office'];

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

async function walk(browser, standIn, { view, lang, connected, deep }) {
  standIn.state.connected = connected;
  const t = (key, values) => translate(lang, key, values);
  const label = `${view.name}-${lang}-${connected ? 'connected' : 'not-connected'}`;
  const context = await browser.newContext({
    viewport: { width: view.width, height: view.height },
    locale: lang === 'es' ? 'es-MX' : 'en-US',
    timezoneId: 'America/Denver',
    isMobile: view.touch,
    hasTouch: view.touch,
    deviceScaleFactor: 1,
    geolocation: { latitude: 33.45, longitude: -112.07, accuracy: 9 },
    permissions: ['geolocation', 'clipboard-read', 'clipboard-write'],
    colorScheme: 'light',
  });
  await context.addInitScript((worker) => { globalThis.phoenixTestWorker = worker; }, STAND_IN_WORKER);
  const page = await context.newPage();
  const faults = [];
  const outside = [];
  page.on('pageerror', (error) => faults.push(`page: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    // A route the gateway does not have answers 404, and the browser notes that itself.
    const expected = !connected && message.location().url.startsWith(GATEWAY) && /404/.test(message.text());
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
          .filter(({ box }) => box.width > 1 && (box.height < 44 || box.width < 44))
          .map(({ text, box }) => `${text} ${Math.round(box.width)}x${Math.round(box.height)}`),
      };
    });
    assert.ok(wide <= 0, `${label} ${name}: the page is ${wide}px too wide`);
    assert.deepEqual(small.filter((text) => !text.startsWith(t('app.skip'))), [], `${label} ${name}: touch targets under 44px`);
    shot += 1;
    await page.screenshot({ path: join(SHOTS, `${label}-${String(shot).padStart(2, '0')}-${name}.png`), fullPage: true });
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
      if (!['home', 'clock', 'log', 'files', 'team', 'chat'].includes(screen)) {
        assert.equal(await page.locator('.tab[aria-current="page"]').innerText(), t('nav.home'), `${label} ${screen}: sits under Home`);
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
      await page.getByText(t('me.title')).first().waitFor();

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
let browser;
let failed = false;
try {
  await reachable(APP);
  browser = await chromium.launch();
  let pictures = 0;
  let walks = 0;
  for (const view of VIEWS) {
    for (const lang of ['en', 'es']) {
      for (const connected of [false, true]) {
        pictures += await walk(browser, standIn, { view, lang, connected, deep: view.name === 'phone' && lang === 'en' });
        walks += 1;
      }
    }
  }
  console.log(`ok: ${walks} walks of ${SCREENS.length} screens, ${pictures} pictures in ${SHOTS}`);
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await browser?.close();
  server.kill();
  await standIn.close();
}
process.exit(failed ? 1 : 0);
