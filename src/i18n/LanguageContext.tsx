import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { formatter, startingLanguage, translate } from './text.ts';
import type { Format, Lang, TextValues } from './text.ts';
import type { TextKey } from './translations.ts';

const STORAGE_KEY = 'phoenix-lang';

export type Translate = (key: TextKey, values?: TextValues) => string;

interface LanguageValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: Translate;
  format: Format;
}

const LanguageContext = createContext<LanguageValue | null>(null);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLang] = useState<Lang>(() => (
    startingLanguage(localStorage.getItem(STORAGE_KEY), navigator.languages ?? [navigator.language])
  ));

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, lang);
    document.documentElement.lang = lang;
  }, [lang]);

  const value = useMemo<LanguageValue>(() => ({
    lang,
    setLang,
    t: (key, values) => translate(lang, key, values),
    format: formatter(lang),
  }), [lang]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export function useLanguage(): LanguageValue {
  const value = useContext(LanguageContext);
  if (!value) throw new Error('useLanguage needs a LanguageProvider');
  return value;
}
