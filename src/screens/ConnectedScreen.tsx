import React, { useEffect, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { gateway } from '../api/gateway.ts';
import { Button, Card } from '../components/ui';
import { linkOf, probe } from '../field/connected.ts';
import type { Link } from '../field/connected.ts';
import { dayKey } from '../field/worktime.ts';
import type { Auth } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';
import type { Field } from '../state/useField.ts';

const WRITE_TEXT: Record<Link, TextKey> = {
  yes: 'link.stored', not_stored: 'link.notStored', no_route: 'link.noRoute', shut: 'link.shut', unknown: 'link.notTried',
};
const READ_TEXT: Record<Link, TextKey> = {
  yes: 'link.live', not_stored: 'link.notLive', no_route: 'link.noRoute', shut: 'link.shut', unknown: 'link.noAnswer',
};

type ReadKey = 'clock' | 'jobs' | 'crew' | 'files' | 'answers' | 'role' | 'inbox' | 'logs' | 'brief' | 'lesson' | 'weather';
const READS: { key: ReadKey; text: TextKey }[] = [
  { key: 'clock', text: 'link.readClock' },
  { key: 'jobs', text: 'link.readJobs' },
  { key: 'crew', text: 'link.readCrew' },
  { key: 'files', text: 'link.readFiles' },
  { key: 'answers', text: 'link.readAnswers' },
  { key: 'role', text: 'link.readRole' },
  { key: 'inbox', text: 'link.readInbox' },
  { key: 'logs', text: 'link.readLogs' },
  { key: 'brief', text: 'link.readBrief' },
  { key: 'lesson', text: 'link.readLesson' },
  { key: 'weather', text: 'link.readWeather' },
];

const Row: React.FC<{ name: string; link: Link; words: Record<Link, TextKey> }> = ({ name, link, words }) => {
  const { t } = useLanguage();
  return (
    <li className={`link link-${link}`}>
      <span className="link-dot" aria-hidden="true" />
      <span className="link-name">{name}</span>
      <span className="link-says">{t(words[link])}</span>
    </li>
  );
};

/** What the office's system really does with what this phone sends and asks. Read from its answers, not from a plan. */
const ConnectedScreen: React.FC<{ field: Field; getToken: Auth['getToken'] }> = ({ field, getToken }) => {
  const { t } = useLanguage();
  const [reads, setReads] = useState<Partial<Record<ReadKey, Link>>>({});
  const [round, setRound] = useState(0);

  useEffect(() => {
    let current = true;
    const today = dayKey(new Date());
    const asks: Record<ReadKey, (token: string) => Promise<boolean>> = {
      clock: async (token) => (await gateway.clockStatus(token)).known,
      jobs: async (token) => (await gateway.jobs(today, token)).known,
      crew: async (token) => (await gateway.crew(token)).known,
      files: async (token) => { await gateway.files('phoenix_home', '', token); return true; },
      answers: async (token) => (await gateway.myAnswers(token)).known,
      role: async (token) => (await gateway.me(token)).known,
      inbox: async (token) => (await gateway.inbox(token)).known,
      logs: async (token) => (await gateway.logsToSign(today, token)).known,
      brief: async (token) => (await gateway.brief(today, token)).known,
      lesson: async (token) => (await gateway.lesson(today, token)).known,
      weather: async (token) => (await gateway.weather(today, token)).known,
    };
    setReads({});
    for (const { key } of READS) {
      void probe(async () => asks[key](await getToken())).then((link) => { if (current) setReads((had) => ({ ...had, [key]: link })); });
    }
    return () => { current = false; };
    // Asked once when the screen opens, and again when "Check again" is pressed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round]);

  const { punches, logs, requests } = field;
  const writes: { text: TextKey; link: Link }[] = [
    { text: 'link.punches', link: linkOf(punches.filter((punch) => punch.action !== 'switch')) },
    { text: 'link.switches', link: linkOf(punches.filter((punch) => punch.action === 'switch')) },
    { text: 'link.logs', link: linkOf(logs) },
    { text: 'link.photos', link: linkOf([...logs.flatMap((log) => Object.values(log.photoSends ?? {})), ...requests.flatMap((request) => Object.values(request.photoSends ?? {}))]) },
    { text: 'link.voice', link: linkOf([...logs.flatMap((log) => Object.values(log.voiceSends ?? {})), ...requests.flatMap((request) => Object.values(request.voiceSends ?? {}))]) },
    { text: 'link.requests', link: linkOf(requests) },
  ];

  return (
    <div className="screen">
      <h1>{t('link.title')}</h1>
      <p className="lead">{t('link.lead')}</p>
      <Card title={t('link.sends')}>
        <p className="help">{t('link.sendsHelp')}</p>
        <ul className="links">
          {writes.map(({ text, link }) => <Row key={text} name={t(text)} link={link} words={WRITE_TEXT} />)}
        </ul>
      </Card>
      <Card title={t('link.asks')}>
        <p className="help">{t('link.asksHelp')}</p>
        <ul className="links">
          {READS.map(({ key, text }) => (reads[key]
            ? <Row key={key} name={t(text)} link={reads[key]} words={READ_TEXT} />
            : <li key={key} className="link"><span className="link-dot" aria-hidden="true" /><span className="link-name">{t(text)}</span><span className="link-says">{t('link.asking')}</span></li>))}
        </ul>
        <Button onClick={() => setRound((count) => count + 1)}><RotateCw size={18} aria-hidden="true" /> {t('link.again')}</Button>
      </Card>
      <Card title={t('link.neverTitle')}>
        <p>{t('link.never')}</p>
      </Card>
    </div>
  );
};

export default ConnectedScreen;
