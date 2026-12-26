import { describe, expect, it } from 'vitest';
import { ageText, briefToSpeech, composeBrief } from '../../src/core/brief';
import { makeT } from '../../src/core/i18n';
import { applyLocalUpdates, sortInbox } from '../../src/core/items';
import type { BriefFacts, CrewFact, Item, OutboxEntry } from '../../src/core/types';

const now = new Date('2026-01-15T20:00:00.000Z');
const ago = (min: number) => new Date(now.getTime() - min * 60000).toISOString();
const en = makeT('en');
const es = makeT('es');

const crew = (name: string, o: Partial<CrewFact> = {}): CrewFact => ({ id: name.toLowerCase(), name, status: 'in', minutesToday: 300, logIn: false, ...o });
const item = (o: Partial<Item>): Item => ({
  id: 'i', type: 'material', category: 'wire', urgency: 'today', text: '', lang: 'en', attachmentIds: [], needsDecision: false,
  createdAt: ago(10), updatedAt: ago(10), by: { id: 'rosa', name: 'Rosa' }, status: 'sent', ...o,
});
const facts = (o: Partial<BriefFacts> = {}): BriefFacts => ({ asOf: now.toISOString(), crew: [], jobsToday: 0, photos: 0, voiceNotes: 0, finished: [], items: [], ...o });

describe("owner's brief", () => {
  it('says so plainly when nothing has happened', () => {
    const b = composeBrief(facts({ crew: [crew('Alex', { status: 'none', minutesToday: 0 })] }), en, now);
    expect(b.today).toEqual(['Nobody has clocked in yet today.', 'No daily logs are in yet.']);
    expect(b.stuck).toEqual([]);
    expect(b.decide).toEqual([]);
    expect(briefToSpeech(b, en)).toBe('Today. Nobody has clocked in yet today. No daily logs are in yet. Stuck. Nothing is stuck. Needs your decision. Nothing needs a decision.');
  });

  it('counts people, logs, finished work, photos and handled requests', () => {
    const b = composeBrief(
      facts({
        crew: [crew('Alex', { logIn: true, status: 'out' }), crew('Rosa'), crew('Sam', { logIn: true }), crew('Lee', { status: 'none', minutesToday: 0 })],
        photos: 3,
        voiceNotes: 1,
        finished: [{ task: 'Can lights', qty: 24 }, { task: 'Switch legs', qty: 12 }, { task: 'Panel labels', qty: 0 }],
        items: [item({ status: 'done' })],
      }),
      en,
      now,
    );
    expect(b.today).toEqual([
      '3 of 4 people clocked in today. 2 are still on the clock.',
      '2 daily logs are in.',
      'Finished work logged: 24 can lights, 12 switch legs and panel labels.',
      '3 photos and 1 voice note came in.',
      '1 request was handled.',
    ]);
  });

  it('says a task once when two people logged it, adding the quantities', () => {
    const b = composeBrief(facts({ finished: [{ task: 'Can lights', qty: 24 }, { task: 'can lights ', qty: 6 }, { task: 'Boxes', qty: 8 }] }), en, now);
    expect(b.today).toContain('Finished work logged: 30 can lights and 8 boxes.');
  });

  it('flags an urgent request nobody has seen after 30 minutes, but not before', () => {
    const fresh = composeBrief(facts({ items: [item({ urgency: 'now', createdAt: ago(20) })] }), en, now);
    expect(fresh.stuck).toEqual([]);
    const old = composeBrief(facts({ items: [item({ id: 'x', urgency: 'now', createdAt: ago(50), jobName: 'Sample job C' })] }), en, now);
    expect(old.stuck).toEqual([{ id: 'x', text: 'Rosa at Sample job C needs: Wire / cable. Waiting 50 minutes and nobody has seen it.' }]);
  });

  it('flags a request that was seen but is still open hours later', () => {
    const b = composeBrief(facts({ items: [item({ status: 'working', createdAt: ago(300) })] }), en, now);
    expect(b.stuck[0].text).toBe('Rosa needs: Wire / cable. Still open after 5 hours.');
  });

  it('flags people who clocked out without a log, and very long shifts', () => {
    const b = composeBrief(facts({ crew: [crew('Lee', { status: 'out' }), crew('Jo', { status: 'out' }), crew('Sam', { minutesToday: 13 * 60 })] }), en, now);
    expect(b.stuck.map((s) => s.text)).toEqual([
      'Lee and Jo clocked out without a daily log.',
      'Sam has been on the clock for 13 hours and may have forgotten to clock out.',
    ]);
  });

  it('lists what needs a decision until someone decides', () => {
    const ask = item({ id: 'd', type: 'handoff', category: 'extra', needsDecision: true, by: { id: 'sam', name: 'Sam' }, jobName: 'Sample job A', text: 'Two more outlets?', createdAt: ago(600) });
    const b = composeBrief(facts({ items: [ask] }), en, now);
    expect(b.decide.map((d) => d.text)).toEqual(['Sam at Sample job A: Customer wants extra work.']);
    expect(b.stuck).toEqual([]); // a decision item is listed once, not twice
    expect(briefToSpeech(b, en)).toContain('Sam at Sample job A: Customer wants extra work. Two more outlets?');
    const decided = composeBrief(facts({ items: [{ ...ask, decision: 'yes' }] }), en, now);
    expect(decided.decide).toEqual([]);
  });

  it('reads the same facts in Spanish, with category names translated', () => {
    const b = composeBrief(
      facts({ crew: [crew('Lee', { status: 'out' })], items: [item({ urgency: 'now', createdAt: ago(120), jobName: 'Sample job C' })] }),
      es,
      now,
    );
    expect(b.today[0]).toBe('1 de 1 personas registraron entrada hoy. Todos registraron salida.');
    expect(b.stuck.map((s) => s.text)).toEqual([
      'Rosa en Sample job C necesita: Cable. Lleva 2 horas esperando y nadie lo ha visto.',
      'Lee registró salida sin reporte diario.',
    ]);
  });

  it('age wording', () => {
    expect(ageText(0, en)).toBe('1 minute');
    expect(ageText(45, en)).toBe('45 minutes');
    expect(ageText(60, en)).toBe('1 hour');
    expect(ageText(150, es)).toBe('3 horas');
  });
});

describe('inbox helpers', () => {
  it('sorts: decisions first, then urgency, then oldest', () => {
    const list = sortInbox([
      item({ id: 'later', urgency: 'tomorrow', createdAt: ago(500) }),
      item({ id: 'now-new', urgency: 'now', createdAt: ago(5) }),
      item({ id: 'now-old', urgency: 'now', createdAt: ago(50) }),
      item({ id: 'decide', needsDecision: true, urgency: 'today' }),
      item({ id: 'decided', needsDecision: true, decision: 'no', urgency: 'today', createdAt: ago(1) }),
    ]);
    expect(list.map((i) => i.id)).toEqual(['decide', 'now-old', 'now-new', 'decided', 'later']);
  });

  it("shows the office person's unsent answers at once, and never moves a status backwards", () => {
    const upd = (payload: object, state: OutboxEntry['state'] = 'queued'): OutboxEntry =>
      ({ id: Math.random().toString(), seq: 1, ownerId: 'dana', kind: 'itemUpdate', createdAt: '', payload, state, attempts: 0 }) as OutboxEntry;
    const items = [item({ id: 'a', status: 'working' }), item({ id: 'b' })];
    const out = applyLocalUpdates(items, [upd({ itemId: 'a', status: 'seen' }), upd({ itemId: 'b', status: 'done', reply: 'On the truck', decision: 'yes' }), upd({ itemId: 'a', status: 'done' }, 'sent')], 'Dana');
    expect(out[0].status).toBe('working');
    expect(out[1]).toMatchObject({ status: 'done', reply: 'On the truck', replyBy: 'Dana', decision: 'yes', decidedBy: 'Dana' });
    expect(applyLocalUpdates(items, [], 'Dana')).toBe(items);
  });
});
