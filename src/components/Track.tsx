import React from 'react';
import { Check } from 'lucide-react';
import type { Step } from '../field/requests.ts';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';

const STEPS: { step: Step; text: TextKey }[] = [
  { step: 'here', text: 'track.here' },
  { step: 'sent', text: 'track.sent' },
  { step: 'seen', text: 'track.seen' },
  { step: 'working', text: 'track.working' },
  { step: 'done', text: 'track.done' },
];

const NOW_TEXT: Record<Step, TextKey> = {
  here: 'track.hereNow', not_stored: 'track.notStored', refused: 'track.refused', sent: 'track.sentNow',
  seen: 'track.seenNow', working: 'track.workingNow', done: 'track.doneNow',
};

/** Where a request stands: on this phone, sent, seen, being handled, done. A step lights up only when the office said so. */
const Track: React.FC<{ step: Step }> = ({ step }) => {
  const { t } = useLanguage();
  const reached = step === 'not_stored' || step === 'refused' ? 0 : STEPS.findIndex((each) => each.step === step);
  return (
    <div className={`track track-${step}`}>
      <ol aria-hidden="true">
        {STEPS.map((each, index) => (
          <li key={each.step} className={index < reached ? 'past' : index === reached ? 'now' : ''}>
            <span className="track-dot">{index < reached || (index === reached && step === 'done') ? <Check size={14} /> : null}</span>
            <span className="track-name">{t(each.text)}</span>
          </li>
        ))}
      </ol>
      <p className="track-now">{t(NOW_TEXT[step])}</p>
    </div>
  );
};

export default Track;
