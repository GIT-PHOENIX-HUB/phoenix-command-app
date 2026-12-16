import React from 'react';
import { useLanguage } from '../i18n/LanguageContext';
import type { Field } from '../state/useField.ts';
import { Button, Message } from './ui';

/** Asks the signed-in worker about records kept under their username alone. Says how many and when, not what is in them. */
const OlderRecords: React.FC<{ field: Field; username: string }> = ({ field, username }) => {
  const { t, format } = useLanguage();
  const { older } = field;
  if (!older) return null;
  return (
    <div className="older">
      <Message tone="warn">
        <p>
          {older.first && older.last
            ? t('older.text', { username, first: format.dayTime(older.first), last: format.dayTime(older.last), punches: older.punches.length, logs: older.logs.length })
            : t('older.draftOnly', { username })}
        </p>
        <p>{t('older.help')}</p>
        <Button onClick={() => void field.answerOlder(true)}>{t('older.mine')}</Button>
        <Button onClick={() => void field.answerOlder(false)}>{t('older.notMine')}</Button>
      </Message>
    </div>
  );
};

export default OlderRecords;
