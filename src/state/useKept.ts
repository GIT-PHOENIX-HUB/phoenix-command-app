import { useCallback, useEffect, useState } from 'react';

export interface Kept<T> {
  rows: T[];
  /** Runs `edit` on the newest copy and keeps what it returns. */
  change: (edit: (rows: T[]) => T[]) => void;
  /** False when this device could not keep the last change. */
  kept: boolean;
}

/** A list one worker keeps on this device, the same in every open window. */
export function useKept<T>(key: string, read: () => T[], save: (rows: T[]) => boolean): Kept<T> {
  const [rows, setRows] = useState(read);
  const [kept, setKept] = useState(true);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => { if (event.key === key) setRows(read()); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
    // `read` and `save` belong to `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const change = useCallback((edit: (rows: T[]) => T[]) => {
    const next = edit(read());
    setKept(save(next));
    setRows(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return { rows, change, kept };
}
