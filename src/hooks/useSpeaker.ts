import { useCallback, useEffect, useRef, useState } from 'react';
import type { Lang } from '../i18n/text.ts';
import { pickVoice, speechLocale, speechParts } from '../voice/speech.ts';

export interface Speaker {
  /** False when this browser cannot read aloud. */
  supported: boolean;
  /** What is being read now, by the name the caller gave it. */
  speaking: string | null;
  /** True when the phone has no voice for the language, so nothing was read. */
  noVoice: boolean;
  speak: (name: string, text: string) => void;
  stop: () => void;
}

/**
 * Reads text aloud with the phone's own voices, for hands on a ladder or a
 * wheel. Nothing leaves the device unless the phone's chosen voice needs a signal.
 */
export function useSpeaker(lang: Lang): Speaker {
  const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
  const [speaking, setSpeaking] = useState<string | null>(null);
  const [noVoice, setNoVoice] = useState(false);
  const run = useRef(0);

  const stop = useCallback(() => {
    run.current += 1;
    synth?.cancel();
    setSpeaking(null);
  }, [synth]);

  const speak = useCallback((name: string, text: string) => {
    if (!synth) return;
    run.current += 1;
    const mine = run.current;
    synth.cancel();
    const voices = synth.getVoices();
    const voice = pickVoice(voices, lang);
    // An empty list means the voices are not loaded yet; the language tag alone then picks one.
    if (voices.length > 0 && !voice) {
      setNoVoice(true);
      setSpeaking(null);
      return;
    }
    setNoVoice(false);
    const parts = speechParts(text);
    if (parts.length === 0) return;
    setSpeaking(name);
    parts.forEach((part, index) => {
      const utterance = new SpeechSynthesisUtterance(part);
      utterance.lang = voice?.lang ?? speechLocale(lang);
      if (voice) utterance.voice = voice;
      const done = () => { if (run.current === mine && index === parts.length - 1) setSpeaking(null); };
      utterance.onend = done;
      utterance.onerror = () => { if (run.current === mine) setSpeaking(null); };
      synth.speak(utterance);
    });
  }, [synth, lang]);

  // Never keep talking after the screen is gone.
  useEffect(() => () => { run.current += 1; synth?.cancel(); }, [synth]);

  return { supported: synth !== null, speaking, noVoice, speak, stop };
}
