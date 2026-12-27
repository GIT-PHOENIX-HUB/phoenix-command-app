import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CircleCheck, CloudOff, Send, Smartphone, TriangleAlert } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';
import { REASON_TEXT, punchText, punchesText, wayText } from '../i18n/record.ts';
import type { LogForm } from '../field/types.ts';
import { isStarted } from '../field/log.ts';
import { ANSWER_MS } from '../field/steady.ts';
import type { Field, Notice } from '../state/useField.ts';
import ConfirmButton from './ConfirmButton';
import { Button, CopyButton, ProblemDetail, STATE_TEXT, problemKey } from './ui';

const NOTICE_TEXT: Record<Notice, TextKey> = {
  already_in: 'clock.rule.already_in',
  already_out: 'clock.rule.already_out',
  same_job: 'clock.rule.same_job',
  job_needed: 'clock.rule.job_needed',
  too_soon: 'clock.rule.too_soon',
  device_full: 'sync.deviceFull',
  place_denied: 'clock.placeDenied',
  place_failed: 'clock.placeFailed',
  not_taken: 'clock.notTaken',
};

/** The word about the location comes seconds after the press, and is no answer to it. */
const aboutPlace = (notice: Notice): boolean => notice === 'place_denied' || notice === 'place_failed';

const NoticeRow: React.FC<{ notice: Notice; onOk: () => void }> = ({ notice, onOk }) => {
  const { t } = useLanguage();
  return (
    <div className={`sync-row ${aboutPlace(notice) ? 'sync-note' : 'sync-alert'}`}>
      <p>{t(NOTICE_TEXT[notice])}</p>
      <Button look="quiet" onClick={onOk}>{t('sync.ok')}</Button>
    </div>
  );
};

/**
 * The answer to a press on the screens with the clock's buttons. It stands over the page just above the bottom menu, so it
 * is in view wherever the page is scrolled to, and moves no button. It goes with OK, the next press, or by itself.
 */
export const PressAnswer: React.FC<{ field: Field }> = ({ field: { said, clearNotice } }) => {
  const bar = useRef<HTMLDivElement>(null);
  /** At the end of the page, so the last button there can be scrolled out from under the bar. It stays, so nothing moves when the bar goes. */
  const [room, setRoom] = useState(0);
  const answer = said && !aboutPlace(said.notice) ? said : null;
  useLayoutEffect(() => {
    if (answer) setRoom((kept) => Math.max(kept, bar.current?.offsetHeight ?? 0));
  }, [answer]);
  // Every answer is an object of its own, so the same words said again get their whole time.
  useEffect(() => {
    if (!answer) return undefined;
    const timer = setTimeout(clearNotice, ANSWER_MS);
    return () => clearTimeout(timer);
  }, [answer, clearNotice]);
  return (
    <div style={{ height: room }}>
      <div ref={bar} className="press-answer" aria-live="polite">
        {answer && <NoticeRow notice={answer.notice} onOk={clearNotice} />}
      </div>
    </div>
  );
};

/**
 * `way`: the screens with the clock's buttons have it below them, because every row in it comes and goes by itself or
 * changes its height, and nothing above those buttons may. The answer to a press is not in it: see `PressAnswer`.
 * `lost`: what a full phone lost is said above those buttons, because no other record of those hours may be left. It is
 * there when the app opens and goes with the worker's own word, asked for twice, after which no press is taken for a moment.
 */
export type SyncPart = 'all' | 'way' | 'lost';

/** What is still on this phone, when it is at the office, and the one thing to press about it. */
const SyncBar: React.FC<{
  field: Field;
  draft: LogForm;
  onSignIn: () => void;
  /** The screen shows hours the office has not been asked about, so the all-clear is not said over them. */
  unchecked?: boolean;
  part?: SyncPart;
}> = ({ field, draft, onSignIn, unchecked = false, part = 'all' }) => {
  const { t, format } = useLanguage();
  const { way, sending, locating, stoppedBy, said, unkept } = field;
  // Each line says how far the punch got, in the office's own answer or none.
  const lost = unkept.map((punch) => `${punchText(punch, t, format)} - ${t(STATE_TEXT[punch.state === 'needs_place' ? 'waiting' : punch.state])}`).join('\n');
  const allStored = unkept.every((punch) => punch.state === 'stored');
  const mustSignIn = way.says === 'waiting' && stoppedBy?.kind === 'signin';
  const allThere = way.says === 'atOffice';
  const done = allThere && !unchecked;
  const Icon = done ? CircleCheck : way.says.startsWith('noSignal') ? CloudOff : way.says === 'notStored' ? TriangleAlert : Smartphone;
  const trouble = way.says === 'waiting' && !sending && stoppedBy;

  // A lost punch has a line of its own, above whatever else there is to say.
  let line = way.says === 'lost' || (allThere && unchecked) ? '' : wayText(way, t);
  if (allThere && isStarted(draft)) line = `${line} ${t('way.draft')}`.trim();
  if (locating) line = t('sync.locating');
  else if (way.says === 'waiting' && sending) line = `${t('sync.sending')} ${line}`;

  const lostRow = way.lost > 0 && (
    <div className="sync-row sync-way sync-alert sync-lost">
      <div>
        <p><TriangleAlert size={20} aria-hidden="true" /> {t('way.lost', { what: punchesText(way.lost, t) })}</p>
        <p className="unkept-list">
          {[
            ...field.lost.map((punch) => [t(REASON_TEXT[punch.reason]), format.dayTime(punch.at), punch.job].filter(Boolean).join(' - ')),
            ...(field.lostMore > 0 ? [t('way.lostMore', { what: punchesText(field.lostMore, t) })] : []),
          ].join('\n')}
        </p>
      </div>
      <ConfirmButton look="dark" steady again={t('way.lostAgain')} onConfirm={field.toldOffice}>{t('way.lostTold')}</ConfirmButton>
    </div>
  );
  if (part === 'lost') return lostRow && <div className="sync sync-tall" aria-live="polite">{lostRow}</div>;

  return (
    <div className={`sync${part === 'way' ? ' sync-below' : ''}${way.lost > 0 || unkept.length > 0 ? ' sync-tall' : ''}`} aria-live="polite">
      {unkept.length > 0 && (
        <div className={`sync-row ${allStored ? 'sync-note' : 'sync-alert'} sync-unkept`}>
          <div>
            <p>{t(allStored ? 'sync.unkeptStored' : 'sync.unkept')}</p>
            <p className="unkept-list">{lost}</p>
          </div>
          <CopyButton look="dark" text={() => lost}>{t('sync.copy')}</CopyButton>
          <Button look="dark" onClick={() => void field.keepAgain()}>{t('sync.keepAgain')}</Button>
        </div>
      )}
      {said && (part === 'all' || aboutPlace(said.notice)) && <NoticeRow notice={said.notice} onOk={field.clearNotice} />}
      {part === 'all' && lostRow}
      {line && (
        <div className={`sync-row sync-way${done ? ' sync-done' : ''}`}>
          <div>
            <p><Icon size={20} aria-hidden="true" /> {line}</p>
            {trouble && <p>{t(problemKey(trouble))}</p>}
            {trouble && <ProblemDetail problem={trouble} />}
          </div>
          {mustSignIn && !sending && <Button look="dark" onClick={onSignIn}>{t('sync.signIn')}</Button>}
          {way.says === 'waiting' && !mustSignIn && !sending && !locating && (
            <Button look="dark" onClick={() => void field.send({ ask: true })}>
              <Send size={18} aria-hidden="true" /> {t('sync.sendNow')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
};

export default SyncBar;
