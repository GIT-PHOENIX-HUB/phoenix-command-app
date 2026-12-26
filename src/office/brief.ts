/**
 * The owner's brief: plain sentences made from counted facts the office sent.
 * No sentence is written by a model and none is a guess: each one comes from a
 * number or a request in the answer.
 */
import type { BriefFacts, InboxItem } from '../api/proposed-requests.ts';
import type { Urgency } from '../field/requests.ts';
import { categoryKey } from '../i18n/record.ts';
import type { TextValues } from '../i18n/text.ts';
import type { TextKey } from '../i18n/translations.ts';

type Translate = (key: TextKey, values?: TextValues) => string;

export interface Brief {
  today: string[];
  stuck: string[];
  decide: { item: InboxItem; text: string }[];
}

/** Minutes a request may go unseen, and stay open, before the brief calls it stuck. */
const UNSEEN_LIMIT: Record<Urgency, number> = { now: 30, today: 120, tomorrow: 480 };
const OPEN_LIMIT: Record<Urgency, number> = { now: 60, today: 240, tomorrow: 24 * 60 };
const LONG_SHIFT_MINUTES = 12 * 60;

const many = (t: Translate, one: TextKey, more: TextKey, count: number, values: TextValues = {}) => (
  t(count === 1 ? one : more, { count, ...values })
);

export function ageText(minutes: number, t: Translate): string {
  const whole = Math.max(1, Math.round(minutes));
  if (whole < 60) return many(t, 'age.minuteOne', 'age.minuteMany', whole);
  return many(t, 'age.hourOne', 'age.hourMany', Math.round(whole / 60));
}


function list(parts: string[], t: Translate): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} ${t('brief.and')} ${parts.at(-1)}`;
}

export function composeBrief(facts: BriefFacts, t: Translate, now: Date): Brief {
  const today: string[] = [];
  const stuck: string[] = [];
  const decide: Brief['decide'] = [];

  const worked = facts.crew.filter((person) => person.status !== 'none').length;
  const inNow = facts.crew.filter((person) => person.status === 'in').length;
  if (worked === 0) today.push(t('brief.crewNone'));
  else {
    today.push([
      t('brief.crewWorked', { worked, total: facts.crew.length }),
      inNow === 0 ? t('brief.crewAllOut') : many(t, 'brief.crewInOne', 'brief.crewInMany', inNow),
    ].join(' '));
  }
  today.push(many(t, 'brief.logsOne', 'brief.logsMany', facts.crew.filter((person) => person.logIn).length));

  if (facts.finished.length) {
    // The same task logged by two people is said once, with the counts added up.
    const merged = new Map<string, { task: string; qty: number }>();
    for (const { task, qty } of facts.finished) {
      const key = task.toLowerCase();
      const had = merged.get(key);
      if (had) had.qty += qty;
      else merged.set(key, { task, qty });
    }
    const said = [...merged.values()].slice(0, 4).map(({ task, qty }) => (qty > 0 ? `${qty} ${task.toLowerCase()}` : task.toLowerCase()));
    today.push(t('brief.finished', { list: list(said, t) }));
  }
  if (facts.photos + facts.voiceNotes > 0) today.push(t('brief.media', { photos: facts.photos, voice: facts.voiceNotes }));
  const handled = facts.requests.filter((item) => item.answer?.progress === 'done').length;
  if (handled > 0) today.push(many(t, 'brief.handledOne', 'brief.handledMany', handled));

  const open = facts.requests
    .filter((item) => item.answer?.progress !== 'done')
    .sort((a, b) => a.at.localeCompare(b.at));
  for (const item of open) {
    const who = item.job ? t('brief.whoAt', { name: item.by, job: item.job }) : item.by;
    const what = t(categoryKey(item));
    if (item.needsDecision && !item.answer?.decision) {
      decide.push({ item, text: `${who}: ${what}.` });
      continue;
    }
    const minutes = (now.getTime() - Date.parse(item.at)) / 60_000;
    const age = ageText(minutes, t);
    if (!item.answer && minutes >= UNSEEN_LIMIT[item.urgency]) stuck.push(t('brief.stuckUnseen', { who, what, age }));
    else if (item.answer && minutes >= OPEN_LIMIT[item.urgency]) stuck.push(t('brief.stuckOpen', { who, what, age }));
  }
  const noLog = facts.crew.filter((person) => person.status === 'out' && !person.logIn).map((person) => person.name);
  if (noLog.length) stuck.push(many(t, 'brief.noLogOne', 'brief.noLogMany', noLog.length, { names: list(noLog, t) }));
  for (const person of facts.crew) {
    if (person.status === 'in' && person.minutesToday >= LONG_SHIFT_MINUTES) {
      stuck.push(t('brief.long', { name: person.name, hours: Math.floor(person.minutesToday / 60) }));
    }
  }
  return { today, stuck, decide };
}

/** The same brief as one text for the read-aloud voice. */
export function briefToSpeech(brief: Brief, t: Translate): string {
  return [
    `${t('brief.today')}.`, ...brief.today,
    `${t('brief.stuck')}.`, ...(brief.stuck.length ? brief.stuck : [t('brief.stuckNone')]),
    `${t('brief.decide')}.`,
    ...(brief.decide.length ? brief.decide.map(({ item, text }) => (item.text ? `${text} ${item.text}` : text)) : [t('brief.decideNone')]),
  ].join(' ');
}

/** The inbox in the order it should be worked: decisions, then the most urgent, then the oldest. */
export function inboxOrder(items: InboxItem[]): InboxItem[] {
  const rank: Record<Urgency, number> = { now: 0, today: 1, tomorrow: 2 };
  const waitsForDecision = (item: InboxItem) => Number(!(item.needsDecision && !item.answer?.decision));
  return [...items].sort((a, b) => (
    waitsForDecision(a) - waitsForDecision(b) || rank[a.urgency] - rank[b.urgency] || a.at.localeCompare(b.at)
  ));
}
