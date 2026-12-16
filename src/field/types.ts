import type { Problem } from '../api/errors.ts';

/**
 * Where a record stands between this device and the office.
 *  - `needs_place`: kept here; the gateway will not take a punch without a location.
 *  - `waiting`: kept here, to be sent.
 *  - `received`: the gateway answered, and said it did not store it.
 *  - `stored`: the gateway said it keeps it.
 *  - `refused`: the gateway would not take it as written.
 *  - `local`: a note for this device only; there is nothing to send.
 */
export type SendState = 'needs_place' | 'waiting' | 'received' | 'stored' | 'refused' | 'local';

export interface Sendable {
  id: string;
  state: SendState;
  tries: number;
  lastTryAt: string | null;
  sentAt: string | null;
  officeId: string;
  /** The time the gateway kept, when it is not the original time. */
  officeTime: string | null;
  problem: Problem | null;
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
  | 'switch_out'
  | 'switch_in';

export interface Punch extends Sendable {
  action: 'in' | 'out';
  reason: PunchReason;
  /** When the worker pressed the button. Never rewritten. */
  at: string;
  job: JobRef | null;
  place: Place | null;
}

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
  techName: string;
  techSigned: boolean;
  leadName: string;
  leadSigned: boolean;
}

export interface LogRecord extends Sendable {
  writtenAt: string;
  form: LogForm;
}
