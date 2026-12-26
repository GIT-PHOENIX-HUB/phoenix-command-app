import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { leaving, onlyHere } from '../field/leaving.ts';
import { isStarted } from '../field/log.ts';
import type { RequestRecord } from '../field/requests.ts';
import type { LogForm, LogRecord, Punch } from '../field/types.ts';
import { useLanguage } from '../i18n/LanguageContext';
import { logText, punchText } from '../i18n/record.ts';
import type { Display } from '../state/browser.ts';
import { Button, Choice, CopyButton } from './ui';

interface SettingsPanelProps {
  name: string;
  signedIn: boolean;
  display: Display;
  onDisplay: (display: Display) => void;
  punches: Punch[];
  logs: LogRecord[];
  requests: RequestRecord[];
  form: LogForm;
  onSignOut: () => void;
  onClose: () => void;
}

const SettingsPanel: React.FC<SettingsPanelProps> = ({
  name, signedIn, display, onDisplay, punches, logs, requests, form, onSignOut, onClose,
}) => {
  const { t, lang, setLang } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => { dialog.current?.showModal(); }, []);

  return (
    <dialog ref={dialog} className="panel" aria-labelledby="settings-title" onClose={onClose}>
      <div className="card-head">
        <h2 id="settings-title">{asking ? t('leave.title') : t('settings.title')}</h2>
        <Button look="quiet" aria-label={t('settings.close')} onClick={() => dialog.current?.close()}>
          <X size={22} aria-hidden="true" />
        </Button>
      </div>
      {asking ? (
        <Leaving signedIn={signedIn} punches={punches} logs={logs} requests={requests} form={form} onSignOut={onSignOut} onStay={() => setAsking(false)} />
      ) : (
        <>
          <Choice
            label={t('settings.language')}
            value={lang}
            onChange={setLang}
            options={[{ value: 'en', label: 'English' }, { value: 'es', label: 'Español' }]}
          />
          <Choice
            label={t('settings.display')}
            value={display}
            onChange={onDisplay}
            options={[
              { value: 'auto', label: t('settings.auto') },
              { value: 'sun', label: t('settings.sun') },
              { value: 'dark', label: t('settings.dark') },
            ]}
          />
          <div className="account">
            {signedIn
              ? <p><span className="help">{t('settings.signedInAs')}</span><br /><strong>{name}</strong></p>
              : <p>{t('settings.notSignedIn', { name })}</p>}
            <Button onClick={() => setAsking(true)}>{t('settings.signOut')}</Button>
            <p className="help">{t('settings.signOutHelp')}</p>
          </div>
        </>
      )}
    </dialog>
  );
};

/** Says what the office does not have before the records are shut. */
const Leaving: React.FC<Pick<SettingsPanelProps, 'signedIn' | 'punches' | 'logs' | 'requests' | 'form' | 'onSignOut'> & { onStay: () => void }> = ({
  signedIn, punches, logs, requests, form, onSignOut, onStay,
}) => {
  const { t, format } = useLanguage();
  const left = leaving(punches, logs, form, requests);
  const unsent = left.unsentPunches + left.unsentLogs;
  const notKept = left.notKeptPunches + left.notKeptLogs;
  const here = onlyHere(left) > 0;

  const copy = () => [
    ...punches.filter((punch) => punch.state !== 'stored').map((punch) => punchText(punch, t, format)),
    ...logs.filter((log) => log.state !== 'stored').map((log) => `\n${logText(log.form, t, format)}`),
    ...(isStarted(form) ? [`\n${logText(form, t, format)}`] : []),
  ].join('\n');

  return (
    <div className="leaving">
      {here ? (
        <>
          <p>{t('leave.onlyHere')}</p>
          <ul className="leaving-list">
            {unsent > 0 && <li><strong>{t('leave.unsent')}</strong> {t('leave.counts', { punches: left.unsentPunches, logs: left.unsentLogs })}</li>}
            {notKept > 0 && <li><strong>{t('leave.notKept')}</strong> {t('leave.counts', { punches: left.notKeptPunches, logs: left.notKeptLogs })}</li>}
            {left.draft && <li><strong>{t('leave.draft')}</strong></li>}
            {left.photos > 0 && <li><strong>{t('leave.photos')}</strong> {left.photos}</li>}
            {left.voice > 0 && <li><strong>{t('leave.voice')}</strong> {left.voice}</li>}
            {left.requests > 0 && <li><strong>{t('leave.requests')}</strong> {left.requests}</li>}
          </ul>
          <CopyButton text={copy}>{t('leave.copy')}</CopyButton>
        </>
      ) : <p>{t(signedIn ? 'leave.nothing' : 'leave.nothingAdded')}</p>}
      <p>{t('leave.locked')}</p>
      <Button look="primary" big onClick={onSignOut}>{t('leave.signOut')}</Button>
      <Button big onClick={onStay}>{t('leave.stay')}</Button>
    </div>
  );
};

export default SettingsPanel;
