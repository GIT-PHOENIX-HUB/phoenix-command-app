import React from 'react';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';

/** Every word about the clock's status that can stand in the same place. */
export const STATUS_WORDS: TextKey[] = ['clock.out', 'clock.in', 'clock.break', 'clock.notSaved'];

const longest = (words: string[]): string => words.reduce((one, other) => (other.length > one.length ? other : one), '');

/**
 * The clock's status, in room of one size whichever word stands there, so nothing below it moves and no word is cut off,
 * however large the text. The room comes from unseen words in the phone's own font, which is there from the start: the
 * heading font may arrive late, and would move the buttons then. The style sheet draws them, so they are no text on the page. `card` is the card on Today, beside the hours.
 */
const StatusWords: React.FC<{ word: TextKey; card?: boolean }> = ({ word, card = false }) => {
  const { t } = useLanguage();
  return (
    <div className={card ? 'status-room status-card' : 'status-room'}>
      <p className={card ? 'timecard-status' : 'face-status'} role="status">
        {card && <span className="pulse" aria-hidden="true" />}<span>{t(word)}</span>
      </p>
      <div className="status-ruler" aria-hidden="true">
        {card
          ? <><span data-word={longest(STATUS_WORDS.flatMap((key) => t(key).split(' ')))} /><span /></>
          : STATUS_WORDS.map((key) => <span key={key} data-word={t(key)} />)}
      </div>
    </div>
  );
};

export default StatusWords;
