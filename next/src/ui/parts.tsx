import { useEffect, useRef, useState, type ReactNode } from 'react';
import { go, useApp, useOutbox, useSpeaker, useT } from '../app/hooks';
import { runtime } from '../app/runtime';
import { getDraftBlob, saveDraftBlob, dropDraftBlob, type DraftFile } from '../app/actions';
import { newId } from '../core/ids';
import { canRecord, startRecording, type Recording } from '../core/media';
import { canDictate, startDictation, type Dictation } from '../core/speech';
import type { Job } from '../core/types';
import { IconBack, IconCheck, IconInbox, IconList, IconMic, IconPen, IconPhone, IconPlay, IconSpeaker, IconStop, IconUser, IconClock } from './icons';

// ---- frame ---------------------------------------------------------------------
export function ReadAloud({ id, text }: { id: string; text: string }) {
  const t = useT();
  const s = useSpeaker(id);
  if (!s.available || !text) return null;
  return (
    <button className={`iconbtn ${s.speaking ? 'on' : ''}`} onClick={() => s.toggle(text)} aria-label={s.speaking ? t('common.stop') : t('common.readAloud')} aria-pressed={s.speaking} data-testid="read-aloud">
      {s.speaking ? <IconStop /> : <IconSpeaker />}
    </button>
  );
}

function LangButton() {
  const { lang } = useApp();
  const next = lang === 'en' ? 'es' : 'en';
  return (
    <button className="iconbtn" onClick={() => runtime.setLang(next)} aria-label={next === 'es' ? 'Cambiar a español' : 'Switch to English'} lang={next} data-testid="lang-toggle">
      {next.toUpperCase()}
    </button>
  );
}

function StatusStrips() {
  const t = useT();
  const app = useApp();
  const entries = useOutbox();
  const waiting = entries.filter((e) => e.state === 'queued' && e.ownerId === app.me?.id).length;
  return (
    <div role="status" aria-live="polite">
      {app.me && app.auth === 'expired' && (
        <div className="strip expired" data-testid="strip-expired">
          <span>{t('auth.expired')}</span>
          <button onClick={() => void runtime.signIn().catch(() => undefined)}>{t('auth.signInAgain')}</button>
        </div>
      )}
      {!app.online && (
        <div className="strip offline" data-testid="strip-offline">
          <IconPhone />
          <span>
            {t('net.offline')}
            {waiting > 0 && <> {t.n('net.waiting', waiting)}.</>}
          </span>
        </div>
      )}
      {app.online && waiting > 0 && app.auth !== 'expired' && (
        <div className={`strip ${app.sync === 'trouble' ? 'trouble' : 'waiting'}`} data-testid="strip-waiting">
          <span>
            {app.sync === 'trouble' ? `${t('net.trouble')} ` : ''}
            {app.sync === 'sending' ? t('net.sending') : t.n('net.waiting', waiting)}
          </span>
          {app.sync !== 'sending' && <button onClick={runtime.kick}>{t('net.sendNow')}</button>}
        </div>
      )}
      {app.updateReady && (
        <div className="strip update">
          <span>{t('update.ready')}</span>
          <button onClick={() => runtime.applyUpdate()}>{t('update.restart')}</button>
        </div>
      )}
    </div>
  );
}

const NAV: Record<string, { route: string; label: string; icon: ReactNode }[]> = {
  tech: [
    { route: 'today', label: 'nav.today', icon: <IconClock /> },
    { route: 'sent', label: 'nav.sent', icon: <IconList /> },
    { route: 'me', label: 'nav.me', icon: <IconUser /> },
  ],
  lead: [
    { route: 'today', label: 'nav.today', icon: <IconClock /> },
    { route: 'logs', label: 'nav.logs', icon: <IconPen /> },
    { route: 'sent', label: 'nav.sent', icon: <IconList /> },
    { route: 'me', label: 'nav.me', icon: <IconUser /> },
  ],
  office: [
    { route: 'inbox', label: 'nav.inbox', icon: <IconInbox /> },
    { route: 'logs', label: 'nav.logs', icon: <IconPen /> },
    { route: 'brief', label: 'nav.brief', icon: <IconSpeaker /> },
    { route: 'me', label: 'nav.me', icon: <IconUser /> },
  ],
  owner: [
    { route: 'brief', label: 'nav.brief', icon: <IconSpeaker /> },
    { route: 'inbox', label: 'nav.inbox', icon: <IconInbox /> },
    { route: 'logs', label: 'nav.logs', icon: <IconPen /> },
    { route: 'me', label: 'nav.me', icon: <IconUser /> },
  ],
};

export function homeRoute(role: string): string {
  return NAV[role]?.[0].route ?? 'today';
}
export function allowedRoutes(role: string): string[] {
  const field = role === 'tech' || role === 'lead';
  return [...(NAV[role] ?? NAV.tech).map((n) => n.route), ...(field ? ['log', 'photo', 'need', 'office'] : [])];
}

export function Shell(props: { title?: string; back?: string; route: string; speech?: string; children: ReactNode }) {
  const t = useT();
  const app = useApp();
  const entries = useOutbox();
  const waiting = entries.filter((e) => e.state === 'queued' && e.ownerId === app.me?.id).length;
  const nav = app.me && !props.back ? NAV[app.me.role] ?? NAV.tech : null;
  return (
    <div className="app">
      <header className="top">
        {app.sample && <div className="sample" data-testid="sample-banner">{t('sample.banner')}</div>}
        <div className="bar">
          {props.back !== undefined && (
            <button className="iconbtn back" onClick={() => go(props.back!)} aria-label={t('common.back')} data-testid="back">
              <IconBack size={32} />
            </button>
          )}
          <div className="brand">
            {props.title ? <span className="title">{props.title}</span> : <>Phoenix <small>Command</small></>}
          </div>
          {props.speech && <ReadAloud id={props.route} text={props.speech} />}
          <LangButton />
        </div>
        <StatusStrips />
      </header>
      <main className={`main ${nav ? '' : 'no-nav'}`}>{props.children}</main>
      {nav && (
        <nav className="nav" aria-label="Main">
          <div className="nav-in">
            {nav.map((n) => (
              <a key={n.route} href={`#/${n.route}`} aria-current={props.route === n.route ? 'page' : undefined} data-testid={`nav-${n.route}`}>
                {n.icon}
                {t(n.label)}
                {n.route === 'sent' && waiting > 0 && <span className="badge">{waiting}</span>}
              </a>
            ))}
          </div>
        </nav>
      )}
    </div>
  );
}

export function SavedCopyNote({ remote }: { remote: { stale: boolean; savedAt?: string; data: unknown; loading: boolean } }) {
  const t = useT();
  if (remote.data === undefined) {
    if (remote.loading) return <p className="muted">{t('common.loading')}</p>;
    return <p className="note warn">{t('common.cantLoad')}</p>;
  }
  if (remote.stale && remote.savedAt) return <p className="note warn" data-testid="saved-copy">{t('common.savedCopy', { time: t.time(remote.savedAt) })}</p>;
  return null;
}

// ---- pickers --------------------------------------------------------------------
export function Chips<V extends string>(props: { options: { value: V; label: string }[]; value: V | undefined; onChange: (v: V) => void; seg?: boolean; testid?: string }) {
  return (
    <div className={props.seg ? 'seg' : 'chips'}>
      {props.options.map((o) => (
        <button key={o.value} type="button" className="chip" aria-pressed={props.value === o.value} onClick={() => props.onChange(o.value)} data-testid={props.testid ? `${props.testid}-${o.value}` : undefined}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function JobPicker({ jobs, value, onChange }: { jobs: Job[]; value: string | undefined; onChange: (id: string | undefined) => void }) {
  const t = useT();
  if (!jobs.length) return null;
  return (
    <div className="stack">
      <h2 className="h2">{t('common.job')}</h2>
      <Chips
        options={[...jobs.map((j) => ({ value: j.id, label: j.name })), { value: '', label: t('common.noJob') }]}
        value={value ?? ''}
        onChange={(v) => onChange(v || undefined)}
        testid="job"
      />
    </div>
  );
}

export function Toggle({ on, onChange, children, testid }: { on: boolean; onChange: (on: boolean) => void; children: ReactNode; testid?: string }) {
  return (
    <button type="button" className="toggle" aria-pressed={on} onClick={() => onChange(!on)} data-testid={testid}>
      <i />
      <span className="grow">{children}</span>
    </button>
  );
}

// ---- voice -----------------------------------------------------------------------
const MAX_RECORD_SEC = 180;

/** Plays a voice note: from this phone if it is still here, otherwise from the server. */
export function ClipButton({ load, seconds, label }: { load: () => Promise<Blob | undefined>; seconds?: number; label?: string }) {
  const t = useT();
  const [playing, setPlaying] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const url = useRef<string | null>(null);
  const stop = () => {
    audio.current?.pause();
    audio.current = null;
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null;
    setPlaying(false);
  };
  useEffect(() => stop, []);
  const toggle = async () => {
    if (playing) return stop();
    const blob = await load().catch(() => undefined);
    if (!blob) return;
    url.current = URL.createObjectURL(blob);
    const a = new Audio(url.current);
    audio.current = a;
    a.onended = stop;
    setPlaying(true);
    a.play().catch(stop);
  };
  return (
    <button type="button" onClick={() => void toggle()} aria-pressed={playing} data-testid="clip-play">
      {playing ? <IconStop size={22} /> : <IconPlay size={22} />}
      {label ?? t('voice.note')}
      {seconds ? ` · ${t('voice.seconds', { n: seconds })}` : ''}
    </button>
  );
}

/**
 * One big button: tap, talk, tap. The voice note is stored on the phone the moment
 * recording stops. Works with no signal and in any language.
 */
export function VoiceRecorder(props: { files: DraftFile[]; onChange: (files: DraftFile[]) => void; onBusy?: (busy: boolean) => void; compact?: boolean; label?: string }) {
  const t = useT();
  const [rec, setRec] = useState<Recording | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<Recording | null>(null);
  const clips = props.files.filter((f) => f.type === 'voice');
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => () => recRef.current?.cancel(), []);

  const finish = async () => {
    const r = recRef.current;
    if (!r) return;
    recRef.current = null;
    setRec(null);
    const out = await r.stop();
    const file: DraftFile = { id: newId(), type: 'voice', mime: out.mime, capturedAt: new Date().toISOString(), durationSec: out.durationSec };
    await saveDraftBlob(file.id, out.blob);
    latest.current.onChange([...latest.current.files, file]);
    latest.current.onBusy?.(false);
  };

  useEffect(() => {
    if (!rec) return;
    setElapsed(0);
    const started = Date.now();
    const id = setInterval(() => {
      const s = Math.round((Date.now() - started) / 1000);
      setElapsed(s);
      if (s >= MAX_RECORD_SEC) void finish();
    }, 500);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rec]);

  const start = async () => {
    setError(null);
    try {
      props.onBusy?.(true);
      const r = await startRecording();
      recRef.current = r;
      setRec(r);
    } catch (err) {
      props.onBusy?.(false);
      setError(err === 'denied' ? t('voice.denied') : t('voice.unsupported'));
    }
  };

  const remove = (id: string) => {
    void dropDraftBlob(id);
    props.onChange(props.files.filter((f) => f.id !== id));
  };

  const mm = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;
  return (
    <div className="stack">
      {canRecord() ? (
        <button type="button" className={`mic ${rec ? 'rec' : ''} ${props.compact ? 'compact' : ''}`} onClick={() => void (rec ? finish() : start())} aria-pressed={!!rec} data-testid="mic">
          {rec ? (
            <>
              <span className="rec-dot" />
              {t('voice.recording')} {mm} · {t('voice.stop')}
            </>
          ) : (
            <>
              <IconMic size={props.compact ? 32 : 44} />
              {props.label ?? t('voice.record')}
            </>
          )}
        </button>
      ) : (
        <p className="note warn">{t('voice.unsupported')}</p>
      )}
      {error && <p className="note warn" role="alert">{error}</p>}
      {clips.map((c) => (
        <div className="clip" key={c.id} data-testid="clip">
          <span className="grow">
            <ClipButton load={() => getDraftBlob(c.id)} seconds={c.durationSec} />
          </span>
          <button type="button" onClick={() => remove(c.id)} aria-label={t('common.remove')}>✕</button>
        </div>
      ))}
    </div>
  );
}

/** A text box with a Dictate button where the phone supports it. Typing always works. */
export function TextBox(props: { label: string; value: string; onChange: (v: string) => void; testid?: string; rows?: number }) {
  const t = useT();
  const { lang } = useApp();
  const [dictation, setDictation] = useState<Dictation | null>(null);
  const [failed, setFailed] = useState(false);
  const value = useRef(props.value);
  value.current = props.value;
  const onChange = useRef(props.onChange);
  onChange.current = props.onChange;
  useEffect(() => () => dictation?.stop(), [dictation]);

  const toggle = () => {
    if (dictation) return dictation.stop();
    setFailed(false);
    const d = startDictation(
      lang,
      (phrase) => onChange.current(value.current ? `${value.current.replace(/\s+$/, '')} ${phrase}` : phrase),
      (error) => {
        setDictation(null);
        if (error) setFailed(true);
      },
    );
    setDictation(d);
  };

  return (
    <label className="field">
      <span className="row">
        <span className="grow">{props.label}</span>
        {canDictate() && (
          <button type="button" className={`btn small ${dictation ? 'armed' : 'ghost'}`} onClick={toggle} aria-pressed={!!dictation} data-testid={props.testid ? `${props.testid}-dictate` : undefined}>
            <IconMic size={22} />
            {dictation ? t('voice.listening') : t('voice.dictate')}
          </button>
        )}
      </span>
      <textarea value={props.value} rows={props.rows ?? 3} onChange={(e) => props.onChange(e.target.value)} data-testid={props.testid} />
      {failed && <span className="note warn">{t('voice.dictateFailed')}</span>}
    </label>
  );
}

// ---- photos ----------------------------------------------------------------------
export function Thumbs({ files, onRemove }: { files: DraftFile[]; onRemove: (id: string) => void }) {
  const t = useT();
  const photos = files.filter((f) => f.type === 'photo');
  if (!photos.length) return null;
  return (
    <div className="thumbs">
      {photos.map((p) => (
        <div className="thumb" key={p.id} data-testid="thumb">
          {p.thumb && <img src={p.thumb} alt="" />}
          <button type="button" onClick={() => onRemove(p.id)} aria-label={t('common.remove')}>✕</button>
        </div>
      ))}
    </div>
  );
}

/** A big button that opens the camera. */
export function CameraButton(props: { onFile: (file: File) => void; className?: string; children: ReactNode; testid?: string }) {
  return (
    <label className={props.className ?? 'btn'} data-testid={props.testid}>
      <input
        type="file"
        accept="image/*"
        capture="environment"
        className="sr"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) props.onFile(f);
        }}
      />
      {props.children}
    </label>
  );
}

/** A photo that lives on the server and needs the person's sign-in to load. */
export function RemotePhoto({ id }: { id: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null;
    let on = true;
    runtime.api
      .getBlob(`/v1/attachments/${id}`)
      .then((b) => {
        if (!on) return;
        url = URL.createObjectURL(b);
        setSrc(url);
      })
      .catch(() => undefined);
    return () => {
      on = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);
  return src ? <img className="photo-full" src={src} alt="" data-testid="remote-photo" /> : <div className="photo-full" />;
}

// ---- after saving ------------------------------------------------------------------
/** Shown after an entry is saved. Tells the truth: still on the phone, or arrived. */
export function Saved({ entryIds, title, children }: { entryIds: string[]; title?: string; children?: ReactNode }) {
  const t = useT();
  const app = useApp();
  const entries = useOutbox();
  const mine = entries.filter((e) => entryIds.includes(e.id));
  const allSent = mine.length > 0 && mine.every((e) => e.state === 'sent');
  return (
    <div className="saved" data-testid="saved" data-state={allSent ? 'sent' : 'queued'}>
      <div className={`mark ${allSent ? '' : 'queued'}`}>{allSent ? <IconCheck size={64} /> : <IconPhone size={56} />}</div>
      <h1 className="h1">{title ?? t('saved.title')}</h1>
      <p>{allSent ? t('saved.sent') : app.auth === 'expired' ? t('auth.expired') : t('saved.phone')}</p>
      {children}
      <button className="btn primary" onClick={() => go(homeRoute(app.me?.role ?? 'tech'))} data-testid="saved-home">
        {t('saved.home')}
      </button>
    </div>
  );
}
