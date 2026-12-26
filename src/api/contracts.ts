/**
 * The request and answer shapes of the Phoenix gateway's field routes
 * (python-runtime: routes/v1_field.py, v3_chat.py, v1_files.py, v1_sf.py).
 * Everything the app sends goes through a builder in this file.
 *
 * These shapes follow the gateway's field-records work, which is not merged.
 * The gateway's main code answers clock punches and daily logs without storing
 * them and has no route for a job switch, a log photo or reading punches back.
 * docs/CONNECTED.md lists route by route what is and is not there. Whatever
 * the gateway is, a record counts as stored only when its answer says so.
 */
import type { Look, LogRecord, OpenShift, Punch, PunchReason } from '../field/types.ts';

export const MAX_CHAT_LENGTH = 4000;
export const MAX_CHAT_MESSAGES = 200;

/**
 * On a punch added without a sign-in: what the worker said about it after
 * signing in. The gateway's field-records work keeps it, names
 * `without_sign_in` in the answer's `flags`, and holds `not_mine` and
 * `not_asked` at zero hours. The phone sends a `not_mine` punch only to an
 * office that has shown it keeps the mark. See field/unsigned.ts.
 */
export type WithoutSignIn = 'mine' | 'not_mine' | 'not_asked';

export interface TimePunchBody {
  action: 'in' | 'out';
  lat?: number;
  lng?: number;
  without_sign_in?: WithoutSignIn;
  accuracy_m?: number;
  job_id?: string;
  /** The same on every try, so the office keeps one. */
  client_id: string;
  punched_at: string;
  located_at?: string;
  /** On an "out": the `client_id` of the clock-in it ends, when this phone knows it. */
  in_client_id?: string;
  reason?: string;
  needs_look?: string;
}

export interface JobSwitchBody {
  client_id: string;
  punched_at: string;
  /** Left out when only the office knows the open job. */
  from_job_id?: string;
  to_job_id: string;
  lat?: number;
  lng?: number;
  without_sign_in?: WithoutSignIn;
  accuracy_m?: number;
  located_at?: string;
  in_client_id?: string;
  needs_look?: string;
}

/**
 * The office's own names, in an answer's `flags`, for the marks the phone
 * shows. A mark counts as kept only when the office names it.
 */
export const OFFICE_FLAGS = { noPlace: 'no_place', withoutSignIn: 'without_sign_in', sentLate: 'sent_late', timeAhead: 'time_ahead' } as const;

/**
 * A punch without a location still goes: it carries no `lat` and `lng`, and the
 * gateway's field-records work keeps it and names `no_place`. No made-up place
 * is ever sent.
 */
function placeFields({ place }: Punch) {
  if (!place || !Number.isFinite(place.lat) || !Number.isFinite(place.lng)) return {};
  return {
    lat: place.lat,
    lng: place.lng,
    ...(place.accuracy !== null && Number.isFinite(place.accuracy) ? { accuracy_m: place.accuracy } : {}),
    located_at: place.at,
  };
}

const inField = ({ inId, inIdSent = inId }: Punch) => (inIdSent ? { in_client_id: inIdSent } : {});
const lookField = ({ look, lookSent = look }: Punch) => (lookSent ? { needs_look: lookSent } : {});
const signInField = ({ unsigned, claim, claimSent = claim ?? 'not_asked' }: Punch) => (unsigned ? { without_sign_in: claimSent } : {});

/**
 * Half of a switch from an older app: the office takes that reason only on a
 * switch. A note about a missed break goes as the start of a break, which is
 * the office's nearest word. The other notes have none.
 */
const reasonField = ({ reason }: Punch) => {
  if (reason === 'note_break') return { reason: 'break_start' };
  return ['switch_out', 'switch_in', 'note_missed', 'note_clock', 'note_refused'].includes(reason) ? {} : { reason };
};

export function buildTimePunch(punch: Punch): TimePunchBody {
  if (punch.action === 'switch') throw new Error('A switch is sent as a switch');
  return {
    action: punch.action,
    ...placeFields(punch),
    ...(punch.job ? { job_id: punch.job.id } : {}),
    client_id: punch.id,
    punched_at: punch.at,
    ...inField(punch),
    ...reasonField(punch),
    ...lookField(punch),
    ...signInField(punch),
  };
}

/** Leaving one job and starting the next is one request, so the office has both or neither. */
export function buildJobSwitch(punch: Punch): JobSwitchBody {
  if (punch.action !== 'switch' || !punch.job) throw new Error('A switch needs a job to go to');
  return {
    client_id: punch.id,
    punched_at: punch.at,
    ...(punch.fromJob ? { from_job_id: punch.fromJob.id } : {}),
    to_job_id: punch.job.id,
    ...placeFields(punch),
    ...inField(punch),
    ...lookField(punch),
    ...signInField(punch),
  };
}

export interface DailyLogBody {
  job_id: string;
  hours: number;
  crew: string;
  materials_used: string;
  work_performed: string;
  flags?: string;
  /** The working day the log is about. */
  log_date: string;
  /** The same on every try, so the office keeps one. */
  client_id: string;
}

const PHASE_NAMES = { rough: 'Rough-in', trim: 'Trim-out', service: 'Service' } as const;

/** The office reads these lines, so their labels are always in English. */
export function buildDailyLog(log: LogRecord): DailyLogBody {
  const { form } = log;
  const line = (label: string, value: string) => (value.trim() ? `${label}: ${value.trim()}` : '');
  const items = form.items
    .filter((item) => item.task.trim())
    .map((item) => [
      `- ${item.task.trim()}`,
      item.qty.trim() ? `qty ${item.qty.trim()}` : '',
      item.time.trim() ? `time ${item.time.trim()}` : '',
      item.finished ? '' : 'NOT FINISHED',
    ].filter(Boolean).join(', '));
  const work = [
    `Phase: ${PHASE_NAMES[form.phase]}`,
    form.work.trim(),
    ...items,
  ].filter(Boolean).join('\n');
  const flags = [
    line('Date', form.date),
    line('Not finished', form.unfinished),
    line('Needed next', form.needed),
    form.photos.length ? `Photos: ${form.photos.length}` : '',
    line('Signed by technician', form.techSigned ? form.techName : ''),
    // Only a log from before the lead signed from their own phone carries a name here.
    form.leadSigned && form.leadName ? line('Signed by lead', form.leadName) : 'Lead has not signed',
    form.voice?.length ? `Voice notes: ${form.voice.length}` : '',
    log.unsigned ? `Added without signing in: ${log.claim === 'mine' ? 'the worker says it is theirs' : log.claim === 'not_mine' ? 'the worker says it is NOT theirs' : 'the worker was not asked'}` : '',
  ].filter(Boolean).join('\n');

  return {
    job_id: form.job?.id ?? '',
    hours: Number(form.hours),
    crew: form.crew.trim(),
    materials_used: form.materials.trim() || 'None',
    work_performed: work,
    ...(flags ? { flags } : {}),
    log_date: form.date,
    client_id: log.id,
  };
}

export interface WriteReceipt {
  /** True only when the gateway says it keeps the record and names it. */
  stored: boolean;
  officeId: string;
  /** The time the gateway kept for the record, when it gives one. */
  keptAt: string | null;
  /** The office's own time when this arrived. Null on a repeat, which gives the time of the first arrival. */
  receivedAt: string | null;
  /** Only on a repeat: the office's own time when the first one arrived. */
  firstReceivedAt?: string;
  /** Kept, and a person at the office still has to settle it. */
  officeLook: boolean;
  /** The office's names for what it noted about the record. A mark the phone sent is kept only if it is named here. */
  flags?: string[];
  /** On a clock-in the office took while an earlier day's shift was open: that shift, which it left open. */
  leftOpen?: OpenShift | null;
}

/** Whether the worker is clocked in, as the office has it. */
export interface ClockStatus {
  /** False unless the answer was live. */
  known: boolean;
  status: 'in' | 'out' | 'break';
  since: string | null;
  job: string;
  inId: string | null;
  todayHours: number | null;
  weekHours: number | null;
  onHold: number;
  /** Shifts that were never clocked out and wait for the office, oldest first. Empty when the office names none. */
  leftOpen: OpenShift[];
}

/** A shift the office left open, from `left_open` in its answer. Null when it is not one. */
function readOpenShift(value: unknown): OpenShift | null {
  const { client_id: id, punched_at: at, job_id: job } = (value ?? {}) as Record<string, unknown>;
  if (typeof at !== 'string' || Number.isNaN(Date.parse(at))) return null;
  return { id: typeof id === 'string' ? id : null, at, job: typeof job === 'string' ? job : '' };
}

export function readClockStatus(payload: unknown): ClockStatus {
  const body = (payload ?? {}) as Stamped;
  const status = body.status === 'in' || body.status === 'break' ? body.status : 'out';
  const hours = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
  return {
    known: isLive(body) && typeof body.status === 'string',
    status,
    since: typeof body.since === 'string' && !Number.isNaN(Date.parse(body.since)) ? body.since : null,
    job: typeof body.job_id === 'string' ? body.job_id : '',
    inId: typeof body.in_client_id === 'string' ? body.in_client_id : null,
    todayHours: hours(body.today_hours),
    weekHours: hours(body.week_hours),
    onHold: typeof body.on_hold === 'number' ? body.on_hold : 0,
    leftOpen: (Array.isArray(body.left_open) ? body.left_open : []).map(readOpenShift).filter((shift): shift is OpenShift => shift !== null),
  };
}

/** A punch as the office holds it, found by the id the phone sent it with. */
export interface OfficeRecord {
  officeId: string;
  flags: string[];
  onHold: boolean;
  withoutSignIn: WithoutSignIn | null;
  inId: string | null;
  look: string | null;
}

/**
 * The office's own record of one punch, from `GET /v1/timeclock/punches`. A job
 * switch is two rows under one id. Null when the answer is not live or does
 * not hold it.
 */
export function readPunchAtOffice(payload: unknown, clientId: string): OfficeRecord | null {
  const body = (payload ?? {}) as Stamped;
  if (!isLive(body) || !Array.isArray(body.punches)) return null;
  const rows = (body.punches as Record<string, unknown>[]).filter((row) => (row?.sent as Record<string, unknown> | undefined)?.client_id === clientId);
  const last = rows.at(-1);
  if (!last || typeof last.punch_id !== 'string') return null;
  const sent = last.sent as Record<string, unknown>;
  const mark = sent.without_sign_in;
  return {
    officeId: last.punch_id,
    flags: [...new Set(rows.flatMap((row) => (Array.isArray(row.flags) ? row.flags.filter((flag): flag is string => typeof flag === 'string') : [])))],
    onHold: rows.some((row) => row.on_hold === true),
    withoutSignIn: mark === 'mine' || mark === 'not_mine' || mark === 'not_asked' ? mark : null,
    inId: typeof sent.in_client_id === 'string' ? sent.in_client_id : null,
    look: typeof sent.needs_look === 'string' ? sent.needs_look : null,
  };
}

/** One punch on the office's own list of the worker's punches, from whichever phone it came. */
export interface PunchAtOffice {
  /** The id a phone sent it with. */
  id: string;
  /** Its time as the office counts it now. */
  at: string;
  reason: PunchReason;
  /** The job number, or empty. */
  job: string;
  /** When it came in. Null when the list does not say. */
  arrived: string | null;
  /** The office says it was sent late, and the worker can still say whether the time is right. Null when the list has no flags to tell by. */
  late: boolean | null;
  /** The office does not say that it counts and is not on hold, or a phone or the office doubts it. */
  strong: boolean;
  /** Why it is doubted, when the list says so. */
  look: Look | null;
  action: 'in' | 'out' | 'switch';
  /** The clock-in it ends, by the id that one was sent with. */
  inId: string | null;
  /** The office says that it counts and is not on hold. For a job switch, its half that ends the job before. */
  counts: boolean;
  /** The same for the half of a job switch that starts the next job. Otherwise as `counts`. */
  startCounts: boolean;
  /** On hold beside the shifts: it starts and ends none. */
  beside: boolean;
  /** Set aside by the office. It counts for nothing. */
  void: boolean;
  /** The office gave or confirmed its time, so it ends the shift that is open whatever clock-in it names. */
  ends: boolean;
  /** What a person at the office did to it. Null for nothing, and for a note or a punch that is not the worker's. */
  change: 'aside' | 'changed' | 'added' | null;
}

/** What the office calls a punch it holds beside the shifts. */
const BESIDE = ['inside_shift', 'unmatched', 'not_mine', 'not_asked'];

const SENT_REASONS: ReadonlySet<unknown> = new Set<PunchReason>(['shift_start', 'shift_end', 'break_start', 'break_end']);

/**
 * The office's list, from `GET /v1/timeclock/punches`. A job switch is two rows
 * under one id and one punch here. One the office added has no id from a phone
 * and gets one from the office's own. Null when the answer is not live, or does
 * not cover the days that were asked about.
 */
export function readPunchesAtOffice(payload: unknown, from?: string): PunchAtOffice[] | null {
  const body = (payload ?? {}) as Stamped;
  if (!isLive(body) || !Array.isArray(body.punches)) return null;
  // Asked about the days from `from` on, the office has to say that its answer starts there or earlier.
  if (from !== undefined && !(typeof body.from === 'string' && body.from <= from)) return null;
  const found = new Map<string, PunchAtOffice>();
  /** Punches a phone sent a note about later, because its clock was wrong. See `notesOwed` in field/timeclock.ts. */
  const wrongClock = new Set<string>();
  for (const row of body.punches as (Record<string, unknown> | null)[]) {
    const sent = (row?.sent ?? {}) as Record<string, unknown>;
    const added = sent.source === 'office';
    const id = added && typeof row?.punch_id === 'string' ? `office:${row.punch_id}` : sent.client_id;
    if (!row || typeof id !== 'string' || typeof row.punched_at !== 'string' || Number.isNaN(Date.parse(row.punched_at))) continue;
    const flags: unknown[] | null = Array.isArray(row.flags) ? row.flags : null;
    // See `isNote` in field/timeclock.ts: a clock-out that names no clock-in and only says that something is wrong.
    const note = row.action === 'out' && !sent.in_client_id && Boolean(sent.needs_look) && (!row.reason || row.reason === 'break_start');
    if (note && sent.needs_look === 'clock' && !flags?.includes('void')) wrongClock.add(id.replace(/-clock$/, ''));
    const before = found.get(id);
    const look = sent.needs_look === 'clock' || flags?.includes(OFFICE_FLAGS.timeAhead) ? 'clock' : sent.needs_look === 'missed' ? 'missed' : before?.look ?? null;
    const late = flags && flags.includes(OFFICE_FLAGS.sentLate) && !flags.includes('void') && !note && sent.without_sign_in !== 'not_mine';
    const done = (Array.isArray(row.corrections) ? row.corrections : []).map((each) => (each as { kind?: unknown } | null)?.kind);
    const aside = flags?.includes('void') === true || done.includes('void');
    const moved = typeof sent.punched_at === 'string' && Date.parse(sent.punched_at) !== Date.parse(row.punched_at);
    const corrected = moved || flags?.includes('corrected') === true || done.includes('change');
    const change = note || sent.without_sign_in === 'not_mine' && aside ? null : aside ? 'aside' : added ? 'added' : corrected ? 'changed' : null;
    const [action, inId] = [row.action === 'in' ? 'in' as const : 'out' as const, typeof sent.in_client_id === 'string' ? sent.in_client_id : null];
    const counts = row.counts === true && row.on_hold === false;
    found.set(id, {
      id,
      at: row.punched_at,
      reason: before ? 'switch' : SENT_REASONS.has(row.reason) ? row.reason as PunchReason : row.action === 'in' ? 'shift_start' : 'shift_end',
      job: typeof row.job_id === 'string' ? row.job_id : '',
      arrived: typeof sent.received_at === 'string' ? sent.received_at : null,
      // Of the two halves of a job switch one is enough, and a half nobody can tell about leaves the whole open.
      late: before?.late || late || (before?.late === null || late === null ? null : false),
      strong: before?.strong === true || row.on_hold !== false || row.counts !== true || Boolean(sent.needs_look) || look !== null,
      look,
      action: before ? 'switch' : action,
      inId: before?.inId ?? inId,
      counts: before?.counts ?? counts,
      startCounts: counts,
      beside: before?.beside === true || (row.on_hold !== false && BESIDE.some((name) => flags?.includes(name))),
      void: before?.void === true || aside,
      ends: before?.ends === true || added || moved || flags?.includes('time_confirmed') === true,
      change: before?.change ?? change,
    });
  }
  return [...found.values()].map((each) => (wrongClock.has(each.id) ? { ...each, strong: true, look: 'clock' as const } : each));
}

/**
 * Whether the office keeps the mark of a punch added without a sign-in, read
 * from its own record of the worker's punches (`GET /v1/timeclock/punches`):
 * an office that keeps the mark has a place for it, `sent.without_sign_in`, on
 * every punch. Null when the answer is not live or holds no punch to tell from.
 */
export function readKeepsMark(payload: unknown): boolean | null {
  const body = (payload ?? {}) as Stamped;
  const rows = Array.isArray(body.punches) ? (body.punches as { sent?: unknown }[]) : [];
  if (!isLive(body) || rows.length === 0) return null;
  return rows.every((row) => typeof row?.sent === 'object' && row.sent !== null && OFFICE_FLAGS.withoutSignIn in row.sent);
}

interface Stamped {
  _readiness?: unknown;
  _scaffold?: unknown;
  _mock?: unknown;
  [key: string]: unknown;
}

function isLive(body: Stamped): boolean {
  return body._readiness === 'live' && body._scaffold !== true && body._mock !== true;
}

const arrival = (body: Stamped) => ({
  receivedAt: typeof body.received_at === 'string' && body.repeat !== true ? body.received_at : null,
  ...(typeof body.received_at === 'string' && body.repeat === true ? { firstReceivedAt: body.received_at } : {}),
  officeLook: body.on_hold === true,
  flags: Array.isArray(body.flags) ? body.flags.filter((flag): flag is string => typeof flag === 'string') : [],
});

export function readPunchReceipt(payload: unknown): WriteReceipt {
  const body = (payload ?? {}) as Stamped;
  const officeId = typeof body.punch_id === 'string' ? body.punch_id : '';
  const keptAt = [body.punched_at, body.ts].find((value) => typeof value === 'string') as string | undefined;
  return {
    stored: isLive(body) && body.stored === true && officeId !== '',
    officeId,
    keptAt: keptAt ?? null,
    ...arrival(body),
    leftOpen: readOpenShift(body.left_open),
  };
}

export function readLogReceipt(payload: unknown): WriteReceipt {
  const body = (payload ?? {}) as Stamped;
  const officeId = typeof body.log_id === 'string' ? body.log_id : '';
  return { stored: isLive(body) && body.stored === true && officeId !== '', officeId, keptAt: null, ...arrival(body) };
}

export function readPhotoReceipt(payload: unknown): WriteReceipt {
  const body = (payload ?? {}) as Stamped;
  const officeId = typeof body.photo_id === 'string' ? body.photo_id : '';
  return { stored: isLive(body) && body.stored === true && officeId !== '', officeId, keptAt: null, ...arrival(body) };
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export function buildChat(turns: ChatTurn[]): { messages: ChatTurn[] } {
  const messages = turns
    .map(({ role, content }) => ({ role, content: content.trim() }))
    .filter((turn) => turn.content)
    .slice(-MAX_CHAT_MESSAGES);
  while (messages[0]?.role === 'assistant') messages.shift();
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'user') throw new Error('A chat request must end with a question');
  if (last.content.length > MAX_CHAT_LENGTH) throw new Error('The question is too long');
  return { messages };
}

export interface ReadResult<T> {
  /** False when the gateway answered but could not reach the source. */
  known: boolean;
  items: T[];
  /** How many there are at the source; the gateway passes on only the first page. */
  total: number;
  gaps: string[];
}

export interface Job {
  id: string;
  title: string;
  detail: string;
  status: string;
}

function gapsOf(body: Stamped): string[] {
  return Array.isArray(body._gaps) ? body._gaps.map(String) : [];
}

const text = (value: unknown): string => (
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
);

/**
 * The jobs route answers 200 with an empty list when Service Fusion cannot be
 * reached, so an empty list counts as "no jobs" only on a live answer.
 */
export function readJobs(payload: unknown): ReadResult<Job> {
  const body = (payload ?? {}) as Stamped;
  const rows = Array.isArray(body.items) ? (body.items as Record<string, unknown>[]) : [];
  const items = rows
    .map((row) => {
      const id = text(row.number) || text(row.id);
      return {
        id,
        title: text(row.customer_name) || id,
        detail: text(row.description),
        status: text(row.status),
      };
    })
    .filter((job) => job.id);
  const total = Number((body._meta as Record<string, unknown> | undefined)?.totalCount);
  return {
    known: isLive(body),
    items,
    total: Number.isFinite(total) ? Math.max(total, items.length) : items.length,
    gaps: gapsOf(body),
  };
}

export interface CrewMember {
  name: string;
  job: string;
}

export function readCrew(payload: unknown): ReadResult<CrewMember> {
  const body = (payload ?? {}) as Stamped;
  const rows = Array.isArray(body.crew) ? (body.crew as unknown[]) : [];
  const items = rows.map((row) => {
    if (typeof row === 'string') return { name: row.trim(), job: '' };
    const record = (row ?? {}) as Record<string, unknown>;
    return { name: text(record.name) || text(record.tech), job: text(record.job_id) || text(record.job) };
  }).filter((member) => member.name);
  return { known: isLive(body), items, total: items.length, gaps: gapsOf(body) };
}

export type FileRoot = 'phoenix_home' | 'memory';

export interface FileEntry {
  name: string;
  path: string;
  folder: boolean;
  size: number | null;
}

export function readTree(payload: unknown): FileEntry[] {
  const body = (payload ?? {}) as Stamped;
  const rows = Array.isArray(body.entries) ? (body.entries as Record<string, unknown>[]) : [];
  return rows
    .map((row) => ({
      name: text(row.name),
      path: text(row.path),
      folder: row.type === 'dir',
      size: typeof row.size === 'number' ? row.size : null,
    }))
    .filter((entry) => entry.name)
    .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name));
}
