/**
 * Billing check: what was billed against what the crew logged. This is about
 * getting the number right, not about catching anybody.
 */
import type { BillingJob, BillingLine } from '../api/proposed.ts';

export type BillingFlag = 'match' | 'over' | 'under' | 'unknown';

export interface CheckedLine extends BillingLine {
  /** Logged minus billed. Null when one of them is not known. */
  difference: number | null;
  flag: BillingFlag;
}

export interface CheckedJob {
  id: string;
  title: string;
  lines: CheckedLine[];
  /** Lines where the two numbers differ. */
  flagged: number;
}

export function checkLine(line: BillingLine): CheckedLine {
  if (line.billed === null || line.logged === null) return { ...line, difference: null, flag: 'unknown' };
  const difference = line.logged - line.billed;
  return { ...line, difference, flag: difference === 0 ? 'match' : difference > 0 ? 'over' : 'under' };
}

/** Jobs with a difference come first, then by job number. */
export function checkJobs(jobs: BillingJob[]): CheckedJob[] {
  return jobs
    .map((job) => {
      const lines = job.lines.map(checkLine);
      return { id: job.id, title: job.title, lines, flagged: lines.filter((line) => line.flag === 'over' || line.flag === 'under').length };
    })
    .sort((a, b) => Number(b.flagged > 0) - Number(a.flagged > 0) || a.id.localeCompare(b.id));
}

export const flaggedTotal = (jobs: CheckedJob[]): number => jobs.reduce((sum, job) => sum + job.flagged, 0);
