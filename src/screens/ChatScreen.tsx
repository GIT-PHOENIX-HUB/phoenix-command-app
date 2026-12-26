import React, { useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { MAX_CHAT_LENGTH } from '../api/contracts.ts';
import type { ChatTurn } from '../api/contracts.ts';
import { problemFrom } from '../api/errors.ts';
import type { Problem } from '../api/errors.ts';
import { gateway } from '../api/gateway.ts';
import SpeakButton from '../components/SpeakButton';
import VoiceDictationButton from '../components/VoiceDictationButton';
import { Button, Message, ProblemDetail, problemKey } from '../components/ui';
import { useSpeaker } from '../hooks/useSpeaker.ts';
import { useLanguage } from '../i18n/LanguageContext';

export interface Conversation {
  turns: ChatTurn[];
  asking: boolean;
  problem: Problem | null;
  ask: (question: string) => void;
  askAgain: () => void;
}

/** Lives above the screens, so an answer still arrives after the worker looks at something else. */
export function useConversation(): Conversation {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  const request = async (next: ChatTurn[]) => {
    setTurns(next);
    setAsking(true);
    setProblem(null);
    try {
      const answer = await gateway.chat(next);
      setTurns([...next, { role: 'assistant', content: answer }]);
    } catch (error) {
      setProblem(problemFrom(error));
    } finally {
      setAsking(false);
    }
  };

  return {
    turns,
    asking,
    problem,
    ask: (question) => {
      if (asking) return;
      // A question that got no answer is replaced, so one the model cannot take never blocks the chat.
      const answered = problem ? turns.slice(0, -1) : turns;
      void request([...answered, { role: 'user', content: question }]);
    },
    askAgain: () => { if (!asking) void request(turns); },
  };
}

const ChatScreen: React.FC<{ conversation: Conversation }> = ({ conversation }) => {
  const { t, lang } = useLanguage();
  const { turns, asking, problem } = conversation;
  const [question, setQuestion] = useState('');
  const [dictating, setDictating] = useState(false);
  const speaker = useSpeaker(lang);
  const lastAnswer = turns.at(-1)?.role === 'assistant' ? turns.length - 1 : -1;
  const end = useRef<HTMLDivElement>(null);
  const tooLong = question.trim().length > MAX_CHAT_LENGTH;

  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [turns, asking, problem]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const text = question.trim();
    if (!text || tooLong || asking || dictating) return;
    speaker.stop();
    conversation.ask(text);
    setQuestion('');
  };

  return (
    <div className="screen chat">
      <h1>{t('chat.title')}</h1>
      <div className="chat-log" role="log" aria-live="polite" aria-label={t('chat.title')} tabIndex={0}>
        <p className="turn turn-assistant"><strong>Phoenix</strong>{t('chat.greeting')}</p>
        {turns.map((turn, index) => (
          <React.Fragment key={index}>
            <p className={`turn turn-${turn.role}`}>
              <strong>{turn.role === 'user' ? t('chat.you') : 'Phoenix'}</strong>
              {turn.content}
            </p>
            {index === lastAnswer && <SpeakButton speaker={speaker} name={`answer-${index}`} text={turn.content} />}
          </React.Fragment>
        ))}
        {asking && <p className="turn turn-assistant help">{t('chat.thinking')}</p>}
        {problem && (
          <Message tone="warn">
            <p>{t(problemKey(problem))}</p>
            <ProblemDetail problem={problem} />
            <Button onClick={conversation.askAgain}>{t('chat.askAgain')}</Button>
          </Message>
        )}
        <div ref={end} className="chat-end" />
      </div>
      <form className="chat-form" onSubmit={submit}>
        <label className="sr-only" htmlFor="chat-question">{t('chat.input')}</label>
        <textarea
          id="chat-question"
          rows={2}
          placeholder={t('chat.input')}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
        />
        <Button type="submit" look="primary" aria-label={t('chat.send')} disabled={!question.trim() || tooLong || asking || dictating}>
          <Send size={22} aria-hidden="true" />
        </Button>
        <div className="chat-voice">
          <VoiceDictationButton
            field={t('chat.input')}
            onText={(heard) => setQuestion((written) => (written && !/\s$/.test(written) ? `${written} ${heard}` : written + heard))}
            disabled={asking}
            onActiveChange={setDictating}
          />
        </div>
        {tooLong && <p className="voice-failure" role="alert">{t('chat.tooLong', { max: MAX_CHAT_LENGTH })}</p>}
      </form>
    </div>
  );
};

export default ChatScreen;
