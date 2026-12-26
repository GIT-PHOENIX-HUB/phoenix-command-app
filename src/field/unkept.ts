/**
 * Punches this phone had no room to keep. They live only in the open app, so
 * each goes straight to the office under its own id, which the office keeps
 * once however often it arrives. Nothing here says "stored" unless the
 * office's answer did.
 */
import type { WriteReceipt } from '../api/contracts.ts';
import { problemFrom } from '../api/errors.ts';
import { canTryLater, nothingGoes } from './outbox.ts';
import { THAWED, freezePunch } from './timeclock.ts';
import type { Punch } from './types.ts';

export interface UnkeptOptions {
  /** The punches the phone could not keep, oldest first. */
  punches: Punch[];
  /** The punches it did keep, which a clock-out may name. */
  kept: Punch[];
  send: (punch: Punch, token: string) => Promise<WriteReceipt>;
  getToken: () => Promise<string>;
  now?: () => Date;
  /** A punch that may not go yet. See unsigned.ts. */
  stopAt?: (punch: Punch) => boolean;
}

const toSend = (punch: Punch) => punch.state === 'waiting' || punch.state === 'needs_place';

/** The same punches, each as far as the office's answer took it. */
export async function sendUnkept({ punches, kept, send, getToken, now = () => new Date(), stopAt }: UnkeptOptions): Promise<Punch[]> {
  const after = [...punches];
  let token: string | null = null;
  for (let index = 0; index < after.length; index += 1) {
    const punch = after[index];
    if (!toSend(punch)) continue;
    if (stopAt?.(punch)) break;
    try {
      token ??= await getToken();
    } catch {
      break;
    }
    // Fixed before the first try: one id reaches the office with one content.
    const trying: Punch = {
      ...punch,
      ...freezePunch(punch, [...kept, ...after]),
      ...(punch.place ? {} : { noPlace: punch.noPlace ?? 'unavailable' }),
      state: 'waiting',
      tries: punch.tries + 1,
      lastTryAt: now().toISOString(),
    };
    after[index] = trying;
    try {
      const receipt = await send(trying, token);
      after[index] = {
        ...trying,
        state: receipt.stored ? 'stored' : 'received',
        sentAt: now().toISOString(),
        officeId: receipt.officeId,
        problem: null,
        ...(receipt.stored ? { officeFlags: receipt.flags ?? [] } : THAWED),
        ...(receipt.officeLook ? { officeLook: true } : {}),
      };
    } catch (error) {
      const problem = problemFrom(error);
      if (!canTryLater(problem)) {
        after[index] = { ...trying, ...THAWED, state: 'refused', problem };
        continue;
      }
      after[index] = { ...trying, problem };
      if (nothingGoes(problem)) break;
    }
  }
  return after;
}
