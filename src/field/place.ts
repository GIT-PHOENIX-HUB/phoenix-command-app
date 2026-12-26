/** Reads where the device is, for one punch. */
import type { NoPlace, Place, Punch } from './types.ts';

/** How long a punch may wait for the phone to say where it is. After that it goes without. */
export const PLACE_WAIT_MS = 20_000;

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

export async function findPlace(geolocation: Geolocation | undefined): Promise<PlaceResult> {
  if (!geolocation) return { failed: 'failed' };
  const ask = (options: PositionOptions) => new Promise<PlaceResult>((resolve) => {
    geolocation.getCurrentPosition(
      ({ coords, timestamp }) => resolve({
        place: {
          lat: coords.latitude,
          lng: coords.longitude,
          accuracy: Number.isFinite(coords.accuracy) ? Math.round(coords.accuracy) : null,
          at: new Date(timestamp).toISOString(),
        },
      }),
      (error) => resolve({ failed: error.code === PERMISSION_DENIED ? 'denied' : 'failed' }),
      options,
    );
  });

  const exact = await ask({ enableHighAccuracy: true, timeout: 8_000, maximumAge: 30_000 });
  if ('place' in exact || exact.failed === 'denied') return exact;
  // Indoors a satellite fix often times out where cell towers and Wi-Fi still answer.
  return ask({ enableHighAccuracy: false, timeout: 8_000, maximumAge: 120_000 });
}
