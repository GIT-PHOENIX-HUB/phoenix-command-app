import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Clock, Coffee, LogIn, LogOut, MapPinOff, Repeat, Sunrise } from 'lucide-react';
import { OFFICE_FLAGS } from '../api/contracts.ts';
import type { Problem } from '../api/errors.ts';
import ClockNotes from '../components/ClockNotes';
import ConfirmButton from '../components/ConfirmButton';
import JobPicker from '../components/JobPicker';
import LateNote from '../components/LateNote';
import MissedPunch from '../components/MissedPunch';
import { Button, Card, CopyButton, HandIn, HandInPunches, LookBadge, Message, OnlyHereNote, ProblemDetail, StateBadge } from '../components/ui';
import { cleanJob, jobName } from '../field/job.ts';
import { lateOnDay } from '../field/late.ts';
import { beganEarlier, breakNeedsAnswer, mondayOf, needsLook, weekDays, weekPunches } from '../field/timeclock.ts';
import type { ClockAction, ClockState } from '../field/timeclock.ts';
import type { JobRef, Punch } from '../field/types.ts';
import { dayStart } from '../field/worktime.ts';
import { useLanguage } from '../i18n/LanguageContext';
import { punchText, REASON_TEXT } from '../i18n/record.ts';
import type { TextKey } from '../i18n/translations.ts';
import { useNow } from '../state/browser.ts';
import type { Field } from '../state/useField.ts';

export const STATUS_TEXT: Record<ClockState['status'], TextKey> = { out: 'clock.out', in: 'clock.in', break: 'clock.break' };

/** The last punch that is only in the open app: a full phone did not keep it and the office does not have it. */
export const notSaved = (field: Field): Punch | null => field.unkept.filter((punch) => punch.state !== 'stored').at(-1) ?? null;

export const ClockFace: React.FC<{ state: ClockState; unsaved?: Punch | null }> = ({ state, unsaved = null }) => {
  const { t, format } = useLanguage();
  if (unsaved) {
    return (
      <div className="face face-unsaved">
        <p className="face-status" role="status">{t('clock.notSaved')}</p>
        <p className="face-job">{t(REASON_TEXT[unsaved.reason])}: {format.dayTime(unsaved.at)}</p>
        <p>{t('clock.notSavedHelp')}</p>
      </div>
    );
  }
  return (
    <div className={`face face-${state.status}`}>
      <p className="face-status" role="status">{t(STATUS_TEXT[state.status])}</p>
      {state.job && <p className="face-job">{jobName(state.job)}</p>}
      {state.since && state.status !== 'out' && <p>{t('clock.since', { time: breakNeedsAnswer(state, new Date()) || beganEarlier(state, new Date()) ? format.dayTime(state.since) : format.time(state.since) })}</p>}
    </div>
  );
};

const LOOK_TEXT = (punch: Punch): TextKey => (
  punch.state === 'held' ? 'look.held' : punch.look === 'clock' ? 'look.clock' : punch.look === 'missed' ? 'look.missed' : punch.claim === 'not_mine' ? 'look.notMine' : punch.claimSent === 'not_asked' ? 'look.notAsked' : 'look.office'
);

const LATE_LOOK_TEXT = (look: Punch['look']): TextKey => (look === 'clock' ? 'look.clock' : look === 'missed' ? 'look.missed' : 'look.office');

/** What a punch carries besides its time, and whether the office said it kept that. */
const Marks: React.FC<{ punch: Punch; signedIn: boolean }> = ({ punch, signedIn }) => {
  const { t } = useLanguage();
  const atOffice = punch.state === 'stored';
  const kept = (name: string) => (atOffice ? ` ${t(punch.officeFlags?.includes(name) ? 'mark.kept' : 'mark.notConfirmed')}` : '');
  // Once it is at the office, the answer shown is the one that went with it.
  const said = atOffice ? punch.claimSent ?? punch.claim : punch.claim;
  const answerLost = atOffice && punch.claim !== undefined && punch.claimSent !== undefined && punch.claim !== punch.claimSent;
  return (
    <>
      {punch.noPlace && (
        <span className="mark-line"><MapPinOff size={16} aria-hidden="true" /> {t(punch.noPlace === 'denied' ? 'mark.noPlaceDenied' : 'mark.noPlace')}{kept(OFFICE_FLAGS.noPlace)}</span>
      )}
      {signedIn && punch.unsigned && (
        <span className="mark-line">
          {t(said === 'mine' ? 'mark.unsignedMine' : said === 'not_mine' ? 'mark.unsignedNotMine' : said === 'not_asked' ? 'mark.unsignedNotAsked' : 'unsigned.added')}{kept(OFFICE_FLAGS.withoutSignIn)}
        </span>
      )}
      {signedIn && answerLost && (
        <span className="look-line">{t(punch.claim === 'mine' ? 'mark.answerLostMine' : 'mark.answerLostNotMine')}</span>
      )}
    </>
  );
};

/** What the office has instead of the punch it did not take. */
const OfficeHas: React.FC<{ problem: Problem }> = ({ problem }) => {
  const { t, format } = useLanguage();
  if (problem.office === undefined) return null;
  if (problem.office === null) return <p><strong>{t('office.none')}</strong></p>;
  const { action, at, job } = problem.office;
  const what = [t(action === 'in' ? 'reason.shift_start' : 'reason.shift_end'), format.dayTime(at), job].filter(Boolean).join(' - ');
  return <p><strong>{t('office.has', { what })}</strong></p>;
};

const LateLine: React.FC = () => {
  const { t } = useLanguage();
  return <span className="late-line"><Clock size={16} aria-hidden="true" /> {t('late.badge')}</span>;
};

/** Opens in front of the worker, wherever on the screen the button was, and is read aloud first. */
const PickerTitle: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView({ block: 'start' });
  }, []);
  return <h2 ref={title} tabIndex={-1} className="picker-title">{children}</h2>;
};

interface ClockScreenProps {
  field: Field;
  /** Told whether last week is on the screen: its hours are the phone's own. */
  onLastWeek?: (shown: boolean) => void;
  scheduled: JobRef[];
  recent: JobRef[];
}

const ClockScreen: React.FC<ClockScreenProps> = ({ field, scheduled, recent, onLastWeek }) => {
  const { t, format } = useLanguage();
  const now = useNow(5_000);
  const { state } = field;
  const signedIn = field.visit === null;
  const [job, setJob] = useState<JobRef | null>(null);
  const [moving, setMoving] = useState(false);
  const [fresh, setFresh] = useState(false);

  /** 0 is this week, and the clock works. 1 is last week, to look at only. */
  const [back, setBack] = useState<0 | 1>(0);
  /** How often the worker pressed on without a job. */
  const [noJob, setNoJob] = useState(0);

  const last = back === 1;
  // Before the screen is painted, so the green line is never seen over last week.
  useLayoutEffect(() => {
    onLastWeek?.(last);
    return () => onLastWeek?.(false);
  }, [last, onLastWeek]);
  const days = weekDays(field.punches, now, back);
  const monday = mondayOf(now, back);
  const week = weekPunches(field.punches, now, back).reverse();
  const total = days.reduce((sum, day) => sum + day.hours, 0);
  const looks = days.reduce((sum, day) => sum + day.looks, 0);
  const lateSince = (from: Date) => field.late.filter((punch) => new Date(punch.at) >= from);
  const late = last ? lateSince(monday).filter((punch) => new Date(punch.at) < mondayOf(now)) : lateSince(monday);
  const lastHasOne = !last && signedIn && (lateSince(mondayOf(now, 1)).length > late.length || weekDays(field.punches, now, 1).some((day) => day.looks > 0));
  const lateIds = new Set(late.map((punch) => punch.id));
  const lateElsewhere = late.filter((punch) => !punch.here).sort((one, other) => Date.parse(other.at) - Date.parse(one.at));
  const oldBreak = breakNeedsAnswer(state, now);
  const earlier = beganEarlier(state, now);

  const press = async (action: ClockAction, onJob?: JobRef | null) => {
    if (await field.press(action, onJob)) {
      setMoving(false);
      setFresh(false);
      setJob(null);
      setNoJob(0);
      document.getElementById('main')?.focus({ preventScroll: true }); // The pressed button is gone.
    }
    window.scrollTo(0, 0); // The new status is the answer to the press, or the words on why there is none.
  };
  /** Always open to press: a pale button that does nothing says nothing. */
  const withJob = (action: ClockAction) => {
    if (chosen) void press(action, chosen);
    else setNoJob((times) => times + 1);
  };

  const lastDates = t('clock.lastWeekDates', { first: format.dayMonth(monday), last: format.dayMonth(dayStart(monday, 6)) });
  const copy = () => [
    ...(last ? [lastDates] : []),
    ...[...week].reverse().map((punch) => punchText(punch, t, format)),
    ...(signedIn ? [`${t('clock.total')}: ${format.hours(total)}${looks ? ` (${t('look.badge')})` : ''}`] : []),
  ].join('\n');

  const picker = <JobPicker value={job} onChange={(next) => { setJob(next); setNoJob(0); }} scheduled={scheduled} recent={recent} missing={noJob} />;
  const chosen = cleanJob(job);

  return (
    <div className="screen">
      <h1>{t('clock.title')}</h1>
      <HandInPunches punches={field.punches} now={now} />
      <div className="columns">
        <Card className="clock-card">
          <ClockFace state={state} unsaved={notSaved(field)} />
          <ClockNotes field={field} now={now} />

          {state.status === 'out' && (
            <>
              <h2>{t('job.choose')}</h2>
              {picker}
              <Button look="primary" big onClick={() => withJob('start')}>
                <LogIn size={22} aria-hidden="true" /> {t('clock.start')}
              </Button>
            </>
          )}

          {state.status === 'in' && fresh && (
            <>
              <PickerTitle>{t('clock.restartTitle')}</PickerTitle>
              <p>{t('clock.restartHelp')}</p>
              {picker}
              <Button look="primary" big onClick={() => withJob('restart')}>
                <Sunrise size={22} aria-hidden="true" /> {t('clock.restart')}
              </Button>
              <Button big onClick={() => { setFresh(false); setJob(null); setNoJob(0); }}>{t('clock.cancel')}</Button>
            </>
          )}

          {state.status !== 'out' && moving && !fresh && (
            <>
              <PickerTitle>{t('job.choose')}</PickerTitle>
              {picker}
              <Button
                look="primary"
                big
                onClick={() => withJob(state.status === 'in' ? 'switch' : 'resume')}
              >
                <Repeat size={22} aria-hidden="true" /> {t('clock.switchTo')}
              </Button>
              <Button big onClick={() => { setMoving(false); setJob(null); setNoJob(0); }}>{t('clock.cancel')}</Button>
            </>
          )}

          {state.status === 'in' && !moving && !fresh && (
            <>
              {earlier && <h2>{t('clock.stillWorking')}</h2>}
              <Button big onClick={() => void press('break')}>
                <Coffee size={22} aria-hidden="true" /> {t('clock.takeBreak')}
              </Button>
              <Button big onClick={() => setMoving(true)}>
                <Repeat size={22} aria-hidden="true" /> {t('clock.switch')}
              </Button>
              <ConfirmButton look="primary" again={t('home.tapAgainOut')} onConfirm={() => void press('stop')}>
                <LogOut size={22} aria-hidden="true" /> {t('clock.stop')}
              </ConfirmButton>
              {earlier && (
                <>
                  <h2>{t('clock.restartTitle')}</h2>
                  <Button big onClick={() => { setFresh(true); setJob(null); }}>
                    <Sunrise size={22} aria-hidden="true" /> {t('clock.forgotOut')}
                  </Button>
                </>
              )}
            </>
          )}

          {oldBreak && !moving && (
            <>
              <Message tone="warn">{t('clock.oldBreak', { time: format.dayTime(state.since!) })}</Message>
              <Button big onClick={() => void press('stop')}>
                <LogOut size={22} aria-hidden="true" /> {t('clock.oldBreakDone')}
              </Button>
              <Button big onClick={() => void press('missed')}>
                <Repeat size={22} aria-hidden="true" /> {t('clock.oldBreakMissed')}
              </Button>
              <Button big onClick={() => void press('resume')}>
                <LogIn size={22} aria-hidden="true" /> {t('clock.oldBreakNow')}
              </Button>
            </>
          )}

          {state.status === 'break' && !oldBreak && !moving && (
            <>
              <Button look="primary" big onClick={() => void press('resume')}>
                <LogIn size={22} aria-hidden="true" /> {t('clock.resume')}
              </Button>
              <Button big onClick={() => setMoving(true)}>
                <Repeat size={22} aria-hidden="true" /> {t('clock.resumeOther')}
              </Button>
              <ConfirmButton again={t('home.tapAgainOut')} onConfirm={() => void press('stop')}>
                <LogOut size={22} aria-hidden="true" /> {t('clock.doneForDay')}
              </ConfirmButton>
            </>
          )}
          {/* Not beside a choice that is already open. */}
          {!moving && !fresh && <MissedPunch field={field} />}
          <p className="help">{t('clock.privacy')}</p>
        </Card>

        <div>
          {signedIn && (
            <div className="seg week-pick" role="group" aria-label={t('clock.whichWeek')}>
              <button type="button" aria-pressed={!last} onClick={() => setBack(0)}>{t('clock.week')}</button>
              <button type="button" aria-pressed={last} onClick={() => setBack(1)}>
                {lastHasOne && <Clock size={18} aria-hidden="true" />} {t('clock.lastWeek')}
              </button>
            </div>
          )}
          {lastHasOne && <p className="late-line"><Clock size={16} aria-hidden="true" /> {t('late.lastWeek')}</p>}
          {signedIn && <Card title={last ? lastDates : t('clock.week')}>
            {last && <Message tone="warn">{t('clock.lastWeekOwn')}</Message>}
            <ol className="week">
              {days.map((day) => ({ ...day, late: lateOnDay(late, day.date).length > 0 })).map((day) => (
                <li key={day.date.toISOString()} className={`${day.today ? 'today' : day.ahead ? 'ahead' : ''}${day.late ? ' late' : ''}`.trim()}>
                  <span>{format.weekday(day.date)}</span>
                  {day.looks > 0 && <LookBadge />}
                  <strong>{day.ahead ? '' : format.hours(day.hours)}</strong>
                  {day.late && <LateLine />}
                </li>
              ))}
              <li className="week-total">
                <span>{t('clock.total')}</span>
                {looks > 0 && <LookBadge />}
                <strong>{format.hours(total)}</strong>
              </li>
            </ol>
            {looks > 0 && <Message tone="warn">{t('look.help')}</Message>}
            <LateNote late={late} />
            {!last && <p className="help">{t('home.countedHere')}</p>}
          </Card>}

          <Card title={t(!signedIn ? 'unsigned.punches' : last ? 'clock.punchesLast' : 'clock.punches')}>
            {!last && <HandIn records={field.punches} kind="clock" />}
            {!last && <OnlyHereNote count={field.onlyHere} lasting={field.lasting} />}
            {!last && field.punches.some((punch) => punch.state === 'received') && (
              <Message tone="info">
                <p>{t('state.receivedHelp')}</p>
                {signedIn && <Button look="quiet" onClick={() => void field.sendUnstored('punches')}>{t('state.sendAgain')}</Button>}
              </Message>
            )}
            {lateElsewhere.length > 0 && (
              <ul className="rows late-elsewhere">
                {lateElsewhere.map((punch) => (
                  <li key={punch.id}>
                    <div className="row-top">
                      <strong>{format.dayTime(punch.at)}</strong>
                      <StateBadge state="stored" />
                    </div>
                    {punch.strong && <span className="look-line">{t(LATE_LOOK_TEXT(punch.look))}</span>}
                    <LateLine />
                    <span>{t(REASON_TEXT[punch.reason])}{punch.job && `: ${jobName(punch.job)}`}</span>
                    <span className="help">{t('late.elsewhere')}</span>
                  </li>
                ))}
              </ul>
            )}
            {week.length === 0 ? <p>{t(!signedIn ? 'unsigned.punchesNone' : last ? 'clock.punchesNoneLast' : 'clock.punchesNone')}</p> : (
              <>
                <ul className="rows">
                  {week.map((punch) => (
                    <li key={punch.id}>
                      <div className="row-top">
                        <strong>{format.dayTime(punch.at)}</strong>
                        <StateBadge state={punch.state} />
                      </div>
                      {needsLook(punch)
                        ? <span className="look-line">{t(LOOK_TEXT(punch))}</span>
                        : late.filter(({ id, strong }) => id === punch.id && strong).map(({ id, look }) => <span key={id} className="look-line">{t(LATE_LOOK_TEXT(look))}</span>)}
                      {lateIds.has(punch.id) && <LateLine />}
                      <span>{t(REASON_TEXT[punch.reason])}{punch.job && `: ${jobName(punch.job)}`}</span>
                      {punch.officeTime && (
                        <span className="help">{t('state.officeTime', { time: format.dayTime(punch.officeTime) })}</span>
                      )}
                      <Marks punch={punch} signedIn={signedIn} />
                      {punch.state === 'waiting' && punch.problem?.kind === 'missing' && <span className="help">{t('clock.noRoute')}</span>}
                      {punch.state === 'refused' && punch.problem && (
                        <div className="refused">
                          <p>{t('state.refusedHelp')}</p>
                          <OfficeHas problem={punch.problem} />
                          <ProblemDetail problem={punch.problem} />
                          {!last && <Button look="quiet" onClick={() => void field.sendAgain(punch.id)}>{t('problem.retry')}</Button>}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
                <CopyButton big text={copy}>{t('clock.copy')}</CopyButton>
              </>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
};

export default ClockScreen;
