import { WORK_ZONE } from '../field/worktime.ts';
import { en, es } from './translations.ts';
import type { TextKey } from './translations.ts';

export type Lang = 'en' | 'es';
export type TextValues = Record<string, string | number>;

const TEXT: Record<Lang, Record<TextKey, string>> = { en, es };

export function translate(lang: Lang, key: TextKey, values: TextValues = {}): string {
  return TEXT[lang][key].replace(/\{(\w+)\}/g, (whole, name: string) => (
    name in values ? String(values[name]) : whole
  ));
}

/** The saved choice, or the language of the phone the first time. */
export function startingLanguage(saved: string | null, preferred: readonly string[]): Lang {
  if (saved === 'en' || saved === 'es') return saved;
  return preferred[0]?.toLowerCase().startsWith('es') ? 'es' : 'en';
}

const LOCALE: Record<Lang, string> = { en: 'en-US', es: 'es-US' };

export interface Format {
  time(date: Date | string): string;
  weekday(date: Date): string;
  day(date: Date | string): string;
  /** A date without its year, as Dec 7. */
  dayMonth(date: Date): string;
  dayTime(date: Date | string): string;
  hours(value: number): string;
}

export function formatter(lang: Lang): Format {
  const locale = LOCALE[lang];
  const show = (options: Intl.DateTimeFormatOptions) => {
    const format = new Intl.DateTimeFormat(locale, { timeZone: WORK_ZONE, ...options });
    return (date: Date | string) => format.format(typeof date === 'string' ? new Date(date) : date);
  };
  return {
    time: show({ hour: 'numeric', minute: '2-digit' }),
    weekday: show({ weekday: 'short' }),
    day: show({ weekday: 'long', month: 'long', day: 'numeric' }),
    dayMonth: show({ month: 'short', day: 'numeric' }),
    dayTime: show({ weekday: 'short', hour: 'numeric', minute: '2-digit' }),
    hours: (value) => {
      const minutes = Math.round(value * 60);
      return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} m`;
    },
  };
}
