import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectLang, makeT, speechLocale } from '../../src/core/i18n';
import { en } from '../../src/core/i18n/en';
import { es } from '../../src/core/i18n/es';
import { speechChunks } from '../../src/core/speech';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? sourceFiles(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}

describe('English and Spanish throughout', () => {
  it('every English string has a Spanish one and the other way round', () => {
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
  });

  it('no string is empty and the placeholders match', () => {
    for (const key of Object.keys(en)) {
      expect(en[key].trim(), key).not.toBe('');
      expect(es[key].trim(), key).not.toBe('');
      const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
      expect(vars(es[key]), key).toEqual(vars(en[key]));
    }
  });

  it('Spanish is actually translated (only names and trade words may match)', () => {
    const same = Object.keys(en).filter((k) => en[k] === es[k]);
    const allowed = ['app.name', 'phase.rough-in', 'phase.trim-out', 'lang.en', 'lang.es', 'decision.no', 'sent.spoken', 'brief.decide.item', 'cat.material.breakers', 'need.material', 'type.material'];
    expect(same.filter((k) => !allowed.includes(k))).toEqual([]);
  });

  it('every key used on a screen exists', () => {
    const used = new Set<string>();
    const dynamic = new Set<string>();
    for (const file of sourceFiles('src')) {
      const src = readFileSync(file, 'utf8');
      for (const m of src.matchAll(/\bt(?:\.n)?\(\s*'([\w.-]+)'/g)) used.add(m[1] + (m[0].startsWith('t.n') ? '.other' : ''));
      for (const m of src.matchAll(/\bt(?:\.n)?\(\s*`([\w.-]+)\$\{/g)) dynamic.add(m[1]);
      for (const m of src.matchAll(/label: '((?:nav)\.[\w.-]+)'/g)) used.add(m[1]);
      for (const m of src.matchAll(/setError\('([\w.-]+)'\)/g)) used.add(m[1]);
    }
    expect(used.size).toBeGreaterThan(120);
    const missing = [...used].filter((k) => !(k in en));
    expect(missing).toEqual([]);
    for (const prefix of dynamic) expect(Object.keys(en).some((k) => k.startsWith(prefix)), prefix).toBe(true);
  });

  it('every category, status and role a screen can show has a name in both languages', () => {
    const need = [
      ...['wire', 'boxes', 'breakers', 'conduit', 'devices', 'fixtures', 'other'].map((c) => `cat.material.${c}`),
      ...['hands', 'plans', 'safety', 'access', 'tool', 'other'].map((c) => `cat.help.${c}`),
      ...['extra', 'change', 'schedule', 'damage', 'time', 'other'].map((c) => `cat.handoff.${c}`),
      ...['queued', 'sent', 'seen', 'working', 'done', 'rejected'].map((s) => `status.${s}`),
      ...['tech', 'lead', 'office', 'owner'].map((r) => `role.${r}`),
      ...['now', 'today', 'tomorrow'].map((u) => `urgency.${u}`),
      ...['clock_in', 'clock_out', 'dailylog', 'photo', 'voice', 'itemUpdate', 'logSign'].map((k) => `kind.${k}`),
      ...['yes', 'no', 'call'].map((d) => `decision.${d}`),
      ...['help', 'material', 'handoff'].map((d) => `type.${d}`),
    ];
    for (const k of need) {
      expect(en[k], k).toBeTruthy();
      expect(es[k], k).toBeTruthy();
    }
  });

  it('the categories offered on screen are exactly the ones with names', () => {
    const src = readFileSync('src/ui/screens/ItemForm.tsx', 'utf8');
    for (const type of ['material', 'help', 'handoff']) {
      const list = new RegExp(`${type}: \\[([^\\]]+)\\]`).exec(src)![1].match(/\w+/g)!;
      const named = Object.keys(en).filter((k) => k.startsWith(`cat.${type}.`)).map((k) => k.split('.')[2]);
      expect(list.sort()).toEqual(named.sort());
    }
  });
});

describe('t()', () => {
  it('fills values and picks plural forms', () => {
    const t = makeT('en');
    expect(t('today.hello', { name: 'Alex' })).toBe('Hi, Alex');
    expect(t.n('net.waiting', 1)).toBe('1 entry waiting to send');
    expect(t.n('net.waiting', 3)).toBe('3 entries waiting to send');
    expect(t.n('brief.logs', 0)).toBe('No daily logs are in yet.');
    expect(makeT('es').n('net.waiting', 2)).toBe('2 registros esperando para enviarse');
    expect(t('no.such.key')).toBe('no.such.key');
  });

  it('follows the phone language on first visit, then the saved choice', () => {
    expect(detectLang(null, ['es-MX', 'en-US'])).toBe('es');
    expect(detectLang(null, ['fr-FR', 'en-GB'])).toBe('en');
    expect(detectLang(null, ['fr-FR'])).toBe('en');
    expect(detectLang('en', ['es-MX'])).toBe('en');
    expect(detectLang('xx', ['es-US'])).toBe('es');
    expect(speechLocale('es')).toBe('es-US');
  });

  it('splits read-aloud text into sentences', () => {
    expect(speechChunks('Today. Nothing is stuck. Sam asks: two more outlets?')).toEqual(['Today.', 'Nothing is stuck.', 'Sam asks: two more outlets?']);
    expect(speechChunks('no full stop')).toEqual(['no full stop']);
  });
});
