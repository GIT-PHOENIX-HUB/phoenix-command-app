import React from 'react';
import { Square, Volume2 } from 'lucide-react';
import { gateway } from '../api/gateway.ts';
import { Card, Message, Reads } from '../components/ui';
import type { Auth } from '../hooks/useAuth';
import { useSpeaker } from '../hooks/useSpeaker.ts';
import { useLanguage } from '../i18n/LanguageContext';
import { briefToSpeech, composeBrief } from '../office/brief.ts';
import { useNow, useReading } from '../state/browser.ts';
import { DecisionButtons, useAnswering } from './InboxScreen';

/** The owner's day in plain sentences, with one button to hear it and one tap for each decision. */
const BriefScreen: React.FC<{ today: string; getToken: Auth['getToken'] }> = ({ today, getToken }) => {
  const { t, lang, format } = useLanguage();
  const now = useNow(60_000);
  const speaker = useSpeaker(lang);
  const [facts, reload] = useReading(async () => gateway.brief(today, await getToken()), [today]);
  const answering = useAnswering(getToken, reload);
  const talking = speaker.speaking === 'brief';

  return (
    <div className="screen">
      <h1>{t('brief.title')}</h1>
      <Reads reading={facts} onRetry={reload} loading={t('brief.loading')} notConnected={t('brief.notConnected')}>
        {(result) => {
          const found = result.items[0];
          if (!found) return <Card><p>{t('brief.none')}</p></Card>;
          const brief = composeBrief(found, t, now);
          return (
            <>
              {speaker.supported && (
                <button type="button" className={`listen${talking ? ' on' : ''}`} aria-pressed={talking} onClick={() => (talking ? speaker.stop() : speaker.speak('brief', briefToSpeech(brief, t)))}>
                  {talking ? <Square size={28} aria-hidden="true" /> : <Volume2 size={30} aria-hidden="true" />}
                  {t(talking ? 'speak.stop' : 'brief.listen')}
                </button>
              )}
              {speaker.noVoice && <Message tone="warn">{t('speak.noVoice')}</Message>}
              <p className="help">{t('brief.asOf', { time: format.time(found.asOf) })}</p>

              <section className="brief brief-today">
                <h2>{t('brief.today')}</h2>
                {brief.today.map((line) => <p key={line}>{line}</p>)}
              </section>
              <section className="brief brief-stuck">
                <h2>{t('brief.stuck')}</h2>
                {brief.stuck.length === 0 ? <p>{t('brief.stuckNone')}</p> : brief.stuck.map((line) => <p key={line}>{line}</p>)}
              </section>
              <section className="brief brief-decide">
                <h2>{t('brief.decide')}</h2>
                {brief.decide.length === 0 && <p>{t('brief.decideNone')}</p>}
                {brief.decide.map(({ item, text }) => (
                  <div key={item.id} className="decide">
                    <p><strong>{text}</strong></p>
                    {item.text && <p className="quote" lang={item.lang || undefined}>{item.text}</p>}
                    {answering.failed === item.id && <Message tone="warn">{t('inbox.notStored')}</Message>}
                    <DecisionButtons item={item} busy={answering.busy === item.id} onAnswer={answering.send} />
                  </div>
                ))}
              </section>

              <Card title={t('brief.crew')}>
                {found.crew.length === 0 && <p>{t('brief.crewEmpty')}</p>}
                <ul className="rows">
                  {found.crew.map((person) => (
                    <li key={person.name}>
                      <div className="row-top">
                        <strong>{person.name}</strong>
                        <span className={`badge ${person.logIn ? 'badge-stored' : ''}`}>{t(person.logIn ? 'brief.logIn' : 'brief.logNot')}</span>
                      </div>
                      <span className="help">
                        {person.status === 'in' && [t('clock.in'), person.since ? t('clock.since', { time: format.time(person.since) }) : '', person.job].filter(Boolean).join(' · ')}
                        {person.status === 'out' && `${t('clock.out')} · ${format.hours(person.minutesToday / 60)}`}
                        {person.status === 'none' && t('brief.notIn')}
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            </>
          );
        }}
      </Reads>
    </div>
  );
};

export default BriefScreen;
