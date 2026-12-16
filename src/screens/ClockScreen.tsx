import React, { useState } from 'react';
import { Coffee, Copy, LogIn, LogOut, Repeat } from 'lucide-react';
import JobPicker, { cleanJob, jobName } from '../components/JobPicker';
import { Button, Card, Message, ProblemDetail, StateBadge } from '../components/ui';
import { clockState, looksForgotten, weekDays, weekStart } from '../field/timeclock.ts';
import type { ClockAction, ClockState } from '../field/timeclock.ts';
import type { JobRef, PunchReason } from '../field/types.ts';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';
import { copyText, useNow } from '../state/browser.ts';
import type { Field } from '../state/useField.ts';

const STATUS_TEXT: Record<ClockState['status'], TextKey> = { out: 'clock.out', in: 'clock.in', break: 'clock.break' };

const REASON_TEXT: Record<PunchReason, TextKey> = {
  shift_start: 'reason.shift_start',
  shift_end: 'reason.shift_end',
  break_start: 'reason.break_start',
  break_end: 'reason.break_end',
  switch_out: 'reason.switch_out',
  switch_in: 'reason.switch_in',
};

export const ClockFace: React.FC<{ state: ClockState }> = ({ state }) => {
  const { t, format } = useLanguage();
  return (
    <div className={`face face-${state.status}`}>
      <p className="face-status">{t(STATUS_TEXT[state.status])}</p>
      {state.job && <p className="face-job">{jobName(state.job)}</p>}
      {state.since && state.status !== 'out' && <p>{t('clock.since', { time: format.time(state.since) })}</p>}
    </div>
  );
};

interface ClockScreenProps {
  field: Field;
  scheduled: JobRef[];
  recent: JobRef[];
}

const ClockScreen: React.FC<ClockScreenProps> = ({ field, scheduled, recent }) => {
  const { t, format } = useLanguage();
  const now = useNow(5_000);
  const state = clockState(field.punches, now);
  const [job, setJob] = useState<JobRef | null>(null);
  const [moving, setMoving] = useState(false);
  const [copied, setCopied] = useState<boolean | null>(null);

  const days = weekDays(field.punches, now);
  const monday = weekStart(now);
  const week = field.punches.filter((punch) => new Date(punch.at) >= monday).reverse();

  const press = async (action: ClockAction, onJob?: JobRef | null) => {
    if (await field.press(action, onJob)) {
      setMoving(false);
      setJob(null);
      window.scrollTo(0, 0); // The new status is the answer to the press.
    }
  };

  const copy = async () => {
    const lines = [...week].reverse().map((punch) => (
      [format.dayTime(punch.at), t(REASON_TEXT[punch.reason]), jobName(punch.job)].filter(Boolean).join(' - ')
    ));
    const total = days.reduce((sum, day) => sum + day.hours, 0);
    setCopied(await copyText([...lines, `${t('clock.total')}: ${format.hours(total)}`].join('\n')));
  };

  const picker = <JobPicker value={job} onChange={setJob} scheduled={scheduled} recent={recent} />;
  const chosen = cleanJob(job);

  return (
    <div className="screen">
      <h1>{t('clock.title')}</h1>
      <div className="columns">
        <Card className="clock-card">
          <ClockFace state={state} />
          {looksForgotten(state, now) && (
            <Message tone="warn">{t('clock.forgotten', { time: format.dayTime(state.since!) })}</Message>
          )}

          {state.status === 'out' && (
            <>
              <h2>{t('job.choose')}</h2>
              {picker}
              <Button look="primary" big disabled={!chosen} onClick={() => void press('start', chosen)}>
                <LogIn size={22} aria-hidden="true" /> {t('clock.start')}
              </Button>
            </>
          )}

          {state.status !== 'out' && moving && (
            <>
              <h2>{t('job.choose')}</h2>
              {picker}
              <Button
                look="primary"
                big
                disabled={!chosen}
                onClick={() => void press(state.status === 'in' ? 'switch' : 'resume', chosen)}
              >
                <Repeat size={22} aria-hidden="true" /> {t('clock.switchTo')}
              </Button>
              <Button big onClick={() => { setMoving(false); setJob(null); }}>{t('clock.cancel')}</Button>
            </>
          )}

          {state.status === 'in' && !moving && (
            <>
              <Button big onClick={() => void press('break')}>
                <Coffee size={22} aria-hidden="true" /> {t('clock.takeBreak')}
              </Button>
              <Button big onClick={() => setMoving(true)}>
                <Repeat size={22} aria-hidden="true" /> {t('clock.switch')}
              </Button>
              <Button look="primary" big onClick={() => void press('stop')}>
                <LogOut size={22} aria-hidden="true" /> {t('clock.stop')}
              </Button>
            </>
          )}

          {state.status === 'break' && !moving && (
            <>
              <Button look="primary" big onClick={() => void press('resume')}>
                <LogIn size={22} aria-hidden="true" /> {t('clock.resume')}
              </Button>
              <Button big onClick={() => setMoving(true)}>
                <Repeat size={22} aria-hidden="true" /> {t('clock.resumeOther')}
              </Button>
              <Button big onClick={() => void press('stop')}>
                <LogOut size={22} aria-hidden="true" /> {t('clock.doneForDay')}
              </Button>
            </>
          )}
          <p className="help">{t('clock.privacy')}</p>
        </Card>

        <div>
          <Card title={t('clock.week')}>
            <ol className="week">
              {days.map((day) => (
                <li key={day.date.toISOString()} className={day.today ? 'today' : day.ahead ? 'ahead' : ''}>
                  <span>{format.weekday(day.date)}</span>
                  <strong>{day.ahead ? '' : format.hours(day.hours)}</strong>
                </li>
              ))}
              <li className="week-total">
                <span>{t('clock.total')}</span>
                <strong>{format.hours(days.reduce((sum, day) => sum + day.hours, 0))}</strong>
              </li>
            </ol>
            <p className="help">{t('home.countedHere')}</p>
          </Card>

          <Card title={t('clock.punches')}>
            {week.some((punch) => punch.state === 'received') && <Message tone="info">{t('state.receivedHelp')}</Message>}
            {week.length === 0 ? <p>{t('clock.punchesNone')}</p> : (
              <>
                <ul className="rows">
                  {week.map((punch) => (
                    <li key={punch.id}>
                      <div className="row-top">
                        <strong>{format.dayTime(punch.at)}</strong>
                        <StateBadge state={punch.state} />
                      </div>
                      <span>{t(REASON_TEXT[punch.reason])}{punch.job && `: ${jobName(punch.job)}`}</span>
                      {punch.officeTime && (
                        <span className="help">{t('state.officeTime', { time: format.dayTime(punch.officeTime) })}</span>
                      )}
                      {punch.state === 'refused' && punch.problem && (
                        <div className="refused">
                          <p>{t('state.refusedHelp')}</p>
                          <ProblemDetail problem={punch.problem} />
                          <Button look="quiet" onClick={() => void field.sendAgain(punch.id)}>{t('problem.retry')}</Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
                <Button big onClick={() => void copy()}><Copy size={20} aria-hidden="true" /> {t('clock.copy')}</Button>
                {copied !== null && (
                  <Message tone={copied ? 'good' : 'warn'}>{copied ? t('clock.copied') : t('clock.copyFailed')}</Message>
                )}
              </>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
};

export default ClockScreen;
