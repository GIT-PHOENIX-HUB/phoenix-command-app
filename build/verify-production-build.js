import assert from 'node:assert/strict';
import { access, readFile, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';

import { requireProductionRuntime } from './runtime-origin.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const runtime = requireProductionRuntime(loadEnv('production', root, '').VITE_API_BASE);
const staticConfig = JSON.parse(
  await readFile(resolve(root, 'dist', 'staticwebapp.config.json'), 'utf8')
);
const policy = staticConfig.globalHeaders?.['Content-Security-Policy'] || '';
const connectDirective = policy
  .split(';')
  .map((directive) => directive.trim())
  .find((directive) => directive.startsWith('connect-src '));

assert.ok(connectDirective, 'generated CSP must contain connect-src');
assert.equal(
  connectDirective.split(/\s+/).includes(runtime.origin),
  true,
  'generated CSP must allow the exact configured runtime origin'
);

const dist = resolve(root, 'dist');
for (const name of [
  'index.html', 'app-init.js', 'sw.js', 'manifest.json', 'phoenix-logo.png', 'icon-192.png', 'icon-512.png'
]) {
  await access(resolve(dist, name));
}

const assetDirectory = resolve(root, 'dist', 'assets');
const javascriptAssets = (await readdir(assetDirectory))
  .filter((name) => name.endsWith('.js'));
assert.ok(javascriptAssets.length > 0, 'production build must contain JavaScript');
const bundle = (
  await Promise.all(
    javascriptAssets.map((name) => readFile(resolve(assetDirectory, name), 'utf8'))
  )
).join('\n');

assert.equal(
  bundle.includes(runtime.baseUrl),
  true,
  'production bundle must contain the configured runtime base URL'
);
const gatewayCalls = [
  '/v1/timeclock', '/v1/timeclock/switch', '/v1/dailylog', '/photos', '/v3/chat', '/v1/sf/jobs', '/v1/sf/crew/live', '/v1/files/tree', '/v1/files/file'
];
for (const path of gatewayCalls) {
  assert.equal(bundle.includes(path), true, `production bundle is missing ${path}`);
}
assert.equal(
  bundle.includes('http://127.0.0.1:9120'),
  false,
  'production bundle must not contain the development-only localhost runtime'
);

// Routes the gateway does not have yet. The app must still ask for them, so the
// day the gateway answers, the screens fill in without a new build.
const proposedCalls = [
  '/v1/learn/today', '/v1/learn/lessons', '/v1/weather/today', '/v1/me/review', '/v1/office/billing', '/v1/office/performance', '/v1/improvements',
  '/v1/timeclock/status', '/v1/requests', '/v1/requests/mine', '/v1/office/inbox', '/v1/office/logs', '/v1/office/brief', '/voice', '/answer', '/approve'
];
for (const path of proposedCalls) {
  assert.equal(bundle.includes(path), true, `production bundle is missing ${path}`);
}

for (const marker of ['phoenix-test-identity', 'phoenixTestWorker', 'phoenix-stand-in', 'stand-in-token', 'Made up for testing', 'Sample lesson', 'Sample request', 'Sample answer', 'Sample Helper']) {
  assert.equal(bundle.includes(marker), false, `production bundle must not contain test data (${marker})`);
}
assert.equal(bundle.includes('x-functions-key'), false, 'production bundle must not send a function key');

const worker = await readFile(resolve(dist, 'sw.js'), 'utf8');
for (const name of await readdir(assetDirectory)) {
  assert.ok(worker.includes(`"/assets/${name}"`), `the offline worker does not keep /assets/${name}`);
}

const styles = (await readdir(assetDirectory)).filter((name) => name.endsWith('.css'));
for (const path of ['index.html', 'app-init.js', 'sw.js', 'manifest.json', ...styles.map((name) => `assets/${name}`)]) {
  assert.doesNotMatch(await readFile(resolve(dist, path), 'utf8'), /https?:\/\//, `${path} names an outside address`);
}

console.log(JSON.stringify({
  apiBase: runtime.baseUrl,
  cspOrigin: runtime.origin,
  verifiedCalls: gatewayCalls,
  askedButNotInTheGatewayYet: proposedCalls
}));
