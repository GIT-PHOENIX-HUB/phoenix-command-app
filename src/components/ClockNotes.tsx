import React from 'react';
import { beganEarlier, looksForgotten, openFrom } from '../field/timeclock.ts';
import type { ClockState } from '../field/timeclock.ts';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';
import type { Field } from '../state/useField.ts';
import { Message } from './ui';

const OFFICE_SAYS: Record<ClockState['status'], TextKey> = {
  in: 'clock.officeSays.in', break: 'clock.officeSays.break', out: 'clock.officeSays.out',
};

/**
 * What the worker has to know about the clock besides its face: where the
 * office has them when this phone said otherwise, a shift that began on an
 * earlier day, shifts left open for the office, and a punch that is only on
 * this screen. They come and go by themselves, so they stand below the clock's
 * buttons. `plain` is for the card on Today.
 */
const ClockNotes: React.FC<{ field: Field; now: Date; plain?: boolean }> = ({ field, now, plain = false }) => {
  const { t, format } = useLanguage();
  const { state } = field;
  const notes: { key: string; tone: 'info' | 'warn'; text: string }[] = [];
  if (field.unkept.some((punch) => punch.state !== 'stored')) notes.push({ key: 'unsaved', tone: 'warn', text: t('clock.notSavedHelp') });
  if (state.elsewhere) {
    notes.push({
      key: 'office', tone: state.disagrees ? 'warn' : 'info',
      text: state.disagrees ? t(OFFICE_SAYS[state.status], { time: state.since ? format.dayTime(state.since) : '' }) : t('clock.elsewhere'),
    });
  }
  if (state.check) notes.push({ key: 'check', tone: 'warn', text: t('clock.check') });
  if (beganEarlier(state, now)) notes.push({ key: 'earlier', tone: 'warn', text: t('clock.earlier', { time: format.dayTime(state.since!) }) });
  else if (looksForgotten(state, now)) notes.push({ key: 'forgotten', tone: 'warn', text: t('clock.forgotten', { time: format.dayTime(state.since!) }) });
  const from = openFrom(state, now);
  if (from && (field.visit !== null || field.officeWord === 'unreached')) {
    const said = beganEarlier(state, now) ? '' : `${t('clock.sinceHere', { time: format.dayTime(from) })} `;
    notes.push({ key: 'may-know', tone: 'warn', text: `${said}${t('clock.officeMayKnow')}` });
  }
  for (const shift of field.leftOpen) {
    notes.push({ key: `open-${shift.at}`, tone: 'warn', text: t('clock.leftOpen', { time: format.dayTime(shift.at) }) });
  }
  return (
    <>
      {notes.map(({ key, tone, text }) => (plain ? <p key={key} className="timecard-note">{text}</p> : <Message key={key} tone={tone}>{text}</Message>))}
    </>
  );
};

export default ClockNotes;
