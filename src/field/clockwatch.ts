/**
 * Notices when the phone's clock is set back, so the next punch can be marked.
 * A clock set forward looks the same as a phone that slept, so it is not seen here.
 */
import type { KeyValue } from './store.ts';

const KEY = 'phoenix-clock-seen';
const ALLOWED_MS = 60_000;

export interface ClockWatch {
  /** Looks at the clock now. True while a change waits to be put on a punch. */
  check(): boolean;
  /** The change is on a punch now. */
  settle(): void;
}

export function clockWatch(
  storage: KeyValue,
  { now = () => Date.now(), elapsed = () => performance.now() }: { now?: () => number; elapsed?: () => number } = {},
): ClockWatch {
  let last: { wall: number; elapsed: number } | null = null;
  let movedHere = false;

  const read = (): { seen: number; moved: boolean } => {
    try {
      const saved = JSON.parse(storage.getItem(KEY) ?? 'null');
      if (Number.isFinite(saved?.seen)) return { seen: saved.seen, moved: saved.moved === true };
    } catch {
      // Unreadable: start watching from now.
    }
    return { seen: 0, moved: false };
  };
  const write = (seen: number, moved: boolean) => {
    try {
      storage.setItem(KEY, JSON.stringify({ seen, moved }));
    } catch {
      // A full phone still has `movedHere` while the app is open.
    }
  };

  return {
    check() {
      const wall = now();
      const ticks = elapsed();
      const saved = read();
      const slipped = last !== null && (ticks - last.elapsed) - (wall - last.wall) > ALLOWED_MS;
      movedHere = movedHere || saved.moved || slipped || wall < saved.seen - ALLOWED_MS;
      last = { wall, elapsed: ticks };
      write(wall, movedHere);
      return movedHere;
    },
    settle() {
      movedHere = false;
      write(now(), false);
    },
  };
}
