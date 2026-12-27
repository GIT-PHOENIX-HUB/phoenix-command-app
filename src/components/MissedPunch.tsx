import React, { useState } from 'react';
import { NotebookPen } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import type { Field } from '../state/useField.ts';
import { Button, Message } from './ui';

/**
 * For the worker whose phone offers no button for what happened: another phone
 * has the shift, or this one lost it. The office gets a note with the time. No
 * clock moves and no hours change. See `isNote` in timeclock.ts.
 */
const MissedPunch: React.FC<{ field: Field }> = ({ field }) => {
  const { t, format } = useLanguage();
  const [open, setOpen] = useState(false);
  const [toldAt, setToldAt] = useState<Date | null>(null);

  const tell = async (action: 'note_break' | 'note_missed') => {
    if (!(await field.press(action))) return;
    setToldAt(new Date());
    setOpen(false);
  };

  return (
    <div className="missed">
      {toldAt && <Message tone="info">{t('missed.done', { time: format.time(toldAt.toISOString()) })}</Message>}
      {open ? (
        <>
          <h2>{t('missed.title')}</h2>
          <p>{t('missed.help')}</p>
          <Button big onClick={() => void tell('note_break')}>{t('missed.break')}</Button>
          <Button big onClick={() => void tell('note_missed')}>{t('missed.other')}</Button>
          <Button big look="quiet" onClick={() => setOpen(false)}>{t('clock.cancel')}</Button>
        </>
      ) : (
        <Button
          // A phone that goes by another phone's punches often has no fitting button, so this one is as large as they are.
          big={field.state.elsewhere === true}
          className={field.state.elsewhere ? 'missed-large' : ''}
          // What it opens may come to lie under the finger.
          onClick={() => { field.uncover(); setOpen(true); setToldAt(null); }}
        >
          <NotebookPen size={20} aria-hidden="true" /> {t('missed.open')}
        </Button>
      )}
    </div>
  );
};

export default MissedPunch;
