import React, { useEffect, useRef } from 'react';
import { ClipboardList, Clock, Folder, Home, Languages, MessageCircle, Settings, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';
import { tabOf } from '../navigation.ts';
import type { Screen } from '../navigation.ts';
import { Button } from './ui';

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
  /** Whose name the work goes under, when nobody has signed in. */
  unsigned: { name: string; online: boolean; onSignIn: () => void } | null;
  bar: React.ReactNode;
  children: React.ReactNode;
}

export const Shell: React.FC<ShellProps> = ({ screen, onGo, onSettings, unsigned, bar, children }) => {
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
            aria-current={tabOf(screen) === target ? 'page' : undefined}
            onClick={() => onGo(target)}
          >
            <Icon size={24} aria-hidden="true" />
            <span>{t(text)}</span>
          </button>
        ))}
      </nav>
      <main id="main" ref={main} tabIndex={-1}>
        {unsigned && (
          <>
            <section className="unsigned" aria-label={t('unsigned.label')}>
              <div>
                <p>{t('unsigned.label')}</p>
                <p className="unsigned-name">{unsigned.name}</p>
              </div>
              {unsigned.online && <Button look="dark" onClick={unsigned.onSignIn}>{t('unsigned.signIn')}</Button>}
            </section>
            <p className="unsigned-help">{t('unsigned.help')}</p>
          </>
        )}
        {bar}
        {children}
      </main>
    </div>
  );
};
