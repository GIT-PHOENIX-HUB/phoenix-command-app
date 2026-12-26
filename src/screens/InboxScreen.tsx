import React, { useState } from 'react';
import { Check, Hammer, Mic, Camera } from 'lucide-react';
import { gateway } from '../api/gateway.ts';
import type { InboxItem } from '../api/proposed-requests.ts';
import { Button, Card, Field, Message, Reads } from '../components/ui';
import type { Decision, Progress, Urgency } from '../field/requests.ts';
import type { Auth } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import { categoryKey } from '../i18n/record.ts';
import type { TextKey } from '../i18n/translations.ts';
import { ageText, inboxOrder } from '../office/brief.ts';
import { useNow, useReading } from '../state/browser.ts';

const URGENCY_TEXT: Record<Urgency, TextKey> = { now: 'urgency.now', today: 'urgency.today', tomorrow: 'urgency.tomorrow' };
const PROGRESS_TEXT: Record<Progress, TextKey> = { seen: 'track.seen', working: 'track.working', done: 'track.done' };
const DECISION_TEXT: Record<Decision, TextKey> = { yes: 'decision.yes', no: 'decision.no', call: 'decision.call' };

/** What one answer does: a step, words, a decision. True when the office stored it. */
export type SendAnswer = (item: InboxItem, said: { progress?: Progress; reply?: string; decision?: Decision }) => Promise<boolean>;

/** Sends answers and says, per request, whether the office stored the last one. */
export function useAnswering(getToken: Auth['getToken'], onStored: () => void) {
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const send: SendAnswer = async (item, said) => {
    setBusy(item.id);
    setFailed(null);
    try {
      const stored = await gateway.answer(item.id, { id: crypto.randomUUID(), ...said }, await getToken({ ask: true }));
      if (stored) onStored();
      else setFailed(item.id);
      return stored;
    } catch {
      setFailed(item.id);
      return false;
    } finally {
      setBusy(null);
    }
  };
  return { send, failed, busy };
}

export const DecisionButtons: React.FC<{ item: InboxItem; busy: boolean; onAnswer: SendAnswer }> = ({ item, busy, onAnswer }) => {
  const { t } = useLanguage();
  return (
    <div className="decide-buttons">
      <Button look="primary" big disabled={busy} onClick={() => void onAnswer(item, { decision: 'yes' })}>{t('decision.yes')}</Button>
      <Button big disabled={busy} onClick={() => void onAnswer(item, { decision: 'no' })}>{t('decision.no')}</Button>
      <Button big disabled={busy} onClick={() => void onAnswer(item, { decision: 'call' })}>{t('decision.call')}</Button>
    </div>
  );
};

const InboxCard: React.FC<{ item: InboxItem; now: Date; busy: boolean; failed: boolean; onAnswer: SendAnswer }> = ({ item, now, busy, failed, onAnswer }) => {
  const { t } = useLanguage();
  const [reply, setReply] = useState('');
  const waitsForDecision = item.needsDecision && !item.answer?.decision;
  const done = item.answer?.progress === 'done';
  const answer = async (progress: Progress) => { if (await onAnswer(item, { progress, reply })) setReply(''); };
  return (
    <article className={`ticket ticket-${item.urgency}${waitsForDecision ? ' ticket-decide' : ''}`}>
      <header>
        <span className={`badge badge-${item.urgency}`}>{t(URGENCY_TEXT[item.urgency])}</span>
        {waitsForDecision && <span className="badge badge-decide">{t('ask.needsDecision')}</span>}
        <span className="badge">{t(item.answer ? PROGRESS_TEXT[item.answer.progress] : 'track.sent')}</span>
      </header>
      <h2>{t(categoryKey(item))}{item.qty !== null && item.kind === 'material' && ` × ${item.qty}`}</h2>
      <p className="help">{[item.by, item.job, t('inbox.ago', { age: ageText((now.getTime() - Date.parse(item.at)) / 60_000, t) })].filter(Boolean).join(' · ')}</p>
      {item.text && <p className="quote" lang={item.lang || undefined}>{item.text}</p>}
      {item.voiceNotes + item.photos > 0 && (
        <p className="help files-line">
          {item.voiceNotes > 0 && <span><Mic size={16} aria-hidden="true" /> {t('inbox.voice', { count: item.voiceNotes })}</span>}
          {item.photos > 0 && <span><Camera size={16} aria-hidden="true" /> {t('inbox.photos', { count: item.photos })}</span>}
        </p>
      )}
      {item.answer && (item.answer.reply || item.answer.decision) && (
        <div className="answer">
          <p className="answer-by">{item.answer.by || t('ask.theOffice')}</p>
          {item.answer.decision && <p><strong>{t(DECISION_TEXT[item.answer.decision])}</strong></p>}
          {item.answer.reply && <p>{item.answer.reply}</p>}
        </div>
      )}
      {failed && <Message tone="warn">{t('inbox.notStored')}</Message>}
      {!done && (
        <>
          {waitsForDecision && <DecisionButtons item={item} busy={busy} onAnswer={onAnswer} />}
          <Field label={t('inbox.reply', { name: item.by })}>
            {(ids) => <textarea {...ids} rows={2} maxLength={2000} value={reply} onChange={(event) => setReply(event.target.value)} />}
          </Field>
          <div className="pair">
            <Button big disabled={busy} onClick={() => void answer('working')}><Hammer size={20} aria-hidden="true" /> {t('inbox.onIt')}</Button>
            <Button look="primary" big disabled={busy} onClick={() => void answer('done')}><Check size={20} aria-hidden="true" /> {t('inbox.done')}</Button>
          </div>
        </>
      )}
    </article>
  );
};

/** For the office: every open request, the ones that need a decision first. The office system decides who may read it. */
const InboxScreen: React.FC<{ getToken: Auth['getToken'] }> = ({ getToken }) => {
  const { t } = useLanguage();
  const now = useNow(60_000);
  const [showDone, setShowDone] = useState(false);
  const [inbox, reload] = useReading(async () => gateway.inbox(await getToken()), []);
  const answering = useAnswering(getToken, reload);
  return (
    <div className="screen">
      <h1>{t('inbox.title')}</h1>
      <p className="lead">{t('inbox.lead')}</p>
      <Reads reading={inbox} onRetry={reload} loading={t('inbox.loading')} notConnected={t('inbox.notConnected')}>
        {(result) => {
          const open = inboxOrder(result.items.filter((item) => item.answer?.progress !== 'done'));
          const done = result.items.filter((item) => item.answer?.progress === 'done');
          const shown = showDone ? done : open;
          return (
            <>
              <div className="seg" role="group" aria-label={t('inbox.title')}>
                <button type="button" aria-pressed={!showDone} onClick={() => setShowDone(false)}>{t('inbox.open')}<span className="seg-count">{open.length}</span></button>
                <button type="button" aria-pressed={showDone} onClick={() => setShowDone(true)}>{t('track.done')}<span className="seg-count">{done.length}</span></button>
              </div>
              {shown.length === 0 && <Card><p>{t(showDone ? 'inbox.doneNone' : 'inbox.openNone')}</p></Card>}
              {shown.map((item) => (
                <InboxCard key={item.id} item={item} now={now} busy={answering.busy === item.id} failed={answering.failed === item.id} onAnswer={answering.send} />
              ))}
            </>
          );
        }}
      </Reads>
    </div>
  );
};

export default InboxScreen;
