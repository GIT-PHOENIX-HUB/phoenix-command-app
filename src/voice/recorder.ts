/** Records one voice note with the phone's own recorder. Nothing here keeps or sends it. */

export const MAX_NOTE_SECONDS = 180;

export type RecorderFailure = 'unsupported' | 'denied' | 'failed';

export const canRecord = (): boolean => (
  typeof MediaRecorder !== 'undefined' && typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia)
);

export interface Recording {
  /** Ends the recording. `done` then runs once, with the sound, or with null when nothing was heard. */
  stop(): void;
}

/** `done` always runs once after `stop`, also when the screen that started the recording is gone. */
export async function startRecording(done: (note: { blob: Blob; seconds: number } | null) => void): Promise<Recording | RecorderFailure> {
  if (!canRecord()) return 'unsupported';
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (error) {
    return (error as DOMException)?.name === 'NotAllowedError' ? 'denied' : 'failed';
  }
  const hush = () => stream.getTracks().forEach((track) => track.stop());
  try {
    const recorder = new MediaRecorder(stream);
    const parts: Blob[] = [];
    const began = Date.now();
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      hush();
      const blob = new Blob(parts, { type: recorder.mimeType || 'audio/webm' });
      done(blob.size > 0 ? { blob, seconds: Math.max(1, Math.round((Date.now() - began) / 1000)) } : null);
    };
    recorder.ondataavailable = (event) => { if (event.data.size > 0) parts.push(event.data); };
    recorder.onstop = finish;
    recorder.onerror = finish;
    recorder.start();
    const limit = setTimeout(() => { if (recorder.state !== 'inactive') recorder.stop(); }, MAX_NOTE_SECONDS * 1000);
    return {
      stop() {
        clearTimeout(limit);
        if (recorder.state !== 'inactive') recorder.stop();
        else finish();
      },
    };
  } catch {
    hush();
    return 'failed';
  }
}

/** Plays a kept note through the phone's speaker. Returns how to stop it. */
export async function playNote(blob: Blob, ended: () => void): Promise<() => void> {
  const context = new AudioContext();
  const source = context.createBufferSource();
  source.buffer = await context.decodeAudioData(await blob.arrayBuffer());
  source.connect(context.destination);
  let over = false;
  const close = () => {
    if (over) return;
    over = true;
    void context.close().catch(() => undefined);
    ended();
  };
  source.onended = close;
  source.start();
  return () => { try { source.stop(); } catch { /* It had not started. */ } close(); };
}
