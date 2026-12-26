import { useEffect, useState } from 'react';
import { addPhoto, dropDraftBlob, enqueueFiles, type DraftFile } from '../../app/actions';
import { useApp, useDraft, useT } from '../../app/hooks';
import { IconCamera } from '../icons';
import { CameraButton, JobPicker, Saved, Shell, TextBox, Thumbs } from '../parts';
import { useClock, useJobs } from './Today';

interface Draft {
  files: DraftFile[];
  caption: string;
  jobId?: string;
  jobTouched?: boolean;
}

export function Photo() {
  const t = useT();
  const app = useApp();
  const clock = useClock();
  const jobs = useJobs().data?.jobs ?? [];
  const [draft, setDraft, clearDraft, loaded] = useDraft<Draft>('photo', () => ({ files: [], caption: '' }));
  const [savedIds, setSavedIds] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!loaded || draft.jobTouched) return;
    const guess = clock.jobId ?? jobs[0]?.id;
    if (guess && guess !== draft.jobId) setDraft({ jobId: guess });
  }, [loaded, draft.jobTouched, draft.jobId, clock.jobId, jobs, setDraft]);

  if (savedIds) {
    return (
      <Shell route="photo" title={t('photo.title')} back="today">
        <Saved entryIds={savedIds} />
      </Shell>
    );
  }

  const onFile = (file: File) => {
    setFailed(false);
    setBusy(true);
    addPhoto(file)
      .then((f) => setDraft((d) => ({ ...d, files: [...d.files, f] })))
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  };

  const save = async () => {
    setBusy(true);
    try {
      const ids = await enqueueFiles(draft.files, { jobId: draft.jobId, caption: draft.caption.trim(), lang: app.lang });
      await clearDraft();
      setSavedIds(ids);
    } finally {
      setBusy(false);
    }
  };

  const n = draft.files.length;
  return (
    <Shell route="photo" title={t('photo.title')} back="today">
      <Thumbs
        files={draft.files}
        onRemove={(id) => {
          void dropDraftBlob(id);
          setDraft((d) => ({ ...d, files: d.files.filter((f) => f.id !== id) }));
        }}
      />
      <CameraButton className={`btn ${n ? '' : 'primary huge'}`} onFile={onFile} testid="photo-take">
        <IconCamera size={n ? 28 : 40} />
        {n ? t('photo.another') : t('photo.take')}
      </CameraButton>
      {n === 0 && <p className="muted">{t('photo.hint')}</p>}
      {failed && <p className="note warn" role="alert">{t('photo.failed')}</p>}
      {n > 0 && (
        <>
          <JobPicker jobs={jobs} value={draft.jobId} onChange={(jobId) => setDraft({ jobId, jobTouched: true })} />
          <TextBox label={t('photo.caption')} value={draft.caption} onChange={(caption) => setDraft({ caption })} testid="photo-caption" rows={2} />
          <button className="btn primary huge sticky-send" disabled={busy} onClick={() => void save()} data-testid="photo-save">
            {t.n('photo.save', n)}
          </button>
        </>
      )}
    </Shell>
  );
}
