/**
 * Two taps for something that must not happen by accident. The first tap arms
 * the button. A tap that follows another within the pause does nothing, which
 * is what a glove or a pocket makes. A tap after the pause acts.
 */

/** Longer than a double tap, short enough for a person who means it. */
export const PAUSE_MS = 600;
/** An armed button nobody taps goes back by itself. */
export const ARMED_MS = 4_000;

/** `armedAt` is the time of the last tap while armed, or null. */
export const isArmed = (armedAt: number | null, now: number): boolean => armedAt !== null && now - armedAt < ARMED_MS;

export function tap(armedAt: number | null, now: number): { armedAt: number | null; act: boolean } {
  if (!isArmed(armedAt, now) || now - armedAt! < PAUSE_MS) return { armedAt: now, act: false };
  return { armedAt: null, act: true };
}
