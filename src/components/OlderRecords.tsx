import React from 'react';
import type { Older } from '../field/older.ts';
import { useLanguage } from '../i18n/LanguageContext';
import { olderText } from '../i18n/record.ts';
import { Card, CopyButton } from './ui';

/** Says that records with no proven owner are here, and copies them for the office. */
const OlderRecords: React.FC<{ older: Older[] }> = ({ older }) => {
  const { t, format } = useLanguage();
  if (older.length === 0) return null;
  return (
    <Card title={t('older.title')}>
      <p>{t('older.help')}</p>
      {older.map((each) => (
        <div key={each.username} className="older">
          <p><strong>{each.username}</strong></p>
          <p>
            {t('older.count', { punches: each.punches.length, logs: each.logs.length + Number(each.draft !== null) })}
            {each.first && each.last && ` ${t('older.dates', { first: format.dayTime(each.first), last: format.dayTime(each.last) })}`}
          </p>
          <CopyButton text={() => olderText(each, t, format)}>{t('older.copy')}</CopyButton>
        </div>
      ))}
    </Card>
  );
};

export default OlderRecords;
