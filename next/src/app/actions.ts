// Things a person does, written once so every screen saves them the same way.

import { newId } from '../core/ids';
import type { AttachmentMeta, GeoPoint, Item, ItemUpdatePayload, Lang, OutboxEntry } from '../core/types';
import { preparePhoto } from '../core/media';
import { runtime } from './runtime';

/** A photo or voice note that belongs to a half-finished entry. */
export interface DraftFile {
  id: string;
  type: 'photo' | 'voice';
  mime: string;
  capturedAt: string;
  durationSec?: number;
  thumb?: string;
}

const draftKey = (id: string) => `draft:${id}`;

export async function saveDraftBlob(id: string, blob: Blob) {
  await runtime.store.put('blobs', draftKey(id), blob);
}
export function getDraftBlob(id: string) {
  return runtime.store.get<Blob>('blobs', draftKey(id));
}
export async function dropDraftBlob(id: string) {
  await runtime.store.del('blobs', draftKey(id)).catch(() => undefined);
}

export async function addPhoto(file: Blob): Promise<DraftFile> {
  const id = newId();
  let blob = file;
  let thumb: string | undefined;
  let mime = file.type || 'image/jpeg';
  try {
    const p = await preparePhoto(file);
    blob = p.blob;
    thumb = p.thumb;
    mime = 'image/jpeg';
  } catch {
    if (!/^image\//.test(mime)) throw new Error('not a photo');
    // Could not shrink it (very old phone): keep the original rather than lose the photo.
  }
  await saveDraftBlob(id, blob);
  return { id, type: 'photo', mime, capturedAt: new Date().toISOString(), thumb };
}

/** Move draft files into the outbox. Safe to repeat: each file keeps its id. */
export async function enqueueFiles(files: DraftFile[], extra: { jobId?: string; caption?: string; lang: Lang }): Promise<string[]> {
  for (const f of files) {
    const blob = await getDraftBlob(f.id);
    if (!blob) continue; // already moved on an earlier try
    const meta: AttachmentMeta = {
      id: f.id,
      type: f.type,
      mime: f.mime,
      capturedAt: f.capturedAt,
      jobId: extra.jobId,
      caption: extra.caption || undefined,
      durationSec: f.durationSec,
      lang: extra.lang,
    };
    await runtime.enqueue('attachment', meta, { id: f.id, blob, local: f.thumb ? { thumb: f.thumb } : undefined, createdAt: f.capturedAt });
    await dropDraftBlob(f.id);
  }
  return files.map((f) => f.id);
}

function getLocation(timeoutMs: number): Promise<GeoPoint | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    const timer = setTimeout(() => resolve(null), timeoutMs + 500);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        clearTimeout(timer);
        resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy) });
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
      { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 60_000 },
    );
  });
}

/**
 * Clock in or out. The time is the moment of the tap and the punch is saved at once.
 * If the person turned location on, ONE point is read now and added to this punch.
 * Nothing is read at any other time.
 */
export async function punch(action: 'clock_in' | 'clock_out', jobId?: string, at = new Date()) {
  const wantLocation = runtime.getState().locationPref === 'on' && 'geolocation' in navigator;
  const entry = await runtime.enqueue(
    'clock',
    { action, timestamp: at.toISOString(), location: null, jobId },
    wantLocation ? { holdMs: 6000 } : undefined,
  );
  if (wantLocation) {
    void getLocation(4500)
      .then(async (loc) => {
        if (loc) await runtime.outbox.amend<'clock'>(entry.id, { location: loc });
        else await runtime.outbox.release(entry.id);
      })
      .catch(() => runtime.outbox.release(entry.id))
      .finally(() => runtime.kick());
  }
  return entry;
}

/** Show the office person's own not-yet-sent answers on top of what the server returned. */
export function applyLocalUpdates(items: Item[], entries: OutboxEntry[], myName: string): Item[] {
  const order = ['sent', 'seen', 'working', 'done'];
  const updates = entries.filter((e) => e.kind === 'itemUpdate' && e.state === 'queued').map((e) => e.payload as ItemUpdatePayload);
  if (!updates.length) return items;
  return items.map((item) => {
    let out = item;
    for (const u of updates) {
      if (u.itemId !== item.id) continue;
      out = { ...out };
      if (u.status && order.indexOf(u.status) > order.indexOf(out.status)) out.status = u.status;
      if (u.reply) {
        out.reply = u.reply;
        out.replyBy = myName;
      }
      if (u.decision) {
        out.decision = u.decision;
        out.decidedBy = myName;
      }
    }
    return out;
  });
}
