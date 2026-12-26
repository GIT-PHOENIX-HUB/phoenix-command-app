/** Reads where the device is, for one punch. */
import type { Place } from './types.ts';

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
