import React, { useEffect } from 'react';
import { Mic, MicOff, Square } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import { useVoiceDictation } from '../hooks/useVoiceDictation';

interface VoiceDictationButtonProps {
  /** The field's label, read aloud with the button. */
  field: string;
  /** Receives each final transcript chunk, to append to the field. */
  onText: (text: string) => void;
  /** Locks this microphone while another field or the sending of the form is active. */
  disabled?: boolean;
  /** Reports the whole recognition lifecycle, including the settling after Stop. */
  onActiveChange?: (active: boolean) => void;
}

/** Microphone for one text field: ready, listening, or unavailable with the reason. */
const VoiceDictationButton: React.FC<VoiceDictationButtonProps> = ({
  field, onText, disabled = false, onActiveChange,
}) => {
  const { t, lang } = useLanguage();
  const { supported, active, listening, stopping, interim, error, start, stop } = useVoiceDictation(lang, onText);

  useEffect(() => {
    onActiveChange?.(active);
  }, [active, onActiveChange]);

  if (!supported) {
    return <p className="help voice-note"><MicOff size={16} aria-hidden="true" /> {t('voice.unsupported')}</p>;
  }

  const locked = disabled || stopping;
  const toggle = () => {
    if (locked) return;
    if (listening) stop();
    else if (start()) onActiveChange?.(true);
  };
  const failure = error === 'denied' ? t('voice.denied') : error && error !== 'no-speech' ? t('voice.failed') : '';

  return (
    <div className="voice">
      <button
        type="button"
        className={`btn btn-voice${listening ? ' on' : ''}`}
        onClick={toggle}
        disabled={locked}
        aria-pressed={active}
        aria-busy={stopping}
        aria-label={listening ? t('voice.stop') : t('voice.startFor', { field })}
      >
        {listening ? <Square size={18} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
        {stopping ? t('voice.finishing') : listening ? t('voice.stop') : t('voice.start')}
      </button>
      {listening && interim && <span className="voice-heard">{interim}</span>}
      {failure && <span className="voice-failure" role="alert">{failure}</span>}
    </div>
  );
};

export default VoiceDictationButton;
