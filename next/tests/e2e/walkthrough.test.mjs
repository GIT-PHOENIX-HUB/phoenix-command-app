// Full walk-throughs in a real browser at phone size (390x844), against the built
// app and the stand-in server. Run with: npm run demo (once, to build) then npm run e2e
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { ROOT, launch, newPhone, recordVoice, signIn, startServer, takePhoto, tid, until, waitForOfflineReady } from './helpers.mjs';

let server;
let browser;
const open = [];

async function phone(opts) {
  const p = await newPhone(browser, server, opts);
  open.push(p);
  return p;
}
const mine = (list, userId) => list.filter((x) => x.userId === userId && !String(x.id).startsWith('seed-'));

before(async () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'dist/sw.js')), 'build first: npm run demo (or VITE_AUTH_MODE=demo npx vite build)');
  server = await startServer(4311);
  browser = await launch();
});
after(async () => {
  await browser?.close();
  server?.stop();
});
beforeEach(async () => {
  for (const p of open.splice(0)) await p.context.close();
  await server.reset();
});

describe('installs and starts with no signal', () => {
  it('has a valid manifest, icons and an offline worker that holds every file', async () => {
    const manifest = await (await fetch(`${server.base}/manifest.webmanifest`)).json();
    assert.equal(manifest.display, 'standalone');
    assert.ok(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'));
    for (const icon of manifest.icons) {
      const res = await fetch(server.base + icon.src);
      assert.equal(res.status, 200, icon.src);
      assert.equal(res.headers.get('content-type'), 'image/png');
    }
    const sw = fs.readFileSync(path.join(ROOT, 'dist/sw.js'), 'utf8');
    const files = JSON.parse(/const FILES = (\[[^\]]+\])/.exec(sw)[1]);
    for (const f of files) assert.equal((await fetch(server.base + f)).status, 200, f);
    const html = fs.readFileSync(path.join(ROOT, 'dist/index.html'), 'utf8');
    for (const m of html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) assert.ok(files.includes(m[1]), `${m[1]} must be stored for offline`);
  });

  it('opens with no signal after one visit, showing the saved jobs and who you are', async () => {
    const { page, context } = await phone();
    await signIn(page, 'alex');
    await tid(page, 'job-job-a').waitFor();
    await waitForOfflineReady(page);
    await context.setOffline(true);
    await page.reload();
    await tid(page, 'hello').waitFor();
    assert.match(await tid(page, 'hello').innerText(), /ALEX/i);
    await tid(page, 'strip-offline').waitFor();
    await tid(page, 'job-job-a').waitFor(); // jobs from the copy saved on the phone
    await tid(page, 'saved-copy').first().waitFor();
    await tid(page, 'sample-banner').waitFor();
    assert.deepEqual(page.errors, []);
  });

  it('a brand-new visitor with no signal cannot sign in, and is told why', async () => {
    const { page, context } = await phone();
    await page.goto('/');
    await waitForOfflineReady(page);
    await context.setOffline(true);
    await page.reload();
    await page.getByRole('alert').waitFor();
    assert.match(await page.getByRole('alert').innerText(), /need signal/i);
  });
});

describe("an electrician's day", () => {
  it('clock in, log the day by voice and words, clock out: 3 taps to clock in, all of it recorded once', async () => {
    const { page } = await phone();
    await signIn(page, 'alex');
    const before = server.now();
    await tid(page, 'clock-in').click();
    await tid(page, 'loc-off').click(); // asked once, plainly, before any location is read
    await page.waitForSelector('[data-testid="clock"][data-status="in"]');
    let s = await until(async () => {
      const st = await server.state();
      return mine(st.punches, 'alex').length === 1 && st;
    }, { what: 'punch on server' });
    const punch = mine(s.punches, 'alex')[0];
    assert.equal(punch.action, 'clock_in');
    assert.equal(punch.jobId, 'job-a');
    assert.equal(punch.location, null);
    assert.ok(Math.abs(new Date(punch.timestamp).getTime() - before) < 5000);

    await tid(page, 'tile-log').click();
    await recordVoice(page);
    await tid(page, 'log-words').click();
    await tid(page, 'log-done').fill('Installed 24 can lights took about 2 hours. Set 8 boxes for the kitchen 45 minutes.');
    await tid(page, 'log-rows').waitFor();
    assert.match(await tid(page, 'log-rows').innerText(), /24\s+Installed can lights\s+2 hours/);
    await tid(page, 'log-material').fill('Two 20 amp breakers');
    await tid(page, 'log-clockout').click();
    await tid(page, 'log-send').click();
    await page.waitForSelector('[data-testid="saved"][data-state="sent"]');

    s = await server.state();
    const logs = mine(s.logs, 'alex');
    assert.equal(logs.length, 1);
    assert.equal(logs[0].technicianName, 'Alex');
    assert.equal(logs[0].jobAddress, 'Sample job A — 100 Example Street');
    assert.equal(logs[0].phase, 'rough-in');
    assert.deepEqual(logs[0].completedWork.map((r) => [r.qty, r.estTime]), [[24, '2 hours'], [8, '45 minutes']]);
    assert.equal(logs[0].materialNeeded, 'Two 20 amp breakers');
    assert.equal(logs[0].techSignature, 'signed');
    assert.equal(logs[0].leadSignature, '');
    assert.equal(logs[0].voiceNoteIds.length, 1);
    const voice = s.attachments.filter((a) => a.userId === 'alex');
    assert.equal(voice.length, 1);
    assert.equal(voice[0].type, 'voice');
    assert.equal(voice[0].id, logs[0].voiceNoteIds[0]);
    assert.ok(voice[0].bytes > 500, 'voice note has sound in it');
    assert.deepEqual(mine(s.punches, 'alex').map((p) => p.action), ['clock_in', 'clock_out']);

    await tid(page, 'saved-home').click();
    await page.waitForSelector('[data-testid="clock"][data-status="out"]');
    await tid(page, 'nav-sent').click();
    await tid(page, 'sent-entry').first().waitFor();
    const statuses = await page.$$eval('[data-testid="sent-entry"]', (els) => els.map((e) => `${e.dataset.kind}:${e.dataset.status}`));
    assert.deepEqual(statuses.sort(), ['attachment:sent', 'clock:sent', 'clock:sent', 'dailylog:sent']);
    assert.deepEqual(page.errors, []);
  });

  it('a log with nothing in it is not sent', async () => {
    const { page } = await phone();
    await signIn(page, 'alex');
    await tid(page, 'tile-log').click();
    await tid(page, 'log-send').click();
    await tid(page, 'log-error').waitFor();
    assert.equal(mine((await server.state()).logs, 'alex').length, 0);
  });

  it('job photo: one tap opens the camera; the photo is shrunk before it is sent', async () => {
    const { page } = await phone();
    await signIn(page, 'alex');
    const original = await takePhoto(page, 'tile-photo');
    await tid(page, 'thumb').waitFor();
    await tid(page, 'photo-caption').fill('Panel before make-up');
    await tid(page, 'photo-save').click();
    await page.waitForSelector('[data-testid="saved"][data-state="sent"]');
    const photos = (await server.state()).attachments.filter((a) => a.userId === 'alex');
    assert.equal(photos.length, 1);
    assert.equal(photos[0].type, 'photo');
    assert.equal(photos[0].caption, 'Panel before make-up');
    assert.equal(photos[0].jobId, 'job-a');
    assert.ok(photos[0].bytes < original / 2, `photo shrunk (${original} → ${photos[0].bytes} bytes)`);
  });

  it('moving to another job is one tap and keeps the clock honest', async () => {
    const { page } = await phone();
    await signIn(page, 'alex');
    await tid(page, 'here-job-b').click();
    await tid(page, 'loc-off').click();
    await page.waitForSelector('[data-testid="clock"][data-status="in"]');
    await tid(page, 'move-job-a').click();
    const s = await until(async () => {
      const st = await server.state();
      return mine(st.punches, 'alex').length === 3 && st;
    }, { what: 'three punches' });
    assert.deepEqual(mine(s.punches, 'alex').map((p) => `${p.action}@${p.jobId}`), ['clock_in@job-b', 'clock_out@job-b', 'clock_in@job-a']);
    await page.waitForSelector('[data-testid="clock"][data-status="in"]');
  });
});

describe('signal lost in the middle of an entry', () => {
  it('a half-made request survives losing signal AND closing the app, then sends once (in Spanish)', async () => {
    const { page, context } = await phone({ locale: 'es-MX' });
    await signIn(page, 'rosa');
    assert.match(await tid(page, 'tile-need').innerText(), /NECESITO/i); // followed the phone language
    await waitForOfflineReady(page);
    await tid(page, 'tile-need').click();
    await tid(page, 'cat-wire').click();
    await tid(page, 'qty-plus').click();
    await tid(page, 'urgency-now').click();

    await context.setOffline(true); // signal drops while the entry is half made
    await tid(page, 'item-text').fill('Se acabó el 12/2');
    await takePhoto(page, 'item-photo');
    await tid(page, 'thumb').waitFor();
    await recordVoice(page);

    await page.reload(); // the app is closed and reopened, still no signal
    await tid(page, 'thumb').waitFor();
    assert.equal(await tid(page, 'item-text').inputValue(), 'Se acabó el 12/2');
    assert.equal(await tid(page, 'cat-wire').getAttribute('aria-pressed'), 'true');
    assert.equal(await tid(page, 'qty').innerText(), '2');
    assert.equal(await page.locator('[data-testid="clip"]').count(), 1);

    await tid(page, 'item-send').click();
    await page.waitForSelector('[data-testid="saved"][data-state="queued"]');
    assert.match(await tid(page, 'saved').innerText(), /Guardado en este teléfono/);
    assert.match(await tid(page, 'strip-offline').innerText(), /3 registros esperando/);
    assert.equal(mine((await server.state()).items, 'rosa').length, 0);

    await page.reload(); // closed again before signal returns
    await tid(page, 'strip-offline').waitFor();
    await context.setOffline(false);
    const s = await until(async () => {
      const st = await server.state();
      return mine(st.items, 'rosa').length === 1 && st;
    }, { what: 'request on server', timeout: 15000 });
    const item = mine(s.items, 'rosa')[0];
    assert.deepEqual([item.type, item.category, item.urgency, item.qty, item.text, item.lang], ['material', 'wire', 'now', 2, 'Se acabó el 12/2', 'es']);
    assert.equal(item.attachmentIds.length, 2);
    const files = s.attachments.filter((a) => a.userId === 'rosa');
    assert.deepEqual(files.map((f) => f.type).sort(), ['photo', 'voice']);
    assert.deepEqual(files.map((f) => f.id).sort(), [...item.attachmentIds].sort());
    await page.waitForSelector('[data-testid="strip-offline"]', { state: 'detached' });
    await page.waitForSelector('[data-testid="strip-waiting"]', { state: 'detached' });
    // and nothing went twice
    await page.waitForTimeout(1500);
    const again = await server.state();
    assert.equal(mine(again.items, 'rosa').length, 1);
    assert.equal(again.attachments.filter((a) => a.userId === 'rosa').length, 2);
    assert.deepEqual(page.errors, []);
  });

  it('a clock punch made with no signal keeps the time of the tap, not the time it was sent', async () => {
    const { page, context } = await phone();
    await signIn(page, 'alex');
    await waitForOfflineReady(page);
    await context.setOffline(true);
    const tapped = server.now();
    await tid(page, 'clock-in').click();
    await tid(page, 'loc-off').click();
    await page.waitForSelector('[data-testid="clock"][data-status="in"]'); // the app knows at once
    await page.waitForTimeout(3000);
    await page.reload();
    await page.waitForSelector('[data-testid="clock"][data-status="in"]'); // and still knows after a restart
    await context.setOffline(false);
    const s = await until(async () => {
      const st = await server.state();
      return mine(st.punches, 'alex').length === 1 && st;
    }, { what: 'punch on server', timeout: 15000 });
    const p = mine(s.punches, 'alex')[0];
    assert.ok(Math.abs(new Date(p.timestamp).getTime() - tapped) < 2000, 'time of tap kept');
    assert.ok(new Date(p.receivedAt).getTime() - new Date(p.timestamp).getTime() > 2500, 'it really was sent later');
  });
});

describe('the same entry sent twice', () => {
  it('when the answer is lost on the way back, it is sent again and the server keeps one', async () => {
    const { page } = await phone();
    await signIn(page, 'alex');
    await server.fault({ mode: 'dropResponse', count: 2, path: '/v1/timeclock' });
    await tid(page, 'clock-in').click();
    await tid(page, 'loc-off').click();
    await page.waitForSelector('[data-testid="clock"][data-status="in"]');
    await until(async () => mine((await server.state()).punches, 'alex').length === 1, { what: 'server stored it' });
    // Keep pressing "Send now" whenever it is offered until the phone has its answer.
    await until(async () => {
      const b = tid(page, 'strip-waiting').getByRole('button');
      if (await b.count()) await b.click({ timeout: 1000 }).catch(() => {});
      await tid(page, 'nav-sent').click();
      return (await page.locator('[data-testid="sent-entry"][data-status="sent"]').count()) === 1;
    }, { what: 'phone knows it was sent', timeout: 30000, every: 500 });
    const s = await server.state();
    assert.ok(s.replays >= 1, 'the same punch reached the server more than once');
    assert.equal(mine(s.punches, 'alex').length, 1, 'and the server kept exactly one');
    assert.equal(await page.locator('[data-testid="sent-entry"]').count(), 1);
  });

  it('a double tap on send makes one request, and a busy server is retried, not duplicated', async () => {
    const { page } = await phone();
    await signIn(page, 'alex');
    await server.fault({ mode: 'error503', count: 1, path: '/v1/items' });
    await tid(page, 'tile-office').click();
    await tid(page, 'cat-extra').click();
    await tid(page, 'needs-decision').click();
    await tid(page, 'item-text').fill('Wants a ceiling fan added.');
    await tid(page, 'item-send').dblclick();
    await tid(page, 'saved').waitFor();
    await tid(page, 'strip-waiting').getByRole('button').click();
    const s = await until(async () => {
      const st = await server.state();
      return mine(st.items, 'alex').length >= 1 && st;
    }, { what: 'hand-off on server', timeout: 15000 });
    await page.waitForTimeout(800);
    const items = mine((await server.state()).items, 'alex');
    assert.equal(items.length, 1);
    assert.equal(items[0].needsDecision, true);
    assert.equal(s.items.length, (await server.state()).items.length);
  });

  it('two tabs open at once still send each entry once', async () => {
    const { page, context } = await phone();
    await signIn(page, 'alex');
    await waitForOfflineReady(page);
    const tab2 = await context.newPage();
    await tab2.goto('/');
    await tid(tab2, 'hello').waitFor();
    await context.setOffline(true);
    await tid(page, 'clock-in').click();
    await tid(page, 'loc-off').click();
    await page.waitForSelector('[data-testid="clock"][data-status="in"]');
    await tab2.reload();
    await tid(tab2, 'strip-offline').waitFor();
    let writes = 0;
    await context.route('**/v1/timeclock', (route) => (writes++, route.continue()));
    await context.setOffline(false);
    await until(async () => mine((await server.state()).punches, 'alex').length === 1, { what: 'punch', timeout: 15000 });
    await page.waitForTimeout(1500);
    assert.equal(mine((await server.state()).punches, 'alex').length, 1);
    assert.equal(writes, 1, 'only one tab sent it');
  });
});

describe('expired sign-in', () => {
  it('keeps working and saving, asks to sign in again, then sends everything once', async () => {
    const { page } = await phone();
    await signIn(page, 'alex');
    await tid(page, 'job-job-a').waitFor();
    await server.expire();
    const tapped = server.now();
    await tid(page, 'clock-in').click();
    await tid(page, 'loc-off').click();
    await page.waitForSelector('[data-testid="clock"][data-status="in"]'); // work goes on
    await tid(page, 'strip-expired').waitFor();
    assert.match(await tid(page, 'strip-expired').innerText(), /Nothing is lost/);
    await tid(page, 'tile-need').click();
    await tid(page, 'type-help').click();
    await tid(page, 'cat-hands').click();
    await tid(page, 'item-send').click();
    await page.waitForSelector('[data-testid="saved"][data-state="queued"]');
    let s = await server.state();
    assert.equal(mine(s.punches, 'alex').length + mine(s.items, 'alex').length, 0, 'nothing accepted with an expired sign-in');

    await page.reload(); // even after a restart the entries are there and the app opens
    await tid(page, 'strip-expired').waitFor();
    await tid(page, 'strip-expired').getByRole('button').click();
    await page.waitForSelector('[data-testid="strip-expired"]', { state: 'detached' });
    s = await until(async () => {
      const st = await server.state();
      return mine(st.punches, 'alex').length === 1 && mine(st.items, 'alex').length === 1 && st;
    }, { what: 'entries on server' });
    assert.ok(Math.abs(new Date(mine(s.punches, 'alex')[0].timestamp).getTime() - tapped) < 2000);
    await page.waitForTimeout(1000);
    s = await server.state();
    assert.equal(mine(s.punches, 'alex').length, 1);
    assert.equal(mine(s.items, 'alex').length, 1);
  });

  it("one person's unsent entries are never sent under another person's sign-in", async () => {
    const { page, context } = await phone();
    await signIn(page, 'alex');
    await waitForOfflineReady(page);
    await context.setOffline(true);
    await tid(page, 'clock-in').click();
    await tid(page, 'loc-off').click();
    await page.waitForSelector('[data-testid="clock"][data-status="in"]');
    await tid(page, 'nav-me').click();
    await tid(page, 'sign-out').click();
    await context.setOffline(false);
    await tid(page, 'person-lee').click();
    await tid(page, 'hello').waitFor();
    await page.waitForSelector('[data-testid="clock"][data-status="out"]'); // Lee is not clocked in by Alex's punch
    await tid(page, 'nav-sent').click();
    await page.getByText(/1 entry from another person|1 registro de otra persona/).waitFor();
    await page.waitForTimeout(1200);
    assert.equal((await server.state()).punches.filter((p) => !p.id.startsWith('seed-')).length, 0);
    await tid(page, 'nav-me').click();
    await tid(page, 'sign-out').click();
    await tid(page, 'person-alex').click();
    const s = await until(async () => {
      const st = await server.state();
      return mine(st.punches, 'alex').length === 1 && st;
    }, { what: "Alex's punch after Alex signs in" });
    assert.equal(mine(s.punches, 'lee').length, 0);
  });
});

describe('the office closes the loop', () => {
  it('request → seen → being handled with an answer → done, and the electrician sees each step', async () => {
    const tech = await phone();
    await signIn(tech.page, 'alex');
    await tid(tech.page, 'tile-need').click();
    await tid(tech.page, 'type-help').click();
    await tid(tech.page, 'cat-hands').click();
    await tid(tech.page, 'urgency-now').click();
    await recordVoice(tech.page);
    await tid(tech.page, 'item-send').click();
    await tech.page.waitForSelector('[data-testid="saved"][data-state="sent"]');
    const itemId = mine((await server.state()).items, 'alex')[0].id;

    const office = await phone();
    await signIn(office.page, 'dana');
    const card = office.page.locator(`[data-testid="inbox-item"][data-id="${itemId}"]`);
    await card.waitFor();
    const order = await office.page.$$eval('[data-testid="inbox-item"]', (els) => els.map((e) => e.dataset.id));
    assert.deepEqual(order.slice(0, 2), ['seed-item-2', 'seed-item-1'], 'decision first, then oldest urgent');
    assert.equal(order[2], itemId);
    assert.match(await card.innerText(), /A second pair of hands/i);
    await card.getByTestId('inbox-open').click(); // opening it marks it seen
    await until(async () => (await server.state()).items.find((i) => i.id === itemId).status === 'seen', { what: 'seen' });
    await card.getByTestId('item-files').click();
    await card.getByTestId('clip-play').waitFor(); // the office can hear the voice note
    await card.getByTestId('inbox-reply').fill('Sam is 20 minutes out.');
    await card.getByTestId('inbox-working').click();
    await until(async () => (await server.state()).items.find((i) => i.id === itemId).status === 'working', { what: 'working' });

    await tid(tech.page, 'saved-home').click();
    await tid(tech.page, 'nav-sent').click();
    const row = tech.page.locator('[data-testid="sent-entry"][data-kind="item"]');
    await tech.page.waitForSelector('[data-testid="sent-entry"][data-kind="item"][data-status="working"]');
    assert.match(await row.getByTestId('sent-reply').innerText(), /Sam is 20 minutes out\. · Dana/);

    await card.getByTestId('inbox-done').click();
    await until(async () => (await server.state()).items.find((i) => i.id === itemId).status === 'done', { what: 'done' });
    await tid(office.page, 'inbox-tab-closed').click();
    await office.page.locator(`[data-testid="inbox-item"][data-id="${itemId}"][data-status="done"]`).waitFor();
    assert.deepEqual([...tech.page.errors, ...office.page.errors], []);
  });

  it('the office can answer with no signal; the answer goes out later, once', async () => {
    const { page, context } = await phone();
    await signIn(page, 'dana');
    await page.locator('[data-testid="inbox-item"][data-id="seed-item-1"]').waitFor();
    await waitForOfflineReady(page);
    await context.setOffline(true);
    const card = page.locator('[data-testid="inbox-item"][data-id="seed-item-1"]');
    await card.getByTestId('inbox-open').click();
    await card.getByTestId('inbox-done').click();
    await tid(page, 'inbox-tab-closed').click();
    await page.locator('[data-testid="inbox-item"][data-id="seed-item-1"][data-status="done"]').waitFor(); // shown at once
    assert.equal((await server.state()).items.find((i) => i.id === 'seed-item-1').status, 'sent');
    await context.setOffline(false);
    await until(async () => (await server.state()).items.find((i) => i.id === 'seed-item-1').status === 'done', { what: 'done on server', timeout: 15000 });
  });

  it('the lead signs a daily log from their own phone', async () => {
    const { page } = await phone();
    await signIn(page, 'sam');
    await tid(page, 'nav-logs').click();
    const card = page.locator('[data-testid="log-card"]').first();
    await card.waitFor();
    assert.match(await card.innerText(), /24\s+Can lights\s+2 hours/);
    await card.getByTestId('log-sign').click();
    await page.locator('[data-testid="log-card"][data-signed="true"]').waitFor();
    const log = await until(async () => (await server.state()).logs.find((l) => l.id === 'seed-log-1' && l.leadSignature), { what: 'signature' });
    assert.equal(log.leadSignedBy, 'Sam');
  });
});

describe("the owner's brief", () => {
  it('says what happened, what is stuck and what needs a decision; reads it aloud; decides in one tap', async () => {
    const { page } = await phone();
    await page.addInitScript(() => {
      window.__spoken = [];
      const real = window.speechSynthesis;
      Object.defineProperty(window, 'speechSynthesis', {
        value: { getVoices: () => [], cancel: () => {}, speak: (u) => window.__spoken.push({ text: u.text, lang: u.lang }), get speaking() { return false; } },
      });
      void real;
    });
    await signIn(page, 'owner');
    await tid(page, 'brief-today').waitFor();
    assert.match(await tid(page, 'brief-today').innerText(), /3 of 4 people clocked in today\. 2 are still on the clock\.\n1 daily log is in\.\nFinished work logged: 24 can lights and 12 switch legs\.\n1 request was handled\./);
    const stuck = await tid(page, 'brief-stuck').innerText();
    assert.match(stuck, /Rosa at Sample job C needs: Wire \/ cable\. Waiting 50 minutes and nobody has seen it\./);
    assert.match(stuck, /Lee clocked out without a daily log\./);
    const decide = tid(page, 'brief-decide');
    assert.match(await decide.innerText(), /Sam at Sample job A: Customer wants extra work\.\n+Wants two more outlets in the pantry\. OK to add\?/);

    await tid(page, 'brief-listen').click();
    const spoken = await page.evaluate(() => window.__spoken);
    assert.equal(spoken[0].text, 'Today.');
    assert.equal(spoken[0].lang, 'en-US');
    const all = spoken.map((u) => u.text).join(' ');
    assert.match(all, /Stuck\. Rosa at Sample job C needs: Wire/);
    assert.match(all, /Needs your decision\. Sam at Sample job A: Customer wants extra work\. Wants two more outlets/);

    await decide.getByTestId('decide-yes').click();
    await page.getByText('Nothing needs a decision.').waitFor(); // shown at once
    const item = await until(async () => (await server.state()).items.find((i) => i.id === 'seed-item-2' && i.decision), { what: 'decision' });
    assert.deepEqual([item.decision, item.decidedBy, item.status], ['yes', 'Owner', 'done']);

    await tid(page, 'lang-toggle').click(); // the same facts in Spanish
    assert.match(await tid(page, 'brief-stuck').innerText(), /Rosa en Sample job C necesita: Cable\./);
    await tid(page, 'brief-listen').click();
    assert.equal((await page.evaluate(() => window.__spoken)).at(-1).lang, 'es-US');
    assert.deepEqual(page.errors, []);
  });

  it('the person who asked sees the decision', async () => {
    const owner = await phone();
    await signIn(owner.page, 'owner');
    await tid(owner.page, 'brief-decide').getByTestId('decide-call').click();
    await until(async () => (await server.state()).items.find((i) => i.id === 'seed-item-2').decision === 'call', { what: 'decision' });
    const lead = await phone();
    await signIn(lead.page, 'sam');
    await tid(lead.page, 'nav-me').click();
    await tid(lead.page, 'record-item').waitFor();
    assert.match(await tid(lead.page, 'my-record').innerText(), /Customer wants extra work/);
  });
});

describe('what is recorded about a person', () => {
  it('location: asked first, one point per punch, never between punches, and shown back', async () => {
    const { page } = await phone({ geo: { latitude: 36.1234, longitude: -115.5678 } });
    await page.addInitScript(() => {
      window.__geo = { once: 0, watch: 0 };
      const g = navigator.geolocation;
      const once = g.getCurrentPosition.bind(g);
      g.getCurrentPosition = (...a) => (window.__geo.once++, once(...a));
      g.watchPosition = () => (window.__geo.watch++, 0);
    });
    await signIn(page, 'alex');
    await tid(page, 'job-job-a').waitFor();
    assert.deepEqual(await page.evaluate(() => window.__geo), { once: 0, watch: 0 }, 'no location read before the person agrees');
    await tid(page, 'clock-in').click();
    assert.match(await tid(page, 'loc-sheet').innerText(), /One location point is saved when you clock in and when you clock out\. Nothing in between/);
    await tid(page, 'loc-on').click();
    const s = await until(async () => {
      const st = await server.state();
      return mine(st.punches, 'alex').length === 1 && st;
    }, { what: 'punch' });
    assert.deepEqual(mine(s.punches, 'alex')[0].location, { lat: 36.1234, lng: -115.5678, accuracy: mine(s.punches, 'alex')[0].location.accuracy });
    await page.waitForTimeout(2500);
    await tid(page, 'nav-me').click();
    await tid(page, 'record-punch').waitFor();
    assert.match(await tid(page, 'record-location').innerText(), /location saved: 36\.1234, -115\.5678/);
    assert.deepEqual(await page.evaluate(() => window.__geo), { once: 1, watch: 0 }, 'exactly one reading, no tracking');

    await tid(page, 'loc-setting').click(); // turn it off
    await tid(page, 'nav-today').click();
    await tid(page, 'clock-out').click();
    await tid(page, 'clock-out').click();
    const s2 = await until(async () => {
      const st = await server.state();
      return mine(st.punches, 'alex').length === 2 && st;
    }, { what: 'clock out' });
    assert.equal(mine(s2.punches, 'alex')[1].location, null);
    assert.equal((await page.evaluate(() => window.__geo)).once, 1);
  });

  it('"Me" shows everything the server holds about the person, and says what is still only on the phone', async () => {
    const { page, context } = await phone();
    await signIn(page, 'sam');
    await tid(page, 'nav-me').click();
    const record = tid(page, 'my-record');
    await tid(page, 'record-punch').waitFor();
    const text = await record.innerText();
    assert.match(text, /CLOCK IN/i);
    assert.match(text, /no location/);
    assert.match(text, /24\s+Can lights/);
    assert.match(text, /waiting for lead signature/);
    assert.match(text, /Customer wants extra work/);
    await waitForOfflineReady(page);
    await context.setOffline(true);
    await tid(page, 'nav-today').click();
    await tid(page, 'clock-out').click();
    await tid(page, 'clock-out').click();
    await tid(page, 'nav-me').click();
    assert.match(await tid(page, 'record-waiting').innerText(), /1 entry is still on this phone/);
  });

  it('an electrician cannot open the office inbox, the brief or other people\'s files', async () => {
    const { page } = await phone();
    await signIn(page, 'alex');
    await page.goto('/#/inbox');
    await tid(page, 'hello').waitFor(); // sent back to Today
    const token = await page.evaluate(() => JSON.parse(sessionStorage.getItem('pcn.demo.token')).token);
    for (const p of ['/v1/office/inbox', '/v1/office/logs', '/v1/brief/today']) {
      assert.equal((await fetch(server.base + p, { headers: { Authorization: `Bearer ${token}` } })).status, 403, p);
    }
    const res = await fetch(`${server.base}/v1/items/seed-item-1/status`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': 'x1', 'Content-Type': 'application/json' }, body: '{"status":"done"}' });
    assert.equal(res.status, 403);
  });
});

describe('gloves, small screens, strict browser rules', () => {
  const screens = { alex: ['today', 'log', 'photo', 'need', 'office', 'sent', 'me'], dana: ['inbox', 'logs', 'me'], owner: ['brief', 'inbox'] };

  it('every control is at least 44px, main actions at least 56px, and nothing scrolls sideways (390px and 320px, both languages)', async () => {
    for (const width of [390, 320]) {
      for (const [person, routes] of Object.entries(screens)) {
        const { page } = await phone();
        await page.setViewportSize({ width, height: 700 });
        await signIn(page, person);
        for (const lang of ['en', 'es']) {
          for (const route of routes) {
            await page.goto(`/#/${route}`);
            await page.waitForTimeout(250);
            if (route === 'inbox') await page.locator('[data-testid="inbox-open"]').first().click();
            const report = await page.evaluate(() => {
              const small = [];
              for (const el of document.querySelectorAll('button, a, label.btn, label.tile, summary')) {
                const r = el.getBoundingClientRect();
                if (r.width === 0 || r.height === 0) continue;
                const min = el.matches('.btn:not(.small), .tile, .mic, .chip') ? 56 : 44;
                if (r.height < min - 0.5 || r.width < 44 - 0.5) small.push(`${el.textContent.trim().slice(0, 30) || el.getAttribute('aria-label')} ${Math.round(r.width)}x${Math.round(r.height)}`);
              }
              return { small, overflow: document.documentElement.scrollWidth - window.innerWidth };
            });
            assert.deepEqual(report.small, [], `${person} ${route} ${lang} ${width}px: controls too small`);
            assert.ok(report.overflow <= 0, `${person} ${route} ${lang} ${width}px scrolls sideways by ${report.overflow}px`);
          }
          await page.goto(`/#/${routes[0]}`);
          await tid(page, 'lang-toggle').click();
        }
        assert.deepEqual(page.errors, [], `${person} ${width}px`);
      }
    }
  });

  it('runs under the production security rules with no secret in the shipped files', async () => {
    const res = await fetch(server.base + '/');
    const csp = res.headers.get('content-security-policy');
    assert.match(csp, /script-src 'self';/);
    assert.doesNotMatch(csp, /script-src[^;]*unsafe/);
    const swa = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/staticwebapp.config.json'), 'utf8')).globalHeaders['Content-Security-Policy'];
    assert.match(swa, /script-src 'self';/);
    const dist = path.join(ROOT, 'dist/assets');
    for (const f of fs.readdirSync(dist).filter((n) => n.endsWith('.js'))) {
      const src = fs.readFileSync(path.join(dist, f), 'utf8');
      assert.doesNotMatch(src, /x-functions-key|VITE_FUNCTION_KEY|client_secret\s*[:=]\s*["'][^"']+/i, f);
      // The app's own code must hold no tenant or app id. (The Microsoft sign-in library, a
      // separate file, carries Microsoft's own public constants; those are not ours.)
      if (f.startsWith('index-')) assert.doesNotMatch(src, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/, `${f} holds an id that looks like a tenant or app id`);
    }
  });

  it('the first screen appears quickly on a cold start and near-instantly from the offline copy', async () => {
    const { page } = await phone();
    const t0 = Date.now();
    await page.goto('/');
    await page.getByText('Pick a sample person').waitFor();
    const cold = Date.now() - t0;
    await signIn(page, 'alex');
    await waitForOfflineReady(page);
    const t1 = Date.now();
    await page.reload();
    await tid(page, 'hello').waitFor();
    const warm = Date.now() - t1;
    console.log(`      first screen: ${cold} ms cold, ${warm} ms from the phone's copy (local machine, no network delay)`);
    assert.ok(cold < 3000 && warm < 1500, `cold ${cold} ms, warm ${warm} ms`);
    const js = fs.readdirSync(path.join(ROOT, 'dist/assets')).filter((n) => /^index-.*\.js$/.test(n)).map((n) => fs.statSync(path.join(ROOT, 'dist/assets', n)).size);
    assert.ok(js[0] < 300_000, `main script is ${js[0]} bytes`);
  });
});
