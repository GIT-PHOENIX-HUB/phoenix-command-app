/**
 * "Where am I at?" answered from what this device holds for the worker: their
 * own punches, logs, goals and quiz answers. From the office comes what it says
 * of the worker's punches and the hours it counts. Nothing here is sent to it.
 */
import type { PunchAtOffice } from '../api/contracts.ts';
import { officeChanges, officeDoubts, shownHours } from '../field/officehours.ts';
import type { DoubtReason } from '../field/officehours.ts';
import { looksBetween } from '../field/timeclock.ts';
import type { LatePunch } from '../field/late.ts';
import type { LogRecord, Punch } from '../field/types.ts';
import { dayKey, dayStart, weekStart } from '../field/worktime.ts';
import { quizScore } from '../learn/quiz.ts';
import type { QuizAnswer, QuizScore } from '../learn/quiz.ts';
import { goalCount } from './goals.ts';
import type { Goal, GoalCount } from './goals.ts';

export interface Progress {
  /** The Monday the count starts on. */
  from: Date;
  weeks: number;
  daysWorked: number;
  hours: number;
  /** The office counts other hours on some day than the punches on this device come to. `hours` are the office's. */
  officeDiffers: boolean;
  /** Some of the `hours` are from punches this phone does not have, and the office changed none of them. */
  officeElsewhere: boolean;
  /** The days on which the office holds, does not count or doubts a punch, or has a shift nobody ended, with the reason. */
  doubts: { day: Date; why: DoubtReason }[];
  /** Days worked that have a log written from this device. */
  daysLogged: number;
  logs: number;
  logsStored: number;
  /** Stretches of time a person still has to look at. */
  looks: number;
  /**
   * Punches the office says were sent late, does not have yet, holds, doubts, set aside, corrected or added, and shifts
   * never clocked out, from whichever phone. One more while the office has not just been asked about every day counted
   * here, because then nobody knows.
   */
  unsure: number;
  goals: GoalCount;
  quiz: QuizScore;
}

export function progress(
  { punches, late, onHold = 0, leftOpen = 0, listed = null, listedFrom = null, asked = true, logs, goals, answers, now, weeks = 4 }: {
    punches: Punch[]; late: LatePunch[]; onHold?: number; leftOpen?: number; listed?: PunchAtOffice[] | null;
    /** The first day the office's list was asked about, as `dayKey` gives it. Null when that is not known. */
    listedFrom?: string | null; asked?: boolean;
    logs: LogRecord[]; goals: Goal[]; answers: QuizAnswer[]; now: Date; weeks?: number;
  },
): Progress {
  const from = dayStart(weekStart(now), -7 * (weeks - 1));
  const end = dayStart(now, 1);
  const worked = shownHours(punches, listed, now);
  // One dated after today came from a wrong clock.
  const inside = ({ at }: { at: string }) => new Date(at) >= from;
  const notThere = punches.filter((punch) => punch.state !== 'stored' && punch.state !== 'local');
  const fromKey = dayKey(from);
  const toKey = dayKey(now);
  const counted = logs.filter((log) => log.form.date >= fromKey && log.form.date <= toKey);
  const logDays = new Set(counted.map((log) => log.form.date));
  const doubts = officeDoubts(punches, listed, now).filter(inside);
  const doubtDays = new Map(doubts.map(({ at, why }) => [`${dayKey(new Date(at))} ${why}`, { day: dayStart(new Date(at)), why }]));
  const wholePeriod = listed === null || (listedFrom !== null && listedFrom <= fromKey);

  let daysWorked = 0;
  let daysLogged = 0;
  for (let day = from; day < end; day = dayStart(day, 1)) {
    if (worked.between(day, dayStart(day, 1)) <= 0) continue;
    daysWorked += 1;
    if (logDays.has(dayKey(day))) daysLogged += 1;
  }

  return {
    from,
    weeks,
    daysWorked,
    hours: worked.between(from, end),
    officeDiffers: worked.differs(from, end),
    officeElsewhere: worked.elsewhere(from, end),
    doubts: [...doubtDays.values()],
    daysLogged,
    logs: counted.length,
    logsStored: counted.filter((log) => log.state === 'stored').length,
    looks: looksBetween(worked.own, from, end),
    unsure: late.filter(inside).length + notThere.filter(inside).length + officeChanges(punches, listed).filter(inside).length
      + doubts.length + onHold + leftOpen + Number(!asked || !wholePeriod),
    goals: goalCount(goals, fromKey, toKey),
    quiz: quizScore(answers, from),
  };
}

export type Good = 'everyDayLogged' | 'allStored' | 'goalsMet' | 'quizRight' | 'cleanClock' | 'showedUp';
export type Better = 'daysWithoutLog' | 'logsNotStored' | 'looks' | 'noGoals';

/**
 * What to say first and what to say after. Good news leads, and there is
 * always some: a worker who opened this screen on a hard week still showed up.
 * At most one thing to work on is named for every four good ones, and never
 * more than two.
 */
export function feedback(found: Progress): { good: Good[]; better: Better[] } {
  const good: Good[] = [];
  const better: Better[] = [];
  if (found.daysWorked > 0 && found.daysLogged === found.daysWorked) good.push('everyDayLogged');
  if (found.logs > 0 && found.logsStored === found.logs) good.push('allStored');
  if (found.goals.set > 0 && found.goals.met * 2 >= found.goals.set) good.push('goalsMet');
  if (found.quiz.answered > 0 && found.quiz.right * 2 >= found.quiz.answered) good.push('quizRight');
  if (found.daysWorked > 0 && found.looks === 0 && found.unsure === 0) good.push('cleanClock');
  if (good.length === 0) good.push('showedUp');

  if (found.daysWorked > found.daysLogged) better.push('daysWithoutLog');
  if (found.looks > 0) better.push('looks');
  if (found.logs > found.logsStored) better.push('logsNotStored');
  if (found.goals.set === 0) better.push('noGoals');
  return { good, better: better.slice(0, Math.min(2, Math.max(1, Math.floor(good.length / 4)))) };
}
