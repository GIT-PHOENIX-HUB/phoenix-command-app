import React from 'react';
import { useLanguage } from '../i18n/LanguageContext';
import { Card } from './ui';

/** Stands in for a screen that somebody who has not signed in may not open. */
const SignInFirst: React.FC<{ title: string }> = ({ title }) => {
  const { t } = useLanguage();
  return (
    <div className="screen">
      <h1>{title}</h1>
      <Card><p>{t('unsigned.first')}</p></Card>
    </div>
  );
};

export default SignInFirst;
