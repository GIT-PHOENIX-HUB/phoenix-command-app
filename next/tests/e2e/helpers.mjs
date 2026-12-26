// Shared helpers for the browser walk-throughs.
// They run the BUILT app (dist/) served by the stand-in server, in Chromium at phone size.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
export const { chromium } = require('playwright');
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// A real 1x1 PNG is too small to look like a photo; this draws one in the page instead.
export const PHONE = { width: 390, height: 844 };

/** Today at 2:10 in the afternoon, so the sample day reads the same whenever the tests run. */
export function pinnedNow() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 14, 10, 0);
}

export async function startServer(port, env = {}) {
  const offset = pinnedNow().getTime() - Date.now();
  env = { MOCK_NOW: new Date(Date.now() + offset).toISOString(), ...env };
  const proc = spawn(process.execPath, [path.join(ROOT, 'mock-server/server.mjs')], {
    env: { ...process.env, PORT: String(port), ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    proc.stdout.on('data', (d) => String(d).includes('http://') && resolve());
    proc.on('exit', (code) => reject(new Error(`server exited ${code}`)));
    setTimeout(() => reject(new Error('server did not start')), 10_000);
  });
  const base = `http://127.0.0.1:${port}`;
  return {
    base,
    offset,
    /** The time the server and the phones believe it is. */
    now: () => Date.now() + offset,
    stop: () => proc.kill(),
    state: async () => (await fetch(`${base}/__test/state`)).json(),
    reset: () => fetch(`${base}/__test/reset`, { method: 'POST' }),
    fault: (f) => fetch(`${base}/__test/fault`, { method: 'POST', body: JSON.stringify(f) }),
    expire: () => fetch(`${base}/__test/expire`, { method: 'POST' }),
  };
}

export async function launch() {
  return chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  });
}

export async function newPhone(browser, server, opts = {}) {
  const base = server.base;
  const context = await browser.newContext({
    viewport: PHONE,
    deviceScaleFactor: opts.scale ?? 1,
    isMobile: true,
    hasTouch: true,
    locale: opts.locale ?? 'en-US',
    permissions: ['microphone', ...(opts.geo ? ['geolocation'] : [])],
    geolocation: opts.geo,
    baseURL: base,
    serviceWorkers: 'allow',
  });
  // The phone's clock is moved by the same amount as the server's. Only the reading of
  // the time changes: timers, retries and waits all run in real time.
  await context.addInitScript((offset) => {
    const Real = Date;
    class Shifted extends Real {
      constructor(...a) {
        if (a.length === 0) super(Real.now() + offset);
        else super(...a);
      }
      static now() {
        return Real.now() + offset;
      }
    }
    window.Date = Shifted;
  }, server.offset);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('console', (m) => {
    // Failed requests while "offline" are expected; anything else is a finding.
    if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) page.errors.push(m.text());
  });
  return { context, page };
}

export const tid = (page, id) => page.getByTestId(id);

export async function signIn(page, person) {
  await page.goto('/');
  await tid(page, `person-${person}`).click();
  await page.waitForSelector('[data-testid^="nav-"]');
}

/** Wait until the offline worker controls the page, so "offline" tests are honest. */
export async function waitForOfflineReady(page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }));
    }
  });
}

/** Gives the hidden camera input a generated photo, as the phone camera would. */
export async function takePhoto(page, testid, { width = 2400, height = 1800 } = {}) {
  const bytes = await page.evaluate(
    async ([w, h]) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d');
      const grad = g.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#39424e');
      grad.addColorStop(1, '#b8892f');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#fff';
      g.font = 'bold 140px sans-serif';
      g.fillText('SAMPLE PHOTO', 200, h / 2);
      for (let i = 0; i < 4000; i++) {
        g.fillStyle = `hsl(${(i * 37) % 360} 60% 50%)`;
        g.fillRect((i * 97) % w, (i * 53) % h, 12, 12);
      }
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
      return [...new Uint8Array(await blob.arrayBuffer())];
    },
    [width, height],
  );
  await page.locator(`[data-testid="${testid}"] input[type=file]`).setInputFiles({ name: 'camera.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(bytes) });
  return bytes.length;
}

export async function recordVoice(page, ms = 1300) {
  await tid(page, 'mic').click();
  await page.waitForSelector('[data-testid="mic"][aria-pressed="true"]');
  await page.waitForTimeout(ms);
  await tid(page, 'mic').click();
  await page.waitForSelector('[data-testid="clip"]');
}

export async function until(fn, { timeout = 8000, every = 100, what = 'condition' } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, every));
  }
}
