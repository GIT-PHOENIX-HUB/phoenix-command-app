import { useOutbox, useRemote, useT } from '../../app/hooks';
import { runtime } from '../../app/runtime';
import type { LogRecord, LogSignPayload } from '../../core/types';
import { ClipButton, SavedCopyNote, Shell } from '../parts';
import { WorkRows } from './LogDay';

/** The lead's signature, given from the lead's own phone instead of the technician's. */
export function Logs() {
  const t = useT();
  const entries = useOutbox();
  const remote = useRemote<{ asOf: string; logs: LogRecord[] }>('/v1/office/logs', 30_000);
  // A signature the server refused does not count: the Sign button comes back.
  const signedHere = new Set(entries.filter((e) => e.kind === 'logSign' && e.state !== 'rejected').map((e) => (e.payload as LogSignPayload).logId));
  const logs = remote.data?.logs ?? [];
  const waiting = logs.filter((l) => !l.leadSignature && !signedHere.has(l.id));

  return (
    <Shell route="logs">
      <h1 className="h1">{t('logs.title')}</h1>
      <SavedCopyNote remote={remote} />
      {remote.data && waiting.length === 0 && <p className="muted" data-testid="logs-none">{t('logs.none')}</p>}
      {logs.map((l) => {
        const signed = !!l.leadSignature || signedHere.has(l.id);
        return (
          <article className="card" key={l.id} data-testid="log-card" data-signed={signed}>
            <div className="row wrap">
              <div className="grow">
                <div className="job-name">{l.technicianName}</div>
                <div className="muted">{l.jobAddress || t('common.noJob')}</div>
              </div>
              <span className="tag">{t(`phase.${l.phase}`)}</span>
            </div>
            <WorkRows rows={l.completedWork} />
            <WorkRows rows={l.incompleteWork} heading={t('log.notDone')} />
            {l.notes && l.incompleteWork.length === 0 && (
              <div>
                <b>{t('log.notDone')}:</b> {l.notes}
              </div>
            )}
            {l.materialNeeded && (
              <div>
                <b>{t('log.material')}:</b> {l.materialNeeded}
              </div>
            )}
            {l.voiceNoteIds.length > 0 && (
              <>
                {l.completedWork.length === 0 && <p className="note">{t('logs.voiceOnly')}</p>}
                {l.voiceNoteIds.map((id) => (
                  <div className="clip" key={id}>
                    <ClipButton load={() => runtime.api.getBlob(`/v1/attachments/${id}`)} />
                  </div>
                ))}
              </>
            )}
            {signed ? (
              <span className="tag done" style={{ alignSelf: 'flex-start' }}>
                {t('logs.signedQueued')}
                {l.leadSignedBy ? ` · ${l.leadSignedBy}` : ''}
              </span>
            ) : (
              <button className="btn primary" onClick={() => void runtime.enqueue('logSign', { logId: l.id, signature: 'signed' })} data-testid="log-sign">
                {t('logs.sign')}
              </button>
            )}
          </article>
        );
      })}
    </Shell>
  );
}
