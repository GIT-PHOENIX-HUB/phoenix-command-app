import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import test from 'node:test';

import { writeShell } from '../build/offline-shell.js';
import { findPlace } from '../src/field/place.ts';
import { addressOf, screenFrom } from '../src/navigation.ts';
import { TEST_IDENTITY_MARK } from './browser/identity.js';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('home-screen shortcuts open their screen, old addresses included', async () => {
  assert.equal(screenFrom('?screen=clock'), 'clock');
  assert.equal(screenFrom('?screen=timeclock'), 'clock');
  assert.equal(screenFrom('?screen=dailylog'), 'log');
  for (const unknown of ['', '?screen=admin', '?screen=toString']) assert.equal(screenFrom(unknown), 'home');
  for (const shortcut of JSON.parse(await read('public/manifest.json')).shortcuts) {
    const { pathname, search } = new URL(shortcut.url, 'https://app.example.com');
    assert.equal(addressOf(screenFrom(search)), pathname + search);
  }
});

test('every file the page and the manifest name is there', async () => {
  const manifest = JSON.parse(await read('public/manifest.json'));
  const page = await read('index.html');
  const named = [
    ...manifest.icons.map((icon) => icon.src),
    ...[...page.matchAll(/(?:href|src)="(\/[^"]+)"/g)].map((match) => match[1]).filter((path) => !path.startsWith('/src/')),
  ];
  assert.ok(named.length >= 5);
  for (const path of named) await access(new URL(`../public${path}`, import.meta.url));
});

test('no page, style or worker names an outside address', async () => {
  for (const path of ['index.html', 'src/index.css', 'public/sw.js', 'public/app-init.js', 'public/manifest.json']) {
    assert.doesNotMatch(await read(path), /https?:\/\//, path);
  }
});

test('the page can be zoomed and follows the security policy', async () => {
  const page = await read('index.html');
  assert.doesNotMatch(page, /user-scalable|maximum-scale/);
  assert.doesNotMatch(page, /<style|style="|<script>/);
  const policy = JSON.parse(await read('public/staticwebapp.config.json')).globalHeaders['Content-Security-Policy'];
  assert.doesNotMatch(policy, /unsafe-inline|googleapis|gstatic|azurewebsites|\*/);
});

test('the build writes its files into the offline worker', async () => {
  const worker = writeShell(await read('public/sw.js'), ['/', '/assets/app.js'], 'abc');
  assert.match(worker, /const SHELL = \{"version":"abc","files":\["\/","\/assets\/app\.js"\]\};/);
  assert.throws(() => writeShell('something else', [], 'abc'), /has lost the line/);
});

test('the offline worker never deletes what it kept', async () => {
  assert.doesNotMatch(await read('public/sw.js'), /\.delete\(/);
});

test('the made-up worker is not in the app', async () => {
  for (const path of ['src/main.tsx', 'src/App.tsx', 'src/hooks/useAuth.ts', 'src/auth/start.tsx', 'vite.config.js']) {
    const text = await read(path);
    assert.equal(text.includes(TEST_IDENTITY_MARK), false, path);
    assert.doesNotMatch(text, /tests\//, path);
  }
  assert.match(await read('build/verify-production-build.js'), new RegExp(TEST_IDENTITY_MARK));
});

test('the stand-in gateway and its made-up records are not in the app', async () => {
  const { readdir } = await import('node:fs/promises');
  const { STAND_IN_MARK, STAND_IN_WORKER } = await import('./browser/stand-in-gateway.js');
  const files = (await readdir(new URL('../src/', import.meta.url), { recursive: true })).filter((name) => /\.(tsx?|js|css)$/.test(name));
  for (const name of files) {
    const text = await read(`src/${name}`);
    for (const made of [STAND_IN_MARK, STAND_IN_WORKER.token, 'Made up for testing', 'Sample lesson']) {
      assert.equal(text.includes(made), false, `src/${name} contains ${made}`);
    }
  }
  const verify = await read('build/verify-production-build.js');
  assert.ok(verify.includes(STAND_IN_MARK) && verify.includes(STAND_IN_WORKER.token));
});

test('the app ships no lesson of its own: lessons come only from the office', async () => {
  const { readdir } = await import('node:fs/promises');
  const files = (await readdir(new URL('../src/', import.meta.url), { recursive: true })).filter((name) => /\.(tsx?|js)$/.test(name));
  for (const name of files.filter((file) => !file.startsWith('i18n/'))) {
    assert.doesNotMatch(await read(`src/${name}`), /\bNEC\s?\d|\b\d{3}\.\d+\([A-Z]\)/, `src/${name} states a code section`);
  }
});

const position = { coords: { latitude: 33.45, longitude: -112.07, accuracy: 11.6 }, timestamp: Date.parse('2026-12-15T14:00:00Z') };
const geolocation = (...answers) => {
  const asked = [];
  return {
    asked,
    getCurrentPosition: (found, failed, options) => {
      asked.push(options);
      const answer = answers.shift();
      if (answer.code) failed(answer); else found(answer);
    },
  };
};

test('a location is read once when it is exact', async () => {
  const source = geolocation(position);
  assert.deepEqual(await findPlace(source), { place: { lat: 33.45, lng: -112.07, accuracy: 12, at: '2026-12-15T14:00:00.000Z' } });
  assert.equal(source.asked.length, 1);
});

test('indoors it falls back to a rough location', async () => {
  const source = geolocation({ code: 3 }, position);
  assert.ok('place' in await findPlace(source));
  assert.equal(source.asked[1].enableHighAccuracy, false);
});

test('a refused or missing location is said, never made up', async () => {
  const refused = geolocation({ code: 1 });
  assert.deepEqual(await findPlace(refused), { failed: 'denied' });
  assert.equal(refused.asked.length, 1);
  assert.deepEqual(await findPlace(geolocation({ code: 3 }, { code: 2 })), { failed: 'failed' });
  assert.deepEqual(await findPlace(undefined), { failed: 'failed' });
});

test('no address is written into the app as a fallback', async () => {
  const { readdir } = await import('node:fs/promises');
  const files = (await readdir(new URL('../src/', import.meta.url), { recursive: true })).filter((name) => /\.(tsx?|js)$/.test(name));
  for (const name of files.filter((file) => file !== 'auth/msalConfig.js')) {
    assert.doesNotMatch(await read(`src/${name}`), /['"`]https?:\/\/[^'"`]/, `src/${name} names an address`);
  }
  // Microsoft's own sign-in and Graph addresses are the only ones, and they are not settings.
  assert.doesNotMatch(await read('src/auth/msalConfig.js'), /127\.0\.0\.1|localhost/);
});
