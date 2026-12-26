// Shared types for Phoenix Command (next).
// WorkRow and DailyLogFormData are the existing contract from ../../src/types/index.ts,
// kept field-for-field so the same gateway endpoint accepts both apps.

export type Lang = 'en' | 'es';
export type Role = 'tech' | 'lead' | 'office' | 'owner';

export interface Me {
  id: string;
  displayName: string;
  role: Role;
}

export interface GeoPoint {
  lat: number;
  lng: number;
  accuracy?: number;
}

export type Phase = 'rough-in' | 'trim-out';

export interface Job {
  id: string;
  name: string;
  address: string;
  phase: Phase;
  start: string; // "07:00"
  note?: string;
}

// ---- existing contract (unchanged) ----------------------------------------
export interface WorkRow {
  taskItem: string;
  qty: number;
  estTime: string;
  description: string;
}

export interface DailyLogFormData {
  date: string;
  technicianName: string;
  jobAddress: string;
  phase: Phase;
  completedWork: WorkRow[];
  incompleteWork: WorkRow[];
  notes: string;
  materialNeeded: string;
  techSignature: string;
  leadSignature: string;
  photos: string[];
}

// ---- things a person sends -------------------------------------------------
export interface ClockPayload {
  action: 'clock_in' | 'clock_out';
  timestamp: string; // when the person tapped, not when it was sent
  location: GeoPoint | null;
  note?: string;
  jobId?: string;
}

/** Existing daily-log fields plus optional extras the gateway may ignore. */
export interface DailyLogPayload extends DailyLogFormData {
  jobId?: string;
  voiceNoteIds: string[];
  lang: Lang;
}

export interface AttachmentMeta {
  id: string;
  type: 'photo' | 'voice';
  mime: string;
  capturedAt: string;
  jobId?: string;
  caption?: string;
  durationSec?: number;
  lang?: Lang;
}

export type ItemType = 'help' | 'material' | 'handoff';
export type Urgency = 'now' | 'today' | 'tomorrow';

export interface ItemPayload {
  id: string;
  type: ItemType;
  category: string; // a code, shown to each reader in their own language
  urgency: Urgency;
  jobId?: string;
  qty?: number;
  text: string;
  lang: Lang;
  attachmentIds: string[];
  needsDecision: boolean;
}

export type ItemStatus = 'sent' | 'seen' | 'working' | 'done';
export type Decision = 'yes' | 'no' | 'call';

export interface ItemUpdatePayload {
  itemId: string;
  status?: ItemStatus;
  reply?: string;
  decision?: Decision;
}

export interface LogSignPayload {
  logId: string;
  signature: string;
}

// ---- what the server shows back --------------------------------------------
export interface Item extends ItemPayload {
  createdAt: string;
  by: { id: string; name: string };
  jobName?: string;
  status: ItemStatus;
  reply?: string;
  replyBy?: string;
  decision?: Decision;
  decidedBy?: string;
  updatedAt: string;
}

export interface LogRecord extends DailyLogPayload {
  id: string;
  by: { id: string; name: string };
  receivedAt: string;
  leadSignedBy?: string;
}

export interface Punch {
  id: string;
  action: 'clock_in' | 'clock_out';
  timestamp: string;
  jobId?: string;
  location?: GeoPoint | null;
}

export interface MyRecord {
  asOf: string;
  punches: Punch[];
  logs: LogRecord[];
  attachments: AttachmentMeta[];
  items: Item[];
}

export interface CrewFact {
  id: string;
  name: string;
  status: 'in' | 'out' | 'none';
  since?: string;
  minutesToday: number;
  jobName?: string;
  logIn: boolean;
}

export interface BriefFacts {
  asOf: string;
  crew: CrewFact[];
  jobsToday: number;
  photos: number;
  voiceNotes: number;
  finished: { task: string; qty: number }[];
  items: Item[];
}

// ---- outbox ----------------------------------------------------------------
export type EntryKind = 'clock' | 'dailylog' | 'attachment' | 'item' | 'itemUpdate' | 'logSign';

export interface PayloadByKind {
  clock: ClockPayload;
  dailylog: DailyLogPayload;
  attachment: AttachmentMeta;
  item: ItemPayload;
  itemUpdate: ItemUpdatePayload;
  logSign: LogSignPayload;
}

export interface OutboxEntry<K extends EntryKind = EntryKind> {
  /** Also the idempotency key: the server keeps one record per id, however often it arrives. */
  id: string;
  seq: number;
  ownerId: string;
  kind: K;
  createdAt: string;
  payload: PayloadByKind[K];
  hasBlob?: boolean;
  /** Not sent before this time (ISO); used while an entry is briefly being completed. */
  holdUntil?: string;
  /** Small things kept only on this phone (e.g. a photo thumbnail). Never sent. */
  local?: { thumb?: string };
  state: 'queued' | 'sent' | 'rejected';
  attempts: number;
  lastError?: string;
  sentAt?: string;
  duplicate?: boolean;
}

export type SendResult =
  | { ok: true; duplicate: boolean }
  | { ok: false; reason: 'network' | 'server' | 'auth' | 'rejected'; message?: string };
