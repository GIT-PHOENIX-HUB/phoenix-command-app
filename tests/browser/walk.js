// Walks the real app in a browser against a real local gateway, with a made-up worker.
// Needs: npm run build:test, tests/browser/serve.js and tests/live/serve_gateway.py running.
// PLAYWRIGHT=<folder of an installed playwright package> APP=http://127.0.0.1:9352
// REQUESTS=<gateway data folder>/requests.jsonl SHOTS=<folder> node tests/browser/walk.js
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { PLAYWRIGHT, APP, REQUESTS, SHOTS } = process.env;
const { chromium } = (await import(pathToFileURL(join(PLAYWRIGHT, 'index.js')).href)).default;
await mkdir(SHOTS, { recursive: true });

const WORDS = {
  en: {
    signIn: 'Sign in with your work account', jobType: 'Job number or address', clockIn: 'Clock in', clockOut: 'Clock out',
    breakStart: 'Take a break', back: 'Back to work', switchJob: 'Switch job', switchTo: 'Switch to this job',
    nav: { home: 'Home', clock: 'Clock', log: 'Log', files: 'Files', team: 'Team', chat: 'Chat' },
    notStored: 'Sent, not stored', waiting: 'Waiting to send', noSignal: 'No signal.', work: 'Work done', crew: 'Crew on the job',
    hours: 'Hours on this job', materials: 'Material used', needed: 'Needed next', lead: 'Lead', techSign: 'I did this work',
    leadSign: 'I checked this work', send: 'Send the log', kept: 'Your log is kept on this device.', missing: 'Still needed:',
    ask: 'Your question', askSend: 'Send', settings: 'Settings', close: 'Close', dark: 'Dark', sun: 'Sun', offline: 'Keep working as Sample Tech',
    addTask: 'Add a task', task: 'Task', qty: 'Count',
    cannot: 'write your times down', signOut: 'Sign out', signOutNow: 'Sign out now', stay: 'Stay signed in', unsent: 'Not sent yet:', notKept: 'Sent, but the office does not store them:',
    handIn: 'Hand in your times the usual way too.', handInLog: 'Hand in your log the usual way too.', unkept: 'did NOT keep this', keepAgain: 'Try to keep it again',
    copyIt: 'Copy it', copied: 'Copied.', oldBreak: 'never ended. What happened?', oldBreakMissed: 'I went back to work and did not punch', look: 'Needs a look',
  },
  es: {
    signIn: 'Entra con tu cuenta del trabajo', jobType: 'Número o dirección del trabajo', clockIn: 'Marcar entrada', clockOut: 'Marcar salida',
    breakStart: 'Tomar descanso', back: 'Regresar al trabajo', switchJob: 'Cambiar de trabajo', switchTo: 'Cambiar a este trabajo',
    nav: { home: 'Inicio', clock: 'Reloj', log: 'Reporte', files: 'Archivos', team: 'Equipo', chat: 'Chat' },
    notStored: 'Mandado, no guardado', waiting: 'Por mandar', noSignal: 'Sin señal.', work: 'Trabajo hecho', crew: 'Cuadrilla en el trabajo',
    hours: 'Horas en este trabajo', materials: 'Material usado', needed: 'Qué hace falta', lead: 'Encargado', techSign: 'Yo hice este trabajo',
    leadSign: 'Yo revisé este trabajo', send: 'Mandar el reporte', kept: 'Tu reporte está guardado en este aparato.', missing: 'Todavía falta:',
    ask: 'Tu pregunta', askSend: 'Mandar', settings: 'Ajustes', close: 'Cerrar', dark: 'Oscuro', sun: 'Sol', offline: 'Seguir trabajando como Sample Tech',
    addTask: 'Agregar tarea', task: 'Tarea', qty: 'Cantidad',
    cannot: 'apunta tus horas', signOut: 'Salir', signOutNow: 'Salir ahora', stay: 'Quedarme', unsent: 'Sin mandar:', notKept: 'Mandado, pero la oficina no lo guarda:',
    handIn: 'Entrega también tus horas como siempre.', handInLog: 'Entrega también tu reporte como siempre.', unkept: 'NO guardó esto', keepAgain: 'Intentar guardarlo',
    copyIt: 'Copiar', copied: 'Copiado.', oldBreak: 'nunca terminó. ¿Qué pasó?', oldBreakMissed: 'Regresé al trabajo y no marqué', look: 'Hay que revisar',
  },
};

const VIEWS = [
  { name: 'phone-en', lang: 'en', width: 375, height: 812, touch: true },
  { name: 'phone-es', lang: 'es', width: 375, height: 812, touch: true },
  { name: 'small-phone-es', lang: 'es', width: 320, height: 640, touch: true },
  { name: 'ipad-en', lang: 'en', width: 820, height: 1180, touch: true },
  { name: 'ipad-es', lang: 'es', width: 820, height: 1180, touch: true },
  { name: 'desktop-en', lang: 'en', width: 1280, height: 860, touch: false },
];

const writes = async (path) => (await readFile(REQUESTS, 'utf8').catch(() => ''))
  .split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((row) => row.path.startsWith(path) && row.method === 'POST');

const PHOTO = Buffer.from(await readFile(new URL('../../public/icon-192.png', import.meta.url)));
const results = [];
let current;
const only = process.env.ONLY?.split(',');
const browser = await chromium.launch();

try {
for (const view of VIEWS.filter((each) => !only || only.includes(each.name))) {
  const w = WORDS[view.lang];
  const context = await browser.newContext({
    viewport: { width: view.width, height: view.height },
    locale: view.lang === 'es' ? 'es-MX' : 'en-US',
    timezoneId: 'America/Denver',
    hasTouch: view.touch,
    deviceScaleFactor: 2,
    geolocation: { latitude: 33.45, longitude: -112.07, accuracy: 9 },
    permissions: ['geolocation', 'clipboard-read', 'clipboard-write'],
    colorScheme: 'light',
  });
  let page = await context.newPage();
  current = () => page.screenshot({ path: join(SHOTS, `${view.name}-stopped-here.png`) });
  const faults = [];
  const outside = [];
  const watch = (target) => {
    target.on('pageerror', (error) => faults.push(`page: ${error.message}`));
    target.on('console', (message) => { if (message.type() === 'error') faults.push(`console: ${message.text()}`); });
    target.on('request', (request) => {
      const { hostname, protocol } = new URL(request.url());
      if (protocol.startsWith('http') && hostname !== '127.0.0.1') outside.push(request.url());
    });
  };
  watch(page);
  const button = (name, exact = true) => page.getByRole('button', { name, exact });
  const tab = (name) => page.getByRole('navigation').getByRole('button', { name: w.nav[name], exact: true }).click();
  let shot = 0;
  const shoot = async (name, full = true) => {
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
    assert.ok(wide <= 0, `${view.name} ${name}: the page is ${wide}px too wide`);
    const targets = small.filter((text) => !text.startsWith('Skip') && !text.startsWith('Ir al'));
    assert.deepEqual(targets, [], `${view.name} ${name}: touch targets under 44px`);
    shot += 1;
    await page.screenshot({ path: join(SHOTS, `${view.name}-${String(shot).padStart(2, '0')}-${name}.png`), fullPage: full });
  };
  const rest = () => page.waitForTimeout(3_200); // longer than the double-tap guard

  const punchesBefore = (await writes('/v1/timeclock')).length;
  const logsBefore = (await writes('/v1/dailylog')).length;

  await page.goto(APP);
  await shoot('sign-in');
  await button(w.signIn).click();
  await page.getByText('Test Customer Alpha').waitFor();
  await page.getByText(w.handIn).waitFor();
  await shoot('home');

  // A whole day on the clock, with a double tap on the first punch.
  await tab('clock');
  await page.getByRole('button', { name: /Test Customer Alpha/ }).click();
  await shoot('clock-out');
  await button(w.clockIn).dblclick();
  await button(w.clockOut).waitFor();
  await page.getByText(w.notStored).first().waitFor();
  assert.equal((await writes('/v1/timeclock')).length, punchesBefore + 1, 'a double tap sends one punch');
  await shoot('clock-in');
  await rest();
  await button(w.breakStart).click();
  await button(w.back).waitFor();
  await shoot('clock-break');
  await rest();
  await button(w.back).click();
  await button(w.switchJob).waitFor();
  await rest();
  await button(w.switchJob).click();
  await page.getByRole('button', { name: /Test Customer Beta/ }).click();
  await shoot('clock-switch');
  await button(w.switchTo).click();
  await page.locator('.face-job', { hasText: 'Test Customer Beta' }).waitFor();
  assert.equal(await page.evaluate(() => window.scrollY), 0, `${view.name}: a punch shows the new status`);
  await page.waitForFunction((text) => document.querySelectorAll('.rows .badge-received').length === 4 && text, w.notStored);
  assert.equal((await writes('/v1/timeclock')).length, punchesBefore + 4);

  // No signal: the punch is kept, the app is closed and opened again, and the punch goes once.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await rest();
  const pressed = Date.now();
  await button(w.clockOut).click();
  await page.locator('.badge-waiting').first().waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shoot('clock-no-signal');
  await page.close();
  page = await context.newPage();
  watch(page);
  await page.goto(`${APP}/?screen=clock`);
  await button(w.offline).waitFor();
  await shoot('opened-without-signal');
  await button(w.offline).click();
  await page.locator('.badge-waiting').first().waitFor();
  await page.waitForTimeout(1_500);
  await context.setOffline(false);
  // This page was never signed in, so the punch waits for the worker's account.
  await page.getByRole('button', { name: /Sign in to send|Entrar para mandar/ }).click();
  await page.waitForFunction(() => document.querySelectorAll('.rows .badge-received').length === 5);
  await page.waitForTimeout(1_500);
  const sent = (await writes('/v1/timeclock')).slice(punchesBefore);
  assert.equal(sent.length, 5, 'the kept punch is sent once');
  assert.deepEqual(sent.map((row) => [row.path, row.body.reason, row.status]), [
    ['/v1/timeclock', 'shift_start', 200], ['/v1/timeclock', 'break_start', 200], ['/v1/timeclock', 'break_end', 200],
    ['/v1/timeclock/switch', undefined, 200], ['/v1/timeclock', 'shift_end', 200],
  ]);
  assert.deepEqual([sent[3].body.from_job_id, sent[3].body.to_job_id], ['FAKE-1001', 'FAKE-1002']);
  assert.ok(Math.abs(Date.parse(sent[4].body.punched_at) - pressed) < 1_500, 'with the time it was pressed');
  assert.equal(new Set(sent.map((row) => row.body.client_id)).size, 5);
  await shoot('clock-week');

  // The log: what is missing, a closed tab, a photo, and sending.
  await tab('log');
  await page.getByText(w.handInLog).waitFor();
  await button(w.send).click();
  await page.getByText(w.missing, { exact: false }).waitFor();
  await page.getByRole('button', { name: /Test Customer Alpha/ }).click();
  await page.getByLabel(w.hours, { exact: true }).fill('7.5');
  await page.getByLabel(w.work, { exact: true }).fill('Pulled wire on the second floor');
  await button(w.addTask).click();
  await page.getByLabel(w.task, { exact: true }).fill('Can lights');
  await page.getByLabel(w.qty, { exact: true }).fill('8');
  await page.getByLabel(w.materials, { exact: true }).fill('250 ft 12/2');
  await page.getByLabel(w.needed, { exact: true }).fill('Two 20 A breakers');
  await page.locator('input[type=file]').setInputFiles({ name: 'panel.png', mimeType: 'image/png', buffer: PHOTO });
  await page.locator('.photos img').waitFor();
  await page.close();
  page = await context.newPage();
  watch(page);
  await page.goto(`${APP}/?screen=log`);
  await button(w.signIn).click();
  await page.locator('.photos img').waitFor();
  assert.equal(await page.getByLabel(w.work, { exact: true }).inputValue(), 'Pulled wire on the second floor');

  // The same log in a second window: each shows what the other wrote, and neither undoes it.
  const second = await context.newPage();
  watch(second);
  await second.goto(`${APP}/?screen=log`);
  await second.getByRole('button', { name: w.offline, exact: true }).click();
  const firstNeeded = page.getByLabel(w.needed, { exact: true });
  const secondNeeded = second.getByLabel(w.needed, { exact: true });
  assert.equal(await secondNeeded.inputValue(), 'Two 20 A breakers');
  await secondNeeded.fill('Three 20 A breakers');
  await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some((box) => box.value === 'Three 20 A breakers'));
  await firstNeeded.fill('Two 20 A breakers');
  await second.waitForFunction(() => [...document.querySelectorAll('textarea')].some((box) => box.value === 'Two 20 A breakers'));
  await second.close();

  await page.getByLabel(w.techSign).check();
  await page.getByLabel(w.lead, { exact: true }).fill('Sample Lead');
  await page.getByLabel(w.leadSign).check();
  await shoot('log-filled');
  await button(w.send).click();
  await page.getByText(w.kept).waitFor();
  await page.locator('.message .badge-received').waitFor();
  await shoot('log-sent');
  const logs = (await writes('/v1/dailylog')).slice(logsBefore);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 200);
  assert.equal(logs[0].body.job_id, 'FAKE-1001');
  assert.equal(logs[0].body.hours, 7.5);
  assert.match(logs[0].body.work_performed, /Can lights, qty 8/);
  await page.locator('.past summary').first().click();
  await page.locator('.past .photos img').waitFor();
  await shoot('log-past');

  await tab('files');
  await page.getByRole('button', { name: 'shop', exact: false }).click();
  await page.getByRole('button', { name: /torque-values/ }).waitFor();
  await shoot('files');
  await page.getByRole('button', { name: /torque-values/ }).click();
  await page.getByText('# Torque values').waitFor();
  await shoot('file-open');

  await tab('team');
  await page.waitForTimeout(500);
  await shoot('team');

  await tab('chat');
  await page.getByLabel(w.ask).fill('What size wire for a 20 A circuit?');
  await button(w.askSend).click();
  await page.getByText('runtime exact', { exact: false }).waitFor();
  await shoot('chat');
  await page.getByLabel(w.ask).fill('force upstream error');
  await button(w.askSend).click();
  await page.locator('.message-warn').waitFor();
  await page.waitForTimeout(300);
  const [failure, form] = await Promise.all([page.locator('.message-warn').boundingBox(), page.locator('.chat-form').boundingBox()]);
  assert.ok(failure.y + failure.height <= form.y + 1, `${view.name}: the question box covers what went wrong`);
  await shoot('chat-failed');

  await tab('home');
  await shoot('home-after');
  await page.locator('.bar').getByRole('button', { name: w.settings }).click();
  await page.getByRole('radio', { name: w.dark, exact: true }).check();
  await shoot('settings-dark', false);
  await page.getByRole('button', { name: w.close, exact: true }).click();
  for (const name of ['home', 'clock', 'log', 'chat']) {
    await tab(name);
    await page.waitForTimeout(250);
    await shoot(`dark-${name}`);
  }

  // A full phone: the punch is not kept, the worker is told at once, and it is kept later with its own time.
  await tab('clock');
  await page.getByRole('button', { name: /Test Customer Alpha/ }).click();
  await page.evaluate(() => {
    for (let size = 1_000_000; size >= 1; size = Math.floor(size / 2)) {
      for (let index = 0; ; index += 1) {
        try { localStorage.setItem(`test-filler-${size}-${index}`, 'x'.repeat(size)); } catch { break; }
      }
    }
  });
  const fullAt = Date.now();
  await button(w.clockIn).click();
  await page.getByText(w.unkept).waitFor();
  await button(w.clockOut).waitFor();
  assert.equal(await page.locator('.badge-look').count(), 0, 'a fresh punch is not marked');
  await shoot('full-phone');
  await button(w.copyIt).click();
  await page.getByText(w.copied).first().waitFor();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /FAKE-1001/);
  await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('test-filler-')).forEach((key) => localStorage.removeItem(key)));
  await page.waitForTimeout(1_200);
  await button(w.keepAgain).click();
  await page.waitForFunction(() => document.querySelectorAll('.rows .badge-received').length === 6);
  assert.equal(await page.getByText(w.unkept).count(), 0);
  const late = (await writes('/v1/timeclock')).at(-1);
  assert.ok(Math.abs(Date.parse(late.body.punched_at) - fullAt) < 1_000, 'kept later with the time it was pressed');

  // Signing out: says what is only here, then nobody can open it again without signing in.
  const other = await context.newPage();
  watch(other);
  await other.goto(APP);
  await other.getByRole('button', { name: w.offline, exact: true }).click();
  await other.locator('.face').first().waitFor();
  await page.locator('.bar').getByRole('button', { name: w.settings }).click();
  await button(w.signOut).click();
  await page.getByText(w.notKept).waitFor();
  await shoot('sign-out', false);
  await button(w.signOutNow).click();
  await button(w.signIn).waitFor();
  await other.getByRole('button', { name: w.signIn, exact: true }).waitFor();
  assert.equal(await other.locator('.face').count(), 0, 'the other window is shut too');
  await other.close();
  for (const offline of [false, true]) {
    await context.setOffline(offline);
    await page.reload();
    await page.locator('.sign-in-box').waitFor();
    await page.getByText(w.cannot).waitFor();
    assert.equal(await button(w.offline).count(), 0, `${view.name}: records stay shut, offline ${offline}`);
  }
  await shoot('signed-out-no-signal');
  await context.setOffline(false);
  await button(w.signIn).click();
  await tab('clock');
  await page.locator('.rows .badge-received').nth(5).waitFor();

  // The failed chat question is the one error this walk causes on purpose.
  const unexpected = faults.filter((fault) => !/50[0-9] \(/.test(fault) && !/ERR_INTERNET_DISCONNECTED/.test(fault));
  assert.deepEqual(unexpected, [], `${view.name}: errors in the page`);
  assert.deepEqual(outside, [], `${view.name}: requests that left this machine`);
  results.push(`${view.name}: ${shot} screens`);
  console.log(results.at(-1));
  await context.close();

  // Two windows of a browser without Web Locks press at the same moment: one punch, and nothing lost.
  if (view.name === 'phone-en') {
    const plain = await browser.newContext({ geolocation: { latitude: 33.45, longitude: -112.07 }, permissions: ['geolocation'] });
    await plain.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }));
    const pair = [await plain.newPage(), await plain.newPage()];
    for (const [index, each] of pair.entries()) {
      await each.goto(`${APP}/?screen=clock`);
      await each.getByRole('button', { name: index ? w.offline : w.signIn, exact: true }).click();
      await each.getByLabel(w.jobType).fill('FAKE-1001');
    }
    assert.equal(await pair[0].evaluate(() => navigator.locks), undefined);
    // Found first and pressed together: a window that already shows the other's punch no longer has the button.
    const pressTogether = async (...names) => {
      const buttons = await Promise.all(pair.map((each, index) => each.getByRole('button', { name: names[index], exact: true }).elementHandle()));
      await Promise.all(buttons.map((found) => found.evaluate((element) => element.click())));
    };
    await pressTogether(w.clockIn, w.clockIn);
    for (const each of pair) await each.getByRole('button', { name: w.clockOut, exact: true }).waitFor();
    assert.equal(await pair[0].locator('.rows .row-top').count(), 1);
    assert.equal(await pair[1].locator('.rows .row-top').count(), 1);
    await pair[0].waitForTimeout(3_200);
    await pressTogether(w.breakStart, w.clockOut);
    await pair[0].waitForTimeout(1_500);
    const rows = await pair[0].locator('.rows .row-top').count();
    assert.ok(rows === 2 || rows === 3, `one of the two presses, or a break and then the end of the day: ${rows}`);
    assert.equal(await pair[1].locator('.rows .row-top').count(), rows);
    await plain.close();
  }

  // A break left open overnight and a phone clock set back, on a made-up day with no signal.
  if (!view.name.startsWith('phone')) continue;
  const odd = await browser.newContext({
    viewport: { width: view.width, height: view.height },
    locale: view.lang === 'es' ? 'es-MX' : 'en-US',
    timezoneId: 'Asia/Tokyo',
    hasTouch: true,
    deviceScaleFactor: 2,
    geolocation: { latitude: 33.45, longitude: -112.07, accuracy: 9 },
    permissions: ['geolocation'],
  });
  page = await odd.newPage();
  await page.clock.install({ time: new Date('2026-12-14T14:00:00Z') });
  await page.goto(`${APP}/?screen=clock`);
  await button(w.signIn).click();
  const set = (time) => page.clock.setSystemTime(new Date(time));
  const clockIn = async () => {
    await page.getByLabel(w.jobType).fill('FAKE-1001');
    await button(w.clockIn).click();
  };
  await clockIn();
  await set('2026-12-14T19:00:00Z');
  await button(w.breakStart).click();
  await button(w.back).waitFor();
  await set('2026-12-15T14:00:00Z');
  await page.clock.runFor(6_000);
  await page.getByText(w.oldBreak).waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shoot('old-break');
  await button(w.oldBreakMissed).click();
  await button(w.clockIn).waitFor();
  await page.clock.runFor(4_000);
  await clockIn();
  await button(w.clockOut).waitFor();
  await set('2026-12-15T12:30:00Z');
  await page.clock.runFor(16_000);
  await button(w.clockOut).click();
  await button(w.clockIn).waitFor();
  const days = await page.locator('.week li').allTextContents();
  assert.match(days[0], new RegExp(`${w.look}.*5 h 00 m`), 'Monday keeps its hours and is marked');
  assert.match(days[1], new RegExp(`${w.look}.*0 h 00 m`), 'Tuesday is marked, not silently empty');
  assert.match(days[7], new RegExp(`${w.look}.*5 h 00 m`), 'and so is the total');
  await shoot('clock-changed');
  await odd.close();
}
} catch (error) {
  await current?.().catch(() => {});
  throw error;
} finally {
  await browser.close();
}
console.log(`walked ${results.length} views`);
