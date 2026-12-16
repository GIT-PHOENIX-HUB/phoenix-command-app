import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import ts from 'typescript';

import { formatter, startingLanguage, translate } from '../src/i18n/text.ts';
import { en, es } from '../src/i18n/translations.ts';

const src = fileURLToPath(new URL('../src/', import.meta.url));
const files = (await readdir(src, { recursive: true })).filter((name) => /\.tsx?$/.test(name) && !name.endsWith('.d.ts'));
const sources = await Promise.all(files.map(async (name) => {
  const text = await readFile(src + name, 'utf8');
  return { name, text, tree: ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS) };
}));

/** Every string literal in the app, and every word written straight into a screen. */
function inspect() {
  const literals = new Set();
  const loose = [];
  const SPOKEN = new Set(['aria-label', 'placeholder', 'title', 'alt', 'label', 'help']);
  // A name that is the same in both languages.
  const NAMES = new Set(['Phoenix', 'English', 'Español']);
  for (const { name, tree } of sources) {
    const visit = (node) => {
      if (ts.isStringLiteralLike(node)) literals.add(node.text);
      const note = (text) => { if (/\p{L}/u.test(text) && !NAMES.has(text.trim())) loose.push(`${name}: ${text.trim()}`); };
      if (ts.isJsxText(node)) note(node.text);
      if (ts.isJsxAttribute(node) && SPOKEN.has(node.name.getText()) && node.initializer && ts.isStringLiteral(node.initializer)) note(node.initializer.text);
      if (ts.isPropertyAssignment(node) && node.name.getText() === 'label' && ts.isStringLiteral(node.initializer)) note(node.initializer.text);
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  return { literals, loose };
}
const { literals, loose } = inspect();
const keys = Object.keys(en);

test('no key is missing in either language, and none is empty', () => {
  assert.deepEqual(Object.keys(es).sort(), [...keys].sort());
  for (const key of keys) {
    assert.ok(en[key].trim(), `English is empty: ${key}`);
    assert.ok(es[key].trim(), `Spanish is empty: ${key}`);
  }
});

test('both languages use the same values', () => {
  const names = (text) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const key of keys) assert.deepEqual(names(es[key]), names(en[key]), key);
});

test('Spanish is not English left in place', () => {
  const same = keys.filter((key) => en[key] === es[key]);
  assert.deepEqual(same.sort(), ['app.name', 'clock.total', 'nav.chat']);
});

test('every word on every screen comes from the translations', () => {
  assert.deepEqual(loose, []);
});

test('every key is used', () => {
  assert.deepEqual(keys.filter((key) => !literals.has(key)), []);
});

test('the worker is always spoken to as "tú"', () => {
  for (const key of keys) assert.doesNotMatch(es[key], /\b(usted|su|sus|haga|toque|revise)\b/i, key);
});

test('values are filled in, and an unknown one is left visible', () => {
  assert.equal(translate('en', 'sync.onlyHereMany', { count: 3 }), '3 records exist only on this device.');
  assert.equal(translate('es', 'sync.onlyHereMany', { count: 3 }), 'Hay 3 registros que están solo en este aparato.');
  assert.equal(translate('en', 'sync.onlyHereMany'), '{count} records exist only on this device.');
});

test('the first language is the saved one, then the language of the phone', () => {
  assert.equal(startingLanguage('en', ['es-MX']), 'en');
  assert.equal(startingLanguage(null, ['es-MX', 'en-US']), 'es');
  assert.equal(startingLanguage(null, ['en-US', 'es-MX']), 'en');
  assert.equal(startingLanguage('fr', []), 'en');
});

test('hours read the same in both languages', () => {
  for (const lang of ['en', 'es']) {
    assert.equal(formatter(lang).hours(0), '0 h 00 m');
    assert.equal(formatter(lang).hours(7.999), '8 h 00 m');
    assert.equal(formatter(lang).hours(8.5), '8 h 30 m');
  }
});
