import { useCallback, useEffect, useLayoutEffect } from 'react';
import type { MouseEvent } from 'react';
import type { Field } from './useField.ts';

/**
 * For a screen with the clock's buttons: `key` is what decides those buttons besides the clock itself. When it changes
 * while the screen is open, nobody pressed for it, and for a moment no button there takes a press: see field/steady.ts.
 * The answer goes on the element around the buttons as `onClickCapture`, so it stands before every button inside, also
 * one that only opens another screen.
 */
export function useShown({ shows, leaves, taken }: Pick<Field, 'shows' | 'leaves' | 'taken'>, screen: string, key: string): (event: MouseEvent) => void {
  // With no list of what to watch, on purpose: with one, a change can be missed. See the same check in useField.ts.
  useLayoutEffect(() => { shows(screen, key); });
  useEffect(() => () => leaves(screen), [leaves, screen]);
  return useCallback((event: MouseEvent) => {
    if (!(event.target as Element).closest('button') || taken()) return;
    event.preventDefault();
    event.stopPropagation();
  }, [taken]);
}
