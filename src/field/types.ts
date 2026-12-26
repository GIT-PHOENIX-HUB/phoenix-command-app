import type { Problem } from '../api/errors.ts';

/**
 * Where a record stands between this device and the office.
 *  - `needs_place`: kept here while the phone reads where it is. Never for longer than place.ts allows.
 *  - `waiting`: kept here, to be sent.
 *  - `received`: the gateway answered, and said it did not store it.
 *  - `stored`: the gateway said it keeps it.
 *  - `refused`: the gateway would not take it as written.
 *  - `local`: a note for this device only; there is nothing to send.
 *  - `held`: kept here and not sent, because the worker said it is not theirs. See unsigned.ts.
 */
export type SendState = 'needs_place' | 'waiting' | 'received' | 'stored' | 'refused' | 'local' | 'held';

export interface Sendable {
  id: string;
  state: SendState;
  tries: number;
  lastTryAt: string | null;
  /** When it was first tried, by this phone's clock. */
  firstTryAt?: string;
  /** How often the office, or the way to it, failed on this record, and since when. A missing signal or sign-in is not counted. */
  faults?: number;
  failingSince?: string;
  sentAt: string | null;
  officeId: string;
  /** The time the gateway kept, when it is not the original time. */
  officeTime: string | null;
  problem: Problem | null;
  /** The office keeps it, but a person there still has to settle it. */
  officeLook?: boolean;
  /** Added without a sign-in, in this visit. See unsigned.ts. */
  unsigned?: string;
  /** What the office said it noted about the record, in its own words for each mark. */
  officeFlags?: string[];
  /** On a clock-in: the earlier shift the office left open when it took this one. */
  officeLeftOpen?: OpenShift;
}

/** A shift that was never clocked out. It counts for nothing until the office settles it. */
export interface OpenShift {
  /** The id its clock-in was sent with. Null when no phone sent it, or this phone does not know. */
  id: string | null;
  at: string;
  /** The job number, or empty. */
  job: string;
}

export interface JobRef {
  id: string;
  title: string;
}

export interface Place {
  lat: number;
  lng: number;
  accuracy: number | null;
  at: string;
}

export type PunchReason =
  | 'shift_start'
  | 'shift_end'
  | 'break_start'
  | 'break_end'
  | 'switch'
  /** An older app kept a switch as an "out" and an "in" with the same time. */
  | 'switch_out'
  | 'switch_in'
  /**
   * Notes to the office, not punches: see `isNote` in timeclock.ts. The worker
   * says that a break, or another punch, was missed. The phone says that its
   * clock was wrong at a punch the office already has, or that the office did
   * not take a punch.
   */
  | 'note_break'
  | 'note_missed'
  | 'note_clock'
  | 'note_refused';

/**
 * Why a person has to look at a punch before anyone is paid from it.
 *  - `clock`: the phone's clock was changed, so the time may be wrong.
 *  - `missed`: a punch is missing around here.
 */
export type Look = 'clock' | 'missed';

export interface Punch extends Sendable {
  /** `switch` leaves `fromJob` and starts `job` in one act. */
  action: 'in' | 'out' | 'switch';
  reason: PunchReason;
  /** When the worker pressed the button. Never rewritten. */
  at: string;
  job: JobRef | null;
  fromJob: JobRef | null;
  /** For an "out" or a switch: the id of the clock-in it ends. */
  inId?: string;
  /** Pressed after a refusal, going on from what the office said it has. */
  fromOffice?: boolean;
  /** On a clock-in the morning after a forgotten clock-out: the shift it leaves open for the office. */
  leavesOpen?: OpenShift;
  look: Look | null;
  /** `look` as it was at the first try, until the office answers. */
  lookSent?: Look | null;
  place: Place | null;
  /** Why there is no place: the worker said no, or the phone could not tell. */
  noPlace?: NoPlace;
  /** The worker's answer, after signing in, about a punch added without a sign-in. */
  claim?: Claim;
  /** `claim` and the clock-in named, as they were at the first try. One id goes to the office with one content. */
  claimSent?: Claim | 'not_asked';
  inIdSent?: string | null;
}

export type NoPlace = 'denied' | 'unavailable';
export type Claim = 'mine' | 'not_mine';

export type Phase = 'rough' | 'trim' | 'service';

export interface WorkItem {
  task: string;
  qty: string;
  time: string;
  finished: boolean;
}

export interface PhotoRef {
  id: string;
  name: string;
}

export interface LogForm {
  date: string;
  job: JobRef | null;
  phase: Phase;
  crew: string;
  hours: string;
  work: string;
  items: WorkItem[];
  unfinished: string;
  materials: string;
  needed: string;
  photos: PhotoRef[];
  /** Voice notes kept with this log, sent like its photos. */
  voice?: VoiceRef[];
  techName: string;
  techSigned: boolean;
  /** What the worker picked and the app did not fill in. A picked job ends when the date moves on. Not in logs that are sent. */
  byHand?: { date?: boolean; job?: boolean };
  /** Only in logs written before the lead signed from their own phone. */
  leadName?: string;
  leadSigned?: boolean;
}

/** How far one photo of a stored log has come. A photo with none of this has not been tried. */
export interface PhotoSend {
  state: 'waiting' | 'received' | 'stored' | 'refused';
  officeId: string;
  problem: Problem | null;
  /** The office confirmed it, and the copy on this phone was removed to make room. */
  freed?: boolean;
}

export interface LogRecord extends Sendable {
  writtenAt: string;
  form: LogForm;
  photoSends?: Record<string, PhotoSend>;
  voiceSends?: Record<string, PhotoSend>;
  claim?: Claim;
}

export interface VoiceRef {
  id: string;
  seconds: number;
  /** The language the app was in, so the office knows what it will hear. */
  lang: string;
}
