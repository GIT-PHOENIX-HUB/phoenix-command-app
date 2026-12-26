import { useEffect, useMemo, useState } from 'react';
import { addPhoto, punch, type DraftFile } from '../../app/actions';
import { go, useApp, useDraft, useNow, useOutbox, useRemote, useT } from '../../app/hooks';
import { runtime } from '../../app/runtime';
import { deriveClock, formatDuration, mergePunches, type ClockState } from '../../core/clock';
import type { ClockPayload, Job, MyRecord, OutboxEntry, Punch } from '../../core/types';
import { IconCamera, IconHand, IconMic, IconPin, IconSend } from '../icons';
import { CameraButton, SavedCopyNote, Shell } from '../parts';

export function localPunches(entries: OutboxEntry[], ownerId: string | undefined): Punch[] {
  return entries
    .filter((e) => e.kind === 'clock' && e.ownerId === ownerId && e.state !== 'rejected')
    .map((e) => {
      const p = e.payload as ClockPayload;
      return { id: e.id, action: p.action, timestamp: p.timestamp, jobId: p.jobId, location: p.location };
    });
}

/** Clock state from this phone's punches plus what the server already holds. */
export function useClock(): ClockState {
  const { me } = useApp();
  const entries = useOutbox();
  const record = useRemote<MyRecord>('/v1/me/record');
  const now = useNow(20_000);
  return useMemo(
    () => deriveClock(mergePunches(localPunches(entries, me?.id), record.data?.punches ?? []), now),
    [entries, me?.id, record.data, now],
  );
}

export function useJobs() {
  return useRemote<{ asOf: string; jobs: Job[] }>('/v1/jobs/today');
}

export function Today() {
  const t = useT();
  const app = useApp();
  const clock = useClock();
  const jobsRemote = useJobs();
  const jobs = jobsRemote.data?.jobs ?? [];
  const [armed, setArmed] = useState(false);
  const [askLocation, setAskLocation] = useState<null | { jobId?: string }>(null);
  const [busy, setBusy] = useState(false);
  const [, setPhotoDraft] = useDraft<{ files: DraftFile[]; caption: string; jobId?: string }>('photo', () => ({ files: [], caption: '' }));

  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(id);
  }, [armed]);

  const currentJob = jobs.find((j) => j.id === clock.jobId);
  const defaultJob = jobs[0];

  const doPunch = async (action: 'clock_in' | 'clock_out', jobId?: string) => {
    setBusy(true);
    try {
      await punch(action, jobId);
    } finally {
      setBusy(false);
    }
  };

  const clockIn = (jobId?: string) => {
    if (app.locationPref === 'unset' && 'geolocation' in navigator) setAskLocation({ jobId });
    else void doPunch('clock_in', jobId);
  };

  const clockOut = () => {
    if (!armed) return setArmed(true);
    setArmed(false);
    void doPunch('clock_out', clock.jobId);
  };

  const moveTo = async (jobId: string) => {
    // Moving between jobs is a clock-out and a clock-in at the same moment (existing contract).
    const at = new Date();
    setBusy(true);
    try {
      await punch('clock_out', clock.jobId, at);
      await punch('clock_in', jobId, new Date(at.getTime() + 1));
    } finally {
      setBusy(false);
    }
  };

  const h = Math.floor(clock.minutesToday / 60);
  const m = clock.minutesToday % 60;
  const speech = [
    clock.status === 'in'
      ? t('clock.spoken.in', { time: t.time(clock.since!), dur: t('dur.spoken', { h, m }) })
      : t('clock.spoken.out', { dur: t('dur.spoken', { h, m }) }),
    `${t('jobs.title')}.`,
    ...(jobs.length ? jobs.map((j) => `${j.name}. ${j.address}. ${t('jobs.start', { time: j.start })}. ${t(`phase.${j.phase}`)}. ${j.note ?? ''}`) : [t('jobs.none')]),
  ].join(' ');

  return (
    <Shell route="today" speech={speech}>
      <h1 className="h1" data-testid="hello">{t('today.hello', { name: app.me?.displayName ?? '' })}</h1>

      <section className={`clock ${clock.status}`} data-testid="clock" data-status={clock.status}>
        <div className="clock-face">
          <div>
            <div className="clock-state">
              {clock.status === 'in' ? (
                <>
                  <span className="dot" />
                  {t('clock.onSince', { time: t.time(clock.since!) })}
                </>
              ) : (
                t('clock.off')
              )}
            </div>
            {clock.status === 'in' && currentJob && <div className="muted">{currentJob.name}</div>}
          </div>
          <div style={{ textAlign: 'right' }}>
            <div className="muted small">{t('clock.today')}</div>
            <div className="clock-time" data-testid="clock-total">{formatDuration(clock.minutesToday)}</div>
          </div>
        </div>
        {clock.status === 'out' ? (
          <button className="btn go huge" disabled={busy} onClick={() => clockIn(defaultJob?.id)} data-testid="clock-in">
            <span>
              {t('clock.in')}
              {defaultJob && <small style={{ display: 'block', fontSize: 18, letterSpacing: '0.04em', marginTop: 4 }}>{defaultJob.name}</small>}
            </span>
          </button>
        ) : (
          <button className={`btn huge ${armed ? 'armed' : ''}`} disabled={busy} onClick={clockOut} data-testid="clock-out">
            {armed ? t('clock.tapAgain') : t('clock.out')}
          </button>
        )}
      </section>

      <section className="tiles">
        <button className="tile first" onClick={() => go('log')} data-testid="tile-log">
          <IconMic size={40} />
          <div>
            <b>{t('act.log')}</b>
            <span>{t('act.log.sub')}</span>
          </div>
        </button>
        <CameraButton
          className="tile"
          testid="tile-photo"
          onFile={(file) => {
            void addPhoto(file)
              .then((f) => setPhotoDraft((d) => ({ ...d, files: [...d.files, f] })))
              .catch(() => undefined)
              .finally(() => go('photo'));
          }}
        >
          <IconCamera size={40} />
          <div>
            <b>{t('act.photo')}</b>
            <span>{t('act.photo.sub')}</span>
          </div>
        </CameraButton>
        <button className="tile" onClick={() => go('need')} data-testid="tile-need">
          <IconHand size={40} />
          <div>
            <b>{t('act.need')}</b>
            <span>{t('act.need.sub')}</span>
          </div>
        </button>
        <button className="tile" onClick={() => go('office')} data-testid="tile-office">
          <IconSend size={40} />
          <div>
            <b>{t('act.office')}</b>
            <span>{t('act.office.sub')}</span>
          </div>
        </button>
      </section>

      <section className="stack">
        <h2 className="h2">{t('jobs.title')}</h2>
        <SavedCopyNote remote={jobsRemote} />
        {jobsRemote.data && jobs.length === 0 && <p className="muted">{t('jobs.none')}</p>}
        {jobs.map((j) => {
          const here = clock.status === 'in' && clock.jobId === j.id;
          return (
            <article key={j.id} className={`card ${here ? 'gold' : ''}`} data-testid={`job-${j.id}`}>
              <div className="row">
                <div className="grow">
                  <div className="job-name">{j.name}</div>
                  <div>{j.address}</div>
                </div>
                <a className="iconbtn" href={`https://maps.google.com/?q=${encodeURIComponent(j.address)}`} target="_blank" rel="noreferrer" aria-label={`${t('jobs.map')}: ${j.address}`}>
                  <IconPin />
                </a>
              </div>
              <div className="row wrap">
                <span className="tag">{t('jobs.start', { time: j.start })}</span>
                <span className="tag">{t(`phase.${j.phase}`)}</span>
              </div>
              {j.note && <p className="note">{j.note}</p>}
              {here ? (
                <span className="tag done" style={{ alignSelf: 'flex-start' }}>{t('jobs.current')}</span>
              ) : clock.status === 'in' ? (
                <button className="btn small" disabled={busy} onClick={() => void moveTo(j.id)} data-testid={`move-${j.id}`}>
                  {t('jobs.switch')}
                </button>
              ) : (
                <button className="btn small" disabled={busy} onClick={() => clockIn(j.id)} data-testid={`here-${j.id}`}>
                  {t('jobs.here')} · {t('clock.in')}
                </button>
              )}
            </article>
          );
        })}
      </section>

      {askLocation && (
        <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="loc-title">
          <div className="sheet" data-testid="loc-sheet">
            <h2 className="h1" id="loc-title" style={{ fontSize: 28 }}>{t('loc.title')}</h2>
            <p>{t('loc.body')}</p>
            {(['on', 'off'] as const).map((pref) => (
              <button
                key={pref}
                className={`btn ${pref === 'on' ? 'primary' : ''}`}
                data-testid={`loc-${pref}`}
                onClick={() => {
                  runtime.setLocationPref(pref);
                  const jobId = askLocation.jobId;
                  setAskLocation(null);
                  void doPunch('clock_in', jobId);
                }}
              >
                {t(pref === 'on' ? 'loc.yes' : 'loc.no')}
              </button>
            ))}
          </div>
        </div>
      )}
    </Shell>
  );
}
