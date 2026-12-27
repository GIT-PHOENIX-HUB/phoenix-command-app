// The fixes for the independent review, each tried in a browser at phone size
// with touch. Called by screens.js, once in English and once in Spanish.
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { ARMED_MS, PAUSE_MS } from '../../src/field/confirm.ts';
import { PLACE_WAIT_MS } from '../../src/field/place.ts';
import { PHOTO_MAX_EDGE } from '../../src/field/photosize.ts';
import { translate } from '../../src/i18n/text.ts';
import { STAND_IN_WORKER } from './stand-in-gateway.js';

const PHONE = { width: 390, height: 844 };
const PLACE = { latitude: 33.45, longitude: -112.07, accuracy: 9 };
/** Longer than the guard against clocking in and straight out again. */
const REST_MS = 3_200;

/** Two taps with the pause a person leaves between them. */
export async function tapTwice(page, first, again) {
  await page.getByRole('button', { name: first, exact: true }).tap();
  await page.waitForTimeout(PAUSE_MS + 150);
  await page.getByRole('button', { name: again, exact: true }).tap();
}

export async function reviewFixes(browser, standIn, { lang, app, shots, scale, only = null }) {
  const t = (key, values) => translate(lang, key, values);
  let workers = 0;
  const faults = [];
  /** A phone of its own, with nothing kept on it. */
  const phone = async ({ located = true, prepare } = {}) => {
    workers += 1;
    const context = await browser.newContext({
      viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: scale, timezoneId: 'America/Denver',
      locale: lang === 'es' ? 'es-MX' : 'en-US',
      ...(located ? { geolocation: PLACE, permissions: ['geolocation', 'clipboard-read', 'clipboard-write'] } : {}),
    });
    await context.addInitScript((worker) => { globalThis.phoenixTestWorker = worker; }, { ...STAND_IN_WORKER, id: `99999999-8888-7777-6666-0000000001${String(workers).padStart(2, '0')}` });
    if (prepare) await context.addInitScript(prepare);
    context.on('page', (page) => page.on('pageerror', (error) => faults.push(`${lang}: ${error.message}`)));
    return context;
  };
  const signIn = async (page, screen = '') => {
    await page.goto(screen ? `${app}/?screen=${screen}` : app);
    await page.getByRole('button', { name: t('app.signIn'), exact: true }).tap();
    await page.locator('main#main').waitFor();
  };
  const clockIn = async (page) => {
    await page.goto(`${app}/?screen=clock`);
    await page.getByRole('button', { name: /Test Customer Alpha/ }).first().tap();
    await page.getByRole('button', { name: t('clock.start'), exact: true }).tap();
    await page.locator('.face-in').waitFor();
    // A page left before the answer sends the same punch again when it opens, as step 9 shows.
    await page.locator('.rows .badge-stored, .rows .badge-received').first().waitFor();
  };
  const clockOut = (page) => tapTwice(page, t('clock.stop'), t('home.tapAgainOut'));
  const punchesSent = () => standIn.state.writes.filter((write) => write.path === '/v1/timeclock');
  const picture = (page, name) => page.screenshot({ path: join(shots, `review-${lang}-${name}.png`), fullPage: true });
  const asked = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('phoenix-test-sign-ins') ?? '[]'));
  const fresh = (connected) => { standIn.reset(); standIn.state.connected = connected; };
  const wanted = (step) => only === null || only.includes(step);

  // 1. Every sign-in asks for the password: on the sign-in screen, again after the app was closed, and from "not signed in".
  if (wanted(1)) {
    fresh(true);
    const context = await phone();
    const first = await context.newPage();
    await first.goto(app);
    await first.getByText(t('app.signInAsks')).waitFor();
    await picture(first, '1-sign-in');
    await signIn(first);
    assert.deepEqual(await asked(first), ['login'], 'the first sign-in asks for the password');
    await first.close();
    // The app is opened again.
    const next = await context.newPage();
    await next.goto(app);
    await next.getByRole('button', { name: t('app.workOffline', { name: 'Sample Tech' }), exact: true }).waitFor();
    await next.getByRole('button', { name: t('app.signIn'), exact: true }).tap();
    await next.locator('main#main').waitFor();
    assert.deepEqual(await asked(next), ['login'], 'a sign-in after the app was closed asks for the password');
    await next.close();
    const third = await context.newPage();
    await third.goto(app);
    await third.getByRole('button', { name: t('app.workOffline', { name: 'Sample Tech' }), exact: true }).tap();
    await third.locator('.unsigned').getByRole('button', { name: t('unsigned.signIn'), exact: true }).tap();
    await third.locator('.unsigned').waitFor({ state: 'detached' });
    assert.deepEqual(await asked(third), ['login'], 'signing in to send records made without a sign-in asks for the password');
    await context.close();
  }

  // 2. "No, not me" is held on the phone, shown, and not sent. It goes, marked, once the office has shown that it keeps the mark.
  if (wanted(2)) {
    fresh(false);
    const context = await phone();
    const mine = await context.newPage();
    await signIn(mine);
    await clockIn(mine);
    // Closed before the answer came, the app would rightly try the same punch again.
    await mine.locator('.rows .badge-received, .rows .badge-stored').first().waitFor();
    await mine.close();
    const other = await context.newPage();
    await other.goto(`${app}/?screen=clock`);
    await other.getByRole('button', { name: t('app.workOffline', { name: 'Sample Tech' }), exact: true }).tap();
    await other.waitForTimeout(REST_MS);
    await clockOut(other);
    await other.locator('.face-out').waitFor();
    await other.locator('.unsigned').getByRole('button', { name: t('unsigned.signIn'), exact: true }).tap();
    await other.getByRole('heading', { name: t('confirm.title') }).waitFor();
    await other.locator('.confirm').getByText(t('confirm.tellOffice'), { exact: true }).waitFor();
    await other.getByText(t('confirm.help')).waitFor();
    await other.getByRole('button', { name: t('confirm.notMine'), exact: true }).tap();
    await other.getByRole('heading', { name: t('held.title') }).waitFor();
    await other.getByText(t('held.tell')).waitFor();
    await other.locator('.held .quote').waitFor();
    await other.locator('.rows .badge-held').waitFor();
    await other.getByText(t('look.held')).waitFor();
    await other.locator('.face-in').waitFor();
    await picture(other, '2-held-not-mine');
    await other.waitForTimeout(1_500);
    assert.deepEqual(punchesSent().map((write) => write.sent.action), ['in'], 'the punch that was not the worker\'s was not sent');
    // The words for the office can be copied, and they name the punch.
    await other.locator('.held').getByRole('button', { name: t('held.copy') }).tap();
    assert.match(await other.evaluate(() => navigator.clipboard.readText()), new RegExp(t('reason.shift_end')));
    await other.reload();
    await other.getByRole('heading', { name: t('held.title') }).waitFor();
    assert.equal(JSON.parse(await other.evaluate(() => Object.entries(localStorage).find(([key]) => key.startsWith('phoenix-punches:'))[1])).filter((punch) => punch.state === 'held').length, 1, 'kept, not lost');
    await other.goto(app);
    await other.getByRole('heading', { name: t('held.title') }).waitFor();
    await other.locator('.timecard-in').waitFor();
    // The office now keeps punches. Its record of the worker's own clock-in shows that it keeps the mark, and the held punch goes.
    standIn.state.connected = true;
    await other.goto(`${app}/?screen=clock`);
    // The held punch goes by itself now, the screen changes, and for a second after that no button takes a press. A press
    // in that second is answered with words, and the worker presses again.
    const again = other.getByRole('button', { name: t('state.sendAgain'), exact: true });
    await again.tap();
    await other.waitForTimeout(300);
    if (await other.getByText(t('clock.notTaken'), { exact: true }).count() > 0) {
      await other.locator('.settling').first().waitFor({ state: 'detached' });
      await again.tap();
    }
    await other.getByText(`${t('mark.unsignedNotMine')} ${t('mark.kept')}`).waitFor();
    await other.getByRole('heading', { name: t('held.title') }).waitFor({ state: 'detached' });
    const sent = punchesSent().filter((write) => write.sent.action === 'out');
    assert.deepEqual(sent.map((write) => write.sent.without_sign_in), ['not_mine'], 'sent once, with the worker\'s answer');
    await context.close();
  }

  // 3. A double tap does not clock out, on Today and on Clock. A person who means it is done in under a second.
  if (wanted(3)) {
    fresh(true);
    const context = await phone();
    const page = await context.newPage();
    await signIn(page);
    await clockIn(page);
    await page.locator('.rows .badge-received, .rows .badge-stored').first().waitFor(); // As above.
    for (const screen of ['home', 'clock']) {
      const working = screen === 'home' ? '.timecard-in' : '.face-in';
      await page.goto(screen === 'home' ? app : `${app}/?screen=clock`);
      await page.locator(working).waitFor();
      const stop = page.getByRole('button', { name: t('clock.stop'), exact: true });
      const box = await stop.boundingBox();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await page.touchscreen.tap(x, y);
      await page.touchscreen.tap(x, y);
      await page.waitForTimeout(80);
      await page.touchscreen.tap(x, y);
      await page.getByRole('button', { name: t('home.tapAgainOut'), exact: true }).waitFor();
      assert.equal(await page.getByRole('status').filter({ hasText: t('home.tapAgainOut') }).count(), 1, 'a screen reader hears that a second tap is needed');
      await picture(page, `3-armed-${screen}`);
      await page.waitForTimeout(600);
      assert.equal(await page.locator(working).count(), 1, `${screen}: a double tap did not clock out`);
      assert.deepEqual(punchesSent().map((write) => write.sent.action), ['in'], `${screen}: nothing went to the office`);
      await page.waitForTimeout(ARMED_MS);
      await stop.waitFor();
      assert.equal(await page.getByRole('button', { name: t('home.tapAgainOut'), exact: true }).count(), 0, `${screen}: the armed button went back by itself`);
    }
    // With a keyboard: Enter, a pause, Enter. A held key does nothing.
    const stop = page.getByRole('button', { name: t('clock.stop'), exact: true });
    await stop.focus();
    await page.keyboard.down('Enter');
    for (let repeat = 0; repeat < 25; repeat += 1) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await page.waitForTimeout(PAUSE_MS + 150);
    assert.equal(await page.locator('.face-in').count(), 1, 'a held key did not clock out');
    const started = Date.now();
    await page.keyboard.press('Enter');
    await page.locator('.face-out').waitFor();
    assert.ok(Date.now() - started < 1_000);
    await page.waitForFunction(() => document.querySelectorAll('.rows .badge-stored').length === 2);
    assert.deepEqual(punchesSent().map((write) => write.sent.action), ['in', 'out']);
    await context.close();
  }

  // 4. A full phone: the punch goes straight to the office once, and "stored" is said only on the office's word.
  if (wanted(4)) {
    fresh(true);
    const context = await phone({
      prepare: () => {
        const { setItem } = Storage.prototype;
        Storage.prototype.setItem = function full(key, value) {
          if (sessionStorage.getItem('phoenix-test-full') && String(key).startsWith('phoenix-punches:')) throw new DOMException('full', 'QuotaExceededError');
          return setItem.call(this, key, value);
        };
      },
    });
    const page = await context.newPage();
    await signIn(page);
    await clockIn(page);
    await page.locator('.rows .badge-stored').waitFor();
    await page.evaluate(() => sessionStorage.setItem('phoenix-test-full', 'yes'));
    await page.waitForTimeout(REST_MS);
    // No signal and no room: the honest warning, and nothing is called stored.
    await context.setOffline(true);
    const pressed = Date.now();
    await page.getByRole('button', { name: t('clock.takeBreak'), exact: true }).tap();
    await page.getByText(t('sync.unkept')).waitFor();
    assert.equal(await page.getByText(t('sync.unkeptStored')).count(), 0);
    assert.match(await page.locator('.unkept-list').innerText(), new RegExp(t('state.waiting')));
    await picture(page, '4-full-no-signal');
    // The signal returns: it goes straight to the office, with the time it was pressed.
    await context.setOffline(false);
    await page.getByText(t('sync.unkeptStored')).waitFor();
    assert.match(await page.locator('.unkept-list').innerText(), new RegExp(t('state.stored')));
    await picture(page, '4-full-stored-by-office');
    const [, out] = punchesSent();
    assert.deepEqual([out.sent.action, out.sent.reason], ['out', 'break_start']);
    assert.ok(Math.abs(Date.parse(out.sent.punched_at) - pressed) < 2_000, 'the time it was pressed');
    // Room again: the phone keeps it after all, and the office is not sent it twice.
    await page.evaluate(() => sessionStorage.removeItem('phoenix-test-full'));
    await page.getByRole('button', { name: t('sync.keepAgain'), exact: true }).tap();
    await page.locator('.sync-unkept').waitFor({ state: 'detached' });
    await page.waitForTimeout(1_200);
    assert.equal(standIn.state.punches.length, 2, 'the office has one clock-in and one break, however often they were sent');
    assert.equal(punchesSent().filter((write) => write.sent.client_id === out.sent.client_id && write.sent.punched_at !== out.sent.punched_at).length, 0, 'one id, one content');
    await page.reload();
    await page.locator('.face-break').waitFor();
    await context.close();
  }

  // 5. The office's own name for "no location" is read: the phone says the office kept the mark.
  if (wanted(5)) {
    fresh(true);
    const context = await phone({ located: false });
    const page = await context.newPage();
    await signIn(page);
    await clockIn(page);
    await page.locator('.rows .badge-stored').waitFor();
    await page.getByText(t('mark.kept')).waitFor();
    assert.equal(await page.getByText(t('mark.notConfirmed')).count(), 0);
    const [punch] = punchesSent();
    assert.deepEqual(['lat' in punch.sent, 'lng' in punch.sent, 'no_location' in punch.sent], [false, false, false], 'sent the way the office takes it');
    await picture(page, '5-no-location-kept');
    await context.close();
  }

  // 6. A phone that never says where it is does not hold the punch, and leaving the screen sends it at once.
  if (wanted(6)) {
    fresh(true);
    const silent = () => { Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: () => undefined }, configurable: true }); };
    const context = await phone({ prepare: silent });
    const page = await context.newPage();
    await signIn(page);
    await page.goto(`${app}/?screen=clock`);
    await page.getByRole('button', { name: /Test Customer Alpha/ }).first().tap();
    const pressed = Date.now();
    await page.getByRole('button', { name: t('clock.start'), exact: true }).tap();
    await page.locator('.rows .badge-stored').waitFor();
    const waited = Date.now() - pressed;
    assert.ok(waited < PLACE_WAIT_MS + 1_500, `${waited} ms from the tap to "stored"`);
    assert.equal(punchesSent().length, 1, 'one punch');
    // Pocketed straight after the tap: the punch does not wait for the location.
    await page.waitForTimeout(REST_MS);
    const before = Date.now();
    await page.getByRole('button', { name: t('clock.takeBreak'), exact: true }).tap();
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(() => document.querySelectorAll('.rows .badge-stored').length === 2);
    const pocketed = Date.now() - before;
    assert.ok(pocketed < 1_200, `${pocketed} ms from the tap to "stored" with the app off the screen`);
    assert.equal(punchesSent().length, 2, 'never two punches for one tap');
    await context.close();
  }

  // 7. With no route for requests, the worker is told before the form, on Today and on the form itself.
  if (wanted(7)) {
    fresh(false);
    const context = await phone();
    const page = await context.newPage();
    await signIn(page);
    await page.getByText(t('tile.notConnectedSub')).first().waitFor();
    await page.goto(`${app}/?screen=ask`);
    await page.getByText(t('ask.noRouteFirst')).waitFor();
    const [warning, form] = await Promise.all([page.getByText(t('ask.noRouteFirst')).boundingBox(), page.locator('.picks').boundingBox()]);
    assert.ok(warning.y + warning.height <= form.y, 'the warning is above the form');
    assert.equal(standIn.state.writes.filter((write) => write.path === '/v1/requests').length, 0, 'said before anything was written or sent');
    await picture(page, '7-request-no-route-first');
    fresh(true);
    await page.goto(`${app}/?screen=ask`);
    await page.locator('.picks').waitFor();
    await page.waitForLoadState('networkidle');
    assert.equal(await page.getByText(t('ask.noRouteFirst')).count(), 0, 'not said when the office can take a request');
    await context.close();
  }

  // 8. A full-size photo is shrunk when it is added, and leaves the phone only after the office confirmed it.
  for (const connected of wanted(8) ? [true, false] : []) {
    fresh(connected);
    const context = await phone();
    const page = await context.newPage();
    await signIn(page, 'log');
    const large = Buffer.from(await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [4000, 3000];
      const pen = canvas.getContext('2d');
      for (let x = 0; x < 4000; x += 40) { pen.fillStyle = `hsl(${x % 360} 60% 50%)`; pen.fillRect(x, 0, 40, 3000); }
      const blob = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', 0.95); });
      return [...new Uint8Array(await blob.arrayBuffer())];
    }));
    const kept = () => page.evaluate(async () => {
      const database = await new Promise((resolve, reject) => { const open = indexedDB.open('phoenix-command', 1); open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
      const all = await new Promise((resolve) => { const read = database.transaction('photos').objectStore('photos').getAll(); read.onsuccess = () => resolve(read.result); });
      database.close();
      return Promise.all(all.map(async ({ blob }) => { const image = await createImageBitmap(blob); return { width: image.width, height: image.height, bytes: blob.size, type: blob.type }; }));
    });
    await page.locator('input[type=file]').setInputFiles({ name: 'panel.jpg', mimeType: 'image/jpeg', buffer: large });
    await page.locator('.photos img').waitFor();
    const [photo] = await kept();
    assert.deepEqual([photo.width, photo.height, photo.type], [PHOTO_MAX_EDGE, 1500, 'image/jpeg']);
    assert.ok(photo.bytes < large.length, `${photo.bytes} bytes kept of ${large.length}`);
    await page.getByRole('button', { name: /Test Customer Alpha/ }).first().tap();
    await page.getByLabel(t('log.hours'), { exact: true }).fill('8');
    await page.getByLabel(t('log.work'), { exact: true }).fill('Sample work with a photo');
    await page.getByLabel(t('log.techSign')).check();
    await page.getByRole('button', { name: t('log.send'), exact: true }).tap();
    await page.getByText(t('log.kept')).or(page.getByText(t('log.atOffice'))).first().waitFor();
    if (connected) {
      await page.getByText(t('log.photosAtOffice', { count: 1, total: 1 })).first().waitFor();
      await page.waitForFunction(async () => {
        const database = await new Promise((resolve) => { const open = indexedDB.open('phoenix-command', 1); open.onsuccess = () => resolve(open.result); });
        const count = await new Promise((resolve) => { const read = database.transaction('photos').objectStore('photos').count(); read.onsuccess = () => resolve(read.result); });
        database.close();
        return count === 0;
      });
      await page.reload();
      await page.locator('details', { has: page.locator('.photo-blank') }).first().locator('summary').tap();
      await page.getByText(t('log.photoAtOffice', { number: 1 })).first().waitFor();
      await picture(page, '8-photo-freed');
    } else {
      await page.locator('.message .badge-received').waitFor();
      await page.waitForTimeout(1_500);
      assert.equal((await kept()).length, 1, 'a photo the office did not confirm stays on the phone');
    }
    await context.close();
  }

  // 9. The page is left while the punch is on its way, on purpose: it is sent again as the same punch, and the office keeps one.
  if (wanted(9)) {
    fresh(true);
    standIn.state.slow['/v1/timeclock'] = 1_500;
    const context = await phone();
    const page = await context.newPage();
    await signIn(page, 'clock');
    await page.getByRole('button', { name: /Test Customer Alpha/ }).first().tap();
    await page.getByRole('button', { name: t('clock.start'), exact: true }).tap();
    await page.locator('.face-in').waitFor();
    while (punchesSent().length === 0) await page.waitForTimeout(20);
    await page.reload();
    await page.locator('.rows .badge-stored').waitFor();
    const [first, again, ...more] = punchesSent().map((write) => write.sent);
    assert.ok(first.client_id);
    assert.equal(again.client_id, first.client_id, 'the same id');
    assert.deepEqual(again, first, 'and the same time, job and place');
    assert.deepEqual(more, []);
    assert.equal(standIn.state.punches.length, 1, 'the office has one clock-in');
    assert.equal(await page.locator('.rows > li').count(), 1, 'and so has the phone');
    await context.close();
  }

  assert.deepEqual(faults, [], 'errors in the page');
}
