// Read-aloud (speech synthesis) and dictation (speech recognition).
// Read-aloud uses the voices already on the phone, so it works with no signal.
// Dictation is a bonus: on most phones it needs signal, so it is never the only way in.

import type { Lang } from './types';
import { speechLocale } from './i18n';

type Listener = () => void;
let speakingId: string | null = null;
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l());

export const speechState = {
  subscribe: (l: Listener) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  get: () => speakingId,
};

export function canSpeak(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

/** Split into sentences: some phones cut off one long utterance after ~15 seconds. */
export function speechChunks(text: string): string[] {
  return (text.match(/[^.!?…]+[.!?…]*\s*/g) ?? [text]).map((s) => s.trim()).filter(Boolean);
}

export function stopSpeaking() {
  if (canSpeak()) window.speechSynthesis.cancel();
  speakingId = null;
  emit();
}

export function speak(id: string, text: string, lang: Lang) {
  if (!canSpeak()) return;
  const synth = window.speechSynthesis;
  synth.cancel();
  const locale = speechLocale(lang);
  const voice = synth.getVoices().find((v) => v.lang === locale) ?? synth.getVoices().find((v) => v.lang.startsWith(lang));
  const chunks = speechChunks(text);
  speakingId = id;
  emit();
  chunks.forEach((chunk, i) => {
    const u = new SpeechSynthesisUtterance(chunk);
    u.lang = locale;
    if (voice) u.voice = voice;
    u.rate = 0.95;
    if (i === chunks.length - 1) {
      u.onend = u.onerror = () => {
        if (speakingId === id) {
          speakingId = null;
          emit();
        }
      };
    }
    synth.speak(u);
  });
}

// ---- dictation ---------------------------------------------------------------
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function recognitionCtor(): (new () => Recognition) | null {
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null) as (new () => Recognition) | null;
}

export function canDictate(): boolean {
  return typeof window !== 'undefined' && recognitionCtor() !== null;
}

export interface Dictation {
  stop(): void;
}

/**
 * Starts dictation. onText gets each finished phrase; onEnd(error) is called once when it stops.
 * Same policy as the existing app's voice hook: a blocked microphone is reported as 'denied'.
 */
export function startDictation(lang: Lang, onText: (phrase: string) => void, onEnd: (error?: string) => void): Dictation {
  const Ctor = recognitionCtor();
  if (!Ctor) {
    onEnd('unsupported');
    return { stop() {} };
  }
  const rec = new Ctor();
  let error: string | undefined;
  let done = false;
  rec.lang = speechLocale(lang);
  rec.continuous = true;
  rec.interimResults = false;
  rec.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) {
        const phrase = e.results[i][0].transcript.trim();
        if (phrase) onText(phrase);
      }
    }
  };
  rec.onerror = (e) => {
    if (e.error !== 'no-speech' && e.error !== 'aborted') error = e.error === 'not-allowed' ? 'denied' : e.error;
  };
  rec.onend = () => {
    if (!done) {
      done = true;
      onEnd(error);
    }
  };
  try {
    rec.start();
  } catch {
    done = true;
    onEnd('start-failed');
  }
  return { stop: () => rec.stop() };
}
