import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import JobPicker from '../components/JobPicker';
import VoiceDictationButton from '../components/VoiceDictationButton';
import { Button, Card, CopyButton, Field, Message } from '../components/ui';
import { jobName } from '../field/job.ts';
import type { JobRef } from '../field/types.ts';
import type { Person } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import { MAX_NOTE_LENGTH, NOTES_KEY, addNote, dropNote, handoffText, newestFirst, readNotes, saveNotes } from '../me/notes.ts';
import type { Note } from '../me/notes.ts';
import { useKept } from '../state/useKept.ts';

interface NotesScreenProps {
  person: Person;
  /** The job the clock is on, offered first. */
  current: JobRef | null;
  scheduled: JobRef[];
  recent: JobRef[];
}

const NotesScreen: React.FC<NotesScreenProps> = ({ person, current, scheduled, recent }) => {
  const { t, format } = useLanguage();
  const notes = useKept<Note>(
    NOTES_KEY + person.id,
    () => readNotes(localStorage, person.id),
    (rows) => saveNotes(localStorage, person.id, rows),
  );
  const [job, setJob] = useState<JobRef | null>(current);
  const [text, setText] = useState('');
  const [forNextCrew, setForNextCrew] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const handoff = handoffText(notes.rows, job);

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    if (!text.trim() || speaking) return;
    notes.change((rows) => addNote(rows, { id: crypto.randomUUID(), text, job, forNextCrew, now: new Date() }));
    setText('');
    setForNextCrew(false);
  };

  return (
    <div className="screen">
      <h1>{t('notes.title')}</h1>
      <p className="lead">{t('notes.lead')}</p>
      <div className="columns">
        <Card title={t('notes.new')}>
          <form className="stack" onSubmit={add}>
            <JobPicker value={job} onChange={setJob} scheduled={scheduled} recent={recent} />
            <Field label={t('notes.text')}>
              {(ids) => <textarea {...ids} rows={4} maxLength={MAX_NOTE_LENGTH} value={text} onChange={(event) => setText(event.target.value)} />}
            </Field>
            <VoiceDictationButton
              field={t('notes.text')}
              onText={(heard) => setText((written) => (written && !/\s$/.test(written) ? `${written} ${heard}` : written + heard))}
              onActiveChange={setSpeaking}
            />
            <label className="check">
              <input type="checkbox" checked={forNextCrew} onChange={(event) => setForNextCrew(event.target.checked)} />
              <span>{t('notes.forNextCrew')}</span>
            </label>
            <Button type="submit" look="primary" big disabled={!text.trim() || speaking}>{t('notes.keep')}</Button>
            {!notes.kept && <Message tone="warn">{t('kept.full')}</Message>}
          </form>
          {handoff && (
            <div className="handoff">
              <p className="group-label">{t('notes.handoff', { job: jobName(job) })}</p>
              <p className="handoff-text">{handoff}</p>
              <CopyButton text={() => `${jobName(job)}\n${handoff}`}>{t('notes.copyHandoff')}</CopyButton>
            </div>
          )}
        </Card>
        <Card title={t('notes.kept')}>
          <Message tone="info">{t('notes.onlyHere')}</Message>
          {notes.rows.length === 0 && <p>{t('notes.none')}</p>}
          {notes.rows.length > 0 && (
            <ul className="rows">
              {newestFirst(notes.rows).map((note) => (
                <li key={note.id}>
                  <div className="row-top">
                    <strong>{jobName(note.job)}</strong>
                    {note.forNextCrew && <span className="badge badge-waiting">{t('notes.nextCrew')}</span>}
                  </div>
                  <span className="note-text">{note.text}</span>
                  <div className="row-top">
                    <span className="help">{format.dayTime(note.at)}</span>
                    <Button look="quiet" aria-label={t('notes.remove')} onClick={() => notes.change((rows) => dropNote(rows, note.id))}>
                      <Trash2 size={20} aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
};

export default NotesScreen;
