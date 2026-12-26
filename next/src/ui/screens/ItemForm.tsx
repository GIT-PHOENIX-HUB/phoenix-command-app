import { useEffect, useState } from 'react';
import { addPhoto, dropDraftBlob, enqueueFiles, type DraftFile } from '../../app/actions';
import { useApp, useDraft, useT } from '../../app/hooks';
import { runtime } from '../../app/runtime';
import { newId } from '../../core/ids';
import type { ItemPayload, ItemType, Urgency } from '../../core/types';
import { IconCamera } from '../icons';
import { CameraButton, Chips, JobPicker, Saved, Shell, TextBox, Thumbs, Toggle, VoiceRecorder } from '../parts';
import { useClock, useJobs } from './Today';

export const CATEGORIES: Record<ItemType, string[]> = {
  material: ['wire', 'boxes', 'breakers', 'conduit', 'devices', 'fixtures', 'other'],
  help: ['hands', 'plans', 'safety', 'access', 'tool', 'other'],
  handoff: ['extra', 'change', 'schedule', 'damage', 'time', 'other'],
};

interface Draft {
  id: string;
  type: ItemType;
  category?: string;
  urgency: Urgency;
  qty: number;
  text: string;
  needsDecision: boolean;
  files: DraftFile[];
  jobId?: string;
  jobTouched?: boolean;
}

/** "I need…" (help or material) and "Tell the office" share this form. */
export function ItemForm({ mode }: { mode: 'need' | 'office' }) {
  const t = useT();
  const app = useApp();
  const clock = useClock();
  const jobs = useJobs().data?.jobs ?? [];
  const fresh = (): Draft => ({ id: newId(), type: mode === 'need' ? 'material' : 'handoff', urgency: 'today', qty: 1, text: '', needsDecision: false, files: [] });
  const [draft, setDraft, clearDraft, loaded] = useDraft<Draft>(mode, fresh);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedIds, setSavedIds] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const title = t(mode === 'need' ? 'need.title' : 'office.title');

  useEffect(() => {
    if (!loaded || draft.jobTouched) return;
    const guess = clock.jobId ?? jobs[0]?.id;
    if (guess && guess !== draft.jobId) setDraft({ jobId: guess });
  }, [loaded, draft.jobTouched, draft.jobId, clock.jobId, jobs, setDraft]);

  if (savedIds) {
    return (
      <Shell route={mode} title={title} back="today">
        <Saved entryIds={savedIds} />
      </Shell>
    );
  }

  const send = async () => {
    if (recording) return setError(t('log.busy'));
    if (!draft.category) return setError(t('need.pick'));
    setBusy(true);
    try {
      const attachmentIds = await enqueueFiles(draft.files, { jobId: draft.jobId, lang: app.lang });
      const payload: ItemPayload = {
        id: draft.id,
        type: draft.type,
        category: draft.category,
        urgency: draft.urgency,
        jobId: draft.jobId,
        qty: draft.type === 'material' ? draft.qty : undefined,
        text: draft.text.trim(),
        lang: app.lang,
        attachmentIds,
        needsDecision: mode === 'office' && draft.needsDecision,
      };
      const entry = await runtime.enqueue('item', payload, { id: draft.id });
      await clearDraft();
      setSavedIds([...attachmentIds, entry.id]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell route={mode} title={title} back="today">
      {mode === 'need' && (
        <Chips<ItemType>
          seg
          options={[
            { value: 'material', label: t('need.material') },
            { value: 'help', label: t('need.help') },
          ]}
          value={draft.type}
          onChange={(type) => setDraft({ type, category: undefined })}
          testid="type"
        />
      )}

      <section className="stack">
        <h2 className="h2">{t(mode === 'need' ? 'need.what' : 'office.what')}</h2>
        <Chips
          options={CATEGORIES[draft.type].map((c) => ({ value: c, label: t(`cat.${draft.type}.${c}`) }))}
          value={draft.category}
          onChange={(category) => (setDraft({ category }), setError(null))}
          testid="cat"
        />
        {draft.type === 'help' && draft.category === 'safety' && <p className="note warn">{t('need.safetyNote')}</p>}
      </section>

      {draft.type === 'material' && (
        <section className="stack">
          <h2 className="h2">{t('need.howMany')}</h2>
          <div className="stepper">
            <button type="button" onClick={() => setDraft((d) => ({ ...d, qty: Math.max(1, d.qty - 1) }))} aria-label="−" data-testid="qty-minus">−</button>
            <output data-testid="qty">{draft.qty}</output>
            <button type="button" onClick={() => setDraft((d) => ({ ...d, qty: Math.min(999, d.qty + 1) }))} aria-label="+" data-testid="qty-plus">+</button>
          </div>
        </section>
      )}

      <section className="stack">
        <h2 className="h2">{t('need.when')}</h2>
        <Chips<Urgency>
          seg
          options={(['now', 'today', 'tomorrow'] as const).map((u) => ({ value: u, label: t(`urgency.${u}`) }))}
          value={draft.urgency}
          onChange={(urgency) => setDraft({ urgency })}
          testid="urgency"
        />
      </section>

      {mode === 'office' && (
        <Toggle on={draft.needsDecision} onChange={(needsDecision) => setDraft({ needsDecision })} testid="needs-decision">
          {t('office.decision')}
        </Toggle>
      )}

      <section className="stack">
        <h2 className="h2">{t(mode === 'need' ? 'need.more' : 'office.say')}</h2>
        <VoiceRecorder compact files={draft.files} onChange={(files) => setDraft({ files })} onBusy={setRecording} />
        <TextBox label={t('voice.write')} value={draft.text} onChange={(text) => setDraft({ text })} testid="item-text" rows={2} />
        <Thumbs
          files={draft.files}
          onRemove={(id) => {
            void dropDraftBlob(id);
            setDraft((d) => ({ ...d, files: d.files.filter((f) => f.id !== id) }));
          }}
        />
        <CameraButton
          className="btn"
          testid="item-photo"
          onFile={(file) => void addPhoto(file).then((f) => setDraft((d) => ({ ...d, files: [...d.files, f] }))).catch(() => undefined)}
        >
          <IconCamera />
          {t('photo.take')}
        </CameraButton>
      </section>

      <JobPicker jobs={jobs} value={draft.jobId} onChange={(jobId) => setDraft({ jobId, jobTouched: true })} />

      {error && <p className="note warn" role="alert" data-testid="item-error">{error}</p>}
      <button className="btn primary huge sticky-send" disabled={busy} onClick={() => void send()} data-testid="item-send">
        {t(mode === 'need' ? 'need.send' : 'office.send')}
      </button>
    </Shell>
  );
}
