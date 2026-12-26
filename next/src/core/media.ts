// Camera photos and voice notes: make them small, keep them on the phone.

export interface PreparedPhoto {
  blob: Blob;
  thumb: string; // tiny data URL kept only on this phone
}

const MAX_EDGE = 1600;
const THUMB_EDGE = 120;

function drawScaled(source: CanvasImageSource, w: number, h: number, edge: number): HTMLCanvasElement {
  const scale = Math.min(1, edge / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Shrinks a camera photo (usually 3–8 MB) to roughly 200–400 KB so it sends on weak signal. */
export async function preparePhoto(file: Blob): Promise<PreparedPhoto> {
  const bitmap = await createImageBitmap(file);
  try {
    const main = drawScaled(bitmap, bitmap.width, bitmap.height, MAX_EDGE);
    const blob = await new Promise<Blob | null>((r) => main.toBlob(r, 'image/jpeg', 0.8));
    const thumb = drawScaled(bitmap, bitmap.width, bitmap.height, THUMB_EDGE).toDataURL('image/jpeg', 0.6);
    if (!blob) throw new Error('could not encode photo');
    return { blob, thumb };
  } finally {
    bitmap.close?.();
  }
}

export interface Recording {
  stop(): Promise<{ blob: Blob; mime: string; durationSec: number }>;
  cancel(): void;
}

export type RecordError = 'denied' | 'unsupported';

export function canRecord(): boolean {
  return typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

function pickMime(): string | undefined {
  for (const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']) {
    if (MediaRecorder.isTypeSupported?.(m)) return m;
  }
  return undefined;
}

/** Starts recording a voice note. Rejects with 'denied' or 'unsupported'. */
export async function startRecording(): Promise<Recording> {
  if (!canRecord()) throw 'unsupported' satisfies RecordError;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    const name = (err as DOMException)?.name;
    throw (name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unsupported') satisfies RecordError;
  }
  const mimeType = pickMime();
  const rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 24000 });
  const chunks: Blob[] = [];
  const started = Date.now();
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start(1000);
  const release = () => stream.getTracks().forEach((t) => t.stop());
  return {
    stop: () =>
      new Promise((resolve) => {
        rec.onstop = () => {
          release();
          const mime = (rec.mimeType || mimeType || 'audio/webm').split(';')[0];
          resolve({ blob: new Blob(chunks, { type: mime }), mime, durationSec: Math.max(1, Math.round((Date.now() - started) / 1000)) });
        };
        if (rec.state !== 'inactive') rec.stop();
        else rec.onstop?.(new Event('stop'));
      }),
    cancel: () => {
      try {
        if (rec.state !== 'inactive') rec.stop();
      } finally {
        release();
      }
    },
  };
}
