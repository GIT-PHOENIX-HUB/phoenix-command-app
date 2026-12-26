import React, { useEffect, useRef, useState } from 'react';
import { ARMED_MS, tap } from '../field/confirm.ts';
import { Button } from './ui';

/**
 * Two taps with a pause between them, so a glove or a pocket cannot do it by
 * accident. The first tap changes the words and a screen reader says them.
 * See field/confirm.ts.
 */
const ConfirmButton: React.FC<{
  look?: 'primary' | 'plain' | 'dark';
  again: string;
  onConfirm: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}> = ({ look = 'plain', again, onConfirm, disabled, children }) => {
  const armedAt = useRef<number | null>(null);
  const [armed, setArmed] = useState(0);
  useEffect(() => {
    if (!armed) return undefined;
    const timer = setTimeout(() => { armedAt.current = null; setArmed(0); }, ARMED_MS);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <>
      <Button
        look={armed ? 'dark' : look}
        big
        className={armed ? 'armed' : ''}
        disabled={disabled}
        // A key held down repeats, and must not count as the second press.
        onKeyDown={(event) => { if (event.repeat) event.preventDefault(); }}
        onClick={() => {
          const next = tap(armedAt.current, Date.now());
          armedAt.current = next.armedAt;
          setArmed(next.armedAt ?? 0);
          if (next.act) onConfirm();
        }}
      >
        {armed ? again : children}
      </Button>
      <span className="sr-only" role="status">{armed ? again : ''}</span>
    </>
  );
};

export default ConfirmButton;
