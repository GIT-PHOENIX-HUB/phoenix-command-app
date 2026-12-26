/**
 * The one line on every screen, below the clock's buttons on Today and Clock
 * and at the top elsewhere: what is still on this phone, and when all of it has
 * reached the office. It says "the office has it" only when
 * the office's own answer stored every record and every file.
 */
import type { RequestRecord } from './requests.ts';
import { mondayOf } from './timeclock.ts';
import type { LogRecord, PhotoSend, Punch, Sendable, SendState } from './types.ts';

export interface Counts {
  punches: number;
  logs: number;
  requests: number;
  photos: number;
  voice: number;
}

export interface Records {
  punches: Punch[];
  logs: LogRecord[];
  requests: RequestRecord[];
}

export interface Whereabouts {
  /** On this phone, and still to be sent by itself. */
  waiting: Counts;
  /** The office answered and does not have it, or it is held back here. A person has to hand it in. */
  notStored: Counts;
  atOffice: Counts;
}

type Pile = keyof Whereabouts;

const none = (): Counts => ({ punches: 0, logs: 0, requests: 0, photos: 0, voice: 0 });

/** Null for a note that is never sent. */
const PILE: Record<SendState, Pile | null> = {
  waiting: 'waiting', needs_place: 'waiting', stored: 'atOffice', received: 'notStored', refused: 'notStored', held: 'notStored', local: null,
};

/** A file goes after its record, so it can come no further than that did. */
const pileOfFile = (record: Sendable, send: PhotoSend | undefined): Pile | null => (
  record.state === 'stored' ? PILE[send?.state ?? 'waiting'] : PILE[record.state]
);

/**
 * "I went back to work and did not punch" is never sent: the phone knows a
 * punch is missing and the office does not. It is said for as long as the
 * clock still shows its week.
 */
const knownMissing = (punch: Punch, now: Date): boolean => (
  punch.state === 'local' && punch.look === 'missed' && new Date(punch.at) >= mondayOf(now, 1)
);

export function whereItIs({ punches, logs, requests }: Records, now = new Date()): Whereabouts {
  const found: Whereabouts = { waiting: none(), notStored: none(), atOffice: none() };
  const put = (pile: Pile | null, kind: keyof Counts) => { if (pile) found[pile][kind] += 1; };
  for (const punch of punches) put(knownMissing(punch, now) ? 'notStored' : PILE[punch.state], 'punches');
  for (const [kind, records] of [['logs', logs], ['requests', requests]] as const) {
    for (const record of records) {
      put(PILE[record.state], kind);
      for (const { id } of record.form.photos) put(pileOfFile(record, record.photoSends?.[id]), 'photos');
      for (const { id } of record.form.voice ?? []) put(pileOfFile(record, record.voiceSends?.[id]), 'voice');
    }
  }
  return found;
}

export type WaySays =
  | 'noSignal' | 'noSignalSignIn' | 'noSignalNothing'
  /** With a signal: nothing goes until the worker signs in, or answers "Was this you?". */
  | 'signIn' | 'answer'
  | 'waiting' | 'notStored' | 'atOffice'
  /** A full phone did not keep a punch, and the app closed before the office had it. */
  | 'lost'
  /** Records with no proven owner are on this phone and were never sent. See older.ts. */
  | 'older'
  | 'nothing';

export interface Way {
  says: WaySays;
  counts: Counts;
  /** Punches a full phone lost. They are said whatever else waits. */
  lost: number;
}

const any = (counts: Counts) => Object.values(counts).some((count) => count > 0);

type Whole = Records & {
  online: boolean;
  signedIn: boolean;
  /** The worker has not said yet whether some of these are theirs. */
  asks: boolean;
  /** Punches a full phone lost. See lost.ts. */
  lost?: number;
  /** Records of an older app that are never sent. */
  older?: number;
  now?: Date;
};

function lineOf({ online, signedIn, asks, lost = 0, older = 0, now = new Date(), ...records }: Whole): Omit<Way, 'lost'> {
  const { waiting, notStored, atOffice } = whereItIs(records, now);
  if (any(waiting)) {
    const says = online ? (!signedIn ? 'signIn' : asks ? 'answer' : 'waiting') : signedIn ? 'noSignal' : 'noSignalSignIn';
    return { says, counts: waiting };
  }
  if (lost > 0) return { says: 'lost', counts: { ...none(), punches: lost } };
  if (!online) return { says: 'noSignalNothing', counts: waiting };
  if (!signedIn) return { says: 'nothing', counts: waiting };
  if (any(notStored)) return { says: 'notStored', counts: notStored };
  if (older > 0) return { says: 'older', counts: none() };
  return { says: any(atOffice) ? 'atOffice' : 'nothing', counts: atOffice };
}

export function wayToOffice({ signedIn, lost = 0, ...rest }: Whole): Way {
  // Without a sign-in nothing is told about earlier records, a lost one included.
  const told = signedIn ? lost : 0;
  return { ...lineOf({ ...rest, signedIn, lost: told }), lost: told };
}
