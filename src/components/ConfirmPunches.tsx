import React from 'react';
import { ShieldQuestion } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import { punchText } from '../i18n/record.ts';
import type { Field } from '../state/useField.ts';
import { Button } from './ui';

/** Asked at the first sign-in after somebody punched on this phone without one. The answer goes to the office with the punches. */
const ConfirmPunches: React.FC<{ field: Field }> = ({ field }) => {
  const { t, format } = useLanguage();
  if (field.toConfirm.length === 0) return null;
  return (
    <section className="confirm" aria-labelledby="confirm-title">
      <h2 id="confirm-title"><ShieldQuestion size={26} aria-hidden="true" /> {t('confirm.title')}</h2>
      <p>{t('confirm.lead')}</p>
      <ul className="confirm-list">
        {field.toConfirm.map((punch) => <li key={punch.id}>{punchText(punch, t, format)}</li>)}
      </ul>
      <div className="confirm-buttons">
        <Button look="primary" big onClick={() => void field.claim('mine')}>{t('confirm.mine')}</Button>
        <Button look="dark" big onClick={() => void field.claim('not_mine')}>{t('confirm.notMine')}</Button>
      </div>
      <p className="help">{t('confirm.help')}</p>
    </section>
  );
};

export default ConfirmPunches;
