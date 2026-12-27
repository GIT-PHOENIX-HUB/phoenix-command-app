import assert from 'node:assert/strict';
import test from 'node:test';

import { punchFor } from '../src/field/timeclock.ts';
import { GOALS_KEY, MAX_GOALS_A_DAY, MAX_GOAL_LENGTH, addGoal, dropGoal, goalCount, goalsFor, readGoals, saveGoals, setGoalDone } from '../src/me/goals.ts';
import { MAX_IDEA_LENGTH, addIdea, dropIdea, ideaReady, ideaText, markSent, readIdeas, saveIdeas } from '../src/me/ideas.ts';
import { addNote, dropNote, handoffText, newestFirst, readNotes, saveNotes } from '../src/me/notes.ts';
import { feedback, progress } from '../src/me/progress.ts';
import { JOB_A, JOB_B, PLACE, counter, logForm, logRecord, memoryStorage } from './helpers.js';

const ME = 'tenant/worker-1';
/** A time on the wall in Denver in December, whatever this machine is set to. */
const at = (hour, day = 15) => new Date(Date.UTC(2026, 11, day, hour + 7));

test('goals are kept per day, trimmed, and capped', () => {
  let goals = addGoal([], { id: 'g1', day: '2026-12-15', text: '  16 boxes   by lunch ', now: at(7) });
  assert.deepEqual(goals, [{ id: 'g1', day: '2026-12-15', text: '16 boxes by lunch', done: false, doneAt: null, madeAt: at(7).toISOString() }]);
  assert.equal(addGoal(goals, { id: 'g2', day: '2026-12-15', text: '   ', now: at(7) }), goals, 'an empty goal is not one');
  assert.equal(addGoal([], { id: 'g', day: '2026-12-15', text: 'x'.repeat(500), now: at(7) })[0].text.length, MAX_GOAL_LENGTH);
  for (let n = 2; n <= MAX_GOALS_A_DAY + 3; n += 1) goals = addGoal(goals, { id: `g${n}`, day: '2026-12-15', text: `goal ${n}`, now: at(7) });
  assert.equal(goalsFor(goals, '2026-12-15').length, MAX_GOALS_A_DAY);
  assert.equal(addGoal(goals, { id: 'other', day: '2026-12-16', text: 'tomorrow', now: at(7) }).length, MAX_GOALS_A_DAY + 1, 'another day has room');
});

test('a goal is checked off, unchecked and removed', () => {
  let goals = addGoal([], { id: 'g1', day: '2026-12-15', text: 'Home runs pulled', now: at(7) });
  goals = setGoalDone(goals, 'g1', true, at(11));
  assert.deepEqual([goals[0].done, goals[0].doneAt], [true, at(11).toISOString()]);
  goals = setGoalDone(goals, 'g1', false, at(12));
  assert.deepEqual([goals[0].done, goals[0].doneAt], [false, null]);
  assert.deepEqual(dropGoal(goals, 'g1'), []);
});

test('goals are counted over the days asked for, and belong to one worker', () => {
  const goals = [
    { id: 'a', day: '2026-12-01', text: 'a', done: true },
    { id: 'b', day: '2026-12-14', text: 'b', done: true },
    { id: 'c', day: '2026-12-15', text: 'c', done: false },
    { id: 'd', day: '2026-12-16', text: 'd', done: true },
  ];
  assert.deepEqual(goalCount(goals, '2026-12-14', '2026-12-15'), { set: 2, met: 1 });
  const storage = memoryStorage();
  assert.equal(saveGoals(storage, ME, goals), true);
  assert.equal(readGoals(storage, ME).length, 4);
  assert.deepEqual(readGoals(storage, 'tenant/worker-2'), []);
  storage.setItem(GOALS_KEY + ME, 'nonsense');
  assert.deepEqual(readGoals(storage, ME), []);
  assert.equal(saveGoals({ ...storage, setItem: () => { throw new Error('full'); } }, ME, goals), false);
});

test('a note is kept with its job, and the notes for the next crew read oldest first', () => {
  let notes = addNote([], { id: 'n1', text: ' Unit 3 panel has a bad bus bar ', job: JOB_A, forNextCrew: true, now: at(9) });
  notes = addNote(notes, { id: 'n2', text: 'Left the ladder in the garage', job: JOB_A, forNextCrew: false, now: at(10) });
  notes = addNote(notes, { id: 'n3', text: 'Gate code is on the lead sheet', job: JOB_A, forNextCrew: true, now: at(11) });
  notes = addNote(notes, { id: 'n4', text: 'Other job', job: JOB_B, forNextCrew: true, now: at(12) });
  assert.equal(addNote(notes, { id: 'n5', text: '  ', job: JOB_A, forNextCrew: true, now: at(13) }), notes);
  assert.equal(notes[0].text, 'Unit 3 panel has a bad bus bar');
  assert.equal(handoffText(notes, JOB_A), 'Unit 3 panel has a bad bus bar\nGate code is on the lead sheet');
  assert.equal(handoffText(notes, null), '');
  assert.deepEqual(newestFirst(notes).map((note) => note.id), ['n4', 'n3', 'n2', 'n1']);
  assert.deepEqual(dropNote(notes, 'n2').map((note) => note.id), ['n1', 'n3', 'n4']);

  const storage = memoryStorage();
  saveNotes(storage, ME, notes);
  assert.equal(readNotes(storage, ME).length, 4);
  assert.deepEqual(readNotes(storage, 'tenant/worker-2'), []);
});

test('an idea needs both the problem and a way to fix it', () => {
  assert.equal(ideaReady('Material is never staged', ''), false);
  assert.equal(ideaReady('  ', 'Pull it the night before'), false);
  assert.equal(ideaReady('Material is never staged', 'Pull it the night before'), true);
  assert.equal(ideaReady('x'.repeat(MAX_IDEA_LENGTH + 1), 'fix'), false);
  assert.deepEqual(addIdea([], { id: 'i1', issue: 'Only a complaint', solution: ' ' }), []);
  let ideas = addIdea([], { id: 'i1', issue: ' Material is never staged ', solution: ' Pull it the night before ' });
  assert.deepEqual(ideas, [{ id: 'i1', issue: 'Material is never staged', solution: 'Pull it the night before', state: 'waiting' }]);
  ideas = markSent(ideas, 'i1');
  assert.equal(ideas[0].state, 'sent');
  assert.deepEqual(dropIdea(ideas, 'i1'), []);
});

test('an idea kept on the device or copied out says nothing about who wrote it', () => {
  const [idea] = addIdea([], { id: 'i1', issue: 'Material is never staged', solution: 'Pull it the night before' });
  assert.deepEqual(Object.keys(idea).sort(), ['id', 'issue', 'solution', 'state'], 'no name, no job, no time');
  assert.equal(
    ideaText(idea, { issue: 'What is not working', solution: 'How I would fix it' }),
    'What is not working: Material is never staged\nHow I would fix it: Pull it the night before',
  );
  const storage = memoryStorage();
  saveIdeas(storage, ME, [idea]);
  assert.deepEqual(readIdeas(storage, ME), [idea]);
});

function week() {
  const newId = counter('p');
  const steps = [
    ['start', at(7, 14), JOB_A], ['stop', at(15, 14)],
    ['start', at(7, 15), JOB_A], ['stop', at(15, 15)],
    ['start', at(7, 16), JOB_B], ['stop', at(11, 16)],
  ];
  return steps.reduce((punches, [action, now, job]) => [...punches, punchFor(punches, { action, now, job, place: PLACE, newId })], []);
}
const log = (date, state) => logRecord({ id: `log-${date}`, state, form: logForm({ date }) });

test('where I stand is counted from the worker\'s own punches, logs, goals and answers', () => {
  const found = progress({
    punches: week(),
    late: [],
    logs: [log('2026-12-14', 'stored'), log('2026-12-15', 'waiting'), log('2026-10-01', 'stored')],
    goals: [{ id: 'a', day: '2026-12-15', text: 'a', done: true }, { id: 'b', day: '2026-12-16', text: 'b', done: false }, { id: 'old', day: '2026-01-01', text: 'c', done: true }],
    answers: [{ id: 'x', right: true, at: at(8, 15).toISOString() }, { id: 'old', right: false, at: '2026-01-01T00:00:00Z' }],
    now: at(16, 16),
  });
  assert.equal(found.weeks, 4);
  assert.equal(found.from.toISOString(), new Date(Date.UTC(2026, 10, 23, 7)).toISOString(), 'Monday, three weeks before this week');
  assert.deepEqual(
    [found.daysWorked, found.hours, found.daysLogged, found.logs, found.logsStored, found.looks],
    [3, 20, 2, 2, 1, 0],
  );
  assert.deepEqual(found.goals, { set: 2, met: 1 });
  assert.deepEqual(found.quiz, { answered: 1, right: 1 });
});

test('good news comes first, there is always some, and little is asked for at once', () => {
  const base = { from: at(0), weeks: 4, daysWorked: 0, hours: 0, daysLogged: 0, logs: 0, logsStored: 0, looks: 0, unsure: 0, goals: { set: 0, met: 0 }, quiz: { answered: 0, right: 0 } };
  assert.deepEqual(feedback(base), { good: ['showedUp'], better: ['noGoals'] });

  const strong = { ...base, daysWorked: 10, hours: 80, daysLogged: 10, logs: 10, logsStored: 10, goals: { set: 6, met: 5 }, quiz: { answered: 8, right: 6 } };
  assert.deepEqual(feedback(strong), { good: ['everyDayLogged', 'allStored', 'goalsMet', 'quizRight', 'cleanClock'], better: [] });

  const hard = { ...base, daysWorked: 10, daysLogged: 4, logs: 4, logsStored: 2, looks: 3 };
  const said = feedback(hard);
  assert.deepEqual(said.good, ['showedUp'], 'a hard week still starts with something good');
  assert.deepEqual(said.better, ['daysWithoutLog'], 'one thing at a time');

  const mixed = { ...strong, daysLogged: 8, looks: 1, logsStored: 9 };
  assert.ok(feedback(mixed).good.length >= feedback(mixed).better.length);
  for (const found of [base, strong, hard, mixed]) {
    const { good, better } = feedback(found);
    assert.ok(good.length >= 1 && better.length <= 2 && better.length <= Math.max(1, good.length / 4));
  }
});
