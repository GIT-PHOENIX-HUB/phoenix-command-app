import React, { useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { gateway } from '../api/gateway.ts';
import { Button, Card, Field, Message, Reads } from '../components/ui';
import { dayFromKey, dayKey } from '../field/worktime.ts';
import type { Auth, Person } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import { DOUBT_TEXT } from '../i18n/record.ts';
import type { TextKey } from '../i18n/translations.ts';
import { readAnswers } from '../learn/quiz.ts';
import { GOALS_KEY, MAX_GOALS_A_DAY, MAX_GOAL_LENGTH, addGoal, dropGoal, goalsFor, readGoals, saveGoals, setGoalDone } from '../me/goals.ts';
import type { Goal } from '../me/goals.ts';
import { feedback, progress } from '../me/progress.ts';
import type { Better, Good } from '../me/progress.ts';
import { useNow, useReading } from '../state/browser.ts';
import type { Field as FieldState } from '../state/useField.ts';
import type { Kept } from '../state/useKept.ts';
import { useKept } from '../state/useKept.ts';

const GOOD_TEXT: Record<Good, TextKey> = {
  everyDayLogged: 'me.goodEveryDayLogged',
  allStored: 'me.goodAllStored',
  goalsMet: 'me.goodGoalsMet',
  quizRight: 'me.goodQuizRight',
  cleanClock: 'me.goodCleanClock',
  showedUp: 'me.goodShowedUp',
};
const BETTER_TEXT: Record<Better, TextKey> = {
  daysWithoutLog: 'me.betterDaysWithoutLog',
  logsNotStored: 'me.betterLogsNotStored',
  looks: 'me.betterLooks',
  noGoals: 'me.betterNoGoals',
};

export const useGoals = (person: string): Kept<Goal> => useKept<Goal>(
  GOALS_KEY + person,
  () => readGoals(localStorage, person),
  (goals) => saveGoals(localStorage, person, goals),
);

export const GoalsCard: React.FC<{ goals: Kept<Goal>; today: string }> = ({ goals, today }) => {
  const { t } = useLanguage();
  const [text, setText] = useState('');
  const mine = goalsFor(goals.rows, today);
  const full = mine.length >= MAX_GOALS_A_DAY;

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    if (!text.trim() || full) return;
    goals.change((rows) => addGoal(rows, { id: crypto.randomUUID(), day: today, text, now: new Date() }));
    setText('');
  };

  return (
    <Card title={t('goals.title')}>
      {mine.length === 0 && <p>{t('goals.none')}</p>}
      {mine.length > 0 && (
        <ul className="goals">
          {mine.map((goal) => (
            <li key={goal.id}>
              <label className="check">
                <input
                  type="checkbox"
                  checked={goal.done}
                  onChange={(event) => { const done = event.target.checked; goals.change((rows) => setGoalDone(rows, goal.id, done, new Date())); }}
                />
                <span className={goal.done ? 'goal-done' : ''}>{goal.text}</span>
              </label>
              <Button look="quiet" aria-label={t('goals.remove', { goal: goal.text })} onClick={() => goals.change((rows) => dropGoal(rows, goal.id))}>
                <Trash2 size={20} aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {!goals.kept && <Message tone="warn">{t('kept.full')}</Message>}
      <form className="add-row" onSubmit={add}>
        <Field label={t('goals.new')} help={t('goals.help')}>
          {(ids) => <input {...ids} type="text" maxLength={MAX_GOAL_LENGTH} value={text} disabled={full} onChange={(event) => setText(event.target.value)} />}
        </Field>
        <Button type="submit" look="primary" disabled={!text.trim() || full}>{t('goals.add')}</Button>
      </form>
      <p className="help">{t('goals.yours')}</p>
    </Card>
  );
};

interface MeScreenProps {
  person: Person;
  field: FieldState;
  goals: Kept<Goal>;
  getToken: Auth['getToken'];
}

const MeScreen: React.FC<MeScreenProps> = ({ person, field, goals, getToken }) => {
  const { t, format } = useLanguage();
  const now = useNow(60_000);
  const today = dayKey(now);
  const [review, reloadReview] = useReading(async () => gateway.review(await getToken()), [person.id]);
  const found = useMemo(() => progress({
    punches: field.punches, late: field.late, onHold: field.office?.onHold, leftOpen: field.leftOpen.length, listed: field.listed,
    listedFrom: field.listedFrom, asked: field.officeWord === 'current', logs: field.logs, goals: goals.rows, answers: readAnswers(localStorage, person.id), now,
  }), [field.punches, field.late, field.office, field.leftOpen, field.listed, field.listedFrom, field.officeWord, field.logs, goals.rows, person.id, now]);
  const said = feedback(found);

  return (
    <div className="screen">
      <h1>{t('me.title')}</h1>
      <p className="lead">{t('me.lead')}</p>
      <div className="columns">
        <div>
          <Card title={t('me.recent', { weeks: found.weeks })}>
            <Message tone="good">
              <ul className="said">{said.good.map((good) => <li key={good}>{t(GOOD_TEXT[good])}</li>)}</ul>
            </Message>
            <dl className="totals">
              <div><dt>{t('me.daysWorked')}</dt><dd>{found.daysWorked}</dd></div>
              <div><dt>{t('me.hours')}</dt><dd>{format.hours(found.hours)}</dd></div>
              <div><dt>{t('me.daysLogged')}</dt><dd>{t('me.outOf', { part: found.daysLogged, whole: found.daysWorked })}</dd></div>
              <div><dt>{t('me.logsStored')}</dt><dd>{t('me.outOf', { part: found.logsStored, whole: found.logs })}</dd></div>
              <div><dt>{t('me.goalsMet')}</dt><dd>{t('me.outOf', { part: found.goals.met, whole: found.goals.set })}</dd></div>
              <div><dt>{t('me.quizRight')}</dt><dd>{t('me.outOf', { part: found.quiz.right, whole: found.quiz.answered })}</dd></div>
            </dl>
            {found.officeDiffers && <Message tone="info">{t('office.differs')}</Message>}
            {!found.officeDiffers && found.officeElsewhere && <Message tone="info">{t('office.counted')}</Message>}
            {found.doubts.length > 0 && (
              <Message tone="warn">
                <p>{t('me.doubts')}</p>
                <ul className="said">{found.doubts.map(({ day, why }) => <li key={`${day.getTime()} ${why}`}><strong>{format.day(day)}</strong> {t(DOUBT_TEXT[why])}</li>)}</ul>
              </Message>
            )}
            {field.officeWord === 'unreached' && <Message tone="info">{t('office.unreached')}</Message>}
            {said.better.length > 0 && (
              <div className="better">
                <p className="group-label">{t('me.better')}</p>
                <ul className="said">{said.better.map((better) => <li key={better}>{t(BETTER_TEXT[better])}</li>)}</ul>
              </div>
            )}
            <p className="help">{t('me.countedHere', { day: format.day(found.from) })}</p>
          </Card>
          <GoalsCard goals={goals} today={today} />
        </div>
        <Card title={t('review.title')}>
          <p className="help">{t('review.lead')}</p>
          <Reads reading={review} onRetry={reloadReview} loading={t('connect.asking')} notConnected={t('review.notConnected')}>
            {(result) => {
              const mine = result.items[0];
              if (!mine) return <p>{t('review.none')}</p>;
              const next = dayFromKey(mine.next);
              const since = dayFromKey(mine.since);
              const count = (value: number | null) => (value === null ? t('connect.notSaid') : String(value));
              const notes = [...mine.notes].sort((a, b) => Number(a.tone === 'improve') - Number(b.tone === 'improve'));
              return (
                <>
                  <p><strong>{t(mine.kind === 'apprentice' ? 'review.apprentice' : 'review.licensed')}</strong></p>
                  <p>{next ? t('review.next', { day: format.day(next) }) : t('review.noDate')}</p>
                  <dl className="totals">
                    <div><dt>{t('me.daysWorked')}</dt><dd>{count(mine.daysWorked)}</dd></div>
                    <div><dt>{t('review.logs')}</dt><dd>{count(mine.logs)}</dd></div>
                    <div><dt>{t('review.goalsSet')}</dt><dd>{count(mine.goalsSet)}</dd></div>
                    <div><dt>{t('me.goalsMet')}</dt><dd>{count(mine.goalsMet)}</dd></div>
                  </dl>
                  {since && <p className="help">{t('review.since', { day: format.day(since) })}</p>}
                  {notes.length > 0 && (
                    <ul className="rows">
                      {notes.map((note, index) => (
                        <li key={index}>
                          <span className={`badge ${note.tone === 'good' ? 'badge-stored' : 'badge-waiting'}`}>{t(note.tone === 'good' ? 'review.good' : 'review.improve')}</span>
                          <span>{note.text}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              );
            }}
          </Reads>
        </Card>
      </div>
    </div>
  );
};

export default MeScreen;
