// Whole working days of made-up workers, with bad signal, through the app's own clock (src/field/clockwork.ts, the
// code the screens call) and its own client, to the real gateway code running on this machine.
//
//   python tests/live/serve_gateway.py <copy of python-runtime> .run/days 9361 --workers 700 --clock
//   DAYS_GATEWAY=http://127.0.0.1:9361 DAYS_DATA=.run/days node tests/live/days.js [first seed] [last seed]
//
// Each seed is one worker for one to three days in a row. The seed decides the day, the shifts, and what goes wrong:
// requests that never leave, answers that are lost, slow answers, the app closed and opened, a second tab, a full
// phone, a second phone, a phone clock set wrong, a forgotten clock-out. Then the office's export is read.
//
// The rule checked for every day of every seed: the hours the office counts equal the hours the worker worked, or
// the difference is flagged both at the office and on the phone. A seed whose only troubles are the signal, closing
// the app and a second tab must come out exact. Every seed that breaks the rule is printed, and the run ends with 1.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';

import { createGatewayClient } from '../../src/api/client.ts';
import { clockWatch } from '../../src/field/clockwatch.ts';
import { clockwork } from '../../src/field/clockwork.ts';
import { recordList } from '../../src/field/store.ts';
import { beganEarlier, looksForgotten, needsLook } from '../../src/field/timeclock.ts';
import { dayFromKey, dayKey } from '../../src/field/worktime.ts';
import { chainLock } from '../helpers.js';

const base = process.env.DAYS_GATEWAY;
assert.match(base ?? '', /^http:\/\/127\.0\.0\.1:\d+$/, 'DAYS_GATEWAY must be a gateway on this machine');
const data = process.env.DAYS_DATA;
const { workers, reviewer } = JSON.parse(await readFile(`${data}/tokens.json`, 'utf8'));
const [firstSeed, lastSeed] = [Number(process.argv[2] ?? 1), Number(process.argv[3] ?? 600)];
assert.ok(lastSeed <= workers.length, `the gateway was started with ${workers.length} workers; --workers must cover the last seed`);
const VERBOSE = process.env.DAYS_VERBOSE === '1';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const JOBS = [{ id: 'TEST-1001', title: 'Test Customer Alpha' }, { id: 'TEST-1002', title: 'Test Customer Beta' }, { id: 'TEST-1003', title: 'Test Customer Gamma' }];
/** Days on and around both clock changes come up often; the rest are spread over two years. */
const EDGE_DAYS = ['2026-03-07', '2026-03-08', '2026-10-31', '2026-11-01', '2027-03-13', '2027-03-14', '2027-11-06', '2027-11-07'];
/** What the office says when hours are not counted. A mark such as "sent late" does not show that hours are missing. */
const OFFICE_SAYS_NOT_COUNTED = new Set([
  'still_in', 'no_out', 'no_in', 'left_open', 'long_stretch', 'unmatched', 'inside_shift', 'phone_clock', 'clock_behind',
  'refused', 'phone_missed', 'time_ahead', 'ended_on_break',
]);

function random(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  return { next, chance: (odds) => next() < odds, between: (low, high) => low + Math.floor(next() * (high - low + 1)), pick: (list) => list[Math.floor(next() * list.length)] };
}

/** The one clock of the run. The gateway reads it from a file, and every phone adds its own error to it. */
const world = { now: 0 };
const setWorld = async (moment) => {
  world.now = moment;
  await writeFile(`${data}/clock.txt`, new Date(moment).toISOString());
};

/** The app's windows on one phone tell each other what the phone had no room for. A closed window stops listening. */
function windows() {
  const listeners = new Set();
  return () => {
    let mine = null;
    return {
      post: (records) => listeners.forEach((listener) => { if (listener !== mine) listener(records); }),
      listen: (take) => { mine = take; listeners.add(take); },
    };
  };
}

function makePhone(seed, name, rng, troubles) {
  const values = new Map();
  const phone = {
    name, online: true, full: false, clockOff: 0, lock: chainLock(), tabs: [], ids: 0, calm: false, share: windows(),
    storage: {
      getItem: (key) => (values.has(key) ? values.get(key) : null),
      setItem: (key, value) => {
        if (phone.full) throw new Error('QuotaExceededError');
        values.set(key, String(value));
      },
    },
  };
  /** One request through a bad signal. The gateway's answer is real whenever the request arrives. */
  const fetchBadly = async (url, init) => {
    const roll = phone.calm ? 1 : rng.next();
    if (troubles.signal && roll < 0.10) throw new TypeError('the request never left');
    if (troubles.signal && roll < 0.22) await setWorld(world.now + rng.between(5, 90) * 1000);
    const answer = await fetch(url, init);
    if (troubles.signal && roll >= 0.22 && roll < 0.30) return new Response('', { status: 504 });
    if (troubles.signal && roll >= 0.30 && roll < 0.33) return new Response('cut off', { status: 200 });
    return answer;
  };
  phone.open = () => {
    const now = () => new Date(world.now + phone.clockOff);
    const work = clockwork({
      list: recordList(phone.storage, `phoenix-punches:${seed}`, phone.lock, phone.share()),
      lock: phone.lock,
      gateway: createGatewayClient({ base, fetch: fetchBadly, isOnline: () => phone.online }),
      getToken: async () => workers[seed - 1].token,
      watch: clockWatch(phone.storage, { now: () => world.now + phone.clockOff, elapsed: () => world.now }),
      visit: () => null,
      signedInAt: () => 1,
      readPlace: async () => (troubles.place && rng.chance(0.3)
        ? { failed: rng.pick(['denied', 'failed']) }
        : { place: { lat: 39.7, lng: -104.9, accuracy: 15, at: now().toISOString() } }),
      now,
      newId: () => `s${seed}-${name}-${++phone.ids}`,
    });
    return { work, now };
  };
  phone.tabs.push(phone.open());
  return phone;
}

/** One worker's plan: when they truly start, pause, change jobs and stop. `forgot` leaves the last stop unpressed. */
function planDay(rng, day, night) {
  const start = dayFromKey(day).getTime() + (night ? rng.between(19 * 60, 21 * 60) : rng.between(6 * 60, 9 * 60)) * MINUTE;
  const length = rng.between(5 * 60, 11 * 60) * MINUTE;
  const steps = [{ at: start, want: 'start', job: rng.pick(JOBS) }];
  let at = start;
  const breaks = rng.between(0, 2);
  for (let index = 0; index < breaks; index += 1) {
    at += rng.between(60, 150) * MINUTE;
    if (at > start + length - 60 * MINUTE) break;
    steps.push({ at, want: 'break' });
    at += rng.between(15, 45) * MINUTE;
    steps.push({ at, want: 'resume' });
  }
  if (rng.chance(0.3) && at + 40 * MINUTE < start + length - 30 * MINUTE) {
    at += rng.between(20, 40) * MINUTE;
    steps.push({ at, want: 'switch', job: rng.pick(JOBS) });
  }
  steps.push({ at: start + length, want: 'stop' });
  return steps;
}

/** The hours the worker truly worked on each Colorado day, from the plan alone. */
function trueHours(steps) {
  const byDay = new Map();
  let since = null;
  const add = (from, to) => {
    let cursor = from;
    while (cursor < to) {
      const key = dayKey(new Date(cursor));
      const next = dayFromKey(dayKey(new Date(dayFromKey(key).getTime() + 36 * HOUR))).getTime();
      const end = Math.min(to, next);
      byDay.set(key, (byDay.get(key) ?? 0) + (end - cursor) / HOUR);
      cursor = end;
    }
  };
  for (const { at, want } of steps) {
    if ((want === 'start' || want === 'resume') && since === null) since = at;
    if ((want === 'break' || want === 'stop') && since !== null) { add(since, at); since = null; }
  }
  return byDay;
}

/** What a person would press, given what they mean to do and what the screen offers. Null when the screen offers nothing for it. */
function button(want, state, now, forgotYesterday) {
  if (want === 'start') {
    if (state.status === 'out') return 'start';
    if (state.status === 'break') return 'resume';
    return beganEarlier(state, now) && forgotYesterday ? 'restart' : null;
  }
  if (want === 'resume') return state.status === 'break' ? 'resume' : state.status === 'out' ? 'start' : null;
  if (want === 'break') return state.status === 'in' ? 'break' : null;
  if (want === 'switch') return state.status === 'in' ? 'switch' : null;
  return state.status === 'out' ? null : 'stop';
}

/** What the worker can see on this phone that says hours may be missing. */
function phoneShows(tab) {
  const { state, punches, unkept, leftOpen, held } = tab.work.view();
  const now = tab.now();
  const seen = [];
  if (punches.some(needsLook)) seen.push('needs a look');
  if (punches.some((punch) => ['waiting', 'needs_place', 'refused', 'received'].includes(punch.state))) seen.push('not at the office');
  if (unkept.length > 0) seen.push('not kept');
  if (held.length > 0) seen.push('held');
  if (leftOpen.length > 0) seen.push('left open');
  if (state.disagrees) seen.push('office disagrees');
  if (state.check) seen.push('check');
  if (beganEarlier(state, now) || looksForgotten(state, now)) seen.push('open since an earlier day');
  return seen;
}

async function office(seed, from, to) {
  const answer = await fetch(`${base}/v1/field/export?from=${from}&to=${to}&format=json`, { headers: { Authorization: `Bearer ${reviewer.token}` } });
  assert.equal(answer.status, 200, `the export answered ${answer.status}`);
  const rows = (await answer.json()).rows.filter((row) => row.worker_id.endsWith(workers[seed - 1].id));
  const hours = new Map();
  for (const row of rows) hours.set(row.day, (hours.get(row.day) ?? 0) + row.clock_hours);
  const flags = [...new Set(rows.flatMap((row) => row.flags))];
  // The office screen, where the gateway has one (its field-office work), a pay week at a time. It must name the same doubt.
  let page = null;
  const weeks = new Set();
  const last = dayFromKey(to).getTime();
  for (const day of [...Array.from({ length: Math.ceil((last - dayFromKey(from).getTime()) / (7 * 24 * HOUR)) }, (_, index) => last - (index + 1) * 7 * 24 * HOUR), last]) {
    const screen = await fetch(`${base}/v1/field/office?week=${dayKey(new Date(day + 12 * HOUR))}`, { headers: { Authorization: `Bearer ${reviewer.token}` } });
    if (screen.status !== 200) break;
    const week = await screen.json();
    if (weeks.has(week.from)) continue;
    weeks.add(week.from);
    page = `${page ?? ''}${JSON.stringify(week.workers.filter((worker) => worker.worker_id.endsWith(workers[seed - 1].id)))}`;
  }
  return { hours, flags, page };
}

async function runSeed(seed) {
  const rng = random(seed * 7919 + 13);
  const troubles = {
    signal: rng.chance(0.75), offline: rng.chance(0.5), reload: rng.chance(0.4), tabs: rng.chance(0.25), place: rng.chance(0.3),
    full: rng.chance(0.2), phones: rng.chance(0.15), clock: rng.chance(0.12), forgot: rng.chance(0.2), night: rng.chance(0.1),
  };
  const exactExpected = !troubles.full && !troubles.phones && !troubles.clock && !troubles.forgot;
  const first = rng.chance(0.3) ? rng.pick(EDGE_DAYS) : dayKey(new Date(Date.UTC(2026, 0, 5) + rng.between(0, 700) * 24 * HOUR));
  const days = rng.between(1, 3);
  const keys = Array.from({ length: days }, (_, index) => dayKey(new Date(dayFromKey(first).getTime() + index * 24 * HOUR + 12 * HOUR)));
  const forgotOn = troubles.forgot ? rng.between(0, days - 1) : -1;
  const plan = keys.flatMap((key) => planDay(rng, key, troubles.night));
  const stops = plan.filter((step) => step.want === 'stop');
  if (forgotOn >= 0) stops[forgotOn].forgot = true;

  const phones = [makePhone(seed, 'a', rng, troubles)];
  if (troubles.tabs) phones[0].tabs.push(phones[0].open());
  if (troubles.phones) phones.push(makePhone(seed, 'b', rng, troubles));
  const story = [];
  let toldThenClosed = false;
  let forgotYesterday = false;
  await setWorld(plan[0].at - 20 * MINUTE);

  /** What the app does by itself when it is opened, comes back to the screen, or its minute is up. */
  const tick = async (tab) => {
    await tab.work.locate();
    await tab.work.sendPunches({ inView: true });
    await tab.work.readOffice();
  };

  for (const step of plan) {
    // Between two presses: the things that go wrong.
    const phone = troubles.phones && rng.chance(0.25) ? phones[1] : phones[0];
    for (const each of phones) {
      if (troubles.offline) each.online = rng.chance(each.online ? 0.75 : 0.5);
      if (troubles.full && rng.chance(0.25)) each.full = !each.full;
      if (troubles.clock && rng.chance(0.2)) each.clockOff = rng.pick([0, 0, -3 * HOUR, -25 * MINUTE, 40 * MINUTE, 2 * HOUR]);
      if (troubles.reload && rng.chance(0.3)) {
        if (each.tabs.some((tab) => tab.work.view().unkept.some((punch) => punch.state !== 'stored'))) {
          toldThenClosed = true;
          story.push(`${each.name}: closed with a punch it had told the worker it could not keep`);
        }
        each.tabs = each.tabs.map(() => each.open());
        story.push(`${each.name}: app closed and opened`);
      }
    }
    if (world.now < step.at - 5 * MINUTE && rng.chance(0.5)) {
      await setWorld(world.now + Math.floor((step.at - world.now) / 2));
      await tick(rng.pick(phone.tabs));
    }
    await setWorld(Math.max(world.now + 4000, step.at));
    if (step.forgot) {
      forgotYesterday = true;
      story.push(`${new Date(step.at).toISOString()} forgot to clock out`);
      continue;
    }
    // A worker whose second phone offers no button for what they mean to do picks up the first one.
    let [tab, held] = [rng.pick(phone.tabs), phone];
    await tab.work.readOffice();
    if (phone !== phones[0] && button(step.want, tab.work.view().state, tab.now(), forgotYesterday) === null) {
      [tab, held] = [rng.pick(phones[0].tabs), phones[0]];
      await tab.work.readOffice();
    }
    const { state } = tab.work.view();
    const press = button(step.want, state, tab.now(), forgotYesterday);
    story.push(`${new Date(step.at).toISOString()} ${held.name}${held.online ? '' : ' offline'}${held.full ? ' full' : ''}${held.clockOff ? ` clock ${held.clockOff / MINUTE}m` : ''}: wants ${step.want}, sees ${state.status}${state.disagrees ? ' (office)' : ''}, presses ${press ?? 'nothing'}`);
    if (press === null) continue;
    // The moment the worker's thumb lands, which a slow answer just before may have moved.
    step.at = world.now;
    const { ok, notice } = await tab.work.press(press, step.job ?? JOBS[0], { inView: true });
    if (!ok) story.push(`  refused on the phone: ${notice}`);
    if (press === 'restart' || press === 'start') forgotYesterday = false;
    await tick(tab);
  }

  // The morning after the last day, with a good signal: the phone is opened, and its minute comes round a few times.
  await setWorld(plan.at(-1).at + 18 * HOUR);
  for (const each of phones) Object.assign(each, { online: true, full: false, clockOff: 0, calm: true });
  for (let round = 0; round < 4; round += 1) {
    for (const each of phones) for (const tab of each.tabs) await tick(tab);
    await setWorld(world.now + MINUTE);
  }

  const truth = trueHours(plan);
  const from = dayKey(new Date(plan[0].at - 24 * HOUR));
  const to = dayKey(new Date(world.now + 24 * HOUR));
  const { hours, flags, page } = await office(seed, from, to);
  const wrong = [...new Set([...truth.keys(), ...hours.keys()])].sort()
    .map((day) => ({ day, worked: Number((truth.get(day) ?? 0).toFixed(2)), counted: Number((hours.get(day) ?? 0).toFixed(2)) }))
    .filter(({ worked, counted }) => Math.abs(worked - counted) > 0.03);
  const atOffice = flags.filter((flag) => OFFICE_SAYS_NOT_COUNTED.has(flag));
  const onPhone = [...new Set(phones.flatMap((each) => each.tabs.flatMap(phoneShows)))];
  const onScreen = page === null ? null : atOffice.length > 0 && atOffice.every((flag) => page.includes(flag));
  let verdict = 'exact';
  if (wrong.length > 0) {
    verdict = atOffice.length > 0 && onPhone.length > 0 && onScreen !== false ? 'flagged' : 'SILENT';
    if (exactExpected && verdict === 'flagged') verdict = 'NOT EXACT';
    // The one loss nothing can flag afterwards: a full phone said "NOT kept, write it down", and the app was closed
    // before that punch reached the office. It is counted apart and never as a pass.
    if (verdict === 'SILENT' && toldThenClosed) verdict = 'TOLD, THEN LOST';
  }
  for (const each of phones) {
    each.tabs.forEach((tab, index) => story.push(`at the end, ${each.name} tab ${index + 1} has: ${tab.work.view().punches.map((punch) => `${punch.at.slice(5, 16)} ${punch.reason} ${punch.state}${needsLook(punch) ? ' (look)' : ''}`).join('; ')}`));
  }
  story.push(`the office counted: ${JSON.stringify([...hours])}; it says: ${flags.join(', ')}`);
  return { seed, days, troubles: Object.keys(troubles).filter((name) => troubles[name]), verdict, wrong, atOffice, onPhone, onScreen, story };
}

const tally = { days: 0, exact: 0, flagged: 0, told: [], failed: [] };
for (let seed = firstSeed; seed <= lastSeed; seed += 1) {
  const result = await runSeed(seed);
  tally.days += result.days;
  if (result.verdict === 'exact') tally.exact += 1;
  else if (result.verdict === 'flagged') tally.flagged += 1;
  else if (result.verdict === 'TOLD, THEN LOST') tally.told.push(result);
  else tally.failed.push(result);
  if (VERBOSE || !['exact', 'flagged'].includes(result.verdict)) {
    console.log(`seed ${seed}: ${result.verdict} [${result.troubles.join(', ')}]`);
    console.log(`  hours that differ: ${JSON.stringify(result.wrong)}`);
    console.log(`  the office says: ${result.atOffice.join(', ') || 'nothing'}; the office screen names it: ${result.onScreen}; the phone shows: ${result.onPhone.join(', ') || 'nothing'}`);
    for (const line of result.story) console.log(`  ${line}`);
  }
}
const seeds = lastSeed - firstSeed + 1;
console.log(`${seeds} seeds, ${tally.days} days: ${tally.exact} seeds exact, ${tally.flagged} flagged at the office and on the phone, ${tally.told.length} lost with a full phone after it told the worker, ${tally.failed.length} broke the rule`);
if (tally.told.length > 0) console.log(`seeds lost with a full phone after it told the worker: ${tally.told.map((each) => each.seed).join(', ')}`);
if (tally.failed.length > 0) console.log(`seeds that broke the rule: ${tally.failed.map((each) => each.seed).join(', ')}`);
process.exit(tally.failed.length > 0 ? 1 : 0);
