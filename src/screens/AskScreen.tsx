import React, { useEffect, useState } from 'react';
import { Camera, Minus, Plus, Send, X } from 'lucide-react';
import JobPicker from '../components/JobPicker';
import Track from '../components/Track';
import VoiceNotes from '../components/VoiceNotes';
import { Button, Card, Choice, Field, Message, ProblemDetail } from '../components/ui';
import { fileCount } from '../field/attachments.ts';
import { cleanJob, jobName } from '../field/job.ts';
import { keepPicture } from '../field/photos.ts';
import { CATEGORIES, MAX_QTY, URGENCIES, requestNeeds, stepOf } from '../field/requests.ts';
import type { RequestKind, RequestNeed, RequestRecord, RequestRoute, Urgency } from '../field/requests.ts';
import type { JobRef, PhotoRef } from '../field/types.ts';
import type { Person } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import { categoryKey } from '../i18n/record.ts';
import type { TextKey } from '../i18n/translations.ts';
import type { Field as FieldState } from '../state/useField.ts';
import type { RequestDraft } from '../state/useRequestDraft.ts';

export type AskView = 'need' | 'tell' | 'mine';

const URGENCY_TEXT: Record<Urgency, TextKey> = { now: 'urgency.now', today: 'urgency.today', tomorrow: 'urgency.tomorrow' };
const DECISION_TEXT = { yes: 'decision.yes', no: 'decision.no', call: 'decision.call' } as const;
const NEED_TEXT: Record<RequestNeed, TextKey> = { category: 'ask.needCategory', words: 'ask.needWords' };
const SEEN_KEY = 'phoenix-answers-read:';

/** The newest answer the worker has looked at, so Home can count the ones they have not. */
export const answersReadUpTo = (person: string): string => localStorage.getItem(SEEN_KEY + person) ?? '';

interface AskScreenProps {
  person: Person;
  field: FieldState;
  draft: RequestDraft;
  view: AskView;
  /** Whether the office can take a request at all. Said before the form, not after it. */
  route: RequestRoute;
  onView: (view: AskView) => void;
  scheduled: JobRef[];
  recent: JobRef[];
}

const AskScreen: React.FC<AskScreenProps> = ({ person, field, draft, view, route, onView, scheduled, recent }) => {
  const { t, lang } = useLanguage();
  const { form, change } = draft;
  const [needs, setNeeds] = useState<RequestNeed[]>([]);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  // The job the worker is on is filled in. The whole list opens only when they want another.
  const [pickingJob, setPickingJob] = useState(false);
  const mine = [...field.requests].reverse();
  const office = view === 'tell';

  // The form on the screen is always the kind the worker opened.
  const kindFits = office ? form.kind === 'office' : form.kind !== 'office';
  useEffect(() => {
    if (view !== 'mine' && !kindFits) draft.begin(office ? 'office' : 'material');
  }, [view, kindFits, office, draft]);

  useEffect(() => {
    if (view !== 'mine') return;
    const newest = field.requests.map((request) => request.answer?.at ?? '').sort().at(-1);
    try {
      if (newest) localStorage.setItem(SEEN_KEY + person.id, newest);
    } catch {
      // A full phone: the answers go on counting as new. A screen that stopped here would lose a punch held only in the open app.
    }
  }, [view, field.requests, person.id]);

  // The job the worker is on is the likely one. It can always be changed.
  const onJob = field.state.job;
  useEffect(() => {
    if (view !== 'mine' && kindFits && !form.job && onJob) change((current) => (current.job ? current : { ...current, job: onJob }));
  }, [view, kindFits, form.job, onJob, change]);

  const addPhotos = async (files: FileList | null) => {
    setPhotoFailed(false);
    for (const file of Array.from(files ?? [])) {
      const photo: PhotoRef = { id: crypto.randomUUID(), name: file.name };
      try {
        await keepPicture({ ...photo, person: person.id, blob: file });
        change((current) => ({ ...current, photos: [...current.photos, photo] }));
      } catch {
        setPhotoFailed(true);
      }
    }
  };

  const send = async () => {
    const ready = { ...form, job: cleanJob(form.job) };
    const missing = requestNeeds(ready);
    setNeeds(missing);
    if (missing.length || recording || busy) return;
    setBusy(true);
    try {
      if (await field.addRequest(ready, lang)) {
        draft.begin(form.kind === 'office' ? 'office' : 'material');
        onView('mine');
      }
      window.scrollTo(0, 0); // To the request, or to the bar that says the phone is full.
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="screen ask">
      <h1>{t(view === 'mine' ? 'ask.mineTitle' : office ? 'ask.tellTitle' : 'ask.needTitle')}</h1>
      <div className="seg" role="group" aria-label={t('ask.views')}>
        {(['need', 'tell', 'mine'] as const).map((each) => (
          <button key={each} type="button" aria-pressed={view === each} onClick={() => onView(each)}>
            {t(each === 'need' ? 'ask.need' : each === 'tell' ? 'ask.tell' : 'ask.mine')}
            {each === 'mine' && mine.length > 0 && <span className="seg-count">{mine.length}</span>}
          </button>
        ))}
      </div>

      {view === 'mine' && (
        <>
          {mine.length === 0 && <Card><p>{t('ask.mineNone')}</p></Card>}
          {mine.map((request) => <MyRequest key={request.id} request={request} onSendAgain={() => void field.sendAgain(request.id)} />)}
        </>
      )}

      {view !== 'mine' && kindFits && (
        <>
          {route === 'none' && <Message tone="warn">{t('ask.noRouteFirst')}</Message>}
          {!draft.kept && <Message tone="warn">{t('ask.notKept')}</Message>}
          {!office && (
            <Choice<RequestKind>
              label={t('ask.kind')}
              value={form.kind}
              onChange={(kind) => change((current) => ({ ...current, kind, category: '' }))}
              options={[{ value: 'material', label: t('ask.material') }, { value: 'help', label: t('ask.help') }]}
            />
          )}
          <fieldset className="picks">
            <legend>{t(office ? 'ask.whatTell' : 'ask.whatNeed')}</legend>
            <div className="pick-grid">
              {CATEGORIES[form.kind].map((category) => (
                <button
                  key={category}
                  type="button"
                  className="pick"
                  aria-pressed={form.category === category}
                  onClick={() => { setNeeds([]); change((current) => ({ ...current, category })); }}
                >
                  {t(categoryKey({ kind: form.kind, category }))}
                </button>
              ))}
            </div>
          </fieldset>
          {form.kind === 'help' && form.category === 'safety' && <Message tone="warn">{t('ask.safety')}</Message>}

          {form.kind === 'material' && (
            <div className="stepper" role="group" aria-label={t('ask.howMany')}>
              <span className="stepper-label">{t('ask.howMany')}</span>
              <button type="button" aria-label={t('ask.fewer')} disabled={form.qty <= 1} onClick={() => change((current) => ({ ...current, qty: Math.max(1, current.qty - 1) }))}>
                <Minus size={26} aria-hidden="true" />
              </button>
              <output aria-live="polite">{form.qty}</output>
              <button type="button" aria-label={t('ask.more')} onClick={() => change((current) => ({ ...current, qty: Math.min(MAX_QTY, current.qty + 1) }))}>
                <Plus size={26} aria-hidden="true" />
              </button>
            </div>
          )}

          <Choice<Urgency>
            label={t('ask.when')}
            value={form.urgency}
            onChange={(urgency) => change((current) => ({ ...current, urgency }))}
            options={URGENCIES.map((urgency) => ({ value: urgency, label: t(URGENCY_TEXT[urgency]) }))}
          />

          {office && (
            <label className="check check-box">
              <input type="checkbox" checked={form.needsDecision} onChange={(event) => { const needsDecision = event.target.checked; change((current) => ({ ...current, needsDecision })); }} />
              <span>{t('ask.decision')}</span>
            </label>
          )}

          <Card title={t('ask.say')}>
            <VoiceNotes
              person={person.id}
              notes={form.voice}
              onAdd={(note) => change((current) => ({ ...current, voice: [...current.voice, note] }))}
              onRemove={(id) => change((current) => ({ ...current, voice: current.voice.filter((note) => note.id !== id) }))}
              onBusy={setRecording}
            />
            <Field label={t('ask.words')}>
              {(ids) => <textarea {...ids} rows={2} maxLength={2000} value={form.text} onChange={(event) => { const text = event.target.value; change((current) => ({ ...current, text })); }} />}
            </Field>
            {form.photos.length > 0 && (
              <ul className="chips">
                {form.photos.map((photo, index) => (
                  <li key={photo.id}>
                    <span>{t('log.photoAlt', { number: index + 1 })}</span>
                    <button type="button" aria-label={t('log.photoRemove', { number: index + 1 })} onClick={() => change((current) => ({ ...current, photos: current.photos.filter((other) => other.id !== photo.id) }))}>
                      <X size={18} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <label className="btn btn-plain btn-big file-input">
              <Camera size={22} aria-hidden="true" /> {t('log.addPhoto')}
              <input type="file" accept="image/*" multiple onChange={(event) => { void addPhotos(event.target.files).finally(() => { event.target.value = ''; }); }} />
            </label>
            {photoFailed && <Message tone="warn">{t('log.photoFailed')}</Message>}
          </Card>

          {form.job && !pickingJob ? (
            <div className="job-line">
              <p><span className="group-label">{t('ask.job')}</span><strong>{jobName(form.job)}</strong></p>
              <Button onClick={() => setPickingJob(true)}>{t('job.change')}</Button>
            </div>
          ) : (
            <Card title={t('ask.job')}>
              <JobPicker value={form.job} onChange={(job) => change((current) => ({ ...current, job }))} scheduled={scheduled} recent={recent} />
            </Card>
          )}

          {needs.length > 0 && <Message tone="warn">{needs.map((need) => t(NEED_TEXT[need])).join(' ')}</Message>}
          {recording && <Message tone="info">{t('note.finishFirst')}</Message>}
          <div className="send-bar">
            <Button look="primary" big disabled={busy || recording} onClick={() => void send()}>
              <Send size={22} aria-hidden="true" /> {t(office ? 'ask.sendTell' : 'ask.sendNeed')}
            </Button>
          </div>
        </>
      )}
    </div>
  );
};

/** One request with its five steps and, when there is one, the office's answer. */
export const MyRequest: React.FC<{ request: RequestRecord; onSendAgain?: () => void }> = ({ request, onSendAgain }) => {
  const { t, format } = useLanguage();
  const { form, answer } = request;
  const step = stepOf(request);
  const voice = fileCount(form.voice, request.voiceSends);
  const photos = fileCount(form.photos, request.photoSends);
  return (
    <article className={`ticket ticket-${form.urgency}`}>
      <header>
        <span className={`badge badge-${form.urgency}`}>{t(URGENCY_TEXT[form.urgency])}</span>
        {form.needsDecision && <span className="badge badge-decide">{t('ask.needsDecision')}</span>}
        <span className="ticket-when">{format.dayTime(request.writtenAt)}</span>
      </header>
      <h2>{t(categoryKey(form))}{form.kind === 'material' && ` × ${form.qty}`}</h2>
      {form.job && <p className="help">{jobName(form.job)}</p>}
      {form.text && <p className="quote" lang={request.lang}>{form.text}</p>}
      <Track step={step} />
      {step === 'here' && request.problem && <p className="help">{t(request.problem.kind === 'missing' ? 'ask.noRoute' : 'ask.waiting')}</p>}
      {step === 'refused' && request.problem && (
        <div className="refused">
          <ProblemDetail problem={request.problem} />
          {onSendAgain && <Button look="quiet" onClick={onSendAgain}>{t('problem.retry')}</Button>}
        </div>
      )}
      {(voice.total > 0 || photos.total > 0) && (
        <p className="help">
          {[
            voice.total > 0 ? t('ask.voiceAtOffice', { count: voice.atOffice, total: voice.total }) : '',
            photos.total > 0 ? t('log.photosAtOffice', { count: photos.atOffice, total: photos.total }) : '',
          ].filter(Boolean).join(' · ')}
          {voice.noRoute + photos.noRoute > 0 && ` ${t('ask.filesNoRoute')}`}
        </p>
      )}
      {step !== 'refused' && voice.stuck + photos.stuck > 0 && onSendAgain && <Button look="quiet" onClick={onSendAgain}>{t('problem.retry')}</Button>}
      {answer && (answer.reply || answer.decision) && (
        <div className="answer">
          <p className="answer-by">{`${answer.by || t('ask.theOffice')} · ${format.dayTime(answer.at)}`}</p>
          {answer.decision && <p><strong>{t(DECISION_TEXT[answer.decision])}</strong></p>}
          {answer.reply && <p>{answer.reply}</p>}
        </div>
      )}
    </article>
  );
};

export default AskScreen;
