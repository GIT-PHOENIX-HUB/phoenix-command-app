import type { Lang } from '../i18n/text.ts';

const LOCALE: Record<Lang, string> = { en: 'en-US', es: 'es-US' };
export const speechLocale = (lang: Lang): string => LOCALE[lang];

interface Voice {
  lang: string;
  localService?: boolean;
  default?: boolean;
}

/**
 * The voice to read with: the same country first, then the same language, and
 * one that is on the phone before one that needs a signal. Null when the phone
 * has no voice for the language, so nothing is read in the wrong one.
 */
export function pickVoice<T extends Voice>(voices: readonly T[], lang: Lang): T | null {
  const wanted = LOCALE[lang].toLowerCase();
  const same = voices.filter((voice) => voice.lang.toLowerCase().replace('_', '-').startsWith(lang));
  const score = (voice: T) => (
    (voice.lang.toLowerCase().replace('_', '-') === wanted ? 4 : 0) + (voice.localService ? 2 : 0) + (voice.default ? 1 : 0)
  );
  return same.reduce<T | null>((best, voice) => (best === null || score(voice) > score(best) ? voice : best), null);
}

/**
 * Text cut into pieces a browser will read to the end. Some stop a long piece
 * part way through, so each one ends at a sentence or, failing that, a word.
 */
export function speechParts(text: string, max = 200): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const parts: string[] = [];
  let part = '';
  const add = (piece: string) => {
    if (!piece) return;
    if (part && `${part} ${piece}`.length > max) {
      parts.push(part);
      part = '';
    }
    part = part ? `${part} ${piece}` : piece;
  };
  for (const sentence of clean.match(/[^.!?:;]+[.!?:;]*/g) ?? [clean]) {
    const piece = sentence.trim();
    if (piece.length <= max) add(piece);
    else for (const word of piece.split(' ')) for (let from = 0; from < word.length; from += max) add(word.slice(from, from + max));
  }
  if (part) parts.push(part);
  return parts;
}
