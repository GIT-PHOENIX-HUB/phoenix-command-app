/** Records as plain text, for handing in the usual way. */
import type { LogForm, Punch, PunchReason } from '../field/types.ts';
import { dayFromKey } from '../field/worktime.ts';
import { jobName } from '../field/job.ts';
import type { Format, TextValues } from './text.ts';
import type { TextKey } from './translations.ts';

type Translate = (key: TextKey, values?: TextValues) => string;

export const REASON_TEXT: Record<PunchReason, TextKey> = {
  shift_start: 'reason.shift_start',
  shift_end: 'reason.shift_end',
  break_start: 'reason.break_start',
  break_end: 'reason.break_end',
  switch: 'reason.switch',
  switch_out: 'reason.switch_out',
  switch_in: 'reason.switch_in',
};

export const PHASE_TEXT: Record<LogForm['phase'], TextKey> = { rough: 'log.rough', trim: 'log.trim', service: 'log.service' };

export function punchText(punch: Punch, t: Translate, format: Format): string {
  const line = [format.dayTime(punch.at), t(REASON_TEXT[punch.reason]), jobName(punch.job)].filter(Boolean).join(' - ');
  return punch.look ? `${line} (${t('look.badge')})` : line;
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
