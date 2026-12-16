/**
 * Notices when the phone's clock is changed, so punches can be marked.
 *  - Set back: the clock shows a time from before one it has already shown, or falls behind the running timer.
 *  - Set ahead: the clock gets ahead of the running timer while the app stays in view. Out of view that proves
 *    nothing, because the timer stands still while a phone sleeps.
 *  - Wrong either way: the office's answer carries a different time.
 */
import type { KeyValue } from './store.ts';

const KEY = 'phoenix-clock-seen';
const ALLOWED_MS = 60_000;
/** The office's own clock may be a little off too. */
const OFFICE_ALLOWED_MS = 120_000;

type Moved = '' | 'back' | 'ahead';

interface Seen {
  /** The last time the clock showed. */
  seen: number;
  /** A change that is not on a punch yet. */
  moved: Moved;
  /** By the last office answer the clock is wrong. */
  wrong: boolean;
}

export interface ClockWatch {
  /** Looks at the clock now. True while the next punch has to be marked. `inView`: the app was on the screen since the last look. */
  check(options?: { inView?: boolean }): boolean;
  /** Compares with the time in an office answer that was asked for and came in at these times. True when the clock is wrong. */
  office(receivedAt: string, asked: number, answered: number): boolean;
  /** The change is on a punch now. */
  settle(): void;
}

export function clockWatch(
  storage: KeyValue,
  { now = () => Date.now(), elapsed = () => performance.now() }: { now?: () => number; elapsed?: () => number } = {},
): ClockWatch {
  let last: { wall: number; elapsed: number } | null = null;
  let state: Seen = { seen: 0, moved: '', wrong: false };
  // A device with no room to write it down goes by `state` while the app is open.
  let written = true;

  const read = (): void => {
    if (!written) return;
    try {
      const saved = JSON.parse(storage.getItem(KEY) ?? 'null');
      if (!Number.isFinite(saved?.seen)) return;
      const moved: Moved = saved.moved === true ? 'back' : ['back', 'ahead'].includes(saved.moved) ? saved.moved : '';
      state = { seen: saved.seen, moved, wrong: saved.wrong === true };
    } catch {
      // Unreadable: go on with what this window knows.
    }
  };
  const write = (change: Partial<Seen>) => {
    state = { ...state, ...change };
    try {
      storage.setItem(KEY, JSON.stringify(state));
      written = true;
    } catch {
      written = false;
    }
  };

  return {
    check({ inView = false } = {}) {
      const wall = now();
      const ticks = elapsed();
      read();
      const gained = last === null ? 0 : (wall - last.wall) - (ticks - last.elapsed);
      const back = gained < -ALLOWED_MS || wall < state.seen - ALLOWED_MS;
      const ahead = inView && gained > ALLOWED_MS;
      last = { wall, elapsed: ticks };
      write({ seen: wall, moved: back ? 'back' : state.moved || (ahead ? 'ahead' : '') });
      return state.moved !== '' || state.wrong;
    },
    office(receivedAt, asked, answered) {
      const office = Date.parse(receivedAt);
      if (Number.isNaN(office)) return state.wrong;
      read();
      const wrong = office < asked - OFFICE_ALLOWED_MS || office > answered + OFFICE_ALLOWED_MS;
      // A right clock clears a jump ahead. One that was set back stays: punches from before may be wrong.
      write({ wrong, moved: !wrong && state.moved === 'ahead' ? '' : state.moved });
      return wrong;
    },
    settle() {
      write({ seen: now(), moved: '' });
    },
  };
}
