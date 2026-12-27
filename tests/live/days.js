// Whole working days of made-up workers, with bad signal, through the app's own clock (src/field/clockwork.ts, the
// code the screens call) and its own client, to the real gateway code running on this machine.
//
//   python tests/live/serve_gateway.py <copy of python-runtime> .run/days 9361 --workers 1200 --clock
//   DAYS_GATEWAY=http://127.0.0.1:9361 DAYS_DATA=.run/days node tests/live/days.js [first seed] [last seed]
//
// Each seed is one worker for one to three days in a row. The seed decides the day, the shifts, and what goes wrong:
// requests that never leave, answers that are lost, slow answers, the app closed and opened, a second tab, a full
// phone, a second phone, a phone clock set wrong, a forgotten clock-out, punches without a sign-in, a stranger's
// punches on the phone, a second worker with an own sign-in on the same phone, a punch the office will not take as
// written, and a punch the office fails on every time. The second half of the made-up workers are those second workers.
//
// The rule, checked by judge.js for every stretch of every day: the office counts the hours the worker worked, on the
// job worked, or it flags that very stretch, and so does a phone. A seed whose only troubles are the signal, closing
// the app and a second tab must come out exact. Every seed that breaks the rule is printed, and the run ends with 1.
//
// The last lines count the punches the office says were sent late, and how many of those a phone shows as such. "On the
// screen" are the ones that were in the week the clock shows at some moment when the app had just asked the office, and "or last week" adds the ones that were in the week before it, which the worker can open.
//
// Then a person at the office corrects some of each worker's punches: sets one aside, moves it, adds one or says that
// the time is right. Before and after that, the hours a phone shows for each day must be the hours the office counts.
//
// Several runs with their own gateways, data folders and seeds can go at the same time.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';

import { createGatewayClient } from '../../src/api/client.ts';
import { readPunchesAtOffice } from '../../src/api/contracts.ts';
import { GatewayProblem } from '../../src/api/errors.ts';
import { clockWatch } from '../../src/field/clockwatch.ts';
import { clockwork } from '../../src/field/clockwork.ts';
import { officeStretches, shownHours } from '../../src/field/officehours.ts';
import { PUNCH_RESERVE, recordList } from '../../src/field/store.ts';
import { beganEarlier, hoursBetween, looksForgotten, mondayOf, needsLook, stretches } from '../../src/field/timeclock.ts';
import { dayFromKey, dayKey, dayStart } from '../../src/field/worktime.ts';
import { chainLock } from '../helpers.js';
import { dayBeside, judge, workedTime } from './judge.js';

const base = process.env.DAYS_GATEWAY;
assert.match(base ?? '', /^http:\/\/127\.0\.0\.1:\d+$/, 'DAYS_GATEWAY must be a gateway on this machine');
const data = process.env.DAYS_DATA;
const { workers, reviewer } = JSON.parse(await readFile(`${data}/tokens.json`, 'utf8'));
const [firstSeed, lastSeed] = [Number(process.argv[2] ?? 1), Number(process.argv[3] ?? 600)];
/** The first half of the made-up workers are the seeds of this run, the second half share a phone with them. */
const MATES = Math.floor(workers.length / 2);
assert.ok(lastSeed - firstSeed < MATES, `the gateway was started with ${workers.length} workers; --workers must be twice the number of seeds`);
const workerOf = (seed, who) => workers[seed - firstSeed + who * MATES];
const VERBOSE = process.env.DAYS_VERBOSE === '1';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const JOBS = [{ id: 'TEST-1001', title: 'Test Customer Alpha' }, { id: 'TEST-1002', title: 'Test Customer Beta' }, { id: 'TEST-1003', title: 'Test Customer Gamma' }];
/** Days on and around both clock changes come up often; the rest are spread over two years. */
const EDGE_DAYS = ['2026-03-07', '2026-03-08', '2026-10-31', '2026-11-01', '2027-03-13', '2027-03-14', '2027-11-06', '2027-11-07'];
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

/** Storage as a browser counts it: a full one still lets a value get shorter. A dead one takes nothing. */
function phoneStorage() {
  const values = new Map();
  let room = Infinity;
  const used = () => [...values].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => {
      const before = values.has(key) ? key.length + values.get(key).length : 0;
      const after = key.length + String(value).length;
      if (room === 0 || (after > before && used() - before + after > room)) throw new Error('QuotaExceededError');
      values.set(key, String(value));
    },
    full: (is, dead) => { room = !is ? Infinity : dead ? 0 : used(); },
  };
}

function makePhone(seed, name, rng, troubles, office, pressed) {
  const phone = { name, online: true, full: false, clockOff: 0, lock: chainLock(), tabs: [], ids: 0, calm: false, shares: {}, storage: phoneStorage(), visit: null, signedInAt: 1, who: 0 };
  /** One request through a bad signal. The gateway's answer is real whenever the request arrives. */
  const fetchBadly = async (url, init) => {
    const roll = phone.calm ? 1 : rng.next();
    if (troubles.signal && roll < 0.10) throw new TypeError('the request never left');
    if (troubles.signal && roll < 0.22) await setWorld(world.now + rng.between(5, 90) * 1000);
    const turnedAway = init.method === 'POST' ? office.turnsAway(JSON.parse(init.body).client_id) : 0;
    if (turnedAway) return new Response(JSON.stringify({ error: { code: 'MADE_UP', message: 'made up' } }), { status: turnedAway });
    const answer = await fetch(url, init);
    if (troubles.signal && roll >= 0.22 && roll < 0.30) return new Response('', { status: 504 });
    if (troubles.signal && roll >= 0.30 && roll < 0.33) return new Response('cut off', { status: 200 });
    return answer;
  };
  /**
   * Reading the office's list draws from its own row of numbers and takes no time, so the seeds keep their days.
   */
  const reads = random(seed * 15_485_863 + name.charCodeAt(0));
  const readList = createGatewayClient({
    base,
    isOnline: () => phone.online,
    fetch: (url, init) => {
      if (!phone.calm && troubles.signal && reads.chance(0.25)) throw new TypeError('no answer');
      return fetch(url, init);
    },
  }).punchesAtOffice;
  /** The app opened by worker 0, whose phone it is, or by worker 1, who shares it. */
  phone.open = () => {
    const { who } = phone;
    const now = () => new Date(world.now + phone.clockOff);
    phone.shares[who] ??= windows();
    const work = clockwork({
      list: recordList(phone.storage, `phoenix-punches:${who}`, phone.lock, phone.shares[who](), PUNCH_RESERVE),
      lock: phone.lock,
      gateway: { ...createGatewayClient({ base, fetch: fetchBadly, isOnline: () => phone.online }), punchesAtOffice: readList },
      getToken: async () => {
        if (phone.visit !== null) throw new GatewayProblem({ kind: 'signin' });
        return workerOf(seed, who).token;
      },
      watch: clockWatch(phone.storage, { now: () => world.now + phone.clockOff, elapsed: () => world.now }),
      visit: () => phone.visit,
      signedInAt: () => phone.signedInAt,
      readPlace: async () => (troubles.place && rng.chance(0.3)
        ? { failed: rng.pick(['denied', 'failed']) }
        : { place: { lat: 39.7, lng: -104.9, accuracy: 15, at: now().toISOString() } }),
      now,
      newId: () => {
        const id = `s${seed}-${name}${who || ''}-${++phone.ids}`;
        pressed.set(id, world.now);
        return id;
      },
    });
    return { work, now };
  };
  phone.tabs.push(phone.open());
  return phone;
}

/** The office as this worker meets it: one of the first punches may be turned away every time it comes. */
function officeFor(troubles, own) {
  const ids = [];
  const [which, status] = [own.between(0, 5), troubles.broken ? 500 : troubles.refused ? 422 : 0];
  return {
    turnsAway(id) {
      if (!ids.includes(id)) ids.push(id);
      return ids[which] === id ? status : 0;
    },
  };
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

/**
 * What a person presses, given what they mean to do and what the screen offers, in order. Where the screen has no
 * button for it, they say that a break or a punch is missing.
 */
function buttons(want, state, now, forgotYesterday) {
  const { status } = state;
  if (want === 'start') {
    if (status === 'out') return ['start'];
    if (status === 'break') return ['resume'];
    return [beganEarlier(state, now) && forgotYesterday ? 'restart' : 'note_missed'];
  }
  if (want === 'resume') return [status === 'break' ? 'resume' : status === 'out' ? 'start' : 'note_break'];
  if (want === 'break') return [status === 'in' ? 'break' : 'note_break'];
  if (want === 'switch') return [status === 'in' ? 'switch' : status === 'out' ? 'start' : 'resume'];
  return status === 'in' ? ['stop'] : status === 'break' ? ['note_missed', 'stop'] : ['note_missed'];
}

/** The days on which the worker can see on this phone that something is wrong. */
function phoneSays(tab) {
  const { state, punches, unkept, leftOpen, held } = tab.work.view();
  const now = tab.now();
  const times = [
    ...punches.filter((punch) => needsLook(punch) || ['waiting', 'needs_place', 'refused', 'received'].includes(punch.state)).map((punch) => punch.at),
    ...unkept.map((punch) => punch.at), ...held.map((punch) => punch.at), ...leftOpen.map((shift) => shift.at),
    // The days the week's list marks "Needs a look".
    ...stretches(punches, now).filter((stretch) => stretch.look).flatMap((stretch) => [stretch.from, stretch.punchedTo]),
  ];
  if ((state.disagrees || state.check || beganEarlier(state, now) || looksForgotten(state, now)) && state.since) times.push(state.since);
  return times.map((at) => dayKey(new Date(at)));
}

async function askOffice(path) {
  const answer = await fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${reviewer.token}` } });
  assert.equal(answer.status, 200, `${path} answered ${answer.status}`);
  return answer.json();
}

/** The office's list for one worker, and its own record of the punches. */
async function office(worker, from, to) {
  const rows = (await askOffice(`/v1/field/export?from=${from}&to=${to}&format=json`)).rows.filter((row) => row.worker_id.endsWith(worker.id));
  if (rows.length === 0) return { rows, punches: [] };
  const { punches } = await askOffice(`/v1/timeclock/punches?from=${from}&to=${to}&worker_id=${rows[0].worker_id}`);
  return { rows, punches };
}

/** What the office answers to a correction. One that does not fit the worker's clock is refused, and then nothing changed. */
async function correct(body) {
  const answer = await fetch(`${base}/v1/timeclock/corrections`, {
    method: 'POST', headers: { Authorization: `Bearer ${reviewer.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.ok(answer.ok || answer.status === 409 || answer.status === 422, `a correction was answered ${answer.status}`);
  return answer.ok;
}

/**
 * The days on which the hours shown are not the ones the office counts, two hundredths of an hour or more apart. The
 * office's list counts a shift that is still open only when it ends, so such a day is left out.
 */
function hoursApart(rows, stretchesShown, from, to, name) {
  const apart = [];
  for (let day = dayFromKey(from); day <= dayFromKey(to); day = dayStart(day, 1)) {
    const next = dayStart(day, 1);
    if (stretchesShown.some((stretch) => stretch.open && stretch.from < next && stretch.to > day)) continue;
    const office = rows.filter((row) => row.day === dayKey(day)).reduce((sum, row) => sum + row.clock_hours, 0);
    const shown = hoursBetween(stretchesShown, day, next);
    if (Math.abs(office - shown) >= 0.02) apart.push(`${name} ${dayKey(day)}: ${shown.toFixed(2)} shown, ${office.toFixed(2)} at the office`);
  }
  return apart;
}

async function runSeed(seed) {
  const rng = random(seed * 7919 + 13);
  /** Choices added later draw from their own row of numbers, so an older seed keeps its days. */
  const own = random(seed * 104_729 + 71);
  const troubles = {
    signal: rng.chance(0.75), offline: rng.chance(0.5), reload: rng.chance(0.4), tabs: rng.chance(0.25), place: rng.chance(0.3),
    full: rng.chance(0.2), phones: rng.chance(0.15), clock: rng.chance(0.12), forgot: rng.chance(0.2), night: rng.chance(0.1),
    unsigned: own.chance(0.12), stranger: own.chance(0.1), shared: own.chance(0.1), refused: own.chance(0.08), broken: own.chance(0.08),
  };
  troubles.dead = troubles.full && own.chance(0.25);
  const exactExpected = Object.entries(troubles).every(([name, is]) => !is || ['signal', 'offline', 'reload', 'tabs', 'place', 'night', 'shared'].includes(name));
  const first = rng.chance(0.3) ? rng.pick(EDGE_DAYS) : dayKey(new Date(Date.UTC(2026, 0, 5) + rng.between(0, 700) * 24 * HOUR));
  const days = rng.between(1, 3);
  const keys = Array.from({ length: days }, (_, index) => dayKey(new Date(dayFromKey(first).getTime() + index * 24 * HOUR + 12 * HOUR)));
  const forgotOn = troubles.forgot ? rng.between(0, days - 1) : -1;
  const plan = keys.flatMap((key) => planDay(rng, key, troubles.night)).map((step) => ({ ...step, who: 0 }));
  const stops = plan.filter((step) => step.want === 'stop');
  if (forgotOn >= 0) stops[forgotOn].forgot = true;
  if (troubles.shared) {
    plan.push(
      { who: 1, want: 'start', at: plan[0].at + 7 * MINUTE, job: own.pick(JOBS) }, { who: 1, want: 'stop', at: stops[0].at - 11 * MINUTE },
    );
    plan.sort((one, other) => one.at - other.at);
  }

  const met = officeFor(troubles, own);
  /** The true moment of every press, by the id of its punch. */
  const pressed = new Map();
  const phones = [makePhone(seed, 'a', rng, troubles, met, pressed)];
  if (troubles.tabs) phones[0].tabs.push(phones[0].open());
  if (troubles.phones) phones.push(makePhone(seed, 'b', rng, troubles, met, pressed));
  const story = [];
  /** When the punches were pressed that a phone said it did not keep, and that were gone with the closed app. */
  const toldThenLost = [];
  let forgotYesterday = false;
  let visits = 0;
  /** The job each worker is truly on. */
  const onJob = [null, null];
  /** Punches the stranger made: the worker says "No, not me" to these and "Yes" to the rest. */
  const strangers = new Set();
  /** By worker: the ids that were in the week on the clock's screen, marked as sent late. */
  const onScreen = [new Set(), new Set()];
  /** The same, with last week, which the worker can open on that screen. */
  const onEitherWeek = [new Set(), new Set()];
  await setWorld(plan[0].at - 20 * MINUTE);

  /** What the app does by itself when it is opened, comes back to the screen, or its minute is up. */
  const tick = async (tab) => {
    await tab.work.locate();
    await tab.work.sendPunches({ inView: true });
    await tab.work.readOffice();
    const { who } = phones.find((each) => each.tabs.includes(tab));
    for (const punch of tab.work.view().late) {
      if (new Date(punch.at) >= mondayOf(tab.now())) onScreen[who].add(punch.id);
      if (new Date(punch.at) >= mondayOf(tab.now(), 1)) onEitherWeek[who].add(punch.id);
    }
  };
  /** Closes and opens the app. `then` is who it is opened by, and what a closed app loses is what was in it before that. */
  const reopen = (phone, then = {}) => {
    const lost = phone.tabs.flatMap((tab) => tab.work.view().unkept.filter((punch) => punch.state !== 'stored'));
    if (lost.length > 0) {
      toldThenLost.push(...lost.map((punch) => pressed.get(punch.id) ?? Date.parse(punch.at)));
      story.push(`${phone.name}: closed with a punch it had told the worker it could not keep`);
    }
    Object.assign(phone, then);
    phone.tabs = phone.tabs.map(() => phone.open());
  };
  /** The app is closed and somebody goes on without signing in. */
  const withoutSignIn = (phone) => { visits += 1; reopen(phone, { visit: `visit-${visits}` }); };
  const signIn = async (phone, who, answers = true) => {
    if (phone.visit === null && phone.who === who) return;
    reopen(phone, { visit: null, who, signedInAt: world.now });
    story.push(`${phone.name}: worker ${who} signs in${answers ? '' : ' and does not answer "Was this you?"'}`);
    if (!answers) return;
    for (const punch of phone.tabs[0].work.view().toConfirm) await phone.tabs[0].work.answer(punch.id, strangers.has(punch.id) ? 'not_mine' : 'mine');
  };

  for (const step of plan) {
    // Between two presses: the things that go wrong.
    const phone = troubles.phones && rng.chance(0.25) ? phones[1] : phones[0];
    for (const each of phones) {
      if (troubles.offline) each.online = rng.chance(each.online ? 0.75 : 0.5);
      if (troubles.full && rng.chance(0.25)) { each.full = !each.full; each.storage.full(each.full, troubles.dead); }
      if (troubles.clock && rng.chance(0.2)) each.clockOff = rng.pick([0, 0, -3 * HOUR, -25 * MINUTE, 40 * MINUTE, 2 * HOUR]);
      if (troubles.reload && rng.chance(0.3)) { reopen(each); story.push(`${each.name}: app closed and opened`); }
    }
    if (world.now < step.at - 5 * MINUTE && rng.chance(0.5)) {
      await setWorld(world.now + Math.floor((step.at - world.now) / 2));
      if (troubles.stranger && own.chance(0.3)) {
        withoutSignIn(phones[0]);
        const [tab] = phones[0].tabs;
        const { status } = tab.work.view().state;
        const press = status === 'in' ? own.pick(['break', 'stop']) : status === 'break' ? own.pick(['resume', 'stop']) : 'start';
        const known = new Set(tab.work.view().punches.map((punch) => punch.id));
        await tab.work.press(press, own.pick(JOBS), { inView: true });
        await tick(tab);
        for (const punch of tab.work.view().punches) if (!known.has(punch.id)) strangers.add(punch.id);
        story.push(`${new Date(world.now).toISOString()} a stranger presses ${press} without a sign-in`);
      } else await tick(rng.pick(phone.tabs));
    }
    await setWorld(Math.max(world.now + 4000, step.at));
    if (step.forgot) {
      forgotYesterday = true;
      story.push(`${new Date(step.at).toISOString()} forgot to clock out`);
      continue;
    }
    const held = step.who === 1 ? phones[0] : phone;
    if (troubles.unsigned && step.who === 0 && own.chance(0.4)) { await signIn(held, 0); withoutSignIn(held); } else await signIn(held, step.who, !own.chance(0.1));
    let tab = rng.pick(held.tabs);
    let using = held;
    await tab.work.readOffice();
    const offers = () => buttons(step.want, tab.work.view().state, tab.now(), step.who === 0 && forgotYesterday);
    // A worker whose second phone offers no button for what they mean to do picks up the first one.
    if (held !== phones[0] && offers()[0].startsWith('note_')) {
      using = phones[0];
      await signIn(using, step.who);
      tab = rng.pick(using.tabs);
      await tab.work.readOffice();
    }
    // The moment the worker's thumb lands, which a slow answer just before may have moved.
    step.at = world.now;
    const jobBefore = onJob[step.who];
    if (step.job) onJob[step.who] = step.job;
    const { state } = tab.work.view();
    const presses = offers();
    story.push(`${new Date(step.at).toISOString()} worker ${step.who} on ${using.name}${using.online ? '' : ' offline'}${using.full ? ' full' : ''}${using.clockOff ? ` clock ${using.clockOff / MINUTE}m` : ''}${using.visit ? ' without a sign-in' : ''}: wants ${step.want}, sees ${state.status}${state.disagrees ? ' (office)' : ''}, presses ${presses.join(', then ')}`);
    for (const press of presses) {
      const { ok, notice } = await tab.work.press(press, onJob[step.who], { inView: true });
      if (!ok) story.push(`  refused on the phone: ${notice}`);
      // The phone says "already on that job", but the worker was on another one: the phone's information is old.
      if (notice === 'same_job' && jobBefore.id !== step.job.id) {
        await tab.work.press('note_missed', null, { inView: true });
        story.push('  presses note_missed');
      }
      if ((press === 'restart' || press === 'start') && step.who === 0) forgotYesterday = false;
    }
    await tick(tab);
  }

  // The morning after the last day, with a good signal: the phone is opened, and its minute comes round a few times.
  await setWorld(plan.at(-1).at + 18 * HOUR);
  const lastDay = [];
  for (const each of phones) {
    each.storage.full(false);
    Object.assign(each, { online: true, full: false, clockOff: 0, calm: true });
  }
  const people = troubles.shared ? [1, 0] : [0];
  const says = [new Set(), new Set()];
  /** By worker: the ids a phone shows as sent late at the end. */
  const showsLate = [new Set(), new Set()];
  /** By worker: the ids shown by a phone that does not have the punch itself. */
  const fromElsewhere = [new Set(), new Set()];
  for (const who of people) {
    for (const each of phones) if (who === 0 || each === phones[0]) await signIn(each, who);
    // Half an hour is what the app gives the office before it goes on without a punch it fails on.
    for (let round = 0; round < (troubles.broken ? 8 : 4); round += 1) {
      for (const each of phones) if (each.who === who) for (const tab of each.tabs) await tick(tab);
      await setWorld(world.now + (round > 3 ? 12 : 1) * MINUTE);
    }
    for (const each of phones) if (each.who === who) each.tabs.forEach((tab) => phoneSays(tab).forEach((day) => says[who].add(day)));
    for (const each of phones) {
      if (each.who !== who) continue;
      for (const tab of each.tabs) {
        for (const punch of tab.work.view().late) {
          showsLate[who].add(punch.id);
          if (!punch.here) fromElsewhere[who].add(punch.id);
        }
      }
    }
    for (const each of phones) {
      if (each.who === who) each.tabs.forEach((tab, index) => lastDay.push(`at the end, worker ${who} on ${each.name} tab ${index + 1} has: ${tab.work.view().punches.map((punch) => `${punch.at.slice(5, 16)} ${punch.reason} ${punch.state}${needsLook(punch) ? ' (look)' : ''}`).join('; ')}`));
    }
  }
  story.push(...lastDay);

  const [from, to] = [dayBeside(dayKey(new Date(plan[0].at)), -1), dayBeside(dayKey(new Date(world.now)), 1)];
  const wrong = [];
  const late = { office: 0, shown: 0, screen: 0, either: 0, elsewhere: 0, missing: [] };
  for (const who of people) {
    const { rows, punches } = await office(workerOf(seed, who), from, to);
    const ids = new Set(punches.filter((punch) => (
      punch.flags.includes('sent_late') && punch.sent.without_sign_in !== 'not_mine'
      && !(punch.action === 'out' && !punch.sent.in_client_id && punch.sent.needs_look && (!punch.reason || punch.reason === 'break_start'))
    )).map((punch) => punch.sent.client_id));
    late.office += ids.size;
    for (const id of ids) {
      if (showsLate[who].has(id)) late.shown += 1; else late.missing.push(id);
      if (onScreen[who].has(id)) late.screen += 1;
      if (onEitherWeek[who].has(id)) late.either += 1;
      if (fromElsewhere[who].has(id)) late.elsewhere += 1;
    }
    wrong.push(...judge({ worked: workedTime(plan.filter((step) => step.who === who)), rows, punches, pressed, phoneDays: says[who] }).map((each) => ({ who, ...each })));
    story.push(`the office counted for worker ${who}: ${JSON.stringify(rows.map((row) => [row.day, row.job, row.clock_hours, row.flags.join(' ')]))}`);
  }
  // The office's corrections, after everything above was judged. Their choices have their own row of numbers.
  const fix = random(seed * 32_452_843 + 5);
  const worker = workerOf(seed, 0);
  const shown = { days: 0, corrections: 0, apart: [], unsaid: 0 };
  const compare = async (when) => {
    const { rows, punches } = await office(worker, from, to);
    const read = readPunchesAtOffice({ _readiness: 'live', punches });
    shown.apart.push(...hoursApart(rows, officeStretches([], read, new Date(world.now)), from, to, `${when}, the list`));
    for (const each of phones) {
      if (each.who !== 0) continue;
      const { punches: own, listed } = each.tabs[0].work.view();
      // What the office has not taken is still shown as it was pressed.
      if (own.some((punch) => ['waiting', 'needs_place', 'received'].includes(punch.state))) continue;
      const hours = shownHours(own, listed, new Date(world.now));
      shown.apart.push(...hoursApart(rows, officeStretches(own, listed, new Date(world.now)), from, to, `${when}, phone ${each.name}`));
      for (let day = dayFromKey(from); day <= dayFromKey(to); day = dayStart(day, 1)) {
        const next = dayStart(day, 1);
        shown.days += 1;
        if (Math.abs(hours.between(day, next) - hours.here(day, next)) >= 0.02 && !hours.differs(day, next) && !hours.elsewhere(day, next)) shown.unsaid += 1;
      }
    }
    return { rows, punches };
  };
  /** After the ten minutes for which a phone goes by the list it has. */
  const readAgain = async () => {
    await setWorld(world.now + 11 * MINUTE);
    for (const each of phones) if (each.who === 0) await tick(each.tabs[0]);
  };
  await readAgain();
  let { rows: known, punches: held } = await compare('before');
  for (let round = 0; round < 3 && held.length > 0; round += 1) {
    const target = fix.pick(held);
    const seen = target.corrections.at(-1)?.correction_id;
    const moved = new Date(Date.parse(target.punched_at) + fix.between(-90, 90) * MINUTE).toISOString();
    const kind = fix.pick(['void', 'change', 'change', 'add', 'confirm']);
    const about = kind === 'add'
      ? { worker_id: known[0].worker_id, action: fix.pick(['in', 'out']), punched_at: moved, job_id: JOBS[0].id }
      : { punch_id: target.punch_id, ...(kind === 'change' ? { punched_at: moved } : {}), ...(seen ? { seen } : {}) };
    if (!await correct({ client_id: `fix-${seed}-${round}`, kind, why: 'made up for the test', ...about })) continue;
    shown.corrections += 1;
    await readAgain();
    ({ rows: known, punches: held } = await compare(`after ${kind}`));
  }
  let verdict = 'exact';
  if (wrong.length > 0) {
    verdict = wrong.some((each) => each.flags.length === 0) ? 'SILENT' : wrong.some((each) => !each.phone) ? 'NOT ON THE PHONE' : exactExpected ? 'NOT EXACT' : 'flagged';
    // A phone that took no write at all said "NOT saved, write it down", and the app was closed before that punch
    // reached the office. Nothing can flag it afterwards. Hours that begin or end with such a punch are counted apart,
    // and never as a pass.
    const beside = (each) => toldThenLost.some((at) => at >= each.from - 5 * MINUTE && at <= each.to + 5 * MINUTE);
    if (verdict !== 'flagged' && wrong.every((each) => (each.flags.length > 0 && each.phone) || beside(each))) verdict = 'TOLD, THEN LOST';
  }
  return { seed, days, troubles: Object.keys(troubles).filter((name) => troubles[name]), verdict, wrong, story, late, shown };
}

const tally = { days: 0, exact: 0, flagged: 0, told: [], failed: [], late: { office: 0, shown: 0, screen: 0, either: 0, elsewhere: 0, missing: [] }, shown: { days: 0, corrections: 0, unsaid: 0, apart: [] } };
for (let seed = firstSeed; seed <= lastSeed; seed += 1) {
  const result = await runSeed(seed);
  tally.days += result.days;
  for (const name of ['office', 'shown', 'screen', 'either', 'elsewhere']) tally.late[name] += result.late[name];
  tally.late.missing.push(...result.late.missing);
  for (const name of ['days', 'corrections', 'unsaid']) tally.shown[name] += result.shown[name];
  tally.shown.apart.push(...result.shown.apart.map((line) => `seed ${seed}, ${line}`));
  if (result.verdict === 'exact') tally.exact += 1;
  else if (result.verdict === 'flagged') tally.flagged += 1;
  else if (result.verdict === 'TOLD, THEN LOST') tally.told.push(result);
  else tally.failed.push(result);
  if (VERBOSE || !['exact', 'flagged'].includes(result.verdict)) {
    console.log(`seed ${seed}: ${result.verdict} [${result.troubles.join(', ')}]`);
    for (const { who, from, to, kind, hours, flags, phone } of result.wrong) {
      console.log(`  worker ${who}, ${new Date(from).toISOString()} to ${new Date(to).toISOString()}, ${hours.toFixed(2)} h ${kind}; the office says: ${flags.join(', ') || 'NOTHING'}; a phone shows it: ${phone}`);
    }
    for (const line of result.story) console.log(`  ${line}`);
  }
}
const seeds = lastSeed - firstSeed + 1;
console.log(`${seeds} seeds, ${tally.days} days: ${tally.exact} seeds exact, ${tally.flagged} flagged at the office and on the phone, ${tally.told.length} lost with a full phone after it told the worker, ${tally.failed.length} broke the rule`);
if (tally.told.length > 0) console.log(`seeds lost with a full phone after it told the worker: ${tally.told.map((each) => each.seed).join(', ')}`);
if (tally.failed.length > 0) console.log(`seeds that broke the rule: ${tally.failed.map((each) => each.seed).join(', ')}`);
console.log(`${tally.late.office} punches sent late: ${tally.late.shown} shown as such by a phone, ${tally.late.screen} on the screen in this week, ${tally.late.either} in this week or last week, ${tally.late.elsewhere} also by a phone that does not have the punch`);
if (tally.late.missing.length > 0) console.log(`sent late and shown by no phone: ${tally.late.missing.join(', ')}`);
console.log(`${tally.shown.corrections} corrections by the office; ${tally.shown.days} days on a phone: ${tally.shown.apart.length} with other hours than the office counts, ${tally.shown.unsaid} without the words for it`);
for (const line of tally.shown.apart) console.log(`  ${line}`);
process.exit(tally.shown.apart.length + tally.shown.unsaid > 0 || tally.failed.length > 0 || tally.late.missing.length > 0 ? 1 : 0);
