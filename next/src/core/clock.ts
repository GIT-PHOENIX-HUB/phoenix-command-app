import type { Punch } from './types';

export interface ClockState {
  status: 'in' | 'out';
  since?: string; // start of the open shift
  jobId?: string;
  minutesToday: number;
  lastOut?: string;
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Merge punches from the phone and the server; one per id. */
export function mergePunches(...lists: Punch[][]): Punch[] {
  const byId = new Map<string, Punch>();
  for (const list of lists) for (const p of list) if (!byId.has(p.id)) byId.set(p.id, p);
  return [...byId.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

/**
 * Work out whether the person is on the clock and how long they have worked today.
 * Tolerates odd histories: a second clock-in while already in is ignored,
 * a clock-out while already out is ignored.
 */
export function deriveClock(punches: Punch[], now: Date): ClockState {
  const sorted = [...punches].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const dayStart = startOfDay(now);
  const nowMs = now.getTime();
  let openAt: number | null = null;
  let openIso: string | undefined;
  let jobId: string | undefined;
  let lastOut: string | undefined;
  let ms = 0;
  const addSpan = (from: number, to: number) => {
    const a = Math.max(from, dayStart);
    const b = Math.min(to, nowMs);
    if (b > a) ms += b - a;
  };
  for (const p of sorted) {
    const t = new Date(p.timestamp).getTime();
    if (Number.isNaN(t)) continue;
    if (p.action === 'clock_in') {
      if (openAt === null) {
        openAt = t;
        openIso = p.timestamp;
        jobId = p.jobId;
      }
    } else if (openAt !== null) {
      addSpan(openAt, t);
      openAt = null;
      lastOut = p.timestamp;
    }
  }
  if (openAt !== null) {
    addSpan(openAt, nowMs);
    return { status: 'in', since: openIso, jobId, minutesToday: Math.floor(ms / 60000) };
  }
  return { status: 'out', minutesToday: Math.floor(ms / 60000), lastOut };
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}:${String(m).padStart(2, '0')}`;
}
