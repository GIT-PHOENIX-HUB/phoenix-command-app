/** Reads where the device is, for one punch. */
import type { NoPlace, Place, Punch } from './types.ts';

/** How long a punch may wait for the phone to say where it is. After that it goes without. */
export const PLACE_WAIT_MS = 2_000;

/**
 * Punches that stop waiting for a location and go to the office marked "no
 * location": all of them when the phone has answered `why`, otherwise the ones
 * that have waited long enough.
 */
export function givenUpOnPlace(punches: Punch[], now: Date, why?: NoPlace): Punch[] {
  return punches.map((punch) => {
    if (punch.state !== 'needs_place') return punch;
    // A punch whose time is still to come was made by a clock that was wrong. It has waited an unknown time, so it goes.
    const waited = now.getTime() - Date.parse(punch.at);
    if (!why && waited >= 0 && waited < PLACE_WAIT_MS) return punch;
    return { ...punch, state: 'waiting' as const, noPlace: why ?? 'unavailable' };
  });
}

export const waitsForPlace = (punches: Punch[], now: Date): boolean => givenUpOnPlace(punches, now).some((punch) => punch.state === 'needs_place');

export type PlaceResult = { place: Place } | { failed: 'denied' | 'failed' };

const PERMISSION_DENIED = 1;
/** A reading this old is still where the worker is standing. */
const RECENT_MS = 120_000;

/**
 * Where the phone is, from one question that ends within the wait. A recent
 * reading is taken at once. `left` ends the wait early: a punch does not wait
 * for a location once the app has left the screen.
 */
export function quickPlace(
  geolocation: Pick<Geolocation, 'getCurrentPosition'> | undefined,
  { waitMs = PLACE_WAIT_MS, left }: { waitMs?: number; left?: Promise<unknown> } = {},
): Promise<PlaceResult> {
  if (!geolocation) return Promise.resolve({ failed: 'failed' });
  return new Promise<PlaceResult>((resolve) => {
    const timer = setTimeout(() => resolve({ failed: 'failed' }), waitMs);
    const done = (result: PlaceResult) => { clearTimeout(timer); resolve(result); };
    void left?.then(() => done({ failed: 'failed' }));
    geolocation.getCurrentPosition(
      ({ coords, timestamp }) => done({
        place: {
          lat: coords.latitude,
          lng: coords.longitude,
          accuracy: Number.isFinite(coords.accuracy) ? Math.round(coords.accuracy) : null,
          at: new Date(timestamp).toISOString(),
        },
      }),
      (error) => done({ failed: error.code === PERMISSION_DENIED ? 'denied' : 'failed' }),
      { enableHighAccuracy: false, timeout: waitMs, maximumAge: RECENT_MS },
    );
  });
}

/**
 * Starts a reading ahead of the punch, so the one at the punch is there at
 * once. Only when the worker has already allowed location: the app never asks
 * for it before a punch is pressed.
 */
export async function warmPlace(
  geolocation: Pick<Geolocation, 'getCurrentPosition'> | undefined,
  permissions: { query(what: { name: 'geolocation' }): Promise<{ state: string }> } | undefined,
): Promise<void> {
  if (!geolocation || !permissions) return;
  try {
    if ((await permissions.query({ name: 'geolocation' })).state !== 'granted') return;
    geolocation.getCurrentPosition(() => undefined, () => undefined, { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 });
  } catch {
    // A browser that cannot say whether location is allowed. The punch asks for it.
  }
}
