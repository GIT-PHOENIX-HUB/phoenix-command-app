import React from 'react';
import { Square, Volume2 } from 'lucide-react';
import type { Speaker } from '../hooks/useSpeaker.ts';
import { useLanguage } from '../i18n/LanguageContext';

/** Reads one piece of text aloud, or stops it. Not shown where the browser cannot. */
const SpeakButton: React.FC<{ speaker: Speaker; name: string; text: string }> = ({ speaker, name, text }) => {
  const { t } = useLanguage();
  if (!speaker.supported) return null;
  const on = speaker.speaking === name;
  return (
    <div className="voice">
      <button
        type="button"
        className={`btn btn-voice${on ? ' on' : ''}`}
        aria-pressed={on}
        onClick={() => (on ? speaker.stop() : speaker.speak(name, text))}
      >
        {on ? <Square size={18} aria-hidden="true" /> : <Volume2 size={18} aria-hidden="true" />}
        {on ? t('speak.stop') : t('speak.start')}
      </button>
      {speaker.noVoice && <span className="voice-failure" role="alert">{t('speak.noVoice')}</span>}
    </div>
  );
};

export default SpeakButton;
