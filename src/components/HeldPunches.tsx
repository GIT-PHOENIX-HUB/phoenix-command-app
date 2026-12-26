import React from 'react';
import { Hand } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import { REASON_TEXT } from '../i18n/record.ts';
import type { Field } from '../state/useField.ts';
import { CopyButton } from './ui';

/** Punches the worker said were not theirs. They are kept here and not sent, and only the worker can tell the office. */
const HeldPunches: React.FC<{ field: Field }> = ({ field }) => {
  const { t, format } = useLanguage();
  if (field.held.length === 0) return null;
  const lines = field.held.map((punch) => `${format.dayTime(punch.at)} - ${t(REASON_TEXT[punch.reason])}`);
  const words = t('held.words', { list: lines.join('; ') });
  return (
    <section className="confirm held" aria-labelledby="held-title">
      <h2 id="held-title"><Hand size={26} aria-hidden="true" /> {t('held.title')}</h2>
      <ul className="confirm-list">
        {lines.map((line) => <li key={line}>{line}</li>)}
      </ul>
      <p>{t('held.lead')}</p>
      <p><strong>{t('held.tell')}</strong></p>
      <p className="quote">{words}</p>
      <CopyButton look="dark" big text={() => words}>{t('held.copy')}</CopyButton>
      <p className="help">{t('held.later')}</p>
    </section>
  );
};

export default HeldPunches;
