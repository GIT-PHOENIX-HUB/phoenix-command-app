/**
 * The order things leave this device in. Hours go first. Photos and voice
 * notes are large and slow, so they run beside the rest and never in front
 * of it.
 */
import { nothingGoes } from './outbox.ts';
import type { OutboxResult } from './outbox.ts';

export interface Lanes {
  punches: () => Promise<OutboxResult>;
  logs: () => Promise<OutboxResult>;
  requests: () => Promise<OutboxResult>;
  media: () => Promise<OutboxResult>;
}

export interface Sender {
  /** Punches, then logs, then requests. A problem with one kind stops the others only when nothing can go at all. */
  hours(): Promise<OutboxResult>;
  /** Starts the photos and voice notes unless they are already going. Nothing waits for it. */
  media(): Promise<OutboxResult>;
  mediaRunning(): boolean;
}

export function sendEverything(lanes: Lanes): Sender {
  let media: Promise<OutboxResult> | null = null;
  return {
    async hours() {
      let sent = 0;
      let stoppedBy: OutboxResult['stoppedBy'] = null;
      for (const lane of [lanes.punches, lanes.logs, lanes.requests]) {
        const result = await lane();
        sent += result.sent;
        stoppedBy ??= result.stoppedBy;
        if (nothingGoes(result.stoppedBy)) break;
      }
      return { sent, stoppedBy };
    },
    media() {
      media ??= lanes.media().finally(() => { media = null; });
      return media;
    },
    mediaRunning: () => media !== null,
  };
}
