// Takes a screenshot of every screen (docs/screenshots/). Run: npm run screenshots
// Uses the built app and the stand-in server, so every picture shows SAMPLE DATA.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, launch, newPhone, recordVoice, signIn, startServer, takePhoto, tid, until, waitForOfflineReady } from './helpers.mjs';

const OUT = path.join(ROOT, 'docs/screenshots');
fs.mkdirSync(OUT, { recursive: true });
const server = await startServer(4312);
const browser = await launch();
const shot = async (page, name, full = false) => {
  await page.waitForTimeout(350);
  await page.evaluate(() => window.scrollTo(0, 0));
  if (full) {
    // Full-page pictures: let the fixed bars sit where they belong on a long page.
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: 390, height: Math.max(844, height) });
    await page.waitForTimeout(150);
  }
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  if (full) await page.setViewportSize({ width: 390, height: 844 });
  console.log('  ', name);
};
const phone = (opts) => newPhone(browser, server, { scale: 2, ...opts });

// ---- electrician, English ----
{
  const { page, context } = await phone();
  await page.goto('/');
  await page.getByText('Pick a sample person').waitFor();
  await shot(page, '01-sign-in');
  await signIn(page, 'alex');
  await tid(page, 'job-job-a').waitFor();
  await shot(page, '02-today-off-the-clock', true);
  await tid(page, 'clock-in').click();
  await shot(page, '03-location-question');
  await tid(page, 'loc-off').click();
  await page.waitForSelector('[data-testid="clock"][data-status="in"]');
  await shot(page, '04-today-on-the-clock');

  await tid(page, 'tile-log').click();
  await tid(page, 'mic').click();
  await page.waitForSelector('[data-testid="mic"][aria-pressed="true"]');
  await page.waitForTimeout(2200);
  await shot(page, '05-log-recording');
  await tid(page, 'mic').click();
  await tid(page, 'clip').waitFor();
  await tid(page, 'log-words').click();
  await tid(page, 'log-done').fill('Installed 24 can lights took about 2 hours. Ran 12 switch legs about an hour and a half. Set 8 boxes for the kitchen 45 minutes.');
  await tid(page, 'log-notdone').fill('Panel make-up. No breakers on site.');
  await tid(page, 'log-material').fill('Two 20 amp breakers and one 50 amp');
  await shot(page, '06-log-with-words', true);
  await waitForOfflineReady(page);
  await context.setOffline(true);
  await tid(page, 'log-send').click();
  await tid(page, 'saved').waitFor();
  await shot(page, '07-saved-with-no-signal');
  await tid(page, 'saved-home').click();
  await shot(page, '08-today-no-signal');
  await context.setOffline(false);
  await page.waitForSelector('[data-testid="strip-offline"]', { state: 'detached' });

  await takePhoto(page, 'tile-photo');
  await tid(page, 'thumb').waitFor();
  await takePhoto(page, 'photo-take');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="thumb"]').length === 2);
  await tid(page, 'photo-caption').fill('Panel before make-up');
  await shot(page, '09-photo');
  await tid(page, 'photo-save').click();
  await tid(page, 'saved-home').click();

  await tid(page, 'tile-need').click();
  await tid(page, 'cat-breakers').click();
  await tid(page, 'qty-plus').click();
  await tid(page, 'qty-plus').click();
  await tid(page, 'urgency-now').click();
  await recordVoice(page);
  await shot(page, '10-need-material', true);
  await tid(page, 'item-send').click();
  await page.waitForSelector('[data-testid="saved"][data-state="sent"]');
  await shot(page, '11-sent-confirmation');
  await tid(page, 'saved-home').click();

  await tid(page, 'tile-office').click();
  await tid(page, 'cat-damage').click();
  await tid(page, 'needs-decision').click();
  await tid(page, 'item-text').fill('Water stain above the panel. Want it looked at before we close the wall?');
  await shot(page, '12-tell-the-office', true);
  await tid(page, 'item-send').click();
  await page.waitForSelector('[data-testid="saved"][data-state="sent"]');
  await tid(page, 'saved-home').click();

  // the office answers, so the Sent screen shows a closed loop
  const office = await phone();
  await signIn(office.page, 'dana');
  const id = (await server.state()).items.find((i) => i.userId === 'alex' && i.type === 'material').id;
  const card = office.page.locator(`[data-testid="inbox-item"][data-id="${id}"]`);
  await card.getByTestId('inbox-open').click();
  await card.getByTestId('inbox-reply').fill('On the truck with Sam, there by 3.');
  await card.getByTestId('inbox-working').click();
  await until(async () => (await server.state()).items.find((i) => i.id === id).status === 'working');
  await office.context.close();

  await tid(page, 'nav-sent').click();
  await page.waitForSelector('[data-testid="sent-entry"][data-status="working"]');
  await shot(page, '13-sent-with-answer', true);
  await tid(page, 'nav-me').click();
  await tid(page, 'record-punch').waitFor();
  await shot(page, '14-me-what-is-recorded', true);
  await tid(page, 'bright').click();
  await tid(page, 'nav-today').click();
  await shot(page, '15-bright-screen-for-sunlight');
  await context.close();
}

// ---- electrician, Spanish, expired sign-in ----
{
  const { page, context } = await phone({ locale: 'es-MX' });
  await signIn(page, 'rosa');
  await tid(page, 'job-job-b').waitFor();
  await shot(page, '16-hoy-en-espanol', true);
  await tid(page, 'tile-need').click();
  await tid(page, 'type-help').click();
  await tid(page, 'cat-safety').click();
  await shot(page, '17-necesito-ayuda', true);
  await server.expire();
  await tid(page, 'item-send').click();
  await tid(page, 'strip-expired').waitFor();
  await shot(page, '18-sesion-vencida');
  await context.close();
}

// ---- lead ----
{
  const { page, context } = await phone();
  await signIn(page, 'sam');
  await tid(page, 'nav-logs').click();
  await tid(page, 'log-card').first().waitFor();
  await shot(page, '19-lead-signs-logs', true);
  await context.close();
}

// ---- owner ----
{
  const { page, context } = await phone();
  await signIn(page, 'owner');
  await tid(page, 'brief-today').waitFor();
  await shot(page, '20-owner-brief', true);
  await tid(page, 'lang-toggle').click();
  await shot(page, '21-resumen-del-dueno', true);
  await context.close();
}

// ---- office ----
{
  const { page, context } = await phone();
  await signIn(page, 'dana');
  await tid(page, 'inbox-item').first().waitFor();
  await shot(page, '22-office-inbox', true);
  await page.locator('[data-testid="inbox-item"][data-id="seed-item-1"]').getByTestId('inbox-open').click();
  await shot(page, '23-office-inbox-open-item', true);
  await context.close();
}

await browser.close();
server.stop();
console.log('screenshots in', OUT);
