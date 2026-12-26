// The app as `npm run dev` runs it, where React starts, stops and starts every screen's work once: the office's word about the
// worker's clock is still shown, on Today and on Clock.
import { spawn } from 'node:child_process';
import { join } from 'node:path';

import { translate } from '../../src/i18n/text.ts';
import { JOB_A } from '../helpers.js';
import { STAND_IN_WORKER, createStandIn } from './stand-in-gateway.js';

export async function devMode(browser, { root, gateway, port }) {
  const app = `http://127.0.0.1:${port}`;
  const office = createStandIn({ connected: true });
  const officePort = await office.listen(0);
  office.state.clock = { status: 'in', since: new Date(Date.now() - 7_200_000).toISOString(), job_id: JOB_A.id, in_client_id: 'on-another-phone' };
  const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--config', 'tests/browser/vite.config.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: root, env: { ...process.env, TEST_API_BASE: gateway }, stdio: 'ignore' });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'America/Denver', serviceWorkers: 'block' });
  try {
    await context.addInitScript((worker) => { globalThis.phoenixTestWorker = worker; }, STAND_IN_WORKER);
    await context.route(`${gateway}/**`, (route) => route.continue({ url: route.request().url().replace(gateway, `http://127.0.0.1:${officePort}`) }));
    const page = await context.newPage();
    for (let tries = 0; ; tries += 1) {
      try {
        await page.goto(app);
        break;
      } catch (error) {
        if (tries >= 50) throw error;
        await page.waitForTimeout(200);
      }
    }
    await page.getByRole('button', { name: translate('en', 'app.signIn'), exact: true }).tap({ timeout: 60_000 });
    await page.locator('.timecard-in').waitFor({ timeout: 10_000 });
    await page.getByRole('navigation').getByRole('button', { name: translate('en', 'nav.clock'), exact: true }).tap();
    await page.locator('.face-in').waitFor({ timeout: 10_000 });
  } finally {
    await context.close();
    server.kill();
    await office.close();
  }
}
