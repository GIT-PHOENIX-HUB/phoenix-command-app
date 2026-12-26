import { useApp, useOutbox, useRemote, useT } from '../../app/hooks';
import { runtime } from '../../app/runtime';
import type { Job, MyRecord } from '../../core/types';
import { Chips, SavedCopyNote, Shell, Toggle } from '../parts';
import { WorkRows } from './LogDay';
import { useJobs } from './Today';

export function MeScreen() {
  const t = useT();
  const app = useApp();
  const entries = useOutbox();
  const record = useRemote<MyRecord>('/v1/me/record');
  const jobs = useJobs().data?.jobs ?? [];
  const jobName = (id?: string) => jobs.find((j: Job) => j.id === id)?.name;
  const waiting = entries.filter((e) => e.state === 'queued' && e.ownerId === app.me?.id).length;
  const r = record.data;
  const empty = r && !r.punches.length && !r.logs.length && !r.items.length && !r.attachments.length;
  const field = app.me?.role === 'tech' || app.me?.role === 'lead';

  return (
    <Shell route="me">
      <div>
        <h1 className="h1">{app.me?.displayName}</h1>
        <div className="muted">{t(`role.${app.me?.role ?? 'tech'}`)}</div>
      </div>

      <section className="card" data-testid="my-record">
        <h2 className="h2">{t('me.record')}</h2>
        <p className="muted small">{t('me.record.sub')}</p>
        <SavedCopyNote remote={record} />
        {waiting > 0 && <p className="note warn" data-testid="record-waiting">{t.n('me.onPhone', waiting)}</p>}
        {empty && <p className="muted">{t('me.none')}</p>}

        {r && r.punches.length > 0 && (
          <div className="stack">
            <b>{t('me.punches')}</b>
            {r.punches.map((p) => (
              <div className="row wrap" key={p.id} data-testid="record-punch">
                <span className="tag">{t(`kind.${p.action}`)}</span>
                <b>{t.time(p.timestamp)}</b>
                {jobName(p.jobId) && <span className="muted">{jobName(p.jobId)}</span>}
                <span className="muted small" data-testid="record-location">
                  {p.location ? (
                    <a href={`https://maps.google.com/?q=${p.location.lat},${p.location.lng}`} target="_blank" rel="noreferrer">
                      {t('me.location')}: {p.location.lat.toFixed(4)}, {p.location.lng.toFixed(4)}
                    </a>
                  ) : (
                    t('me.noLocation')
                  )}
                </span>
              </div>
            ))}
          </div>
        )}

        {r && r.logs.length > 0 && (
          <div className="stack">
            <b>{t('me.logs')}</b>
            {r.logs.map((l) => (
              <div className="note stack" key={l.id} data-testid="record-log">
                <div className="row wrap">
                  <b className="grow">{l.jobAddress || t('common.noJob')}</b>
                  <span className="tag">{t(`phase.${l.phase}`)}</span>
                </div>
                <WorkRows rows={l.completedWork} />
                <WorkRows rows={l.incompleteWork} heading={t('log.notDone')} />
                {l.notes && l.incompleteWork.length === 0 && <div>{l.notes}</div>}
                {l.materialNeeded && <div>{t('log.material')}: {l.materialNeeded}</div>}
                {l.voiceNoteIds.length > 0 && <div className="muted small">{t.n('unit.voice', l.voiceNoteIds.length)}</div>}
                <div className="muted small">{l.leadSignature ? t('me.leadSigned', { name: l.leadSignedBy ?? '' }) : t('me.leadUnsigned')}</div>
              </div>
            ))}
          </div>
        )}

        {r && r.items.length > 0 && (
          <div className="stack">
            <b>{t('me.items')}</b>
            {r.items.map((i) => (
              <div className="row wrap" key={i.id} data-testid="record-item">
                <span className="grow">{t(`cat.${i.type}.${i.category}`)}</span>
                <span className={`tag ${i.status}`}>{t(`status.${i.status}`)}</span>
              </div>
            ))}
          </div>
        )}

        {r && r.attachments.length > 0 && (
          <div className="row wrap" data-testid="record-files">
            <b className="grow">{t('me.files')}</b>
            <span>{t.n('unit.photo', r.attachments.filter((a) => a.type === 'photo').length)}</span>
            <span>{t.n('unit.voice', r.attachments.filter((a) => a.type === 'voice').length)}</span>
          </div>
        )}
      </section>

      <section className="card">
        <h2 className="h2">{t('me.privacy.title')}</h2>
        <ul style={{ margin: 0, paddingLeft: '1.2em' }} className="stack">
          <li>{t('me.privacy.1')}</li>
          <li>{t('me.privacy.2')}</li>
          <li>{t('me.privacy.3')}</li>
        </ul>
      </section>

      <section className="stack">
        <h2 className="h2">{t('me.settings')}</h2>
        <Chips
          seg
          options={[
            { value: 'en', label: 'English' },
            { value: 'es', label: 'Español' },
          ]}
          value={app.lang}
          onChange={(v) => runtime.setLang(v)}
          testid="lang"
        />
        {field && (
          <Toggle on={app.locationPref === 'on'} onChange={(on) => runtime.setLocationPref(on ? 'on' : 'off')} testid="loc-setting">
            {t('me.locSetting')}
          </Toggle>
        )}
        <Toggle on={app.theme === 'bright'} onChange={(on) => runtime.setTheme(on ? 'bright' : 'dark')} testid="bright">
          {t('me.bright')}
        </Toggle>
        {waiting > 0 && <p className="note warn">{t('me.signOutWarn')}</p>}
        <button className="btn ghost" onClick={() => void runtime.signOut()} data-testid="sign-out">
          {t('me.signOut')}
        </button>
      </section>
    </Shell>
  );
}
