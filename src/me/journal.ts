/**
 * The private journal. Entries are locked with a passcode only the worker
 * knows before they are kept, so nobody who picks up the phone, and nobody at
 * the office, can read them. They are never sent anywhere. A forgotten
 * passcode cannot be recovered: the entries stay locked for good.
 */
import type { KeyValue } from '../field/store.ts';

export const JOURNAL_KEY = 'phoenix-journal:';
export const MIN_PASSCODE = 6;
export const MAX_ENTRY_LENGTH = 5000;
const ROUNDS = 310_000;
const CHECK = 'phoenix-journal';

interface Sealed {
  iv: string;
  data: string;
}

export interface JournalBox {
  v: 1;
  salt: string;
  rounds: number;
  /** A known word, sealed. Opening it proves the passcode. */
  check: Sealed;
  entries: (Sealed & { id: string })[];
}

export interface JournalEntry {
  id: string;
  at: string;
  text: string;
}

type Subtle = Pick<SubtleCrypto, 'importKey' | 'deriveKey' | 'encrypt' | 'decrypt'>;
interface Tools {
  subtle: Subtle;
  getRandomValues: <T extends ArrayBufferView | null>(array: T) => T;
}
// Called on `crypto` itself: both lose their way when taken off it.
const tools = (): Tools => ({
  subtle: globalThis.crypto.subtle,
  getRandomValues: (array) => globalThis.crypto.getRandomValues(array),
});

const toText = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const toBytes = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

async function keyFrom(passcode: string, salt: Uint8Array<ArrayBuffer>, rounds: number, { subtle }: Tools): Promise<CryptoKey> {
  const material = await subtle.importKey('raw', new TextEncoder().encode(passcode), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: rounds, hash: 'SHA-256' },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

async function seal(key: CryptoKey, text: string, { subtle, getRandomValues }: Tools): Promise<Sealed> {
  const iv = getRandomValues(new Uint8Array(12));
  const data = await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text));
  return { iv: toText(iv), data: toText(new Uint8Array(data)) };
}

async function unseal(key: CryptoKey, { iv, data }: Sealed, { subtle }: Tools): Promise<string> {
  return new TextDecoder().decode(await subtle.decrypt({ name: 'AES-GCM', iv: toBytes(iv) }, key, toBytes(data)));
}

export const passcodeOk = (passcode: string): boolean => passcode.length >= MIN_PASSCODE;

export function readBox(storage: KeyValue, person: string): JournalBox | null {
  try {
    const box = JSON.parse(storage.getItem(JOURNAL_KEY + person) ?? 'null');
    return box?.v === 1 && typeof box.salt === 'string' && box.check && Array.isArray(box.entries) ? box : null;
  } catch {
    return null;
  }
}

export function saveBox(storage: KeyValue, person: string, box: JournalBox): boolean {
  try {
    storage.setItem(JOURNAL_KEY + person, JSON.stringify(box));
    return true;
  } catch {
    return false;
  }
}

/** A new, empty journal under a new passcode. `rounds` is lower only in tests. */
export async function newBox(passcode: string, rounds = ROUNDS, with_ = tools()): Promise<{ box: JournalBox; key: CryptoKey }> {
  if (!passcodeOk(passcode)) throw new Error('The passcode is too short');
  const salt = with_.getRandomValues(new Uint8Array(16));
  const key = await keyFrom(passcode, salt, rounds, with_);
  return { box: { v: 1, salt: toText(salt), rounds, check: await seal(key, CHECK, with_), entries: [] }, key };
}

/** The key, or null when the passcode is not the one the journal was locked with. */
export async function openBox(box: JournalBox, passcode: string, with_ = tools()): Promise<CryptoKey | null> {
  try {
    const key = await keyFrom(passcode, toBytes(box.salt), box.rounds, with_);
    return (await unseal(key, box.check, with_)) === CHECK ? key : null;
  } catch {
    return null;
  }
}

export async function addEntry(box: JournalBox, key: CryptoKey, entry: JournalEntry, with_ = tools()): Promise<JournalBox> {
  const text = entry.text.trim().slice(0, MAX_ENTRY_LENGTH);
  if (!text) return box;
  const sealed = await seal(key, JSON.stringify({ at: entry.at, text }), with_);
  return { ...box, entries: [...box.entries, { id: entry.id, ...sealed }] };
}

export const dropEntry = (box: JournalBox, id: string): JournalBox => ({ ...box, entries: box.entries.filter((entry) => entry.id !== id) });

/** Newest first. An entry that cannot be opened is left out, not guessed at. */
export async function readEntries(box: JournalBox, key: CryptoKey, with_ = tools()): Promise<JournalEntry[]> {
  const opened = await Promise.all(box.entries.map(async (entry) => {
    try {
      const { at, text } = JSON.parse(await unseal(key, entry, with_));
      return typeof at === 'string' && typeof text === 'string' ? { id: entry.id, at, text } : null;
    } catch {
      return null;
    }
  }));
  return opened.filter((entry): entry is JournalEntry => entry !== null).sort((a, b) => b.at.localeCompare(a.at));
}
