/** Records as plain text, for handing in the usual way. */
import type { LogForm, Punch, PunchReason } from '../field/types.ts';
import type { DoubtReason } from '../field/officehours.ts';
import type { Older } from '../field/older.ts';
import type { RequestKind } from '../field/requests.ts';
import type { Counts, Way, WaySays } from '../field/waiting.ts';
import { needsLook } from '../field/timeclock.ts';
import { dayFromKey } from '../field/worktime.ts';
import { jobName } from '../field/job.ts';
import type { Format, TextValues } from './text.ts';
import type { TextKey } from './translations.ts';

type Translate = (key: TextKey, values?: TextValues) => string;

const COUNT_TEXT: Record<keyof Counts, { one: TextKey; many: TextKey }> = {
  punches: { one: 'count.punchOne', many: 'count.punchMany' },
  logs: { one: 'count.logOne', many: 'count.logMany' },
  requests: { one: 'count.requestOne', many: 'count.requestMany' },
  photos: { one: 'count.photoOne', many: 'count.photoMany' },
  voice: { one: 'count.voiceOne', many: 'count.voiceMany' },
};

const WAY_TEXT: Record<Exclude<WaySays, 'nothing'>, TextKey> = {
  noSignal: 'way.noSignal',
  noSignalSignIn: 'way.noSignalSignIn',
  noSignalNothing: 'way.noSignalNothing',
  signIn: 'way.signIn',
  answer: 'way.answer',
  waiting: 'way.waiting',
  notStored: 'way.notStored',
  atOffice: 'way.atOffice',
  lost: 'way.lost',
  older: 'way.older',
};

/** Records counted in words: "3 punches, 1 log". */
export const countText = (counts: Counts, t: Translate): string => (
  (Object.keys(COUNT_TEXT) as (keyof Counts)[])
    .filter((kind) => counts[kind] > 0)
    .map((kind) => t(COUNT_TEXT[kind][counts[kind] === 1 ? 'one' : 'many'], { count: counts[kind] }))
    .join(', ')
);

/** Punches counted in words. */
export const punchesText = (count: number, t: Translate): string => t(count === 1 ? 'count.punchOne' : 'count.punchMany', { count });

/** The one line about what waits. Empty when there is nothing to say. */
export const wayText = ({ says, counts }: Pick<Way, 'says' | 'counts'>, t: Translate): string => (
  says === 'nothing' ? '' : t(WAY_TEXT[says], { what: countText(counts, t) })
);

export const REASON_TEXT: Record<PunchReason, TextKey> = {
  shift_start: 'reason.shift_start',
  shift_end: 'reason.shift_end',
  break_start: 'reason.break_start',
  break_end: 'reason.break_end',
  switch: 'reason.switch',
  switch_out: 'reason.switch_out',
  switch_in: 'reason.switch_in',
  note_break: 'reason.note_break',
  note_missed: 'reason.note_missed',
  note_clock: 'reason.note_clock',
  note_refused: 'reason.note_refused',
};

/** Why the office does not simply count a punch or a shift of a day. */
export const DOUBT_TEXT: Record<DoubtReason, TextKey> = {
  open: 'office.doubt.open', held: 'office.doubt.held', missed: 'office.doubt.missed', clock: 'office.doubt.clock',
};

/** The name of what a request is about. An unknown code reads as "something else". */
const CATEGORY_TEXT: Record<RequestKind, Record<string, TextKey>> = {
  material: {
    wire: 'cat.material.wire', boxes: 'cat.material.boxes', breakers: 'cat.material.breakers', conduit: 'cat.material.conduit',
    devices: 'cat.material.devices', fixtures: 'cat.material.fixtures', other: 'cat.material.other',
  },
  help: {
    hands: 'cat.help.hands', plans: 'cat.help.plans', safety: 'cat.help.safety', access: 'cat.help.access',
    tool: 'cat.help.tool', other: 'cat.help.other',
  },
  office: {
    extra: 'cat.office.extra', change: 'cat.office.change', schedule: 'cat.office.schedule', damage: 'cat.office.damage',
    time: 'cat.office.time', other: 'cat.office.other',
  },
};

export const categoryKey = ({ kind, category }: { kind: RequestKind; category: string }): TextKey => (
  CATEGORY_TEXT[kind][category] ?? CATEGORY_TEXT[kind].other
);

export const PHASE_TEXT: Record<LogForm['phase'], TextKey> = { rough: 'log.rough', trim: 'log.trim', service: 'log.service' };

export function punchText(punch: Punch, t: Translate, format: Format): string {
  const line = [format.dayTime(punch.at), t(REASON_TEXT[punch.reason]), jobName(punch.job)].filter(Boolean).join(' - ');
  return needsLook(punch) ? `${line} (${t('look.badge')})` : line;
}

export const logTitle = (form: LogForm, format: Format): string => {
  const day = dayFromKey(form.date);
  return [day ? format.day(day) : form.date, jobName(form.job)].filter(Boolean).join(': ');
};

export function logLines(form: LogForm, t: Translate): [string, string][] {
  const items = form.items.filter((item) => item.task.trim()).map((item) => (
    [item.task, item.qty, item.time, item.finished ? '' : t('log.notFinished')].filter((part) => part.trim()).join(', ')
  )).join('\n');
  const lines: [string, string][] = [
    [t('log.phase'), t(PHASE_TEXT[form.phase])],
    [t('log.hours'), form.hours],
    [t('log.crew'), form.crew],
    [t('log.work'), form.work],
    [t('log.items'), items],
    [t('log.materials'), form.materials],
    [t('log.unfinished'), form.unfinished],
    [t('log.needed'), form.needed],
  ];
  return lines.filter(([, value]) => value.trim());
}

export function logText(form: LogForm, t: Translate, format: Format): string {
  return [logTitle(form, format), ...logLines(form, t).map(([label, value]) => `${label}: ${value}`)].join('\n');
}

/** For the office, to decide whose these are. */
export function olderText({ username, punches, logs, draft }: Older, t: Translate, format: Format): string {
  return [
    t('older.unproven', { username }),
    ...punches.map((punch) => `${format.day(new Date(punch.at))}, ${punchText(punch, t, format)}`),
    ...[...logs.map((log) => log.form), ...(draft ? [draft] : [])].map((form) => `\n${logText(form, t, format)}`),
  ].join('\n');
}
