import React from 'react';
import { ShieldQuestion } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import { logTitle, punchText } from '../i18n/record.ts';
import type { Field } from '../state/useField.ts';
import { Button } from './ui';

/**
 * Asked at the first sign-in after somebody punched on this phone without one.
 * Each punch is answered for by itself, with its time, what it was and its
 * job, and the answer goes to the office with that punch.
 */
const ConfirmPunches: React.FC<{ field: Field }> = ({ field }) => {
  const { t, format } = useLanguage();
  const rows = [
    ...field.toConfirm.map((punch) => ({ kind: 'punch' as const, id: punch.id, text: punchText(punch, t, format) })),
    ...field.logsToConfirm.map((log) => ({ kind: 'log' as const, id: log.id, text: t('confirm.log', { what: logTitle(log.form, format) }) })),
  ];
  if (rows.length === 0) return null;
  return (
    <section className={`confirm${field.settling ? ' settling' : ''}`} aria-labelledby="confirm-title">
      <h2 id="confirm-title"><ShieldQuestion size={26} aria-hidden="true" /> {t('confirm.title')}</h2>
      <p>{t('confirm.lead')}</p>
      <p>{t('confirm.help')}</p>
      <p><strong>{t('confirm.soon')}</strong></p>
      <p><strong>{t('confirm.tellOffice')}</strong></p>
      <ul className="confirm-list">
        {rows.map(({ kind, id, text }) => (
          <li key={id} className="confirm-one">
            <span id={`confirm-${id}`}>{text}</span>
            <div className="confirm-buttons" role="group" aria-labelledby={`confirm-${id}`}>
              <Button look="primary" onClick={() => void field.answer(kind, id, 'mine')}>{t('confirm.mine')}</Button>
              <Button look="dark" onClick={() => void field.answer(kind, id, 'not_mine')}>{t('confirm.notMine')}</Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
};

export default ConfirmPunches;
