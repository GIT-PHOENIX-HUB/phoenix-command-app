import React, { useEffect, useRef } from 'react';
import { ClipboardList, Clock, HandHelping, Languages, Menu, Settings, Sun } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';
import { tabOf } from '../navigation.ts';
import type { Screen } from '../navigation.ts';
import { Button } from './ui';

const TABS: { screen: Screen; text: TextKey; icon: LucideIcon }[] = [
  { screen: 'home', text: 'nav.home', icon: Sun },
  { screen: 'clock', text: 'nav.clock', icon: Clock },
  { screen: 'log', text: 'nav.log', icon: ClipboardList },
  { screen: 'ask', text: 'nav.ask', icon: HandHelping },
  { screen: 'more', text: 'nav.more', icon: Menu },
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
  /** Answers from the office the worker has not opened. Shown on the tab. */
  answers: number;
  bar: React.ReactNode;
  children: React.ReactNode;
}

export const Shell: React.FC<ShellProps> = ({ screen, onGo, onSettings, unsigned, answers, bar, children }) => {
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
          <img src="/phoenix-logo.png" width="36" height="36" alt="" />
          <span className="brand-name">{t('app.name')}</span>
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
            <span className="tab-icon">
              <Icon size={26} aria-hidden="true" />
              {target === 'ask' && answers > 0 && <span className="tab-count">{answers}<span className="sr-only"> {t('nav.newAnswers')}</span></span>}
            </span>
            <span>{t(text)}</span>
          </button>
        ))}
      </nav>
      <main id="main" ref={main} tabIndex={-1}>
        {unsigned && (
          <>
            <section className="unsigned" aria-label={t('unsigned.label')}>
              <div className="unsigned-in">
                <div>
                  <p>{t('unsigned.label')}</p>
                  <p className="unsigned-name">{unsigned.name}</p>
                </div>
                {unsigned.online && <Button look="dark" onClick={unsigned.onSignIn}>{t('unsigned.signIn')}</Button>}
              </div>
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
