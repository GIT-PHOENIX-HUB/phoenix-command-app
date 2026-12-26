import { useEffect, useState } from 'react';
import { enqueueFiles, punch, type DraftFile } from '../../app/actions';
import { useApp, useDraft, useT } from '../../app/hooks';
import { runtime } from '../../app/runtime';
import { newId } from '../../core/ids';
import { buildDailyLog, emptyLogDraft, logDraftHasContent, parseWorkRows, type LogDraft } from '../../core/logParser';
import type { Phase, WorkRow } from '../../core/types';
import { Chips, JobPicker, Saved, Shell, TextBox, Toggle, VoiceRecorder } from '../parts';
import { useClock, useJobs } from './Today';

interface Draft extends Omit<LogDraft, 'voiceNoteIds'> {
  id: string;
  files: DraftFile[];
  jobTouched: boolean;
}

export function WorkRows({ rows, heading }: { rows: WorkRow[]; heading?: string }) {
  const t = useT();
  if (!rows.length) return null;
  return (
    <table className="rows">
      <thead>
        <tr>
          <th>{t('common.qty')}</th>
          <th>{heading ?? t('log.done')}</th>
          <th>{t('common.time')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            <td className="num">{r.qty || '–'}</td>
            <td>{r.taskItem}</td>
            <td className="num">{r.estTime || '–'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function LogDay() {
  const t = useT();
  const app = useApp();
  const clock = useClock();
  const jobs = useJobs().data?.jobs ?? [];
  const [draft, setDraft, clearDraft, loaded] = useDraft<Draft>('log', () => ({ ...emptyLogDraft(), id: newId(), files: [], jobTouched: false }));
  const [recording, setRecording] = useState(false);
  const [clockOutToo, setClockOutToo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedIds, setSavedIds] = useState<string[] | null>(null);
  const [sending, setSending] = useState(false);

  // Until the person picks, follow the job they are clocked in at.
  useEffect(() => {
    if (!loaded || draft.jobTouched) return;
    const guess = clock.jobId ?? jobs[0]?.id;
    if (guess && guess !== draft.jobId) {
      const job = jobs.find((j) => j.id === guess);
      setDraft({ jobId: guess, ...(job ? { phase: job.phase } : {}) });
    }
  }, [loaded, draft.jobTouched, draft.jobId, clock.jobId, jobs, setDraft]);

  if (savedIds) {
    return (
      <Shell route="log" title={t('log.title')} back="today">
        <Saved entryIds={savedIds} title={t('log.sentTitle')} />
      </Shell>
    );
  }

  const asLogDraft: LogDraft = { ...draft, voiceNoteIds: draft.files.map((f) => f.id) };
  const rows = parseWorkRows(draft.done);

  const send = async () => {
    if (recording) return setError(t('log.busy'));
    if (!logDraftHasContent(asLogDraft)) return setError(t('log.empty'));
    if (!app.me) return;
    setSending(true);
    try {
      const job = jobs.find((j) => j.id === draft.jobId);
      const ids = await enqueueFiles(draft.files, { jobId: draft.jobId, lang: app.lang });
      const entry = await runtime.enqueue('dailylog', buildDailyLog(asLogDraft, app.me, job, new Date(), app.lang), { id: draft.id });
      const all = [...ids, entry.id];
      if (clockOutToo && clock.status === 'in') all.push((await punch('clock_out', clock.jobId)).id);
      await clearDraft();
      setSavedIds(all);
    } finally {
      setSending(false);
    }
  };

  return (
    <Shell route="log" title={t('log.title')} back="today" speech={`${t('log.say')} ${t('log.q1')}. ${t('log.q2')}. ${t('log.q3')}.`}>
      <JobPicker jobs={jobs} value={draft.jobId} onChange={(jobId) => setDraft({ jobId, jobTouched: true })} />
      <Chips<Phase>
        seg
        options={[
          { value: 'rough-in', label: t('phase.rough-in') },
          { value: 'trim-out', label: t('phase.trim-out') },
        ]}
        value={draft.phase}
        onChange={(phase) => setDraft({ phase })}
        testid="phase"
      />

      <section className="card">
        <h2 className="h2">{t('log.say')}</h2>
        <ol className="prompts">
          <li>{t('log.q1')}</li>
          <li>{t('log.q2')}</li>
          <li>{t('log.q3')}</li>
        </ol>
        <VoiceRecorder files={draft.files} onChange={(files) => (setDraft({ files }), setError(null))} onBusy={setRecording} />
      </section>

      <details open={!!(draft.done || draft.notDone || draft.material)}>
        <summary data-testid="log-words">{t('log.words')}</summary>
        <div className="stack">
          <TextBox label={t('log.done')} value={draft.done} onChange={(done) => (setDraft({ done }), setError(null))} testid="log-done" />
          {rows.length > 0 && (
            <div className="card" data-testid="log-rows">
              <span className="muted small">{t('log.rows')}</span>
              <WorkRows rows={rows} />
            </div>
          )}
          <TextBox label={t('log.notDone')} value={draft.notDone} onChange={(notDone) => setDraft({ notDone })} testid="log-notdone" rows={2} />
          <TextBox label={t('log.material')} value={draft.material} onChange={(material) => setDraft({ material })} testid="log-material" rows={2} />
        </div>
      </details>

      {clock.status === 'in' && (
        <Toggle on={clockOutToo} onChange={setClockOutToo} testid="log-clockout">
          {t('log.clockOutToo')}
        </Toggle>
      )}
      {error && <p className="note warn" role="alert" data-testid="log-error">{error}</p>}
      <button className="btn primary huge sticky-send" disabled={sending} onClick={() => void send()} data-testid="log-send">
        {t('log.send')}
      </button>
    </Shell>
  );
}
