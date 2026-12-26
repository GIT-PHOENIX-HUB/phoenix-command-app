import type { Lang } from '../types';
import { en } from './en';
import { es } from './es';

export const dictionaries: Record<Lang, Record<string, string>> = { en, es };

export type Vars = Record<string, string | number>;

export interface T {
  (key: string, vars?: Vars): string;
  /** Plural: picks key.zero (if present and n is 0), key.one or key.other. */
  n: (key: string, n: number, vars?: Vars) => string;
  lang: Lang;
  time: (iso: string | Date) => string;
}

function fill(s: string, vars?: Vars): string {
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

export function makeT(lang: Lang): T {
  const dict = dictionaries[lang];
  const lookup = (key: string) => dict[key] ?? en[key];
  const t = ((key: string, vars?: Vars) => fill(lookup(key) ?? key, vars)) as T;
  t.n = (key, n, vars) => {
    const form = (n === 0 && lookup(`${key}.zero`) !== undefined) ? 'zero' : n === 1 ? 'one' : 'other';
    return fill(lookup(`${key}.${form}`) ?? key, { n, ...vars });
  };
  t.lang = lang;
  t.time = (iso) => {
    const d = typeof iso === 'string' ? new Date(iso) : iso;
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString(lang === 'es' ? 'es-US' : 'en-US', { hour: 'numeric', minute: '2-digit' });
  };
  return t;
}

/** First visit: follow the phone's language. After that: whatever the person chose. */
export function detectLang(saved: string | null, navigatorLangs: readonly string[] = []): Lang {
  if (saved === 'en' || saved === 'es') return saved;
  for (const l of navigatorLangs) {
    const p = l.toLowerCase().slice(0, 2);
    if (p === 'es') return 'es';
    if (p === 'en') return 'en';
  }
  return 'en';
}

export function speechLocale(lang: Lang): string {
  return lang === 'es' ? 'es-US' : 'en-US';
}
