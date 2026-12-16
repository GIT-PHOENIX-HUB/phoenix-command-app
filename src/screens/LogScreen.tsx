import React, { useCallback, useEffect, useState } from 'react';
import { Camera, Copy, Plus, Send, X } from 'lucide-react';
import JobPicker, { cleanJob, jobName } from '../components/JobPicker';
import VoiceDictationButton from '../components/VoiceDictationButton';
import { Button, Card, Choice, Field, Message, ProblemDetail, StateBadge } from '../components/ui';
import { emptyLog, isStarted, stillNeeded } from '../field/log.ts';
import type { LogNeed } from '../field/log.ts';
import { keepPhoto, readPhoto } from '../field/photos.ts';
import { hoursBetween, stretches } from '../field/timeclock.ts';
import type { JobRef, LogForm, LogRecord, PhotoRef, WorkItem } from '../field/types.ts';
import { dictationBlocksSubmit, dictationButtonIsDisabled } from '../hooks/voiceDictationPolicy';
import type { Person } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';
import { copyText, useNow } from '../state/browser.ts';
import type { Field as FieldState } from '../state/useField.ts';

const NEED_TEXT: Record<LogNeed, TextKey> = {
  date: 'log.needDate',
  job: 'log.needJob',
  hours: 'log.needHours',
  crew: 'log.needCrew',
  work: 'log.needWork',
  signs: 'log.needSigns',
};

const PHASE_TEXT: Record<LogForm['phase'], TextKey> = { rough: 'log.rough', trim: 'log.trim', service: 'log.service' };

type SpokenField = 'work' | 'unfinished' | 'materials' | 'needed';

interface LogScreenProps {
  person: Person;
  field: FieldState;
  form: LogForm;
  onForm: (change: (form: LogForm) => LogForm) => void;
  draftKept: boolean;
  scheduled: JobRef[];
  recent: JobRef[];
}

const LogScreen: React.FC<LogScreenProps> = ({ person, field, form, onForm, draftKept, scheduled, recent }) => {
  const { t, format } = useLanguage();
  const now = useNow(60_000);
  const [speaking, setSpeaking] = useState<SpokenField | null>(null);
  const [needs, setNeeds] = useState<LogNeed[]>([]);
  const [kept, setKept] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const set = <K extends keyof LogForm>(key: K, value: LogForm[K]) => onForm((current) => ({ ...current, [key]: value }));
  const setItem = (index: number, change: Partial<WorkItem>) => onForm((current) => ({
    ...current,
    items: current.items.map((item, at) => (at === index ? { ...item, ...change } : item)),
  }));

  const [year, month, day] = form.date.split('-').map(Number);
  const clockHours = form.job && year
    ? hoursBetween(
      stretches(field.punches, now),
      new Date(year, month - 1, day),
      new Date(year, month - 1, day + 1),
      form.job.id.trim(),
    )
    : 0;
  const clockQuarter = Math.round(clockHours * 4) / 4;

  const addPhotos = async (files: FileList | null) => {
    setPhotoFailed(false);
    for (const file of Array.from(files ?? [])) {
      const photo: PhotoRef = { id: crypto.randomUUID(), name: file.name };
      try {
        await keepPhoto({ ...photo, person: person.id, blob: file });
        onForm((current) => ({ ...current, photos: [...current.photos, photo] }));
      } catch {
        setPhotoFailed(true);
      }
    }
  };

  const send = async () => {
    const ready = { ...form, job: cleanJob(form.job) };
    const missing = stillNeeded(ready);
    setNeeds(missing);
    setKept(false);
    if (missing.length || dictationBlocksSubmit(speaking) || busy) return;
    setBusy(true);
    try {
      if (await field.addLog(ready)) {
        onForm(() => emptyLog({ name: person.name, job: null, now: new Date() }));
        setKept(true);
        window.scrollTo(0, 0);
      }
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
      {isStarted(form) && draftKept && <p className="help">{t('log.saved')}</p>}
      {!draftKept && <Message tone="warn">{t('sync.deviceFull')}</Message>}
      {kept && past[0] && (
        <Message tone={past[0].state === 'stored' ? 'good' : 'info'}>
          <p><strong>{t('log.kept')}</strong> <StateBadge state={past[0].state} /></p>
          {past[0].state === 'received' && <p>{t('state.receivedHelp')}</p>}
        </Message>
      )}

      <div className="columns">
        <Card>
          <h2>{t('job.choose')}</h2>
          <JobPicker value={form.job} onChange={(job) => set('job', job)} scheduled={scheduled} recent={recent} />
          <Field label={t('log.date')}>
            {(ids) => <input {...ids} type="date" value={form.date} onChange={(event) => set('date', event.target.value)} />}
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
              <p>{t('log.hoursFromClock', { hours: format.hours(clockHours) })}</p>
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
            <Field label={t('log.techName')}>
              {(ids) => <input {...ids} type="text" autoCapitalize="words" value={form.techName} onChange={(event) => set('techName', event.target.value)} />}
            </Field>
            <label className="check">
              <input type="checkbox" checked={form.techSigned} onChange={(event) => set('techSigned', event.target.checked)} />
              <span>{t('log.techSign')}</span>
            </label>
            <Field label={t('log.leadName')}>
              {(ids) => <input {...ids} type="text" autoCapitalize="words" value={form.leadName} onChange={(event) => set('leadName', event.target.value)} />}
            </Field>
            <label className="check">
              <input type="checkbox" checked={form.leadSigned} onChange={(event) => set('leadSigned', event.target.checked)} />
              <span>{t('log.leadSign')}</span>
            </label>
          </Card>

          {needs.length > 0 && (
            <Message tone="warn">{t('log.missing', { list: needs.map((need) => t(NEED_TEXT[need])).join(', ') })}</Message>
          )}
          {dictationBlocksSubmit(speaking) && <Message tone="info">{t('voice.finishFirst')}</Message>}
          <Button look="primary" big disabled={busy || dictationBlocksSubmit(speaking)} onClick={() => void send()}>
            <Send size={22} aria-hidden="true" /> {t('log.send')}
          </Button>
        </div>
      </div>

      <Card title={t('log.past')}>
        {past.length === 0 && <p>{t('log.pastNone')}</p>}
        {past.map((log) => <PastLog key={log.id} log={log} onSendAgain={() => void field.sendAgain(log.id)} />)}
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
  return (
    <>
      <Field label={label} help={help}>
        {(ids) => <textarea {...ids} rows={4} value={value} onChange={(event) => { const text = event.target.value; onChange(() => text); }} />}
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

const Photo: React.FC<{ id: string; number: number }> = ({ id, number }) => {
  const { t } = useLanguage();
  const [address, setAddress] = useState('');
  useEffect(() => {
    let made = '';
    let current = true;
    void readPhoto(id).then((blob) => {
      if (!blob || !current) return;
      made = URL.createObjectURL(blob);
      setAddress(made);
    }).catch(() => undefined);
    return () => {
      current = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [id]);
  return address
    ? <img src={address} alt={t('log.photoAlt', { number })} />
    : <span className="photo-blank">{t('log.photoAlt', { number })}</span>;
};

const PastLog: React.FC<{ log: LogRecord; onSendAgain: () => void }> = ({ log, onSendAgain }) => {
  const { t, format } = useLanguage();
  const [copied, setCopied] = useState<boolean | null>(null);
  const lines: [string, string][] = [
    [t('log.phase'), t(PHASE_TEXT[log.form.phase])],
    [t('log.hours'), log.form.hours],
    [t('log.crew'), log.form.crew],
    [t('log.work'), log.form.work],
    [t('log.items'), log.form.items.filter((item) => item.task.trim()).map((item) => (
      [item.task, item.qty, item.time, item.finished ? '' : t('log.notFinished')].filter((part) => part.trim()).join(', ')
    )).join('\n')],
    [t('log.materials'), log.form.materials],
    [t('log.unfinished'), log.form.unfinished],
    [t('log.needed'), log.form.needed],
  ];
  const title = `${format.day(`${log.form.date}T12:00:00`)}: ${jobName(log.form.job)}`;
  return (
    <details className="past">
      <summary><span>{title}</span> <StateBadge state={log.state} /></summary>
      {log.state === 'received' && <p className="help">{t('state.receivedHelp')}</p>}
      {log.state === 'refused' && log.problem && (
        <div className="refused">
          <p>{t('state.refusedHelp')}</p>
          <ProblemDetail problem={log.problem} />
          <Button look="quiet" onClick={onSendAgain}>{t('problem.retry')}</Button>
        </div>
      )}
      <dl>
        {lines.filter(([, value]) => value.trim()).map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
      {log.form.photos.length > 0 && (
        <ul className="photos">
          {log.form.photos.map((photo, index) => <li key={photo.id}><Photo id={photo.id} number={index + 1} /></li>)}
        </ul>
      )}
      <Button onClick={async () => {
        setCopied(await copyText([title, ...lines.filter(([, value]) => value.trim()).map(([label, value]) => `${label}: ${value}`)].join('\n')));
      }}
      >
        <Copy size={20} aria-hidden="true" /> {t('log.copy')}
      </Button>
      {copied !== null && <Message tone={copied ? 'good' : 'warn'}>{copied ? t('clock.copied') : t('clock.copyFailed')}</Message>}
    </details>
  );
};

export default LogScreen;
