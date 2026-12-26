// The owner's brief: plain sentences made from counted facts.
// No AI and no guessing: every sentence can be traced to a number or an entry.
// The gateway can later supply better wording; the facts stay the same.

import type { BriefFacts, Item } from './types';
import type { T } from './i18n';

export interface Brief {
  today: string[];
  stuck: { id?: string; text: string }[];
  decide: { item: Item; text: string }[];
}

const UNSEEN_LIMIT_MIN = { now: 30, today: 120, tomorrow: 480 } as const;
const OPEN_LIMIT_MIN = { now: 60, today: 240, tomorrow: 24 * 60 } as const;
const LONG_SHIFT_MIN = 12 * 60;

export function ageText(minutes: number, t: T): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return t.n('age.min', Math.max(1, m));
  return t.n('age.hour', Math.round(m / 60));
}

export function itemLabel(item: { type: string; category: string }, t: T): string {
  return t(`cat.${item.type}.${item.category}`);
}

function joinList(parts: string[], t: T): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} ${t('brief.and')} ${parts[parts.length - 1]}`;
}

export function minutesSince(iso: string, now: Date): number {
  return (now.getTime() - new Date(iso).getTime()) / 60000;
}

export function composeBrief(facts: BriefFacts, t: T, now: Date): Brief {
  const today: string[] = [];
  const stuck: Brief['stuck'] = [];
  const decide: Brief['decide'] = [];

  // --- today ---
  const total = facts.crew.length;
  const worked = facts.crew.filter((c) => c.status !== 'none').length;
  const inNow = facts.crew.filter((c) => c.status === 'in').length;
  if (worked === 0) {
    today.push(t('brief.crew.none'));
  } else {
    today.push(`${t('brief.crew.worked', { worked, total })} ${inNow > 0 ? t.n('brief.crew.in', inNow) : t('brief.crew.allOut')}`);
  }
  today.push(t.n('brief.logs', facts.crew.filter((c) => c.logIn).length));
  if (facts.finished.length) {
    // The same task logged by two people is said once, with the quantities added up.
    const merged = new Map<string, { task: string; qty: number }>();
    for (const f of facts.finished) {
      const key = f.task.trim().toLowerCase();
      const hit = merged.get(key);
      if (hit) hit.qty += f.qty;
      else merged.set(key, { task: f.task.trim(), qty: f.qty });
    }
    const list = [...merged.values()].slice(0, 4).map((f) => (f.qty > 0 ? `${f.qty} ${f.task.toLowerCase()}` : f.task.toLowerCase()));
    today.push(t('brief.finished', { list: joinList(list, t) }));
  }
  if (facts.photos + facts.voiceNotes > 0) {
    today.push(t('brief.media', { photos: t.n('unit.photo', facts.photos), voice: t.n('unit.voice', facts.voiceNotes) }));
  }
  const handled = facts.items.filter((i) => i.status === 'done').length;
  if (handled > 0) today.push(t.n('brief.handled', handled));

  // --- stuck / decide ---
  const open = facts.items
    .filter((i) => i.status !== 'done')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const item of open) {
    const where = item.jobName ? t('brief.at', { job: item.jobName }) : '';
    const what = itemLabel(item, t);
    if (item.needsDecision && !item.decision) {
      decide.push({ item, text: t('brief.decide.item', { name: item.by.name, where, what }) });
      continue;
    }
    const age = minutesSince(item.createdAt, now);
    if (item.status === 'sent' && age >= UNSEEN_LIMIT_MIN[item.urgency]) {
      stuck.push({ id: item.id, text: t('brief.stuck.unseen', { name: item.by.name, where, what, age: ageText(age, t) }) });
    } else if (item.status !== 'sent' && age >= OPEN_LIMIT_MIN[item.urgency]) {
      stuck.push({ id: item.id, text: t('brief.stuck.open', { name: item.by.name, where, what, age: ageText(age, t) }) });
    }
  }
  const noLog = facts.crew.filter((c) => c.status === 'out' && !c.logIn).map((c) => c.name);
  if (noLog.length) stuck.push({ text: t.n('brief.stuck.noLog', noLog.length, { names: joinList(noLog, t) }) });
  for (const c of facts.crew) {
    if (c.status === 'in' && c.minutesToday >= LONG_SHIFT_MIN) {
      stuck.push({ text: t('brief.stuck.long', { name: c.name, hours: Math.floor(c.minutesToday / 60) }) });
    }
  }
  return { today, stuck, decide };
}

/** The same brief as one piece of text for the read-aloud voice. */
export function briefToSpeech(b: Brief, t: T): string {
  const parts: string[] = [t('brief.today') + '.', ...b.today];
  parts.push(t('brief.stuck') + '.');
  parts.push(...(b.stuck.length ? b.stuck.map((s) => s.text) : [t('brief.stuck.none')]));
  parts.push(t('brief.decide') + '.');
  if (b.decide.length) {
    for (const d of b.decide) parts.push(d.item.text ? `${d.text} ${d.item.text}` : d.text);
  } else parts.push(t('brief.decide.none'));
  return parts.join(' ');
}
