import React from 'react';
import { CloudOff, Send } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';
import { punchText } from '../i18n/record.ts';
import type { LogForm } from '../field/types.ts';
import { isStarted } from '../field/log.ts';
import type { Field, Notice } from '../state/useField.ts';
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
 * is in view wherever the page is scrolled to, and moves no button.
 */
export const PressAnswer: React.FC<{ field: Field }> = ({ field: { notice, clearNotice } }) => (
  <div className="press-answer" aria-live="polite">
    {notice && !aboutPlace(notice) && <NoticeRow notice={notice} onOk={clearNotice} />}
  </div>
);

/**
 * `way`: the screens with the clock's buttons have all of it below them, because every row comes and goes by itself or
 * changes its height, and nothing above those buttons may. The answer to a press is not in it: see `PressAnswer`.
 */
export type SyncPart = 'all' | 'way';

/** What is still on this device, why, and the one thing to press about it. */
const SyncBar: React.FC<{ field: Field; draft: LogForm; online: boolean; onSignIn: () => void; part?: SyncPart }> = ({
  field, draft, online, onSignIn, part = 'all',
}) => {
  const { t, format } = useLanguage();
  const { waiting, sending, locating, stoppedBy, notice, unkept } = field;
  // Each line says how far the punch got, in the office's own answer or none.
  const lost = unkept.map((punch) => `${punchText(punch, t, format)} - ${t(STATE_TEXT[punch.state === 'needs_place' ? 'waiting' : punch.state])}`).join('\n');
  const allStored = unkept.every((punch) => punch.state === 'stored');
  const signedIn = field.visit === null;
  const mustSignIn = signedIn && online && waiting > 0 && stoppedBy?.kind === 'signin';
  const here = field.onlyHere + Number(isStarted(draft)) + draft.photos.length;

  let body: React.ReactNode = null;
  if (locating) {
    body = <p>{t('sync.locating')}</p>;
  } else if (!online) {
    body = (
      <p>
        <CloudOff size={18} aria-hidden="true" /> <strong>{t('sync.noSignal')}.</strong>
        {waiting > 0 && ` ${t('sync.whenSignal')}`}
      </p>
    );
  } else if (sending) {
    body = <p>{t('sync.sending')}</p>;
  } else if (mustSignIn) {
    body = (
      <>
        <p>{t('problem.signin')}</p>
        <Button look="dark" onClick={onSignIn}>{t('sync.signIn')}</Button>
      </>
    );
  } else if (signedIn && waiting > 0) {
    body = (
      <>
        <div>
          <p>{stoppedBy ? t(problemKey(stoppedBy)) : t('sync.waiting')}</p>
          {stoppedBy && <ProblemDetail problem={stoppedBy} />}
        </div>
        <Button look="dark" onClick={() => void field.send({ ask: true })}>
          <Send size={18} aria-hidden="true" /> {t('sync.sendNow')}
        </Button>
      </>
    );
  }

  return (
    <div className={`sync${part === 'way' ? ' sync-below' : ''}`} aria-live="polite">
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
      {notice && (part === 'all' || aboutPlace(notice)) && <NoticeRow notice={notice} onOk={field.clearNotice} />}
      {body && <div className="sync-row">{body}</div>}
      {here > 0 && (
        <div className="sync-row sync-here">
          <p>
            <strong>{here === 1 ? t('sync.onlyHereOne') : t('sync.onlyHereMany', { count: here })}</strong>
            {' '}{t(field.lasting === false ? 'sync.mayClear' : 'sync.doNotClear')}
          </p>
        </div>
      )}
    </div>
  );
};

export default SyncBar;
