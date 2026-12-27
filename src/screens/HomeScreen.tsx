import React from 'react';
import { ChevronRight, ClipboardList, Coffee, HandHelping, LogIn, LogOut, MessageCircle, Megaphone, Repeat } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Job, ReadResult } from '../api/contracts.ts';
import type { Weather } from '../api/proposed.ts';
import ClockNotes from '../components/ClockNotes';
import ConfirmButton from '../components/ConfirmButton';
import LateNote from '../components/LateNote';
import MissedPunch from '../components/MissedPunch';
import OlderRecords from '../components/OlderRecords';
import StatusWords from '../components/StatusWords';
import { Button, Card, HandIn, HandInPunches, LookBadge, ReadProblem, Reads, StateBadge } from '../components/ui';
import { jobName } from '../field/job.ts';
import { logDay } from '../field/log.ts';
import { lateForToday } from '../field/late.ts';
import { shownHours } from '../field/officehours.ts';
import { unreadAnswers } from '../field/requests.ts';
import type { RequestRoute } from '../field/requests.ts';
import { beganEarlier, breakNeedsAnswer, looksBetween, looksForgotten, notTakenYet, openFrom } from '../field/timeclock.ts';
import type { JobRef } from '../field/types.ts';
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
import { useShown } from '../state/useShown.ts';
import { MyRequest } from './AskScreen';
import type { AskView } from './AskScreen';
import { REASON_TEXT } from '../i18n/record.ts';
import { STATUS_TEXT, notSaved } from './ClockScreen';

interface HomeScreenProps {
  name: string;
  field: Field;
  draftStarted: boolean;
  /** Without a sign-in: a log was started, and is on this phone, not shown. */
  logHidden: boolean;
  jobs: Reading<ReadResult<Job>>;
  onReloadJobs: () => void;
  lesson: Reading<ReadResult<Lesson>>;
  onReloadLesson: () => void;
  weather: Reading<ReadResult<Weather>>;
  onReloadWeather: () => void;
  goals: Goal[];
  /** The job a tap on "Clock in" starts, when there is an obvious one. */
  likelyJob: JobRef | null;
  answersRead: string;
  /** Whether the office can take a request. The tiles say so when it cannot. */
  requestRoute: RequestRoute;
  onGo: (screen: Screen) => void;
  onAsk: (view: AskView) => void;
  /** What is still to be sent, and why. It stands below the buttons, so it moves none of them when it comes and goes. */
  way: React.ReactNode;
}

/** Hours as 7:45, for the one number that has to be read at arm's length. */
const asClock = (hours: number): string => {
  const minutes = Math.round(hours * 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
};

const Tile: React.FC<{ icon: LucideIcon; title: string; sub: string; main?: boolean; count?: number; onClick: () => void }> = ({
  icon: Icon, title, sub, main = false, count = 0, onClick,
}) => (
  <button type="button" className={`tile${main ? ' tile-main' : ''}`} onClick={onClick}>
    <Icon size={30} aria-hidden="true" />
    <strong>{title}</strong>
    <span>{sub}</span>
    {count > 0 && <span className="tile-count">{count}</span>}
  </button>
);

const HomeScreen: React.FC<HomeScreenProps> = ({
  name, field, logHidden, draftStarted, jobs, onReloadJobs, lesson, onReloadLesson, weather, onReloadWeather, goals, likelyJob, answersRead, requestRoute, onGo, onAsk, way,
}) => {
  const { t, format } = useLanguage();
  const signedIn = field.visit === null;
  const now = useNow(15_000);
  const { state } = field;
  const shown = shownHours(field.punches, field.listed, now);
  const worked = shown.own;
  const todayHours = shown.between(dayStart(now), now);
  const weekHours = shown.between(weekStart(now), now);
  const officeDiffers = shown.differs(weekStart(now), dayStart(now, 1));
  const officeElsewhere = shown.elsewhere(weekStart(now), dayStart(now, 1));
  const todayLooks = looksBetween(worked, dayStart(now), dayStart(now, 1)) > 0;
  const weekLooks = looksBetween(worked, weekStart(now), dayStart(now, 1)) > 0;
  const logDate = logDay(field.punches, state, now, field.listed, field.hiddenShift);
  const today = field.logs.filter((log) => log.form.date === logDate).at(-1);
  const mine = goalsFor(goals, dayKey(now));
  const degrees = (value: number | null) => (value === null ? '' : `${Math.round(value)} °F`);
  const answered = field.requests.filter((request) => request.answer).sort((a, b) => b.answer!.at.localeCompare(a.answer!.at));
  const open = field.requests.filter((request) => request.answer?.progress !== 'done');
  const unread = unreadAnswers(field.requests, answersRead);
  const oldBreak = breakNeedsAnswer(state, now);
  const from = openFrom(state, now);
  const unsaved = notSaved(field);
  // One red button at a time. After the clock-out the log comes next, and a second clock-in would be a slip.
  const logNext = state.status === 'out' && !today && (todayHours > 0 || worked.some((stretch) => stretch.punchedTo >= dayStart(now)));
  const startLook = logNext ? 'plain' : 'primary';
  const startClass = logNext ? 'btn-start' : 'btn-huge btn-start';
  const press = async (action: 'start' | 'stop' | 'break' | 'resume', job?: JobRef | null) => {
    if (!(await field.press(action, job))) return; // Why not is said above the menu, and moves nothing.
    document.getElementById('main')?.focus({ preventScroll: true }); // The pressed button is gone.
    window.scrollTo(0, 0); // To the new status.
  };
  // The job a tap on "Clock in" starts can change when the day's jobs come in, and a break grows old by itself.
  const held = useShown(field, 'on-today', `${oldBreak}|${state.status === 'out' ? likelyJob?.id ?? '' : ''}`);

  const TILES: { icon: LucideIcon; title: TextKey; sub: TextKey; main?: boolean; count?: number; go: () => void }[] = [
    { icon: ClipboardList, title: draftStarted ? 'home.finishLog' : 'tile.log', sub: today && !draftStarted ? 'tile.logDone' : 'tile.logSub', main: logNext, go: () => onGo('log') },
    { icon: HandHelping, title: 'tile.need', sub: requestRoute === 'none' ? 'tile.notConnectedSub' : 'tile.needSub', count: unread, go: () => onAsk(unread > 0 ? 'mine' : 'need') },
    { icon: Megaphone, title: 'tile.tell', sub: requestRoute === 'none' ? 'tile.notConnectedSub' : 'tile.tellSub', go: () => onAsk('tell') },
    { icon: MessageCircle, title: 'tile.chat', sub: 'tile.chatSub', go: () => onGo('chat') },
  ];

  return (
    <div className="screen home">
      <header className="hello">
        <h1>{t('home.hello', { name: name.split(/[\s@]/)[0] })}</h1>
        <p className="date">{format.day(now)}</p>
      </header>

      <section className={`timecard timecard-${unsaved ? 'unsaved' : state.status}${field.settling ? ' settling' : ''}`} aria-label={t('home.clock')} {...held}>
        <div className="timecard-top">
          <div className="timecard-state">
            <StatusWords card word={unsaved ? 'clock.notSaved' : STATUS_TEXT[state.status]} />
            <p className="timecard-job">{unsaved ? `${t(REASON_TEXT[unsaved.reason])}: ${format.dayTime(unsaved.at)}` : state.job ? jobName(state.job) : '\u00a0'}</p>
            <p className="timecard-since">{!unsaved && (from ?? state.since) && state.status !== 'out'
              ? t('clock.since', { time: from ? format.dayTime(from) : oldBreak || looksForgotten(state, now) ? format.dayTime(state.since!) : format.time(state.since!) }) : '\u00a0'}</p>
          </div>
          {signedIn && (
            <div className="timecard-hours">
              <p className="timecard-label">{t('home.today')}</p>
              <p className="timecard-number" aria-label={format.hours(todayHours)}><span>{asClock(todayHours)}</span></p>
              <span className="timecard-look">{todayLooks && <LookBadge />}</span>
            </div>
          )}
        </div>

        {state.status === 'out' && (likelyJob ? (
          <>
            <Button look={startLook} big className={startClass} onClick={() => void press('start', likelyJob)}>
              <LogIn size={26} aria-hidden="true" />
              <span className="btn-lines">{t('clock.start')}<small>{likelyJob.title || likelyJob.id}</small></span>
            </Button>
            <Button look="quiet" onClick={() => onGo('clock')}>{t('home.otherJob')} <ChevronRight size={18} aria-hidden="true" /></Button>
          </>
        ) : (
          <Button look={startLook} big className={startClass} onClick={() => onGo('clock')}>
            <LogIn size={26} aria-hidden="true" /> {t('clock.start')}
          </Button>
        ))}
        {state.status === 'in' && (
          <>
            <ConfirmButton look="primary" again={t('home.tapAgainOut')} onConfirm={() => void press('stop')}>
              <LogOut size={24} aria-hidden="true" /> {t('clock.stop')}
            </ConfirmButton>
            <div className="pair">
              <Button big onClick={() => void press('break')}><Coffee size={22} aria-hidden="true" /> {t('clock.takeBreak')}</Button>
              <Button big onClick={() => onGo('clock')}><Repeat size={22} aria-hidden="true" /> {t('clock.switch')}</Button>
            </div>
          </>
        )}
        {state.status === 'break' && (oldBreak
          ? <Button look="primary" big className="btn-huge" onClick={() => onGo('clock')}>{t('home.openClock')}</Button>
          : (
            <>
              <Button look="primary" big className="btn-huge" onClick={() => void press('resume')}><LogIn size={26} aria-hidden="true" /> {t('clock.resume')}</Button>
              <ConfirmButton again={t('home.tapAgainOut')} onConfirm={() => void press('stop')}><LogOut size={22} aria-hidden="true" /> {t('clock.doneForDay')}</ConfirmButton>
            </>
          ))}

        <MissedPunch field={field} />
        {state.status === 'in' && beganEarlier(state, now) && <Button big onClick={() => onGo('clock')}>{t('clock.forgotOut')} <ChevronRight size={18} aria-hidden="true" /></Button>}
        {way}
        <HandInPunches punches={field.punches} now={now} />
        <ClockNotes field={field} now={now} plain />
        {signedIn && <LateNote late={lateForToday(field.late, now)} />}

        {signedIn && (
          <p className="timecard-week">
            {t('home.week')}: <strong>{format.hours(weekHours)}</strong> {weekLooks && <LookBadge />}
            <span>{t(officeDiffers ? 'office.differs' : officeElsewhere ? 'office.counted' : 'home.countedHere')}</span>
          </p>
        )}
        {signedIn && field.officeWord === 'unreached' && <p className="timecard-week"><span>{t('office.unreached')}</span></p>}
        {signedIn && Boolean(field.office?.todayHours || field.office?.weekHours) && field.office && (
          <p className="timecard-week">{t('home.officeHours', { today: format.hours(field.office.todayHours ?? 0), week: format.hours(field.office.weekHours ?? 0) })}</p>
        )}
        {notTakenYet(field.punches, now).length === 0 && <HandIn records={field.punches} kind="clock" />}
      </section>

      <div className="tiles">
        {TILES.map(({ icon, title, sub, main, count, go }) => (
          <Tile key={title} icon={icon} title={t(title)} sub={t(sub)} main={main} count={count} onClick={go} />
        ))}
      </div>
      {today && <p className="help log-line">{t('home.logToday', { job: jobName(today.form.job) })} <StateBadge state={today.state} /></p>}
      {!signedIn && <p className="help">{t(logHidden ? 'log.hidden' : 'unsigned.log')}</p>}

      {signedIn && (answered.length > 0 || open.length > 0) && (
        <section className="group">
          <div className="group-head">
            <h2>{t(answered.length ? 'home.answers' : 'home.requests')}</h2>
            <Button look="quiet" onClick={() => onAsk('mine')}>{t('home.allRequests')} <ChevronRight size={18} aria-hidden="true" /></Button>
          </div>
          {(answered.length ? answered : open).slice(0, 2).map((request) => <MyRequest key={request.id} request={request} />)}
        </section>
      )}

      {signedIn && (
        <Card title={t('home.jobs')}>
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
        </Card>
      )}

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
      <OlderRecords older={field.older} />
    </div>
  );
};

export default HomeScreen;
