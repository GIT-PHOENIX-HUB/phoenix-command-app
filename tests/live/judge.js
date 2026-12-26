// Decides, for one made-up worker, whether the office's hours are the hours worked, and whether each difference is
// flagged where it is. A flag excuses only the hours it is about: those of the punch that carries it, from the punch
// before it or up to the next one. A flag on another day, or on another shift of the same day, excuses nothing. Hours
// on the wrong job are a difference like any other.
import { dayFromKey, dayKey } from '../../src/field/worktime.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The office's list shows times to the minute, and a press takes some seconds. */
const SMALL = 1.8 * MINUTE;
/** A flag this close to a difference is about it. */
const NEAR = 5 * MINUTE;
/** The longest a punch without its other half can have counted. */
const REACH = 14 * HOUR;

/** What the office says when hours are not counted, or may be wrong. "Sent late" alone does not say so. */
const ROW_SAYS = new Set([
  'still_in', 'no_out', 'no_in', 'left_open', 'long_stretch', 'unmatched', 'inside_shift', 'phone_clock', 'clock_behind',
  'refused', 'phone_missed', 'time_ahead', 'not_mine', 'not_asked',
]);
const PUNCH_SAYS = ['phone_clock', 'clock_behind', 'phone_missed', 'time_ahead', 'unmatched', 'inside_shift'];

/** Denver time as the office's list writes it, "2026-03-08 07:15 MDT". */
const wall = (text) => Date.parse(`${text.slice(0, 10)}T${text.slice(11, 16)}:00${text.endsWith('MDT') ? '-06:00' : '-07:00'}`);

/** The time worked, from what the worker did: [{ from, to, job }]. */
export function workedTime(steps) {
  const spans = [];
  let since = null;
  let job = null;
  const close = (at) => { if (since !== null && at > since) spans.push({ from: since, to: at, job }); since = null; };
  for (const step of steps) {
    if (step.want === 'break' || step.want === 'stop') close(step.at);
    else {
      if (step.want === 'switch') close(step.at);
      if (step.job) job = step.job.id;
      since ??= step.at;
    }
  }
  return spans;
}

/** Every stretch where what the office counts is not what was worked. */
function differences(worked, counted) {
  const edges = [...new Set([...worked, ...counted].flatMap(({ from, to }) => [from, to]))].sort((a, b) => a - b);
  const found = [];
  for (let index = 0; index + 1 < edges.length; index += 1) {
    const [from, to] = [edges[index], edges[index + 1]];
    const jobs = (spans) => spans.filter((span) => span.from <= from && span.to >= to).map((span) => span.job ?? '').join('+');
    const [did, has] = [jobs(worked), jobs(counted)];
    if (did === has) continue;
    const kind = !has ? 'not counted' : !did ? 'counted, not worked' : has.includes('+') ? 'counted twice' : 'on the wrong job';
    const last = found.at(-1);
    if (last && last.to === from && last.kind === kind) last.to = to;
    else found.push({ from, to, kind });
  }
  return found.filter(({ from, to }) => to - from > SMALL);
}

/**
 * What the office flags, each with the hours it is about. A punch from a wrong clock stands at a time it was not
 * pressed. It is about the time it gives and about the time it was truly pressed (`pressed`, by its id), which only
 * the made-up world knows, and about nothing in between.
 */
function officeSays(rows, punches, pressed) {
  const said = [];
  const parts = rows.flatMap((row) => row.clocked.map((part) => ({ row, part })));
  const times = [...new Set([
    ...parts.flatMap(({ part }) => [part.in, part.out].filter(Boolean).map(wall)), ...punches.map((punch) => Date.parse(punch.punched_at)),
  ])].sort((a, b) => a - b);
  const before = (at) => Math.max(times.filter((time) => time < at - MINUTE).at(-1) ?? 0, at - REACH);
  const after = (at) => Math.min(times.find((time) => time > at + MINUTE) ?? Infinity, at + REACH);
  const trulyAt = (at) => {
    const punch = punches.find((each) => Math.abs(Date.parse(each.punched_at) - at) < MINUTE && pressed.has(each.sent.client_id));
    return punch ? pressed.get(punch.sent.client_id) : at;
  };
  for (const { row, part } of parts) {
    const flags = row.flags.filter((flag) => ROW_SAYS.has(flag));
    if (part.counts || flags.length === 0) continue;
    const [start, end] = [part.in && wall(part.in), part.out && wall(part.out)];
    said.push({ from: Math.min(start || before(end), end || Infinity), to: Math.max(end || after(start), start || 0), flags });
    const truly = [start, end].filter(Boolean).map(trulyAt);
    if (truly.some((at, index) => Math.abs(at - [start, end].filter(Boolean)[index]) > NEAR)) said.push({ from: Math.min(...truly), to: Math.max(...truly), flags });
  }
  for (const punch of punches) {
    const at = Date.parse(punch.punched_at);
    const flags = punch.flags.filter((flag) => PUNCH_SAYS.includes(flag));
    // "A punch is missing around here" is about the time since the punch before it.
    if (flags.length > 0) {
      said.push({ from: flags.includes('phone_missed') ? before(at) : at, to: at, flags });
      said.push({ from: trulyAt(at), to: trulyAt(at), flags });
    }
    if (punch.reason === 'break_start' && rows.some((row) => row.flags.includes('ended_on_break') && row.day === dayKey(new Date(at)))) {
      said.push({ from: at, to: after(at), flags: ['ended_on_break'] });
    }
  }
  return said;
}

/**
 * `rows` are the export's for this worker, `punches` the office's own record of them, and `phoneDays` the days on
 * which one of the worker's phones shows that something is wrong. `pressed` has the true moment of each press.
 */
export function judge({ worked, rows, punches, pressed, phoneDays }) {
  const counted = rows.flatMap((row) => row.clocked.filter((part) => part.counts).map((part) => ({ from: wall(part.in), to: wall(part.out), job: row.job_id })));
  const said = officeSays(rows, punches, pressed);
  const wrong = differences(worked, counted).map((each) => {
    const flags = [...new Set(said.filter(({ from, to }) => from <= each.to + NEAR && to >= each.from - NEAR).flatMap((one) => one.flags))];
    const days = [...new Set([dayKey(new Date(each.from)), dayKey(new Date(each.to - 1))])];
    return { ...each, hours: Number(((each.to - each.from) / HOUR).toFixed(2)), flags, phone: days.some((day) => phoneDays.has(day)) };
  });
  // Every hour of the day, beside the office's own total for it: a difference too small to place still shows.
  const total = (spans) => spans.reduce((sum, { from, to }) => sum + (to - from) / HOUR, 0);
  const listed = rows.reduce((sum, row) => sum + row.clock_hours, 0);
  if (wrong.length === 0 && Math.abs(total(worked) - listed) > 0.03 * Math.max(1, worked.length)) {
    wrong.push({ from: worked[0]?.from ?? 0, to: worked[0]?.to ?? 0, kind: 'the total differs', hours: listed - total(worked), flags: [], phone: false });
  }
  return wrong;
}

/** The first moment of the day after `key` and the one before it, for asking the office about whole days. */
export const dayBeside = (key, days) => dayKey(new Date(dayFromKey(key).getTime() + (days * 24 + 12) * HOUR));
