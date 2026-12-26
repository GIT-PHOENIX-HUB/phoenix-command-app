import React, { useEffect, useState } from 'react';
import { Lock, Trash2 } from 'lucide-react';
import { problemFrom } from '../api/errors.ts';
import type { Problem } from '../api/errors.ts';
import { gateway } from '../api/gateway.ts';
import { Button, Card, CopyButton, Field, Message, NotConnected, ProblemDetail, problemKey } from '../components/ui';
import type { Person } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import { IDEAS_KEY, MAX_IDEA_LENGTH, addIdea, dropIdea, ideaReady, ideaText, markSent, readIdeas, saveIdeas } from '../me/ideas.ts';
import type { Idea } from '../me/ideas.ts';
import { MAX_ENTRY_LENGTH, MIN_PASSCODE, addEntry, dropEntry, newBox, openBox, passcodeOk, readBox, readEntries, saveBox } from '../me/journal.ts';
import type { JournalBox, JournalEntry } from '../me/journal.ts';
import { useKept } from '../state/useKept.ts';

const IdeaBox: React.FC<{ person: Person; online: boolean }> = ({ person, online }) => {
  const { t } = useLanguage();
  const ideas = useKept<Idea>(
    IDEAS_KEY + person.id,
    () => readIdeas(localStorage, person.id),
    (rows) => saveIdeas(localStorage, person.id, rows),
  );
  const [issue, setIssue] = useState('');
  const [solution, setSolution] = useState('');
  const [sending, setSending] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [unanswered, setUnanswered] = useState(false);

  const send = async (idea: Idea) => {
    setSending(idea.id);
    setProblem(null);
    setUnanswered(false);
    try {
      const receipt = await gateway.sendIdea(idea);
      if (receipt.stored) ideas.change((rows) => markSent(rows, idea.id));
      else setUnanswered(true);
    } catch (error) {
      setProblem(problemFrom(error));
    } finally {
      setSending(null);
    }
  };

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    if (!ideaReady(issue, solution)) return;
    const idea: Idea = { id: crypto.randomUUID(), issue: issue.trim(), solution: solution.trim(), state: 'waiting' };
    ideas.change((rows) => addIdea(rows, idea));
    setIssue('');
    setSolution('');
    if (online) void send(idea);
  };

  const notConnected = unanswered || problem?.kind === 'missing';
  const labels = { issue: t('ideas.issue'), solution: t('ideas.solution') };

  return (
    <Card title={t('ideas.title')}>
      <p>{t('ideas.lead')}</p>
      <form className="stack" onSubmit={add}>
        <Field label={t('ideas.issue')}>
          {(ids) => <textarea {...ids} rows={3} maxLength={MAX_IDEA_LENGTH} value={issue} onChange={(event) => setIssue(event.target.value)} />}
        </Field>
        <Field label={t('ideas.solution')} help={t('ideas.solutionHelp')}>
          {(ids) => <textarea {...ids} rows={3} maxLength={MAX_IDEA_LENGTH} value={solution} onChange={(event) => setSolution(event.target.value)} />}
        </Field>
        <Button type="submit" look="primary" big disabled={!ideaReady(issue, solution)}>{t('ideas.send')}</Button>
      </form>
      <p className="help">{t('ideas.private')}</p>
      {!ideas.kept && <Message tone="warn">{t('kept.full')}</Message>}
      {notConnected && <NotConnected>{t('ideas.notConnected')}</NotConnected>}
      {problem && !notConnected && (
        <Message tone="warn">
          <p>{t(problemKey(problem))}</p>
          <ProblemDetail problem={problem} />
        </Message>
      )}
      {ideas.rows.length > 0 && (
        <ul className="rows">
          {[...ideas.rows].reverse().map((idea) => (
            <li key={idea.id}>
              <div className="row-top">
                <strong>{idea.issue}</strong>
                <span className={`badge ${idea.state === 'sent' ? 'badge-stored' : 'badge-waiting'}`}>{t(idea.state === 'sent' ? 'ideas.sent' : 'ideas.here')}</span>
              </div>
              <span className="note-text">{idea.solution}</span>
              <div className="idea-tools">
                {idea.state === 'waiting' && (
                  <>
                    <Button disabled={sending !== null || !online} onClick={() => void send(idea)}>
                      {sending === idea.id ? t('ideas.sending') : t('ideas.sendAgain')}
                    </Button>
                    <CopyButton text={() => ideaText(idea, labels)}>{t('ideas.copy')}</CopyButton>
                  </>
                )}
                <Button look="quiet" aria-label={t('ideas.remove')} onClick={() => ideas.change((rows) => dropIdea(rows, idea.id))}>
                  <Trash2 size={20} aria-hidden="true" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
};

const Journal: React.FC<{ person: Person }> = ({ person }) => {
  const { t, format } = useLanguage();
  const [box, setBox] = useState<JournalBox | null>(() => readBox(localStorage, person.id));
  // The key lives only in this screen. Leaving the screen locks the journal.
  const [key, setKey] = useState<CryptoKey | null>(null);
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [passcode, setPasscode] = useState('');
  const [again, setAgain] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState(false);
  const [full, setFull] = useState(false);

  useEffect(() => {
    let current = true;
    if (box && key) void readEntries(box, key).then((opened) => { if (current) setEntries(opened); });
    else setEntries([]);
    return () => { current = false; };
  }, [box, key]);

  const keep = (next: JournalBox) => {
    setFull(!saveBox(localStorage, person.id, next));
    setBox(next);
  };
  const lock = () => { setKey(null); setPasscode(''); setAgain(''); setText(''); };

  const start = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!passcodeOk(passcode) || passcode !== again || busy) return;
    setBusy(true);
    try {
      const made = await newBox(passcode);
      keep(made.box);
      setKey(made.key);
      setPasscode('');
      setAgain('');
    } finally {
      setBusy(false);
    }
  };

  const open = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!box || !passcode || busy) return;
    setBusy(true);
    setWrong(false);
    try {
      const opened = await openBox(box, passcode);
      setWrong(opened === null);
      if (opened) { setKey(opened); setPasscode(''); }
    } finally {
      setBusy(false);
    }
  };

  const write = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!box || !key || !text.trim()) return;
    keep(await addEntry(box, key, { id: crypto.randomUUID(), at: new Date().toISOString(), text }));
    setText('');
  };

  return (
    <Card title={t('journal.title')} aside={key && <Button look="quiet" onClick={lock}><Lock size={18} aria-hidden="true" /> {t('journal.lock')}</Button>}>
      <p>{t('journal.lead')}</p>
      {full && <Message tone="warn">{t('kept.full')}</Message>}
      {!box && (
        <form className="stack" onSubmit={(event) => void start(event)}>
          <Field label={t('journal.newPasscode')} help={t('journal.passcodeHelp', { min: MIN_PASSCODE })}>
            {(ids) => <input {...ids} type="password" autoComplete="new-password" value={passcode} onChange={(event) => setPasscode(event.target.value)} />}
          </Field>
          <Field label={t('journal.again')}>
            {(ids) => <input {...ids} type="password" autoComplete="new-password" value={again} onChange={(event) => setAgain(event.target.value)} />}
          </Field>
          {again !== '' && passcode !== again && <p className="voice-failure" role="alert">{t('journal.noMatch')}</p>}
          <Message tone="info">{t('journal.forgot')}</Message>
          <Button type="submit" look="primary" big disabled={!passcodeOk(passcode) || passcode !== again || busy}>{t('journal.start')}</Button>
        </form>
      )}
      {box && !key && (
        <form className="stack" onSubmit={(event) => void open(event)}>
          <p className="help">{t('journal.locked', { count: box.entries.length })}</p>
          <Field label={t('journal.passcode')}>
            {(ids) => <input {...ids} type="password" autoComplete="current-password" value={passcode} onChange={(event) => setPasscode(event.target.value)} />}
          </Field>
          {wrong && <Message tone="warn">{t('journal.wrong')}</Message>}
          <Button type="submit" look="primary" big disabled={!passcode || busy}>{busy ? t('journal.opening') : t('journal.open')}</Button>
        </form>
      )}
      {box && key && (
        <>
          <form className="stack" onSubmit={(event) => void write(event)}>
            <Field label={t('journal.entry')}>
              {(ids) => <textarea {...ids} rows={5} maxLength={MAX_ENTRY_LENGTH} value={text} onChange={(event) => setText(event.target.value)} />}
            </Field>
            <Button type="submit" look="primary" big disabled={!text.trim()}>{t('journal.keep')}</Button>
          </form>
          {entries.length === 0 && <p className="help">{t('journal.none')}</p>}
          {entries.length > 0 && (
            <ul className="rows">
              {entries.map((entry) => (
                <li key={entry.id}>
                  <div className="row-top">
                    <span className="help">{format.dayTime(entry.at)}</span>
                    <Button look="quiet" aria-label={t('journal.remove')} onClick={() => keep(dropEntry(box, entry.id))}>
                      <Trash2 size={20} aria-hidden="true" />
                    </Button>
                  </div>
                  <span className="note-text">{entry.text}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  );
};

const PrivateScreen: React.FC<{ person: Person; online: boolean }> = ({ person, online }) => {
  const { t } = useLanguage();
  return (
    <div className="screen">
      <h1>{t('private.title')}</h1>
      <p className="lead">{t('private.lead')}</p>
      <div className="columns">
        <IdeaBox person={person} online={online} />
        <Journal person={person} />
      </div>
    </div>
  );
};

export default PrivateScreen;
