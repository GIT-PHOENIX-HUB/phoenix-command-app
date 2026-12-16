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
  .split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((row) => row.path === path && row.method === 'POST');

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
  await page.waitForFunction((text) => document.querySelectorAll('.rows .badge-received').length === 5 && text, w.notStored);
  assert.equal((await writes('/v1/timeclock')).length, punchesBefore + 5);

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
  await page.waitForFunction(() => document.querySelectorAll('.rows .badge-received').length === 6);
  await page.waitForTimeout(1_500);
  const sent = (await writes('/v1/timeclock')).slice(punchesBefore);
  assert.equal(sent.length, 6, 'the kept punch is sent once');
  assert.deepEqual(sent.map((row) => [row.body.action, row.body.reason, row.status]), [
    ['in', 'shift_start', 200], ['out', 'break_start', 200], ['in', 'break_end', 200],
    ['out', 'switch_out', 200], ['in', 'switch_in', 200], ['out', 'shift_end', 200],
  ]);
  assert.ok(Math.abs(Date.parse(sent[5].body.punched_at) - pressed) < 1_500, 'with the time it was pressed');
  assert.equal(new Set(sent.map((row) => row.body.client_id)).size, 6);
  await shoot('clock-week');

  // The log: what is missing, a closed tab, a photo, and sending.
  await tab('log');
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

  // The failed chat question is the one error this walk causes on purpose.
  const unexpected = faults.filter((fault) => !/50[0-9] \(/.test(fault) && !/ERR_INTERNET_DISCONNECTED/.test(fault));
  assert.deepEqual(unexpected, [], `${view.name}: errors in the page`);
  assert.deepEqual(outside, [], `${view.name}: requests that left this machine`);
  results.push(`${view.name}: ${shot} screens`);
  console.log(results.at(-1));
  await context.close();
}
} catch (error) {
  await current?.();
  throw error;
} finally {
  await browser.close();
}
console.log(`walked ${results.length} views`);
