import type { KeyValue } from '../field/store.ts';

/** A list this device keeps for one worker. An unreadable one reads as empty and is left alone until the next write. */
export function readKept<T>(storage: KeyValue, key: string, isOne: (row: any) => boolean): T[] {
  try {
    const kept = JSON.parse(storage.getItem(key) ?? '[]');
    return Array.isArray(kept) ? kept.filter((row) => row && typeof row === 'object' && isOne(row)) : [];
  } catch {
    return [];
  }
}

/** False when the device had no room, so the screen can say so. */
export function writeKept<T>(storage: KeyValue, key: string, rows: T[]): boolean {
  try {
    storage.setItem(key, JSON.stringify(rows));
    return true;
  } catch {
    return false;
  }
}
