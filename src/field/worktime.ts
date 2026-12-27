/**
 * Days and weeks as payroll counts them: in Denver, whatever the phone is set
 * to. A day is 23 or 25 hours long when the clocks change.
 */
export const WORK_ZONE = 'America/Denver';

const PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: WORK_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

const HOUR = 3_600_000;

/** What a clock on a wall in Denver shows, as if that were UTC. */
function wall(date: Date): number {
  const part: Record<string, number> = {};
  for (const { type, value } of PARTS.formatToParts(date)) part[type] = Number(value);
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second);
}

function midnightOf(year: number, month: number, day: number): Date {
  const target = Date.UTC(year, month, day);
  const guess = target + 7 * HOUR;
  return new Date(guess - (wall(new Date(guess)) - target));
}

export function dayStart(date: Date, offset = 0): Date {
  const shown = new Date(wall(date));
  return midnightOf(shown.getUTCFullYear(), shown.getUTCMonth(), shown.getUTCDate() + offset);
}

/** Weeks start on Monday. */
export function weekStart(date: Date): Date {
  return dayStart(date, -((new Date(wall(date)).getUTCDay() + 6) % 7));
}

/** The working day as YYYY-MM-DD. */
export function dayKey(date: Date): string {
  return new Date(wall(date)).toISOString().slice(0, 10);
}

/** The start of a day written as YYYY-MM-DD, or null when it is not one. */
export function dayFromKey(key: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  return match ? midnightOf(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
}
