import React, { useState } from 'react';
import { Clock, Coffee, LogIn, LogOut, MapPinOff, Repeat, Sunrise } from 'lucide-react';
import { OFFICE_FLAGS } from '../api/contracts.ts';
import type { Problem } from '../api/errors.ts';
import ClockNotes from '../components/ClockNotes';
import ConfirmButton from '../components/ConfirmButton';
import JobPicker from '../components/JobPicker';
import type { ScheduleState } from '../components/JobPicker';
import LateNote from '../components/LateNote';
import MissedPunch from '../components/MissedPunch';
import { Button, Card, CopyButton, HandIn, HandInPunches, LookBadge, Message, ProblemDetail, StateBadge } from '../components/ui';
import { cleanJob, jobName } from '../field/job.ts';
import { lateOnDay } from '../field/late.ts';
import { officeChanges, officeDoubts, shownHours } from '../field/officehours.ts';
import type { OfficeChange } from '../field/officehours.ts';
import { beganEarlier, breakNeedsAnswer, needsLook, notTakenYet, weekDays } from '../field/timeclock.ts';
import type { ClockAction, ClockState } from '../field/timeclock.ts';
import type { JobRef, Punch } from '../field/types.ts';
import { dayStart, weekStart } from '../field/worktime.ts';
import { useLanguage } from '../i18n/LanguageContext';
import { DOUBT_TEXT, punchText, REASON_TEXT } from '../i18n/record.ts';
import type { TextKey } from '../i18n/translations.ts';
import { useNow } from '../state/browser.ts';
import type { Field } from '../state/useField.ts';
import { useShown } from '../state/useShown.ts';

export const STATUS_TEXT: Record<ClockState['status'], TextKey> = { out: 'clock.out', in: 'clock.in', break: 'clock.break' };

/** The last punch that is only in the open app: a full phone did not keep it and the office does not have it. */
export const notSaved = (field: Field): Punch | null => field.unkept.filter((punch) => punch.state !== 'stored').at(-1) ?? null;

export const ClockFace: React.FC<{ state: ClockState; unsaved?: Punch | null }> = ({ state, unsaved = null }) => {
  const { t, format } = useLanguage();
  // Always three lines of one height, so the buttons below never move. What does not fit is said in full below them.
  const job = unsaved ? `${t(REASON_TEXT[unsaved.reason])}: ${format.dayTime(unsaved.at)}` : state.job ? jobName(state.job) : '';
  const since = !unsaved && state.since && state.status !== 'out'
    ? t('clock.since', { time: breakNeedsAnswer(state, new Date()) || beganEarlier(state, new Date()) ? format.dayTime(state.since) : format.time(state.since) }) : '';
  return (
    <div className={`face face-${unsaved ? 'unsaved' : state.status}`}>
      <p className="face-status">{t(unsaved ? 'clock.notSaved' : STATUS_TEXT[state.status])}</p>
      <p className="face-job">{job || '\u00a0'}</p>
      <p className="face-since">{since || '\u00a0'}</p>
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

const CHANGE_TEXT: Record<OfficeChange['change'], TextKey> = { aside: 'office.aside', changed: 'office.changed', added: 'office.added' };

const MINUTE_MS = 60_000;

interface ClockScreenProps {
  field: Field;
  /** What is still to be sent, and why. It stands below the buttons, so it moves none of them when it comes and goes. */
  way: React.ReactNode;
  /** Whether today's schedule has been read. */
  schedule: ScheduleState;
  scheduled: JobRef[];
  recent: JobRef[];
}

const ClockScreen: React.FC<ClockScreenProps> = ({ field, way, schedule, scheduled, recent }) => {
  const { t, format } = useLanguage();
  const now = useNow(5_000);
  const { state } = field;
  const signedIn = field.visit === null;
  const [job, setJob] = useState<JobRef | null>(null);
  const [moving, setMoving] = useState(false);
  const [fresh, setFresh] = useState(false);

  const shown = shownHours(field.punches, field.listed, now);
  const dayHours = (at: Date) => format.hours(shown.between(dayStart(at), dayStart(at, 1)));
  const days = weekDays(field.punches, now).map((day) => {
    const next = dayStart(day.date, 1);
    return { ...day, here: day.hours, hours: shown.between(day.date, next), differs: shown.differs(day.date, next) };
  });
  const doubts = officeDoubts(field.punches, field.listed, now);
  /** Why the office does not simply count that day, each reason once. */
  const doubtsOn = (day: Date) => [...new Set(doubts.filter(({ at }) => dayStart(new Date(at)).getTime() === day.getTime()).map(({ why }) => why))];
  const monday = weekStart(now);
  // In the order they were pressed. A changed clock can give one an earlier time than the one before it.
  const firstThisWeek = field.punches.findIndex((punch) => new Date(punch.at) >= monday);
  const week = firstThisWeek < 0 ? [] : field.punches.slice(firstThisWeek).reverse();
  const total = days.reduce((sum, day) => sum + day.hours, 0);
  const looks = days.reduce((sum, day) => sum + day.looks, 0);
  const late = field.late.filter((punch) => new Date(punch.at) >= monday);
  const lateIds = new Set(late.map((punch) => punch.id));
  const lateElsewhere = late.filter((punch) => !punch.here).sort((one, other) => Date.parse(other.at) - Date.parse(one.at));
  const changes = officeChanges(field.punches, field.listed).filter((punch) => new Date(punch.at) >= monday);
  const changeOf = new Map(changes.map((punch) => [punch.id, punch]));
  const changedElsewhere = changes.filter((punch) => !punch.here).reverse();
  /** What the office did to a punch, and the hours that count now. */
  const changeText = ({ change, at }: OfficeChange) => t(CHANGE_TEXT[change], { hours: dayHours(new Date(at)) });
  const oldBreak = breakNeedsAnswer(state, now);
  const earlier = beganEarlier(state, now);
  const held = useShown(field, 'on-clock', String(oldBreak));

  const press = async (action: ClockAction, onJob?: JobRef | null) => {
    if (await field.press(action, onJob)) {
      setMoving(false);
      setFresh(false);
      setJob(null);
      window.scrollTo(0, 0); // The new status is the answer to the press.
    }
  };

  const copy = () => [
    ...[...week].reverse().map((punch) => {
      const change = changeOf.get(punch.id);
      return punchText(punch, t, format) + (change ? ` (${changeText(change)})` : '');
    }),
    ...(signedIn ? [`${t('clock.total')}: ${format.hours(total)}${looks ? ` (${t('look.badge')})` : ''}`] : []),
  ].join('\n');

  const picker = <JobPicker value={job} onChange={setJob} scheduled={scheduled} recent={recent} schedule={schedule} />;
  const chosen = cleanJob(job);

  return (
    <div className="screen">
      <h1>{t('clock.title')}</h1>
      <div className="columns" onClickCapture={held}>
        <Card className={`clock-card${field.settling ? ' settling' : ''}`}>
          <ClockFace state={state} unsaved={notSaved(field)} />

          {state.status === 'out' && (
            <>
              <h2>{t('job.choose')}</h2>
              {picker}
              <Button look="primary" big disabled={!chosen} onClick={() => void press('start', chosen)}>
                <LogIn size={22} aria-hidden="true" /> {t('clock.start')}
              </Button>
            </>
          )}

          {state.status === 'in' && fresh && (
            <>
              <h2>{t('clock.restartTitle')}</h2>
              <p>{t('clock.restartHelp')}</p>
              {picker}
              <Button look="primary" big disabled={!chosen} onClick={() => void press('restart', chosen)}>
                <Sunrise size={22} aria-hidden="true" /> {t('clock.restart')}
              </Button>
              <Button big onClick={() => { setFresh(false); setJob(null); }}>{t('clock.cancel')}</Button>
            </>
          )}

          {state.status !== 'out' && moving && !fresh && (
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

          {state.status === 'in' && !moving && !fresh && (
            <>
              <Button big onClick={() => void press('break')}>
                <Coffee size={22} aria-hidden="true" /> {t('clock.takeBreak')}
              </Button>
              <Button big onClick={() => setMoving(true)}>
                <Repeat size={22} aria-hidden="true" /> {t('clock.switch')}
              </Button>
              <ConfirmButton look="primary" again={t('home.tapAgainOut')} onConfirm={() => void press('stop')}>
                <LogOut size={22} aria-hidden="true" /> {t('clock.stop')}
              </ConfirmButton>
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
          <MissedPunch field={field} />
          {state.status === 'in' && !moving && !fresh && earlier && (
            <>
              <h2>{t('clock.restartTitle')}</h2>
              <Button big onClick={() => { setFresh(true); setJob(null); }}>
                <Sunrise size={22} aria-hidden="true" /> {t('clock.forgotOut')}
              </Button>
            </>
          )}
          {way}
          <ClockNotes field={field} now={now} />
          <HandInPunches punches={field.punches} now={now} calm={false} />
          <p className="help">{t('clock.privacy')}</p>
          {notTakenYet(field.punches, now).length === 0 && <HandIn records={field.punches} kind="clock" />}
        </Card>

        <div>
          {signedIn && <Card title={t('clock.week')}>
            <ol className="week">
              {days.map((day) => ({ ...day, late: lateOnDay(late, day.date).length > 0 })).map((day) => (
                <li key={day.date.toISOString()} className={`${day.today ? 'today' : day.ahead ? 'ahead' : ''}${day.late ? ' late' : ''}${day.differs ? ' differs' : ''}`.trim()}>
                  <span>{format.weekday(day.date)}</span>
                  {day.looks > 0 && <LookBadge />}
                  <strong>{day.ahead ? '' : format.hours(day.hours)}</strong>
                  {day.late && <LateLine />}
                  {day.differs && <span className="office-line">{t('office.dayDiffers', { hours: format.hours(day.here) })}</span>}
                  {doubtsOn(day.date).map((why) => <span key={why} className="office-line">{t(DOUBT_TEXT[why])}</span>)}
                </li>
              ))}
              <li className="week-total">
                <span>{t('clock.total')}</span>
                {looks > 0 && <LookBadge />}
                <strong>{format.hours(total)}</strong>
              </li>
            </ol>
            {field.officeWord === 'unreached' && <Message tone="info">{t('office.unreached')}</Message>}
            {looks > 0 && <Message tone="warn">{t('look.help')}</Message>}
            <LateNote late={late} />
            <p className="help">{t(days.some((day) => day.differs) ? 'office.differs' : shown.elsewhere(monday, dayStart(monday, 7)) ? 'office.counted' : 'home.countedHere')}</p>
          </Card>}

          <Card title={t(signedIn ? 'clock.punches' : 'unsigned.punches')}>
            {field.punches.some((punch) => punch.state === 'received') && (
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
            {changedElsewhere.length > 0 && (
              <ul className="rows late-elsewhere">
                {changedElsewhere.map((punch) => (
                  <li key={punch.id}>
                    <div className="row-top">
                      <strong>{format.dayTime(punch.at)}</strong>
                      <StateBadge state="stored" />
                    </div>
                    <span className="office-line">{changeText(punch)}</span>
                    <span>{t(REASON_TEXT[punch.reason])}{punch.job && `: ${jobName(punch.job)}`}</span>
                    {punch.change !== 'added' && <span className="help">{t('late.elsewhere')}</span>}
                  </li>
                ))}
              </ul>
            )}
            {week.length === 0 ? <p>{t(signedIn ? 'clock.punchesNone' : 'unsigned.punchesNone')}</p> : (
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
                      {[changeOf.get(punch.id)].map((change) => change && (
                        <React.Fragment key={change.id}>
                          <span className="office-line">{changeText(change)}</span>
                          {change.change === 'changed' && Math.abs(Date.parse(change.at) - Date.parse(punch.at)) >= MINUTE_MS && (
                            <span className="help">{t('state.officeTime', { time: format.dayTime(change.at) })}</span>
                          )}
                        </React.Fragment>
                      ))}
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
                          <Button look="quiet" onClick={() => void field.sendAgain(punch.id)}>{t('problem.retry')}</Button>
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
