import React, { useState } from 'react';
import { useLanguage } from '../i18n/LanguageContext';
import type { Person } from '../hooks/useAuth';
import { LanguageButton } from '../components/Shell';
import { Button, Message } from '../components/ui';

interface SignInScreenProps {
  online: boolean;
  /** A worker who was here and did not sign out. */
  lastPerson: Person | null;
  /** The last worker here signed out, so nobody can go on without a signal. */
  shut: boolean;
  onSignIn: () => Promise<boolean>;
  onWorkOffline: (person: Person) => void;
}

const SignInScreen: React.FC<SignInScreenProps> = ({ online, lastPerson, shut, onSignIn, onWorkOffline }) => {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const signIn = async () => {
    setBusy(true);
    setFailed(false);
    try {
      setFailed(!(await onSignIn()));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const signInButton = (
    <>
      <Button look={!online && lastPerson ? 'plain' : 'primary'} big disabled={busy || !online} onClick={() => void signIn()}>
        {busy ? t('app.signingIn') : t('app.signIn')}
      </Button>
      <p className="sign-in-help">{t('app.signInAsks')}</p>
    </>
  );
  const goOn = lastPerson && (
    <>
      <Button look={online ? 'plain' : 'primary'} big onClick={() => onWorkOffline(lastPerson)}>{t('app.workOffline', { name: lastPerson.name })}</Button>
      <p className="sign-in-help">{t('app.workOfflineHelp')}</p>
    </>
  );

  return (
    <div className="sign-in">
      <div className="sign-in-tools"><LanguageButton /></div>
      <main className="sign-in-box">
        <img src="/phoenix-logo.png" width="148" height="148" alt="" />
        <h1>{t('app.name')}</h1>
        <p className="sign-in-tagline">{t('app.tagline')}</p>
        {!online && <Message tone="info">{t('app.signInNoSignal')}</Message>}
        {failed && <Message tone="warn">{t('app.signInFailed')}</Message>}
        {/* The one that works now comes first. Both are always offered: a phone often says it is online when nothing gets through. */}
        {online ? signInButton : goOn}
        {!lastPerson && (shut || failed || !online) && <p className="sign-in-help">{t('app.cannotSignIn')}</p>}
        {online ? goOn : signInButton}
      </main>
    </div>
  );
};

export default SignInScreen;
