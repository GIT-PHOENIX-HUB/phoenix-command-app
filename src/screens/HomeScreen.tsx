import React from 'react';
import { BookOpen, Building2, ChevronRight, Lock, NotebookPen, TrendingUp } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Job, ReadResult } from '../api/contracts.ts';
import type { Weather } from '../api/proposed.ts';
import OlderRecords from '../components/OlderRecords';
import { Button, Card, HandIn, LookBadge, ReadProblem, Reads, StateBadge } from '../components/ui';
import { jobName } from '../field/job.ts';
import { hoursBetween, looksBetween, stretches } from '../field/timeclock.ts';
import { dayKey, dayStart, weekStart } from '../field/worktime.ts';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';
import type { Lesson } from '../learn/types.ts';
import { goalsFor } from '../me/goals.ts';
import type { Goal } from '../me/goals.ts';
import type { Screen } from '../navigation.ts';
import { useNow } from '../state/browser.ts';
import type { Reading } from '../state/browser.ts';
import type { Field } from '../state/useField.ts';
import { ClockFace } from './ClockScreen';

interface HomeScreenProps {
  name: string;
  field: Field;
  draftStarted: boolean;
  jobs: Reading<ReadResult<Job>>;
  onReloadJobs: () => void;
  lesson: Reading<ReadResult<Lesson>>;
  onReloadLesson: () => void;
  weather: Reading<ReadResult<Weather>>;
  onReloadWeather: () => void;
  goals: Goal[];
  onGo: (screen: Screen) => void;
}

const MORE: { screen: Screen; text: TextKey; icon: LucideIcon }[] = [
  { screen: 'learn', text: 'learn.title', icon: BookOpen },
  { screen: 'me', text: 'me.title', icon: TrendingUp },
  { screen: 'notes', text: 'notes.title', icon: NotebookPen },
  { screen: 'private', text: 'more.private', icon: Lock },
  { screen: 'office', text: 'desk.title', icon: Building2 },
];

const HomeScreen: React.FC<HomeScreenProps> = ({
  name, field, draftStarted, jobs, onReloadJobs, lesson, onReloadLesson, weather, onReloadWeather, goals, onGo,
}) => {
  const { t, format } = useLanguage();
  const signedIn = field.visit === null;
  const now = useNow(15_000);
  const worked = stretches(field.punches, now);
  const total = (from: Date) => (
    <dd>{format.hours(hoursBetween(worked, from, now))} {looksBetween(worked, from, dayStart(now, 1)) > 0 && <LookBadge />}</dd>
  );
  const today = field.logs.filter((log) => log.form.date === dayKey(now)).at(-1);
  const mine = goalsFor(goals, dayKey(now));
  const degrees = (value: number | null) => (value === null ? '' : `${Math.round(value)} °F`);

  return (
    <div className="screen">
      <h1>{t('home.hello', { name: name.split(/[\s@]/)[0] })}</h1>
      <p className="date">{format.day(now)}</p>
      <div className="columns">
        <div>
          <Card title={t('home.clock')}>
            <ClockFace state={field.state} />
            {signedIn && (<>
            <dl className="totals">
              <div><dt>{t('home.today')}</dt>{total(dayStart(now))}</div>
              <div><dt>{t('home.week')}</dt>{total(weekStart(now))}</div>
            </dl>
            <p className="help">{t('home.countedHere')}</p>
            </>)}
            <HandIn records={field.punches} kind="clock" />
            <Button look="primary" big onClick={() => onGo('clock')}>{t('home.openClock')}</Button>
          </Card>
          <Card title={t('home.log')} aside={today && <StateBadge state={today.state} />}>
            <p>
              {draftStarted ? t('home.logDraft')
                : today ? t('home.logToday', { job: jobName(today.form.job) })
                  : t(signedIn ? 'home.logNone' : 'unsigned.log')}
            </p>
            <Button big onClick={() => onGo('log')}>{draftStarted ? t('home.finishLog') : t('home.writeLog')}</Button>
          </Card>
        </div>
        {signedIn && <Card title={t('home.jobs')}>
          {jobs.status === 'loading' && <p className="help">{t('home.jobsLoading')}</p>}
          {jobs.status === 'problem' && <ReadProblem problem={jobs.problem} onRetry={onReloadJobs} />}
          {jobs.status === 'ready' && !jobs.data.known && <p>{t('home.jobsUnknown')}</p>}
          {jobs.status === 'ready' && jobs.data.known && jobs.data.items.length === 0 && <p>{t('home.jobsNone')}</p>}
          {jobs.status === 'ready' && jobs.data.known && jobs.data.items.length > 0 && (
            <ul className="rows">
              {jobs.data.items.map((job) => (
                <li key={job.id}>
                  <strong>{job.title}</strong>
                  {job.detail && <span>{job.detail}</span>}
                  <span className="help">{[job.id, job.status].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ul>
          )}
          {jobs.status === 'ready' && jobs.data.known && jobs.data.total > jobs.data.items.length && (
            <p className="help">{t('home.jobsMore', { shown: jobs.data.items.length, total: jobs.data.total })}</p>
          )}
        </Card>}
        {signedIn && (
          <Card title={t('morning.title')}>
            <div className="morning">
              <p className="group-label">{t('morning.weather')}</p>
              <Reads reading={weather} onRetry={onReloadWeather} loading={t('morning.weatherLoading')} notConnected={t('morning.weatherNotConnected')}>
                {(result) => {
                  const found = result.items[0];
                  if (!found) return <p>{t('morning.weatherNone')}</p>;
                  const range = found.high !== null && found.low !== null
                    ? t('weather.range', { low: degrees(found.low), high: degrees(found.high) }) : '';
                  return (
                    <>
                      <p><strong>{found.summary}</strong></p>
                      <p className="help">{[
                        found.place,
                        found.atStart === null ? '' : t('weather.atStart', { degrees: degrees(found.atStart) }),
                        range,
                      ].filter(Boolean).join(' · ')}</p>
                      {found.alerts.map((alert) => <p key={alert} className="look-line">{alert}</p>)}
                      {found.readAt && <p className="help">{t('weather.readAt', { time: format.dayTime(found.readAt) })}</p>}
                    </>
                  );
                }}
              </Reads>
            </div>
            <div className="morning">
              <p className="group-label">{t('morning.lesson')}</p>
              <Reads reading={lesson} onRetry={onReloadLesson} loading={t('learn.loading')} notConnected={t('learn.notConnected')}>
                {(result) => (result.items[0]
                  ? <p><strong>{result.items[0].title}</strong></p>
                  : <p>{t('learn.noneToday')}</p>)}
              </Reads>
              <Button onClick={() => onGo('learn')}>{t('morning.openLesson')}</Button>
            </div>
            <div className="morning">
              <p className="group-label">{t('goals.title')}</p>
              <p>{mine.length === 0 ? t('goals.none') : t('morning.goals', { met: mine.filter((goal) => goal.done).length, set: mine.length })}</p>
              <Button onClick={() => onGo('me')}>{t(mine.length === 0 ? 'morning.setGoals' : 'morning.openGoals')}</Button>
            </div>
          </Card>
        )}
        <Card title={t('more.title')}>
          <ul className="more">
            {MORE.map(({ screen, text, icon: Icon }) => (
              <li key={screen}>
                <button type="button" onClick={() => onGo(screen)}>
                  <Icon size={22} aria-hidden="true" />
                  <span className="file-name">{t(text)}</span>
                  <ChevronRight size={20} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </Card>
        <OlderRecords older={field.older} />
      </div>
    </div>
  );
};

export default HomeScreen;
