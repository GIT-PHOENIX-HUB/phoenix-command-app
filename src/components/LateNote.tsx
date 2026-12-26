import React from 'react';
import { calmLate } from '../field/late.ts';
import type { LatePunch } from '../field/late.ts';
import { useLanguage } from '../i18n/LanguageContext';

/** What to do about punches the office says were sent late. Most are right, so this is no warning. */
const LateNote: React.FC<{ late: LatePunch[] }> = ({ late }) => {
  const { t, format } = useLanguage();
  const calm = calmLate(late);
  if (calm.length === 0) return null;
  const times = [...new Set(calm.map((punch) => punch.at).sort())].map((at) => format.dayTime(at)).join('; ');
  return (
    <div className="message message-info late-note" role="status">
      <p><strong>{t('late.badge')}:</strong> {times}</p>
      <p>{t('late.help')}</p>
    </div>
  );
};

export default LateNote;
