import React, { useEffect, useState } from 'react';
import { Button } from './ui';

const ARMED_MS = 4_000;

/** Two taps, so a glove or a pocket cannot do it by accident. The first tap changes the words; the second one acts. */
const ConfirmButton: React.FC<{
  look?: 'primary' | 'plain' | 'dark';
  again: string;
  onConfirm: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}> = ({ look = 'plain', again, onConfirm, disabled, children }) => {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return undefined;
    const timer = setTimeout(() => setArmed(false), ARMED_MS);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <Button
      look={armed ? 'dark' : look}
      big
      className={armed ? 'armed' : ''}
      disabled={disabled}
      onClick={() => {
        if (!armed) { setArmed(true); return; }
        setArmed(false);
        onConfirm();
      }}
    >
      {armed ? again : children}
    </Button>
  );
};

export default ConfirmButton;
