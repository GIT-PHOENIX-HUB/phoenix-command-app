/**
 * Whose records this device may open without a sign-in. A worker whose app was
 * only closed may go on working without a signal. A worker who signed out may
 * not: their records stay shut until they sign in again.
 */
import type { KeyValue } from './store.ts';

export interface Owner {
  /** Tenant and object id. Separates one worker's records from another's on a shared device. */
  id: string;
  name: string;
}

/** An id has a slash between the tenant and the person. Older apps used the username, which has none and proves nobody. */
export const isProven = (id: string) => id.includes('/');

const LAST_KEY = 'phoenix-last-person';
const DOOR_KEY = 'phoenix-door:';

export const isOwnerKey = (key: string | null) => key === LAST_KEY || Boolean(key?.startsWith(DOOR_KEY));

/** True from a sign-out until the same worker signs in again. */
export const isShut = (storage: KeyValue, id: string) => storage.getItem(DOOR_KEY + id) === 'shut';

/** The worker who may go on without signing in, if there is one. */
export function offlineOwner(storage: KeyValue): Owner | null {
  try {
    const saved = JSON.parse(storage.getItem(LAST_KEY) || 'null');
    if (typeof saved?.id !== 'string' || !isProven(saved.id) || typeof saved?.name !== 'string' || isShut(storage, saved.id)) return null;
    return { id: saved.id, name: saved.name };
  } catch {
    return null;
  }
}

/** True when the last worker here signed out, so nobody is offered to go on without signing in. */
export function lastSignedOut(storage: KeyValue): boolean {
  const last = storage.getItem(LAST_KEY);
  return last !== null && offlineOwner(storage) === null;
}

/** Only for a worker who has just proved who they are. */
export function openFor(storage: KeyValue, { id, name }: Owner): void {
  try {
    // The name first: if only one of the two fits, the device must not go on naming the worker before this one.
    storage.setItem(LAST_KEY, JSON.stringify({ id, name }));
    // As long as 'shut', so a full device can always take the sign-out.
    storage.setItem(DOOR_KEY + id, 'open');
  } catch {
    // A full device: the worker is signed in, but cannot come back without a signal.
  }
}

export function shutFor(storage: KeyValue, { id }: Owner): void {
  try {
    storage.setItem(DOOR_KEY + id, 'shut');
  } catch {
    storage.setItem(LAST_KEY, '');
  }
}
