import React from 'react';
import type { Job, ReadResult } from '../api/contracts.ts';
import { jobName } from '../components/JobPicker';
import { Button, Card, ReadProblem, StateBadge } from '../components/ui';
import { clockState, dayKey, dayStart, hoursBetween, stretches, weekStart } from '../field/timeclock.ts';
import { useLanguage } from '../i18n/LanguageContext';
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
  onGo: (screen: Screen) => void;
}

const HomeScreen: React.FC<HomeScreenProps> = ({ name, field, draftStarted, jobs, onReloadJobs, onGo }) => {
  const { t, format } = useLanguage();
  const now = useNow(15_000);
  const worked = stretches(field.punches, now);
  const today = field.logs.filter((log) => log.form.date === dayKey(now)).at(-1);

  return (
    <div className="screen">
      <h1>{t('home.hello', { name: name.split(/[\s@]/)[0] })}</h1>
      <p className="date">{format.day(now)}</p>
      <div className="columns">
        <div>
          <Card title={t('home.clock')}>
            <ClockFace state={clockState(field.punches, now)} />
            <dl className="totals">
              <div><dt>{t('home.today')}</dt><dd>{format.hours(hoursBetween(worked, dayStart(now), now))}</dd></div>
              <div><dt>{t('home.week')}</dt><dd>{format.hours(hoursBetween(worked, weekStart(now), now))}</dd></div>
            </dl>
            <p className="help">{t('home.countedHere')}</p>
            <Button look="primary" big onClick={() => onGo('clock')}>{t('home.openClock')}</Button>
          </Card>
          <Card title={t('home.log')} aside={today && <StateBadge state={today.state} />}>
            <p>
              {draftStarted ? t('home.logDraft')
                : today ? t('home.logToday', { job: jobName(today.form.job) })
                  : t('home.logNone')}
            </p>
            <Button big onClick={() => onGo('log')}>{draftStarted ? t('home.finishLog') : t('home.writeLog')}</Button>
          </Card>
        </div>
        <Card title={t('home.jobs')}>
          {jobs.status === 'loading' && <p className="help">{t('home.jobsLoading')}</p>}
          {jobs.status === 'problem' && <ReadProblem problem={jobs.problem} onRetry={onReloadJobs} />}
          {jobs.status === 'ready' && !jobs.data.known && <p>{t('home.jobsUnknown')}</p>}
          {jobs.status === 'ready' && jobs.data.known && jobs.data.items.length === 0 && <p>{t('home.jobsNone')}</p>}
          {jobs.status === 'ready' && jobs.data.items.length > 0 && (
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
          {jobs.status === 'ready' && jobs.data.total > jobs.data.items.length && (
            <p className="help">{t('home.jobsMore', { shown: jobs.data.items.length, total: jobs.data.total })}</p>
          )}
        </Card>
      </div>
    </div>
  );
};

export default HomeScreen;
