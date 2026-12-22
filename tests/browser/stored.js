// A day on the clock and a daily log, in the real app against the real gateway: every record ends as stored by the office.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { PLAYWRIGHT, APP, GATEWAY, DATA, SHOTS } = process.env;
const { chromium } = (await import(pathToFileURL(join(PLAYWRIGHT, 'index.js')).href)).default;
await mkdir(SHOTS, { recursive: true });
const { worker } = JSON.parse(await readFile(join(DATA, 'tokens.json'), 'utf8'));
const ask = async (path) => (await fetch(`${GATEWAY}${path}`, { headers: { Authorization: `Bearer ${worker}` } })).json();
const WORDS = {
  en: { signIn: 'Sign in with your work account', clockIn: 'Clock in', clockOut: 'Clock out', rest: 'Take a break', back: 'Back to work', change: 'Switch job', to: 'Switch to this job', clock: 'Clock', log: 'Log', home: 'Home', hours: 'Hours on this job', work: 'Work done', lead: 'Lead', tech: 'I did this work', check: 'I checked this work', send: 'Send the log', stored: 'Stored by the office' },
  es: { signIn: 'Entra con tu cuenta del trabajo', clockIn: 'Marcar entrada', clockOut: 'Marcar salida', rest: 'Tomar descanso', back: 'Regresar al trabajo', change: 'Cambiar de trabajo', to: 'Cambiar a este trabajo', clock: 'Reloj', log: 'Reporte', home: 'Inicio', hours: 'Horas en este trabajo', work: 'Trabajo hecho', lead: 'Encargado', tech: 'Yo hice este trabajo', check: 'Yo revisé este trabajo', send: 'Mandar el reporte', stored: 'Guardado en la oficina' },
};
const browser = await chromium.launch();
let total = (await ask('/v1/timeclock/punches')).punches.length;
try {
  for (const [name, lang, width, height] of [['phone-en', 'en', 375, 812], ['phone-es', 'es', 375, 812], ['ipad-en', 'en', 820, 1180], ['desktop-en', 'en', 1280, 860]]) {
    const w = WORDS[lang];
    const context = await browser.newContext({ viewport: { width, height }, locale: lang === 'es' ? 'es-MX' : 'en-US', timezoneId: 'America/Denver', deviceScaleFactor: 2, geolocation: { latitude: 39.7, longitude: -104.9, accuracy: 9 }, permissions: ['geolocation'], colorScheme: 'light' });
    await context.addInitScript((token) => { globalThis.phoenixTestToken = token; }, worker);
    const page = await context.newPage();
    const faults = [];
    page.on('pageerror', (error) => faults.push(error.message));
    const button = (text) => page.getByRole('button', { name: text, exact: true });
    const tab = (text) => page.getByRole('navigation').getByRole('button', { name: text, exact: true }).click();
    const stored = (count) => page.waitForFunction((n) => document.querySelectorAll('.rows .badge-stored').length === n, count);
    const shoot = (what) => page.screenshot({ path: join(SHOTS, `${name}-${what}.png`), fullPage: true });
    const rest = () => page.waitForTimeout(3_200);

    await page.goto(APP);
    await button(w.signIn).click();
    await tab(w.clock);
    await page.getByRole('button', { name: /Test Customer Alpha/ }).click();
    await button(w.clockIn).click();
    await stored(1);
    await rest();

    // The gateway keeps the punch, and its answer never reaches the phone.
    let lost = 0;
    await page.route('**/v1/timeclock', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      lost += 1;
      const answer = await route.fetch();
      assert.equal(answer.status(), 200);
      return route.abort('connectionreset');
    }, { times: 1 });
    const failed = page.waitForEvent('requestfailed', (request) => request.url().endsWith('/v1/timeclock'));
    await button(w.rest).click();
    await failed;
    await page.waitForTimeout(300);
    await page.locator('.badge-waiting').first().waitFor();
    assert.equal(lost, 1);
    assert.equal((await ask('/v1/timeclock/punches')).punches.length, total + 2);
    await shoot('answer-lost');
    await page.reload();
    await button(w.signIn).click().catch(() => {});
    await stored(2);
    assert.equal((await ask('/v1/timeclock/punches')).punches.length, total + 2, 'sent twice, kept once');

    await rest();
    await button(w.back).click();
    await stored(3);
    await rest();
    await button(w.change).click();
    await page.getByRole('button', { name: /Test Customer Beta/ }).click();
    await button(w.to).click();
    await stored(4);
    assert.deepEqual([(await ask('/v1/timeclock/status')).status, (await ask('/v1/timeclock/status')).job_id], ['in', 'FAKE-1002']);
    await rest();
    await button(w.clockOut).click();
    await stored(5);
    assert.equal(await page.getByText(w.stored, { exact: true }).count() >= 5, true);
    await shoot('clock-stored');
    total += 6;
    assert.equal((await ask('/v1/timeclock/punches')).punches.length, total, 'a switch is two punches');

    await tab(w.log);
    await page.getByRole('button', { name: /Test Customer Alpha/ }).click();
    await page.getByLabel(w.hours, { exact: true }).fill('7.5');
    await page.getByLabel(w.work, { exact: true }).fill('Pulled wire on the second floor');
    await page.getByLabel(w.tech).check();
    await page.getByLabel(w.lead, { exact: true }).fill('Sample Lead');
    await page.getByLabel(w.check).check();
    await button(w.send).click();
    await page.locator('.message .badge-stored').waitFor();
    await shoot('log-stored');
    await tab(w.home);
    await shoot('home');
    assert.deepEqual(faults, []);
    console.log(`${name}: 5 clock records and a log stored by the office`);
    await context.close();
  }
} finally {
  await browser.close();
}
