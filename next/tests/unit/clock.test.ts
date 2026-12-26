import { describe, expect, it } from 'vitest';
import { deriveClock, formatDuration, mergePunches } from '../../src/core/clock';
import type { Punch } from '../../src/core/types';

const at = (h: number, m = 0, day = 15) => new Date(2026, 0, day, h, m).toISOString();
const p = (id: string, action: Punch['action'], h: number, m = 0, jobId?: string, day = 15): Punch => ({ id, action, timestamp: at(h, m, day), jobId });
const now = (h: number, m = 0) => new Date(2026, 0, 15, h, m);

describe('clock', () => {
  it('is off the clock with no punches', () => {
    expect(deriveClock([], now(9))).toEqual({ status: 'out', minutesToday: 0, lastOut: undefined });
  });

  it('counts an open shift up to now', () => {
    expect(deriveClock([p('a', 'clock_in', 7, 2, 'job-a')], now(10, 14))).toEqual({ status: 'in', since: at(7, 2), jobId: 'job-a', minutesToday: 192 });
  });

  it('adds up several shifts in a day', () => {
    const s = deriveClock([p('a', 'clock_in', 7), p('b', 'clock_out', 11, 30), p('c', 'clock_in', 12), p('d', 'clock_out', 15, 30)], now(16));
    expect(s).toMatchObject({ status: 'out', minutesToday: 480, lastOut: at(15, 30) });
  });

  it('survives punches arriving out of order', () => {
    const s = deriveClock([p('b', 'clock_out', 11), p('a', 'clock_in', 7)], now(12));
    expect(s).toMatchObject({ status: 'out', minutesToday: 240 });
  });

  it('ignores a second clock-in and a stray clock-out', () => {
    expect(deriveClock([p('a', 'clock_in', 7), p('b', 'clock_in', 8)], now(9))).toMatchObject({ status: 'in', since: at(7), minutesToday: 120 });
    expect(deriveClock([p('x', 'clock_out', 6), p('a', 'clock_in', 7)], now(8))).toMatchObject({ status: 'in', minutesToday: 60 });
  });

  it("counts only today's part of a shift that started yesterday", () => {
    const s = deriveClock([p('a', 'clock_in', 22, 0, undefined, 14)], now(1, 30));
    expect(s).toMatchObject({ status: 'in', minutesToday: 90 });
  });

  it('moving to another job keeps the clock running and changes the job', () => {
    const s = deriveClock([p('a', 'clock_in', 7, 0, 'job-a'), p('b', 'clock_out', 11, 0, 'job-a'), { ...p('c', 'clock_in', 11, 0, 'job-b'), timestamp: new Date(new Date(at(11)).getTime() + 1).toISOString() }], now(12));
    expect(s).toMatchObject({ status: 'in', jobId: 'job-b', minutesToday: 299 });
  });

  it('merges phone and server punches without counting one twice', () => {
    const phone = [p('a', 'clock_in', 7), p('b', 'clock_out', 11)];
    const server = [p('a', 'clock_in', 7)];
    expect(mergePunches(phone, server)).toHaveLength(2);
    expect(deriveClock(mergePunches(phone, server), now(12)).minutesToday).toBe(240);
  });

  it('skips a punch with an unreadable time', () => {
    expect(deriveClock([{ id: 'x', action: 'clock_in', timestamp: 'nonsense' }], now(9)).status).toBe('out');
  });

  it('formats hours and minutes', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(192)).toBe('3:12');
    expect(formatDuration(605)).toBe('10:05');
  });
});
