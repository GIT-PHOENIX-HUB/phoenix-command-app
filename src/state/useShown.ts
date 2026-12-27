import { useCallback, useEffect, useLayoutEffect } from 'react';
import type { MouseEvent, MouseEventHandler } from 'react';
import type { Field } from './useField.ts';

const onButton = ({ target }: MouseEvent): boolean => (target as Element).closest('button') !== null;

/**
 * For a screen with the clock's buttons: `key` is what decides those buttons besides the clock itself. When it changes
 * while the screen is open, nobody pressed for it, and for a moment no button there takes a press: see field/steady.ts.
 * The same when the screen opens, because the tap that opened it may have been two.
 * What it gives goes on the element around the buttons: `onClickCapture` stands before every button inside, also one that
 * only opens another screen.
 */
export function useShown({ shows, uncover, leaves, taken, pressed }: Pick<Field, 'shows' | 'uncover' | 'leaves' | 'taken' | 'pressed'>, screen: string, key: string): { onClickCapture: MouseEventHandler; onClick: MouseEventHandler } {
  // With no list of what to watch, on purpose: with one, a change can be missed. See the same check in useField.ts.
  useLayoutEffect(() => { shows(screen, key); });
  useLayoutEffect(() => { uncover(); }, [uncover]);
  useEffect(() => () => leaves(screen), [leaves, screen]);
  const onClickCapture = useCallback((event: MouseEvent) => {
    if (!onButton(event) || taken()) return;
    event.preventDefault();
    event.stopPropagation();
  }, [taken]);
  // Only after the button did its work. React draws between the two, and the words going away would shut out this very press.
  const onClick = useCallback((event: MouseEvent) => { const button = (event.target as Element).closest('button'); if (button) pressed(button.dataset.asks !== undefined); }, [pressed]);
  return { onClickCapture, onClick };
}
