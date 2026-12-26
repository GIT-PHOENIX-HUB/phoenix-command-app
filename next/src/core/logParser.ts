// Turns what a technician said ("Installed 24 can lights took about 2 hours.")
// into the rows of the paper daily log. Deliberately simple and predictable:
// the person sees the rows before sending and the original words are always kept
// in `description`, so a wrong guess never loses information.

import type { DailyLogPayload, Job, Lang, Me, Phase, WorkRow } from './types';

const SMALL_NUMBERS: Record<string, number> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12,
};

const TIME_RE = new RegExp(
  [
    // "an hour and a half", "hora y media", "2 hours and a half"
    String.raw`(?:\d+(?:[.,]\d+)?|an?|una?)\s+(?:hours?|hrs?|horas?)\s+(?:and\s+a\s+half|y\s+media)`,
    // "half an hour", "media hora", and a bare "hora y media"
    String.raw`half\s+an?\s+hour|media\s+hora|hora\s+y\s+media|hour\s+and\s+a\s+half`,
    // "2 hours", "1.5 hrs", "45 minutes", "2 horas", "30 minutos", "an hour", "una hora"
    String.raw`(?:\d+(?:[.,]\d+)?|an?|una?)\s*(?:hours?|hrs?|hr|minutes?|mins?|min|horas?|minutos?)\b`,
  ].join('|'),
  'i',
);

const LEAD_IN_RE = /\b(?:took|takes|tom[oó]|tard[eéó]|me\s+tom[oó]|me\s+tard[eé]|about|around|roughly|like|como|unos|unas|aproximadamente|for|por|en|in)\s*$/i;

// The paper form's "Task / Item" column names the thing, not the action ("Can lights").
const LEADING_VERB_RE = /^(?:i\s+)?(?:installed|ran|set|pulled|hung|mounted|trimmed|wired|terminated|labeled|labelled|finished|did|instal[eé]|corr[ií]|puse|jal[eé]|colgu[eé]|mont[eé]|conect[eé]|termin[eé]|etiquet[eé]|hice)\s+(?=\S)/i;

function splitSegments(text: string): string[] {
  return text
    .replace(/[^\S\n]+/g, ' ')
    .split(/(?<!\d)[.;!?]+(?!\d)|\n+|\s+(?:and then|then|luego|despu[eé]s)\s+/i)
    .map((s) => s.trim().replace(/^[,\-–•*\d]+[.)]\s+/, '').replace(/^(?:and|y|also|tambi[eé]n)\s+/i, ''))
    .filter((s) => s.length > 1);
}

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

export function parseSegment(segment: string): WorkRow {
  let rest = segment;
  let estTime = '';
  const time = TIME_RE.exec(rest);
  if (time) {
    estTime = time[0].trim().toLowerCase();
    let before = rest.slice(0, time.index);
    // drop "took about", "como", "for"… that led into the time
    for (let i = 0; i < 3 && LEAD_IN_RE.test(before); i++) before = before.replace(LEAD_IN_RE, '');
    rest = `${before} ${rest.slice(time.index + time[0].length)}`;
  }
  let qty = 0;
  const digits = /(?<![\w/.-])(\d{1,5})(?![\w/-]|\.\d)/.exec(rest);
  if (digits) {
    qty = Number(digits[1]);
    rest = rest.slice(0, digits.index) + rest.slice(digits.index + digits[0].length);
  } else {
    const word = new RegExp(String.raw`\b(${Object.keys(SMALL_NUMBERS).join('|')})\b`, 'i').exec(rest);
    if (word) {
      qty = SMALL_NUMBERS[word[1].toLowerCase()];
      rest = rest.slice(0, word.index) + rest.slice(word.index + word[0].length);
    }
  }
  const taskItem = capitalize(
    rest
      .replace(/\s+/g, ' ')
      .replace(/\s+([,.])/g, '$1')
      .replace(/^[\s,.-]+|[\s,.-]+$/g, '')
      .replace(LEADING_VERB_RE, ''),
  ).slice(0, 80);
  return { taskItem: taskItem || capitalize(segment).slice(0, 80), qty, estTime, description: segment };
}

export function parseWorkRows(text: string): WorkRow[] {
  return splitSegments(text ?? '').map(parseSegment);
}

export interface LogDraft {
  jobId?: string;
  phase: Phase;
  done: string;
  notDone: string;
  material: string;
  voiceNoteIds: string[];
}

export function emptyLogDraft(): LogDraft {
  return { phase: 'rough-in', done: '', notDone: '', material: '', voiceNoteIds: [] };
}

export function logDraftHasContent(d: LogDraft): boolean {
  return d.voiceNoteIds.length > 0 || [d.done, d.notDone, d.material].some((s) => s.trim().length > 0);
}

/** Same date format the existing daily-log screen sends (MM/DD/YYYY). */
export function logDate(now: Date): string {
  return now.toLocaleDateString('en-US', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

/**
 * Build the existing /v1/dailylog payload from a draft.
 * - techSignature: sending the log is the signature ("signed", as the existing screen sends).
 * - leadSignature: left empty. The lead signs later from their own screen.
 */
export function buildDailyLog(d: LogDraft, me: Me, job: Job | undefined, now: Date, lang: Lang): DailyLogPayload {
  return {
    date: logDate(now),
    technicianName: me.displayName,
    jobAddress: job ? `${job.name} — ${job.address}` : '',
    phase: d.phase,
    completedWork: parseWorkRows(d.done),
    incompleteWork: parseWorkRows(d.notDone),
    notes: d.notDone.trim(),
    materialNeeded: d.material.trim(),
    techSignature: 'signed',
    leadSignature: '',
    photos: [],
    jobId: job?.id,
    voiceNoteIds: d.voiceNoteIds,
    lang,
  };
}
