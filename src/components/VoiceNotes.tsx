import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Play, Square, Trash2 } from 'lucide-react';
import { keepPhoto, readPhoto } from '../field/photos.ts';
import type { VoiceRef } from '../field/types.ts';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';
import { useNow } from '../state/browser.ts';
import { MAX_NOTE_SECONDS, canRecord, playNote, startRecording } from '../voice/recorder.ts';
import type { RecorderFailure, Recording } from '../voice/recorder.ts';
import { Message } from './ui';

const FAILURE_TEXT: Record<RecorderFailure | 'full', TextKey> = {
  unsupported: 'note.unsupported', denied: 'voice.denied', failed: 'note.failed', full: 'note.notKept',
};

export const clockOf = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

interface VoiceNotesProps {
  /** Whose phone copy this is. */
  person: string;
  notes: VoiceRef[];
  /** Runs as soon as a note is kept on the phone, also when this screen has been left meanwhile. */
  onAdd: (note: VoiceRef) => void;
  onRemove?: (id: string) => void;
  onBusy?: (recording: boolean) => void;
}

/** Tap, talk, tap. The sound itself is kept, so it works without a signal and in any language. */
const VoiceNotes: React.FC<VoiceNotesProps> = ({ person, notes, onAdd, onRemove, onBusy }) => {
  const { t, lang } = useLanguage();
  const [recording, setRecording] = useState<{ since: number } | null>(null);
  const [failure, setFailure] = useState<RecorderFailure | 'full' | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const live = useRef<Recording | null>(null);
  const stopPlaying = useRef<(() => void) | null>(null);
  const shown = useRef(true);
  const add = useRef(onAdd);
  add.current = onAdd;
  const now = useNow(recording ? 500 : 60_000);

  // Leaving the screen ends the recording and keeps it. Nothing said is dropped.
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      live.current?.stop();
      stopPlaying.current?.();
    };
  }, []);

  const start = async () => {
    setFailure(null);
    const said = lang;
    const started = await startRecording((note) => {
      live.current = null;
      if (shown.current) { setRecording(null); onBusy?.(false); }
      if (!note) return;
      const kept: VoiceRef = { id: crypto.randomUUID(), seconds: note.seconds, lang: said };
      void keepPhoto({ id: kept.id, name: 'voice-note', person, blob: note.blob }).then(
        () => add.current(kept),
        () => { if (shown.current) setFailure('full'); },
      );
    });
    if (typeof started === 'string') {
      setFailure(started);
      return;
    }
    if (!shown.current) {
      started.stop();
      return;
    }
    live.current = started;
    setRecording({ since: Date.now() });
    onBusy?.(true);
  };

  const play = async (id: string) => {
    stopPlaying.current?.();
    if (playing === id) return;
    try {
      const blob = await readPhoto(id);
      if (!blob) throw new Error('gone');
      setPlaying(id);
      stopPlaying.current = await playNote(blob, () => { stopPlaying.current = null; if (shown.current) setPlaying(null); });
    } catch {
      setPlaying(null);
      setFailure('failed');
    }
  };

  const seconds = recording ? Math.min(MAX_NOTE_SECONDS, Math.max(0, Math.floor((now.getTime() - recording.since) / 1000))) : 0;

  return (
    <div className="notes">
      {!canRecord() ? (
        <p className="help voice-note"><MicOff size={18} aria-hidden="true" /> {t('note.unsupported')}</p>
      ) : recording ? (
        <button type="button" className="rec rec-on" onClick={() => live.current?.stop()}>
          <span className="rec-dot" aria-hidden="true"><Square size={22} /></span>
          <span className="rec-words">
            <strong>{t('note.stop')}</strong>
            <span role="timer">{t('note.recording', { time: clockOf(seconds), max: clockOf(MAX_NOTE_SECONDS) })}</span>
          </span>
        </button>
      ) : (
        <button type="button" className="rec" onClick={() => void start()}>
          <span className="rec-dot" aria-hidden="true"><Mic size={26} /></span>
          <span className="rec-words">
            <strong>{t(notes.length ? 'note.another' : 'note.start')}</strong>
            <span>{t('note.startHelp')}</span>
          </span>
        </button>
      )}
      {failure && failure !== 'unsupported' && <Message tone="warn">{t(FAILURE_TEXT[failure])}</Message>}
      {notes.length > 0 && (
        <ul className="note-list">
          {notes.map((note, index) => (
            <li key={note.id}>
              <button type="button" className="note-play" aria-pressed={playing === note.id} onClick={() => void play(note.id)}>
                {playing === note.id ? <Square size={20} aria-hidden="true" /> : <Play size={20} aria-hidden="true" />}
                <span>{t('note.one', { number: index + 1 })}</span>
                <span className="note-length">{clockOf(note.seconds)}</span>
              </button>
              {onRemove && (
                <button type="button" className="note-remove" aria-label={t('note.remove', { number: index + 1 })} onClick={() => onRemove(note.id)}>
                  <Trash2 size={20} aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default VoiceNotes;
