import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Camera, Plus, Send, X } from 'lucide-react';
import JobPicker from '../components/JobPicker';
import VoiceDictationButton from '../components/VoiceDictationButton';
import VoiceNotes from '../components/VoiceNotes';
import { Button, Card, Choice, CopyButton, Field, HandIn, Message, OnlyHereNote, ProblemDetail, StateBadge } from '../components/ui';
import { cleanJob } from '../field/job.ts';
import { clockedOn, emptyLog, isStarted, jobToday, logDay, movedToToday, pick, signedAs, stillNeeded } from '../field/log.ts';
import type { LogNeed } from '../field/log.ts';
import { keepPicture, readPhoto } from '../field/photos.ts';
import { fileCount } from '../field/attachments.ts';
import { photoCount } from '../field/photosending.ts';
import { officeStretches } from '../field/officehours.ts';
import { hoursBetween, stretches } from '../field/timeclock.ts';
import type { JobRef, LogForm, LogRecord, PhotoRef, WorkItem } from '../field/types.ts';
import { dayFromKey, dayKey, dayStart } from '../field/worktime.ts';
import { dictationBlocksSubmit, dictationButtonIsDisabled } from '../hooks/voiceDictationPolicy';
import type { Person } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import { logLines, logText, logTitle, PHASE_TEXT } from '../i18n/record.ts';
import type { TextKey } from '../i18n/translations.ts';
import { useNow } from '../state/browser.ts';
import type { DraftState } from '../state/useDraft.ts';
import type { Field as FieldState } from '../state/useField.ts';

const NEED_TEXT: Record<LogNeed, TextKey> = {
  date: 'log.needDate',
  job: 'log.needJob',
  hours: 'log.needHours',
  crew: 'log.needCrew',
  work: 'log.needWork',
  signs: 'log.needSigns',
};

type SpokenField = 'work' | 'unfinished' | 'materials' | 'needed';

interface LogScreenProps {
  person: Person;
  field: FieldState;
  draft: DraftState;
  scheduled: JobRef[];
  recent: JobRef[];
}

const LogScreen: React.FC<LogScreenProps> = ({ person, field, draft, scheduled, recent }) => {
  const { form, change: onForm, renew } = draft;
  const { t, format } = useLanguage();
  const now = useNow(60_000);
  const [speaking, setSpeaking] = useState<SpokenField | null>(null);
  const [needs, setNeeds] = useState<LogNeed[]>([]);
  const [kept, setKept] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);

  const today = dayKey(now);
  const shiftDay = logDay(field.punches, field.state, now, field.listed, field.hiddenShift);
  const set = <K extends keyof LogForm>(key: K, value: LogForm[K]) => onForm((current) => ({ ...current, [key]: value }));
  const byHand = <K extends 'date' | 'job'>(key: K, value: LogForm[K]) => onForm((current) => pick(current, key, value, shiftDay));
  const setItem = (index: number, change: Partial<WorkItem>) => onForm((current) => ({
    ...current,
    items: current.items.map((item, at) => (at === index ? { ...item, ...change } : item)),
  }));

  // A log nobody has started is about today and the job of today, or about a night shift's own day, unless the worker picked another: when the screen
  // opens and when the job changes. Not at every change, so a worker who empties the field to type another job is left alone.
  // When the day turns on the open screen the log stays as it is, and the red line says that its date is not today.
  const onNow = useRef<JobRef | null>(null);
  onNow.current = jobToday(field.punches, field.state, now);
  const onNowId = onNow.current?.id ?? '';
  // Before the screen is painted, so yesterday's date is never seen on a log nobody started.
  const open = useRef(false);
  useLayoutEffect(() => {
    renew(shiftDay, onNow.current, open.current);
    open.current = true;
  }, [shiftDay, onNowId, renew]);

  const day = dayFromKey(form.date);
  const clocked = (date: string) => form.job !== null && clockedOn(field.punches, field.state, date, form.job.id, now, field.listed);
  // A date that is no date is asked for at the button, with the rest that is missing.
  const notToday = day !== null && form.date !== today && (
    <Message tone="warn">
      <p>{t('log.notToday', { date: format.day(day.toISOString()) })}</p>
      <Button look="quiet" onClick={() => onForm((current) => movedToToday(current, today, onNow.current, clocked(today)))}>{t('log.useToday')}</Button>
    </Message>
  );
  const notClocked = day !== null && form.job?.id.trim() && !clocked(form.date) && (
    <Message tone="warn">{t('log.notClocked', { date: format.day(day.toISOString()) })}</Message>
  );
  const clockHours = form.job && day
    ? hoursBetween(stretches(field.punches, now), day, dayStart(day, 1), form.job.id.trim())
    : 0;
  const officeHours = form.job && day && field.listed
    ? hoursBetween(officeStretches(field.punches, field.listed, now), day, dayStart(day, 1), form.job.id.trim())
    : clockHours;
  const clockQuarter = Math.round(clockHours * 4) / 4;

  const addPhotos = async (files: FileList | null) => {
    setPhotoFailed(false);
    for (const file of Array.from(files ?? [])) {
      const photo: PhotoRef = { id: crypto.randomUUID(), name: file.name };
      try {
        await keepPicture({ ...photo, person: person.id, blob: file });
        onForm((current) => ({ ...current, photos: [...current.photos, photo] }));
      } catch {
        setPhotoFailed(true);
      }
    }
  };

  const send = async () => {
    // Another window may have sent this log already.
    if (draft.catchUp()) return;
    const ready = signedAs({ ...form, job: cleanJob(form.job) }, person.name);
    const missing = stillNeeded(ready);
    setNeeds(missing);
    setKept(false);
    if (missing.length || dictationBlocksSubmit(speaking) || recording || busy) return;
    setBusy(true);
    try {
      if (await field.addLog(ready)) {
        onForm(() => ({ ...emptyLog({ name: person.name, job: null, now: new Date() }), date: shiftDay }));
        setKept(true);
      }
      window.scrollTo(0, 0); // To the word that it is kept, or to the bar that says the phone is full.
    } finally {
      setBusy(false);
    }
  };

  const spoken = (name: SpokenField, label: string, help?: string) => (
    <SpokenText
      name={name}
      label={label}
      help={help}
      value={form[name]}
      speaking={speaking}
      locked={busy}
      onSpeaking={setSpeaking}
      onChange={(change) => onForm((current) => ({ ...current, [name]: change(current[name]) }))}
    />
  );

  const past = [...field.logs].reverse();

  return (
    <div className="screen log">
      <h1>{t('log.title')}</h1>
      {draft.hidden && <Message tone="info">{t('log.hidden')}</Message>}
      {notToday}
      {isStarted(form) && draft.kept && <p className="help">{t('log.saved')}</p>}
      {!draft.kept && (
        <Message tone="warn">
          <p>{t('log.notKept')}</p>
          <CopyButton text={() => logText(form, t, format)}>{t('log.copy')}</CopyButton>
        </Message>
      )}
      {draft.replaced && (
        <Message tone="warn">
          <p>{t('log.replaced')}</p>
          <CopyButton text={() => logText(draft.replaced!, t, format)}>{t('log.replacedCopy')}</CopyButton>
          <Button look="quiet" onClick={draft.clearReplaced}>{t('log.replacedDone')}</Button>
        </Message>
      )}
      {draft.parked.map(({ slot, form: waiting }) => (
        <Message key={slot} tone="info">
          <p>{t('log.parked', { title: logTitle(waiting, format) })}</p>
          {isStarted(form)
            ? <p>{t('log.parkedBusy')}</p>
            : <Button onClick={() => draft.openParked(slot)}>{t('log.parkedOpen')}</Button>}
        </Message>
      ))}
      {kept && past[0] && (
        <Message tone={past[0].state === 'stored' ? 'good' : 'info'}>
          <p><strong>{t(past[0].state === 'stored' ? 'log.atOffice' : 'log.kept')}</strong> <StateBadge state={past[0].state} /></p>
          {past[0].state === 'received' && <p>{t('state.receivedHelp')}</p>}
        </Message>
      )}

      <div className="columns">
        <Card>
          <h2>{t('job.choose')}</h2>
          <JobPicker value={form.job} onChange={(job) => byHand('job', job)} scheduled={scheduled} recent={recent} />
          {notClocked}
          <Field label={t('log.date')}>
            {(ids) => <input {...ids} type="date" value={form.date} onChange={(event) => byHand('date', event.target.value)} />}
          </Field>
          <Choice
            label={t('log.phase')}
            value={form.phase}
            onChange={(phase) => set('phase', phase)}
            options={(['rough', 'trim', 'service'] as const).map((phase) => ({ value: phase, label: t(PHASE_TEXT[phase]) }))}
          />
          <Field label={t('log.crew')} help={t('log.crewHelp')}>
            {(ids) => <input {...ids} type="text" autoCapitalize="words" value={form.crew} onChange={(event) => set('crew', event.target.value)} />}
          </Field>
          <Field label={t('log.hours')}>
            {(ids) => (
              <input
                {...ids}
                type="number"
                inputMode="decimal"
                min="0.25"
                max="24"
                step="0.25"
                value={form.hours}
                onChange={(event) => set('hours', event.target.value)}
              />
            )}
          </Field>
          {clockQuarter >= 0.25 && Number(form.hours) !== clockQuarter && (
            <div className="suggest">
              <div>
                <p>{t('log.hoursFromClock', { hours: format.hours(clockHours) })}</p>
                {Math.abs(officeHours - clockHours) >= 1 / 60 && <p className="office-line">{t('log.hoursAtOffice', { hours: format.hours(officeHours) })}</p>}
              </div>
              <Button look="quiet" onClick={() => set('hours', String(clockQuarter))}>{t('log.hoursUse')}</Button>
            </div>
          )}
        </Card>

        <Card>
          {spoken('work', t('log.work'), t('log.workHelp'))}
          <h3>{t('log.items')}</h3>
          <p className="help">{t('log.itemsHelp')}</p>
          {form.items.map((item, index) => (
            <div className="item" key={index}>
              <Field label={t('log.task')}>
                {(ids) => <input {...ids} type="text" value={item.task} onChange={(event) => setItem(index, { task: event.target.value })} />}
              </Field>
              <div className="pair">
                <Field label={t('log.qty')}>
                  {(ids) => <input {...ids} type="text" inputMode="decimal" value={item.qty} onChange={(event) => setItem(index, { qty: event.target.value })} />}
                </Field>
                <Field label={t('log.time')}>
                  {(ids) => <input {...ids} type="text" value={item.time} onChange={(event) => setItem(index, { time: event.target.value })} />}
                </Field>
              </div>
              <label className="check">
                <input type="checkbox" checked={item.finished} onChange={(event) => setItem(index, { finished: event.target.checked })} />
                <span>{t('log.finished')}</span>
              </label>
            </div>
          ))}
          <Button onClick={() => set('items', [...form.items, { task: '', qty: '', time: '', finished: true }])}>
            <Plus size={20} aria-hidden="true" /> {t('log.addItem')}
          </Button>
        </Card>

        <Card>
          {spoken('materials', t('log.materials'))}
          {spoken('unfinished', t('log.unfinished'))}
          {spoken('needed', t('log.needed'), t('log.neededHelp'))}
        </Card>

        <div>
          <Card title={t('note.title')}>
            <p className="help">{t('note.logHelp')}</p>
            <VoiceNotes
              person={person.id}
              notes={form.voice ?? []}
              onAdd={(note) => onForm((current) => ({ ...current, voice: [...(current.voice ?? []), note] }))}
              onRemove={(id) => onForm((current) => ({ ...current, voice: (current.voice ?? []).filter((note) => note.id !== id) }))}
              onBusy={setRecording}
            />
          </Card>

          <Card title={t('log.photos')}>
            <p className="help">{t('log.photosHelp')}</p>
            {form.photos.length > 0 && (
              <ul className="photos">
                {form.photos.map((photo, index) => (
                  <li key={photo.id}>
                    <Photo id={photo.id} number={index + 1} />
                    <button
                      type="button"
                      aria-label={t('log.photoRemove', { number: index + 1 })}
                      onClick={() => set('photos', form.photos.filter((other) => other.id !== photo.id))}
                    >
                      <X size={20} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <label className="btn btn-plain btn-big file-input">
              <Camera size={22} aria-hidden="true" /> {t('log.addPhoto')}
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={(event) => {
                  void addPhotos(event.target.files).finally(() => { event.target.value = ''; });
                }}
              />
            </label>
            {photoFailed && <Message tone="warn">{t('log.photoFailed')}</Message>}
          </Card>

          <Card title={t('log.sign')}>
            <p><span className="group-label">{t('log.techName')}</span> <strong>{person.name}</strong></p>
            <label className="check">
              <input type="checkbox" checked={form.techSigned} onChange={(event) => set('techSigned', event.target.checked)} />
              <span>{t('log.techSign')}</span>
            </label>
            <p className="help">{t('log.leadSignsLater')}</p>
          </Card>

          {needs.length > 0 && (
            <Message tone="warn">{t('log.missing', { list: needs.map((need) => t(NEED_TEXT[need])).join(', ') })}</Message>
          )}
          {dictationBlocksSubmit(speaking) && <Message tone="info">{t('voice.finishFirst')}</Message>}
          {recording && <Message tone="info">{t('note.finishFirst')}</Message>}
          {notToday}
          {notClocked}
          <Button look="primary" big disabled={busy || recording || dictationBlocksSubmit(speaking)} onClick={() => void send()}>
            <Send size={22} aria-hidden="true" /> {t('log.send')}
          </Button>
        </div>
      </div>

      <Card title={t('log.past')}>
        <HandIn records={field.logs} kind="log" />
        <OnlyHereNote count={field.onlyHere} lasting={field.lasting} />
        {past.length === 0 && <p>{t('log.pastNone')}</p>}
        {field.visit === null && past.some((log) => log.state === 'received') && (
          <Message tone="info">
            <p>{t('state.receivedHelp')}</p>
            <Button look="quiet" onClick={() => void field.sendUnstored('logs')}>{t('state.sendAgain')}</Button>
          </Message>
        )}
        {past.map((log) => <PastLog key={log.id} log={log} signedIn={field.visit === null} onSendAgain={() => void field.sendAgain(log.id)} />)}
      </Card>
    </div>
  );
};

const SpokenText: React.FC<{
  name: SpokenField;
  label: string;
  help?: string;
  value: string;
  speaking: SpokenField | null;
  locked: boolean;
  onSpeaking: React.Dispatch<React.SetStateAction<SpokenField | null>>;
  onChange: (change: (value: string) => string) => void;
}> = ({ name, label, help, value, speaking, locked, onSpeaking, onChange }) => {
  const onActive = useCallback((active: boolean) => {
    onSpeaking((current) => (active ? name : current === name ? null : current));
  }, [name, onSpeaking]);
  // As tall as its words, so a long log can be read whole before it goes.
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const area = box.current;
    if (!area) return;
    area.style.height = 'auto';
    area.style.height = `${area.scrollHeight + area.offsetHeight - area.clientHeight}px`;
  }, [value]);
  return (
    <>
      <Field label={label} help={help}>
        {(ids) => <textarea {...ids} ref={box} rows={4} value={value} onChange={(event) => { const text = event.target.value; onChange(() => text); }} />}
      </Field>
      <VoiceDictationButton
        field={label}
        onText={(text) => onChange((current) => (current && !/\s$/.test(current) ? `${current} ${text}` : current + text))}
        disabled={dictationButtonIsDisabled(speaking, name, locked)}
        onActiveChange={onActive}
      />
    </>
  );
};

/** `freed`: the office has it, and the copy on this phone was removed to make room. */
const Photo: React.FC<{ id: string; number: number; freed?: boolean }> = ({ id, number, freed = false }) => {
  const { t } = useLanguage();
  const [address, setAddress] = useState('');
  useEffect(() => {
    let made = '';
    let current = true;
    if (freed) return undefined;
    void readPhoto(id).then((blob) => {
      if (!blob || !current) return;
      made = URL.createObjectURL(blob);
      setAddress(made);
    }).catch(() => undefined);
    return () => {
      current = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [id, freed]);
  return address && !freed
    ? <img src={address} alt={t('log.photoAlt', { number })} />
    : <span className="photo-blank">{t(freed ? 'log.photoAtOffice' : 'log.photoAlt', { number })}</span>;
};

const PastLog: React.FC<{ log: LogRecord; signedIn: boolean; onSendAgain: () => void }> = ({ log, signedIn, onSendAgain }) => {
  const { t, format } = useLanguage();
  const photos = photoCount(log);
  const voice = fileCount(log.form.voice ?? [], log.voiceSends);
  const problem = Object.values(log.photoSends ?? {}).find((sent) => sent.problem)?.problem;
  return (
    <details className="past">
      <summary>
        <span>{logTitle(log.form, format)}</span>
        <StateBadge state={log.state} />
        {photos.total > 0 && <span className="photo-count">{t('log.photosAtOffice', { count: photos.atOffice, total: photos.total })}</span>}
      </summary>
      {signedIn && log.unsigned && <p className="help">{t('unsigned.added')}</p>}
      {!log.form.leadSigned && <p className="help">{t('log.leadNotSigned')}</p>}
      {voice.total > 0 && (
        <p className="help">{t('ask.voiceAtOffice', { count: voice.atOffice, total: voice.total })}{voice.noRoute > 0 && ` ${t('ask.filesNoRoute')}`}</p>
      )}
      {voice.stuck > 0 && photos.stuck === 0 && <Button look="quiet" onClick={onSendAgain}>{t('problem.retry')}</Button>}
      {log.officeLook && <p className="look-line">{t('look.office')}</p>}
      {log.state === 'refused' && log.problem && (
        <div className="refused">
          <p>{t('state.refusedHelp')}</p>
          <ProblemDetail problem={log.problem} />
          <Button look="quiet" onClick={onSendAgain}>{t('problem.retry')}</Button>
        </div>
      )}
      <dl>
        {logLines(log.form, t).map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
      {log.form.photos.length > 0 && (
        <ul className="photos">
          {log.form.photos.map((photo, index) => <li key={photo.id}><Photo id={photo.id} number={index + 1} freed={log.photoSends?.[photo.id]?.freed} /></li>)}
        </ul>
      )}
      {photos.stuck > 0 && (
        <div className="refused">
          <p>{t('log.photosStuck', { count: photos.stuck })}</p>
          {problem && (problem.code === 'PHOTO_KIND' ? <p>{t('log.photosKind')}</p> : <ProblemDetail problem={problem} />)}
          <Button look="quiet" onClick={onSendAgain}>{t('problem.retry')}</Button>
        </div>
      )}
      <CopyButton text={() => logText(log.form, t, format)}>{t('log.copy')}</CopyButton>
    </details>
  );
};

export default LogScreen;
