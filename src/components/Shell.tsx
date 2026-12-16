import React, { useEffect, useRef } from 'react';
import { ClipboardList, Clock, Folder, Home, Languages, MessageCircle, Settings, Users, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';
import type { Screen } from '../navigation.ts';
import type { Display } from '../state/browser.ts';
import { Button, Choice } from './ui';

const TABS: { screen: Screen; text: TextKey; icon: LucideIcon }[] = [
  { screen: 'home', text: 'nav.home', icon: Home },
  { screen: 'clock', text: 'nav.clock', icon: Clock },
  { screen: 'log', text: 'nav.log', icon: ClipboardList },
  { screen: 'files', text: 'nav.files', icon: Folder },
  { screen: 'team', text: 'nav.team', icon: Users },
  { screen: 'chat', text: 'nav.chat', icon: MessageCircle },
];

export const LanguageButton: React.FC = () => {
  const { t, lang, setLang } = useLanguage();
  const other = lang === 'en' ? 'es' : 'en';
  return (
    <button type="button" className="bar-btn" lang={other} aria-label={t('lang.switchLabel')} onClick={() => setLang(other)}>
      <Languages size={20} aria-hidden="true" /> {t('lang.switch')}
    </button>
  );
};

interface ShellProps {
  screen: Screen;
  onGo: (screen: Screen) => void;
  onSettings: () => void;
  bar: React.ReactNode;
  children: React.ReactNode;
}

export const Shell: React.FC<ShellProps> = ({ screen, onGo, onSettings, bar, children }) => {
  const { t } = useLanguage();
  const main = useRef<HTMLElement>(null);
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [screen]);

  return (
    <div className="app">
      <a className="skip" href="#main">{t('app.skip')}</a>
      <header className="bar">
        <span className="brand">
          <img src="/phoenix-logo.png" width="40" height="40" alt="" />
          <span>{t('app.name')}</span>
        </span>
        <span className="bar-tools">
          <LanguageButton />
          <button type="button" className="bar-btn" aria-label={t('settings.title')} onClick={onSettings}>
            <Settings size={22} aria-hidden="true" />
          </button>
        </span>
      </header>
      <nav className="tabs" aria-label={t('nav.label')}>
        {TABS.map(({ screen: target, text, icon: Icon }) => (
          <button
            key={target}
            type="button"
            className="tab"
            aria-current={screen === target ? 'page' : undefined}
            onClick={() => onGo(target)}
          >
            <Icon size={24} aria-hidden="true" />
            <span>{t(text)}</span>
          </button>
        ))}
      </nav>
      <main id="main" ref={main} tabIndex={-1}>
        {bar}
        {children}
      </main>
    </div>
  );
};

interface SettingsPanelProps {
  name: string;
  signedIn: boolean;
  display: Display;
  onDisplay: (display: Display) => void;
  onSignOut: () => void;
  onClose: () => void;
}

export const SettingsPanel: React.FC<SettingsPanelProps> = ({ name, signedIn, display, onDisplay, onSignOut, onClose }) => {
  const { t, lang, setLang } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);

  return (
    <dialog ref={dialog} className="panel" aria-labelledby="settings-title" onClose={onClose}>
      <div className="card-head">
        <h2 id="settings-title">{t('settings.title')}</h2>
        <Button look="quiet" aria-label={t('settings.close')} onClick={() => dialog.current?.close()}>
          <X size={22} aria-hidden="true" />
        </Button>
      </div>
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
      {signedIn ? (
        <div className="account">
          <p><span className="help">{t('settings.signedInAs')}</span><br /><strong>{name}</strong></p>
          <Button onClick={onSignOut}>{t('settings.signOut')}</Button>
          <p className="help">{t('settings.signOutHelp')}</p>
        </div>
      ) : (
        <p>{t('settings.notSignedIn', { name })}</p>
      )}
    </dialog>
  );
};
