/** The size a photo is kept at. No browser in here, so the sums can be tested. */

/** The long side, in pixels. A panel label can still be read, and a week of photos fits a phone. */
export const PHOTO_MAX_EDGE = 2000;
export const PHOTO_QUALITY = 0.82;

export function sizeFor(width: number, height: number): { width: number; height: number; shrink: boolean } {
  const scale = Math.min(1, PHOTO_MAX_EDGE / Math.max(width, height));
  if (scale === 1) return { width, height, shrink: false };
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), shrink: true };
}
