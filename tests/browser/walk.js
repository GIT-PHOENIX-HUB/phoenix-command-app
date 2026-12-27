// Walks the real app in a browser against a real local gateway, with a made-up worker.
// Needs: npm run build:test, tests/browser/serve.js and tests/live/serve_gateway.py running.
// PLAYWRIGHT=<folder of an installed playwright package> APP=http://127.0.0.1:9352
// GATEWAY=http://127.0.0.1:9351 DATA=<a new gateway data folder> SHOTS=<folder> node tests/browser/walk.js
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { patient } from './patient.js';

const { PLAYWRIGHT, APP, GATEWAY, DATA, SHOTS } = process.env;
const { chromium } = (await import(pathToFileURL(join(PLAYWRIGHT, 'index.js')).href)).default;
await mkdir(SHOTS, { recursive: true });

const WORDS = {
  en: {
    signIn: 'Sign in with your work account', jobType: 'Job number or address', clockIn: 'Clock in', clockOut: 'Clock out', tapAgain: 'Tap again to clock out', unkeptStored: 'the office said it stored it',
    breakStart: 'Take a break', back: 'Back to work', switchJob: 'Switch job', switchTo: 'Switch to this job',
    nav: { home: 'Today', clock: 'Clock', log: 'Log', more: 'More' }, more: { files: 'Files', team: 'Team', chat: 'Ask Phoenix (chat)' },
    wasThisYou: 'Was this you?', yesMine: 'Yes, that was me', elsewhere: 'The office has you clocked in from another phone.', markKept: 'You said it was you. The office kept this mark.',
    notStored: 'Sent, not stored', waiting: 'Waiting to send', noSignal: 'No signal.', work: 'Work done', crew: 'Crew on the job',
    hours: 'Hours on this job', materials: 'Material used', needed: 'Needed next', techSign: 'I did this work',
    send: 'Send the log', kept: 'The office has your log.', missing: 'Still needed:',
    ask: 'Your question', askSend: 'Send', settings: 'Settings', close: 'Close', dark: 'Dark', sun: 'Sun', offline: 'Keep working as Sample Tech',
    addTask: 'Add a task', task: 'Task', qty: 'Count',
    cannot: 'write your times down', signOut: 'Sign out', signOutNow: 'Sign out now', stay: 'Stay signed in', unsent: 'Not sent yet:', notKept: 'Sent, but the office does not store them:',
    handIn: 'Hand in your times the usual way too.', handInLog: 'Hand in your log the usual way too.', unkept: 'did NOT keep this', keepAgain: 'Try to keep it again',
    onlyHere: /The office has NOT stored/, sendAgain: 'Send them again', signInFirst: 'Sign in to open this.', parked: /Another unfinished log/, parkedOpen: 'Open it', photos: 'Photos at the office: 2 of 3', stuck: 'Photos that did not get there: 1', older: 'Found on this phone from before', olderCopy: 'Copy for the office', check: 'The office needs to check your last punch.', officeHas: /The office has: Clocked in.*FAKE-1002/, retry: 'Try again',
    copyIt: 'Copy it', copied: 'Copied.', oldBreak: 'never ended. What happened?', oldBreakMissed: 'I went back to work and did not punch', look: 'Needs a look',
  },
  es: {
    signIn: 'Entra con tu cuenta del trabajo', jobType: 'Número o dirección del trabajo', clockIn: 'Marcar entrada', clockOut: 'Marcar salida', tapAgain: 'Toca otra vez para marcar salida', unkeptStored: 'la oficina dijo que lo guardó',
    breakStart: 'Tomar descanso', back: 'Regresar al trabajo', switchJob: 'Cambiar de trabajo', switchTo: 'Cambiar a este trabajo',
    nav: { home: 'Hoy', clock: 'Reloj', log: 'Reporte', more: 'Más' }, more: { files: 'Archivos', team: 'Equipo', chat: 'Pregúntale a Phoenix (chat)' },
    wasThisYou: '¿Fuiste tú?', yesMine: 'Sí, fui yo', elsewhere: 'La oficina te tiene con entrada marcada desde otro teléfono.', markKept: 'Dijiste que fuiste tú. La oficina guardó esta nota.',
    notStored: 'Mandado, no guardado', waiting: 'Por mandar', noSignal: 'Sin señal.', work: 'Trabajo hecho', crew: 'Cuadrilla en el trabajo',
    hours: 'Horas en este trabajo', materials: 'Material usado', needed: 'Qué hace falta para seguir', techSign: 'Yo hice este trabajo',
    send: 'Mandar el reporte', kept: 'La oficina ya tiene tu reporte.', missing: 'Todavía falta:',
    ask: 'Tu pregunta', askSend: 'Mandar', settings: 'Ajustes', close: 'Cerrar', dark: 'Oscuro', sun: 'Sol', offline: 'Seguir trabajando como Sample Tech',
    addTask: 'Agregar tarea', task: 'Tarea', qty: 'Cantidad',
    cannot: 'apunta tus horas', signOut: 'Cerrar sesión', signOutNow: 'Cerrar sesión ahora', stay: 'Seguir con mi cuenta', unsent: 'Sin mandar:', notKept: 'Mandado, pero la oficina no lo guarda:',
    handIn: 'Entrega también tus horas como siempre.', handInLog: 'Entrega también tu reporte como siempre.', unkept: 'NO guardó esto', keepAgain: 'Intentar guardarlo',
    onlyHere: /La oficina NO ha guardado/, sendAgain: 'Mandarlos otra vez', signInFirst: 'Entra con tu cuenta para abrir esto.', parked: /Hay otro reporte sin terminar/, parkedOpen: 'Abrirlo', photos: 'Fotos en la oficina: 2 de 3', stuck: 'Fotos que no llegaron: 1', older: 'Estaba en este teléfono desde antes', olderCopy: 'Copiar para la oficina', check: 'La oficina tiene que revisar tu última marca.', officeHas: /La oficina tiene: .*FAKE-1002/, retry: 'Intentar otra vez',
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

const writes = async (path) => (await readFile(join(DATA, 'requests.jsonl'), 'utf8').catch(() => ''))
  .split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((row) => row.path.startsWith(path) && row.method === 'POST');

const { workers } = JSON.parse(await readFile(join(DATA, 'tokens.json'), 'utf8'));
let used = 10; // The live checks use the first ones.
/** Each phone has a worker of its own, because the office keeps every shift. */
const newWorker = async (context) => {
  const worker = workers[used];
  used += 1;
  await context.addInitScript((each) => { globalThis.phoenixTestWorker = each; }, worker);
  return worker;
};
const PHOTO = Buffer.from(await readFile(new URL('../../public/icon-192.png', import.meta.url)));
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
/** Routes the app asks for and the gateway does not have. See src/api/proposed.ts and proposed-requests.ts. */
const NOT_YET = /^\/v1\/(me|learn|weather|office|requests|improvements)(\/|$)/;
const results = [];
let current;
const only = process.env.ONLY?.split(',');
const browser = patient(await chromium.launch());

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
  await newWorker(context);
  let page = await context.newPage();
  current = () => page.screenshot({ path: join(SHOTS, `${view.name}-stopped-here.png`), fullPage: true });
  const faults = [];
  const outside = [];
  const watch = (target) => {
    target.on('pageerror', (error) => faults.push(`page: ${error.message}`));
    target.on('console', (message) => {
      if (message.type() !== 'error') return;
      // A route the gateway does not have yet answers 404, and the browser notes that itself.
      const { url } = message.location();
      const notYet = /404/.test(message.text()) && url.startsWith(GATEWAY) && NOT_YET.test(new URL(url).pathname);
      if (!notYet) faults.push(`console: ${message.text()} ${url}`);
    });
    target.on('request', (request) => {
      const { hostname, protocol } = new URL(request.url());
      if (protocol.startsWith('http') && hostname !== '127.0.0.1') outside.push(request.url());
    });
  };
  watch(page);
  const button = (name, exact = true) => page.getByRole('button', { name, exact });
  /** Opens a screen: by its tab, or from More for the ones without a tab. */
  const tab = async (name) => {
    const nav = (label) => page.getByRole('navigation').getByRole('button', { name: label, exact: true }).click();
    if (w.nav[name]) return nav(w.nav[name]);
    await nav(w.nav.more);
    return page.getByRole('button', { name: w.more[name], exact: true }).click();
  };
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
  /** The page's clock is a made-up one in the last part of the walk. */
  let madeUpClock = false;
  /** Two taps with the pause a person leaves between them. A single tap, or a double tap, does not clock out. */
  const clockOut = async () => {
    // Buttons that have just changed by themselves take no press for a second: see src/field/steady.ts.
    await page.locator('.settling').first().waitFor({ state: 'detached' });
    await button(w.clockOut).click();
    if (madeUpClock) await page.clock.runFor(800);
    else await page.waitForTimeout(800);
    await button(w.tapAgain).click();
  };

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
  await page.locator('.rows .badge-stored').first().waitFor();
  assert.equal((await writes('/v1/timeclock')).length, punchesBefore + 1, 'a double tap sends one punch');
  await shoot('clock-in');
  await rest();
  await button(w.breakStart).click();
  await button(w.back).waitFor();
  await shoot('clock-break');
  await rest();

  // An office that answers without storing: said so, and it can be sent again.
  await page.route('**/v1/timeclock', (route) => (
    route.request().method() === 'POST' ? route.fulfill({ json: { stored: false, _readiness: 'scaffold' }, headers: { 'Access-Control-Allow-Origin': '*' } }) : route.continue()
  ), { times: 2 });
  await button(w.back).click();
  await button(w.switchJob).waitFor();
  await page.getByText(w.notStored).first().waitFor();
  await page.getByText(w.onlyHere).waitFor();
  await shoot('clock-not-stored');
  await page.unrouteAll();
  // The office has the worker on a break still, so the buttons have just changed, and take no press for a second.
  await page.locator('.settling').first().waitFor({ state: 'detached' });
  await button(w.sendAgain).click();
  await page.waitForFunction(() => document.querySelectorAll('.rows .badge-stored').length === 3);
  await rest();
  await button(w.switchJob).click();
  await page.getByRole('button', { name: /Test Customer Beta/ }).click();
  await shoot('clock-switch');
  await button(w.switchTo).click();
  await page.locator('.face-job', { hasText: 'Test Customer Beta' }).waitFor();
  assert.equal(await page.evaluate(() => window.scrollY), 0, `${view.name}: a punch shows the new status`);
  await page.waitForFunction(() => document.querySelectorAll('.rows .badge-stored').length === 4);
  assert.equal((await writes('/v1/timeclock')).length, punchesBefore + 4);

  // No signal: the punch is kept, the app is closed and opened again, and the punch goes once.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await rest();
  const pressed = Date.now();
  await clockOut();
  await page.locator('.badge-waiting').first().waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shoot('clock-no-signal');
  await page.close();
  page = await context.newPage();
  watch(page);
  await page.goto(`${APP}/?screen=clock`);
  // A page opened while the browser is offline does not learn it until it is told again.
  await context.setOffline(false);
  await context.setOffline(true);
  await button(w.offline).waitFor();
  await shoot('opened-without-signal');
  await button(w.offline).click();

  // Anybody could have opened it: the name is large, and only what is added now is shown.
  await page.locator('.unsigned-name', { hasText: 'Sample Tech' }).waitFor();
  assert.equal(await page.locator('.rows .row-top, .week').count(), 0, `${view.name}: earlier punches are hidden`);
  assert.equal(await page.getByText(/FAKE-100|Test Customer/).count(), 0, `${view.name}: earlier jobs are hidden`);
  await rest();
  await page.getByLabel(w.jobType).fill('FAKE-1001');
  await button(w.clockIn).click();
  await page.locator('.rows .badge-waiting').waitFor();
  assert.equal(await page.locator('.rows .row-top').count(), 1);
  await page.evaluate(() => window.scrollTo(0, 0));
  await shoot('unsigned-clock');
  for (const name of ['home', 'files', 'team', 'chat']) {
    await tab(name);
    await page.locator('.unsigned-name').waitFor();
    if (name !== 'home') await page.getByText(w.signInFirst).waitFor();
    assert.equal(await page.locator('.figures').count(), 0);
  }
  await tab('home');
  await shoot('unsigned-home');
  await tab('log');
  await page.getByLabel(w.work, { exact: true }).fill('Started without a sign-in');
  assert.equal(await page.locator('.past details').count(), 0);
  await shoot('unsigned-log');
  await tab('clock');
  await context.setOffline(false);
  // This page was never signed in, so the punches wait for the worker's account. Then the worker is asked about the one added without it.
  await page.locator('.unsigned').getByRole('button').click();
  await page.getByRole('heading', { name: w.wasThisYou }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.rows .badge-stored').length === 5);
  await shoot('was-this-you');
  await button(w.yesMine).click();
  await page.waitForFunction(() => document.querySelectorAll('.rows .badge-stored').length === 6);
  await page.getByText(w.markKept).waitFor();
  assert.equal(await page.locator('.unsigned').count(), 0);
  await page.waitForTimeout(1_500);
  const sent = (await writes('/v1/timeclock')).slice(punchesBefore);
  assert.equal(sent.length, 6, 'the kept punches are sent once');
  assert.deepEqual(sent.map((row) => [row.path, row.body.reason, row.status]), [
    ['/v1/timeclock', 'shift_start', 200], ['/v1/timeclock', 'break_start', 200], ['/v1/timeclock', 'break_end', 200],
    ['/v1/timeclock/switch', undefined, 200], ['/v1/timeclock', 'shift_end', 200], ['/v1/timeclock', 'shift_start', 200],
  ]);
  const ids = sent.map((row) => row.body.client_id);
  assert.deepEqual(sent.map((row) => row.body.in_client_id), [undefined, ids[0], undefined, ids[2], ids[3], undefined], 'each end names its clock-in');
  assert.deepEqual([sent[3].body.from_job_id, sent[3].body.to_job_id], ['FAKE-1001', 'FAKE-1002']);
  assert.ok(Math.abs(Date.parse(sent[4].body.punched_at) - pressed) < 1_500, 'with the time it was pressed');
  assert.equal(new Set(sent.map((row) => row.body.client_id)).size, 6);
  assert.deepEqual(sent.map((row) => row.body.without_sign_in), [undefined, undefined, undefined, undefined, undefined, 'mine'], 'the mark and the answer go with the punch');
  await shoot('clock-week');

  // The log: what is missing, a closed tab, a photo, and sending.
  await tab('log');
  await page.getByText(w.handInLog).waitFor();
  await page.getByText(w.parked).waitFor();
  await shoot('log-parked');
  await button(w.parkedOpen).click();
  assert.equal(await page.getByLabel(w.work, { exact: true }).inputValue(), 'Started without a sign-in');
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
  // A picture, one of a kind the office does not take, and a file that is no picture.
  await page.locator('input[type=file]').setInputFiles([
    { name: 'panel.png', mimeType: 'image/png', buffer: PHOTO },
    { name: 'label.gif', mimeType: 'image/gif', buffer: GIF },
    { name: 'broken.heic', mimeType: 'image/heic', buffer: Buffer.from('not a picture') },
  ]);
  await page.locator('.photos li').nth(2).waitFor();
  await page.close();
  page = await context.newPage();
  watch(page);
  await page.goto(`${APP}/?screen=log`);
  await button(w.signIn).click();
  await page.locator('.photos li').nth(2).waitFor();
  assert.equal(await page.getByLabel(w.work, { exact: true }).inputValue(), 'Pulled wire on the second floor');

  // The same log in a second window: each shows what the other wrote, and neither undoes it.
  const second = await context.newPage();
  watch(second);
  await second.goto(`${APP}/?screen=log`);
  await second.getByRole('button', { name: w.signIn, exact: true }).click();
  const firstNeeded = page.getByLabel(w.needed, { exact: true });
  const secondNeeded = second.getByLabel(w.needed, { exact: true });
  assert.equal(await secondNeeded.inputValue(), 'Two 20 A breakers');
  await secondNeeded.fill('Three 20 A breakers');
  await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some((box) => box.value === 'Three 20 A breakers'));
  await firstNeeded.fill('Two 20 A breakers');
  await second.waitForFunction(() => [...document.querySelectorAll('textarea')].some((box) => box.value === 'Two 20 A breakers'));
  await second.close();

  await page.getByLabel(w.techSign).check();
  assert.equal(await page.locator('.log input[type=checkbox]').count() - await page.locator('.log .item input[type=checkbox]').count(), 1, 'one signature, the worker\'s own');
  await shoot('log-filled');
  await button(w.send).click();
  await page.getByText(w.kept).waitFor();
  await page.locator('.message .badge-stored').waitFor();
  await page.getByText(w.photos).waitFor();
  await shoot('log-sent');
  const all = (await writes('/v1/dailylog')).slice(logsBefore);
  const logs = all.filter((row) => row.path === '/v1/dailylog');
  assert.deepEqual(all.map((row) => row.status), [200, 200, 200], 'the log, then the photos the office takes');
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 200);
  assert.equal(logs[0].body.job_id, 'FAKE-1001');
  assert.equal(logs[0].body.hours, 7.5);
  assert.match(logs[0].body.log_date, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(logs[0].body.work_performed, /Can lights, qty 8/);
  assert.match(logs[0].body.flags, /Lead has not signed/);
  await page.locator('.past summary').first().click();
  await page.locator('.past .photos img').first().waitFor();
  await page.getByText(w.stuck).waitFor();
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
  await page.getByLabel(w.ask, { exact: true }).fill('What size wire for a 20 A circuit?');
  await button(w.askSend).click();
  await page.getByText('runtime exact', { exact: false }).waitFor();
  await shoot('chat');
  await page.getByLabel(w.ask, { exact: true }).fill('force upstream error');
  await button(w.askSend).click();
  await page.locator('.message-warn').waitFor();
  await page.waitForTimeout(300);
  const [failure, form] = await Promise.all([page.locator('.message-warn').boundingBox(), page.locator('.chat-form').boundingBox()]);
  assert.ok(failure.y + failure.height <= form.y + 1, `${view.name}: the question box covers what went wrong`);
  assert.ok(failure.y >= 0 && failure.y + failure.height <= view.height, `${view.name}: what went wrong is on the screen`);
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

  // A full phone with no room kept back, as one that was full before the app came: the punch is not kept, it goes straight to the office with its own time, and the phone keeps it later.
  await tab('clock');
  await page.evaluate(() => {
    localStorage.setItem('phoenix-reserve', '');
    for (let size = 1_000_000; size >= 1; size = Math.floor(size / 2)) {
      for (let index = 0; ; index += 1) {
        try { localStorage.setItem(`test-filler-${size}-${index}`, 'x'.repeat(size)); } catch { break; }
      }
    }
  });
  await page.locator('.settling').first().waitFor({ state: 'detached' });
  const fullAt = Date.now();
  await clockOut();
  // There is a signal, so the punch the phone could not keep goes straight to the office.
  await page.getByText(w.unkeptStored).waitFor();
  await button(w.clockIn).waitFor();
  assert.equal(await page.locator('.badge-look').count(), 0, 'a fresh punch is not marked');
  await shoot('full-phone');
  await button(w.copyIt).click();
  await page.getByText(w.copied).first().waitFor();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /FAKE-1001/);
  await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('test-filler-')).forEach((key) => localStorage.removeItem(key)));
  await page.waitForTimeout(1_200);
  await button(w.keepAgain).click();
  await page.locator('.sync-unkept').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelectorAll('.rows .badge-stored').length === 7);
  assert.equal(await page.getByText(w.unkeptStored).count(), 0);
  const late = (await writes('/v1/timeclock')).at(-1);
  assert.ok(Math.abs(Date.parse(late.body.punched_at) - fullAt) < 2_000, 'sent with the time it was pressed');
  assert.equal((await writes('/v1/timeclock')).filter((row) => row.body.client_id === late.body.client_id).length, 1, 'and sent once');

  // Signing out: says what is only here, then nobody can open it again without signing in.
  const other = await context.newPage();
  watch(other);
  await other.goto(APP);
  await other.getByRole('button', { name: w.offline, exact: true }).click();
  await other.locator('.timecard').first().waitFor();
  await page.locator('.bar').getByRole('button', { name: w.settings }).click();
  await button(w.signOut).click();
  await page.locator('.leaving').waitFor();
  await shoot('sign-out', false);
  await button(w.signOutNow).click();
  await button(w.signIn).waitFor();
  await other.getByRole('button', { name: w.signIn, exact: true }).waitFor();
  assert.equal(await other.locator('.timecard').count(), 0, 'the other window is shut too');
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
  await page.locator('.rows .badge-stored').nth(6).waitFor();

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
    await newWorker(plain);
    await plain.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }));
    const pair = [await plain.newPage(), await plain.newPage()];
    for (const each of pair) {
      await each.goto(`${APP}/?screen=clock`);
      await each.getByRole('button', { name: w.signIn, exact: true }).click();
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
  await newWorker(odd);
  page = await odd.newPage();
  await page.clock.install({ time: new Date('2026-12-14T14:00:00Z') });
  madeUpClock = true;
  await page.goto(`${APP}/?screen=clock`);
  await button(w.signIn).click();
  await page.getByLabel(w.jobType).waitFor();
  await odd.setOffline(true);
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
  await clockOut();
  await button(w.clockIn).waitFor();
  const days = await page.locator('.week li').allTextContents();
  assert.match(days[0], new RegExp(`${w.look}.*5 h 00 m`), 'Monday keeps its hours and is marked');
  assert.match(days[1], new RegExp(`${w.look}.*0 h 00 m`), 'Tuesday is marked, not silently empty');
  assert.match(days[7], new RegExp(`${w.look}.*5 h 00 m`), 'and so is the total');
  await shoot('clock-changed');
  await odd.close();
  madeUpClock = false;

  // The office already has this worker clocked in, from another phone.
  const phone = {
    viewport: { width: view.width, height: view.height }, locale: view.lang === 'es' ? 'es-MX' : 'en-US', hasTouch: true,
    deviceScaleFactor: 2, geolocation: { latitude: 33.45, longitude: -112.07, accuracy: 9 },
    permissions: ['geolocation', 'clipboard-read', 'clipboard-write'],
  };
  const otherPhone = async (token, action, hoursAgo) => {
    const body = {
      client_id: crypto.randomUUID(), punched_at: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(), action,
      job_id: 'FAKE-1002', lat: 33.45, lng: -112.07,
    };
    const answer = await fetch(`${GATEWAY}/v1/timeclock`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(answer.status, 200);
    return body.client_id;
  };

  // With a signal, this phone reads the clock-in back and the worker can end it here.
  const moved = await browser.newContext(phone);
  const firstPhoneIn = await otherPhone((await newWorker(moved)).token, 'in', 2);
  page = await moved.newPage();
  await page.goto(`${APP}/?screen=clock`);
  await button(w.signIn).click();
  await page.locator('.face-in .face-job', { hasText: 'FAKE-1002' }).waitFor();
  await page.getByText(w.elsewhere, { exact: false }).waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shoot('clocked-in-on-another-phone');
  await clockOut();
  await page.waitForFunction(() => document.querySelectorAll('.rows:not(.late-elsewhere) .badge-stored').length === 1);
  await button(w.clockIn).waitFor();
  const ended = (await writes('/v1/timeclock')).at(-1);
  assert.deepEqual([ended.status, ended.body.action, ended.body.in_client_id], [200, 'out', firstPhoneIn], 'the clock-out ends the other phone\'s clock-in');
  await moved.close();

  // When the phone could not read the clock back, it cannot know: its clock-in is refused, and the break behind it still goes.
  const clash = await browser.newContext(phone);
  const { token } = await newWorker(clash);
  await otherPhone(token, 'in', 2);
  const clashBefore = (await writes('/v1/timeclock')).length;
  page = await clash.newPage();
  await page.route('**/v1/timeclock/status', (route) => route.abort());
  await page.goto(`${APP}/?screen=clock`);
  await button(w.signIn).click();
  await page.getByLabel(w.jobType).waitFor();
  await clash.setOffline(true);
  await page.getByLabel(w.jobType).fill('FAKE-1001');
  await button(w.clockIn).click();
  await button(w.breakStart).waitFor();
  await page.waitForTimeout(3_200);
  await button(w.breakStart).click();
  await button(w.back).waitFor();
  await clash.setOffline(false);
  await page.locator('.rows .badge-refused').waitFor();
  await page.getByText(w.officeHas).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.rows .badge-stored').length === 1);
  const mine = (await writes('/v1/timeclock')).slice(clashBefore);
  assert.deepEqual(mine.map((row) => row.status), [409, 200], 'the refused clock-in does not hold back the break behind it');
  // The clock shows what the office has, and the worker can go on from there.
  await page.getByText(w.check).waitFor();
  await page.locator('.face-in .face-job', { hasText: 'FAKE-1002' }).waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shoot('refused-and-not-held');
  await clockOut();
  await page.waitForFunction(() => document.querySelectorAll('.rows .badge-stored').length === 2);
  await button(w.clockIn).waitFor();
  await page.getByText(w.check).waitFor();
  const last = (await writes('/v1/timeclock')).at(-1);
  assert.deepEqual([last.status, last.body.action, last.body.job_id], [200, 'out', 'FAKE-1002']);
  await clash.close();

  // Records an older app kept under the username alone.
  const older = await browser.newContext(phone);
  await newWorker(older);
  await older.addInitScript(() => {
    if (localStorage.getItem('seeded')) return;
    localStorage.setItem('seeded', 'yes');
    const at = (hoursAgo) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
    const made = (id, action, reason, hoursAgo) => ({
      id, action, reason, at: at(hoursAgo), job: { id: 'FAKE-1001', title: 'Test Customer Alpha' }, state: 'waiting', tries: 0,
      lastTryAt: null, sentAt: null, officeId: '', officeTime: null, problem: null, note: '',
      place: { lat: 33.45, lng: -112.07, accuracy: 9, at: at(hoursAgo) },
    });
    localStorage.setItem('phoenix-punches:sample.tech@example.test', JSON.stringify([
      made('old-1', 'in', 'shift_start', 5), made('old-2', 'out', 'switch_out', 3), made('old-3', 'in', 'switch_in', 3),
      made('old-4', 'out', 'shift_end', 1),
    ]));
  });
  page = await older.newPage();
  const unasked = (await writes('/v1/timeclock')).length;
  await page.goto(APP);
  await button(w.signIn).click();
  await page.getByRole('heading', { name: w.older }).waitFor();
  await shoot('older-records');
  await button(w.olderCopy).click();
  await page.waitForTimeout(1_000);
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /sample\.tech@example\.test[\s\S]*FAKE-1001/);
  await tab('clock');
  await page.locator('.week').waitFor();
  assert.equal(await page.locator('.rows .row-top').count(), 0);
  assert.equal(await page.locator('.week li', { hasText: /[1-9] h/ }).count(), 0, 'no hours are counted from them');
  assert.equal((await writes('/v1/timeclock')).length, unasked, 'nothing of theirs is sent');
  await older.close();
}
} catch (error) {
  await current?.().catch(() => {});
  throw error;
} finally {
  await browser.close();
}
console.log(`walked ${results.length} views`);
