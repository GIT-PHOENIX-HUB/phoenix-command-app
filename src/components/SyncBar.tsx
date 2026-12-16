import React from 'react';
import { CloudOff, MapPin, Send } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';
import { punchText } from '../i18n/record.ts';
import type { Field, Notice } from '../state/useField.ts';
import { Button, CopyButton, ProblemDetail, problemKey } from './ui';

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

/** What is still on this device, why, and the one thing to press about it. */
const SyncBar: React.FC<{ field: Field; online: boolean; signedIn: boolean; onSignIn: () => void }> = ({
  field, online, signedIn, onSignIn,
}) => {
  const { t, format } = useLanguage();
  const { waiting, needsPlace, sending, locating, stoppedBy, notice, unkept } = field;
  const lost = unkept.map((punch) => punchText(punch, t, format)).join('\n');
  const mustSignIn = online && waiting > 0 && (!signedIn || stoppedBy?.kind === 'signin');
  const count = waiting === 1 ? t('sync.waitingOne') : t('sync.waitingMany', { count: waiting });

  let body: React.ReactNode = null;
  if (locating) {
    body = <p>{t('sync.locating')}</p>;
  } else if (needsPlace) {
    body = (
      <>
        <p>{t('sync.needsPlace')}</p>
        <Button look="dark" onClick={() => void field.addPlace()}>
          <MapPin size={18} aria-hidden="true" /> {t('sync.addPlace')}
        </Button>
      </>
    );
  } else if (!online) {
    body = (
      <p>
        <CloudOff size={18} aria-hidden="true" /> <strong>{t('sync.noSignal')}.</strong>
        {waiting > 0 && ` ${count} ${t('sync.whenSignal')}`}
      </p>
    );
  } else if (sending) {
    body = <p>{t('sync.sending')}</p>;
  } else if (mustSignIn) {
    body = (
      <>
        <p>{count}</p>
        <Button look="dark" onClick={onSignIn}>{t('sync.signIn')}</Button>
      </>
    );
  } else if (waiting > 0) {
    body = (
      <>
        <div>
          <p>{count} {stoppedBy && t(problemKey(stoppedBy))}</p>
          {stoppedBy && <ProblemDetail problem={stoppedBy} />}
        </div>
        <Button look="dark" onClick={() => void field.send({ ask: true })}>
          <Send size={18} aria-hidden="true" /> {t('sync.sendNow')}
        </Button>
      </>
    );
  }

  return (
    <div className="sync" aria-live="polite">
      {unkept.length > 0 && (
        <div className="sync-row sync-alert sync-unkept">
          <div>
            <p>{t('sync.unkept')}</p>
            <p className="unkept-list">{lost}</p>
          </div>
          <CopyButton look="dark" text={() => lost}>{t('sync.copy')}</CopyButton>
          <Button look="dark" onClick={() => void field.keepAgain()}>{t('sync.keepAgain')}</Button>
        </div>
      )}
      {notice && <div className="sync-row sync-alert"><p>{t(NOTICE_TEXT[notice])}</p></div>}
      {body && <div className="sync-row">{body}</div>}
    </div>
  );
};

export default SyncBar;
