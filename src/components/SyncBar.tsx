import React from 'react';
import { CircleCheck, CloudOff, Send, Smartphone, TriangleAlert } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';
import { REASON_TEXT, punchText, punchesText, wayText } from '../i18n/record.ts';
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
};

/** What is still on this phone, when it is at the office, and the one thing to press about it. */
const SyncBar: React.FC<{
  field: Field;
  draft: LogForm;
  onSignIn: () => void;
  /** The screen shows hours the office has not been asked about, so the all-clear is not said over them. */
  unchecked?: boolean;
}> = ({ field, draft, onSignIn, unchecked = false }) => {
  const { t, format } = useLanguage();
  const { way, sending, locating, stoppedBy, notice, unkept } = field;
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

  return (
    <div className={`sync${way.lost > 0 || unkept.length > 0 ? ' sync-tall' : ''}`} aria-live="polite">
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
      {notice && (
        <div className={`sync-row ${notice === 'place_denied' || notice === 'place_failed' ? 'sync-note' : 'sync-alert'}`}>
          <p>{t(NOTICE_TEXT[notice])}</p>
          <Button look="quiet" onClick={field.clearNotice}>{t('sync.ok')}</Button>
        </div>
      )}
      {way.lost > 0 && (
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
          <Button look="dark" onClick={field.toldOffice}>{t('way.lostTold')}</Button>
        </div>
      )}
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
