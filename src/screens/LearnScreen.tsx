import React, { useState } from 'react';
import { Check, ExternalLink, MessageCircle, X } from 'lucide-react';
import type { ReadResult } from '../api/contracts.ts';
import { gateway } from '../api/gateway.ts';
import SpeakButton from '../components/SpeakButton';
import { Button, Card, Message, Reads } from '../components/ui';
import { dayFromKey } from '../field/worktime.ts';
import type { Auth, Person } from '../hooks/useAuth';
import { useSpeaker } from '../hooks/useSpeaker.ts';
import type { Speaker } from '../hooks/useSpeaker.ts';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';
import { answerFor, keepAnswer, readAnswers } from '../learn/quiz.ts';
import type { QuizAnswer } from '../learn/quiz.ts';
import type { Lesson, LessonKind } from '../learn/types.ts';
import { useReading } from '../state/browser.ts';
import type { Reading } from '../state/browser.ts';

const KIND_TEXT: Record<LessonKind, TextKey> = { code: 'learn.kindCode', safety: 'learn.kindSafety', construction: 'learn.kindConstruction' };

interface LessonViewProps {
  lesson: Lesson;
  given: QuizAnswer | null;
  speaker: Speaker;
  onAnswer: (lesson: Lesson, picked: number) => void;
  onAsk: (question: string) => void;
}

export const LessonView: React.FC<LessonViewProps> = ({ lesson, given, speaker, onAnswer, onAsk }) => {
  const { t, format } = useLanguage();
  const date = dayFromKey(lesson.day);
  const spoken = [lesson.title, lesson.body, lesson.fieldNote, lesson.question].filter(Boolean).join('. ');

  return (
    <div className="lesson">
      <p className="lesson-top">
        <span className="badge badge-kind">{t(KIND_TEXT[lesson.kind])}</span>
        {date && <span className="help">{format.day(date)}</span>}
      </p>
      <h3 className="lesson-title">{lesson.title}</h3>
      {lesson.source && <p className="help">{t('learn.source', { source: lesson.source })}</p>}
      <p className="lesson-body">{lesson.body}</p>
      {lesson.fieldNote && (
        <div className="lesson-note">
          <p className="group-label">{t('learn.fieldNote')}</p>
          <p>{lesson.fieldNote}</p>
        </div>
      )}
      <SpeakButton speaker={speaker} name={lesson.id} text={spoken} />
      {lesson.answer !== null && (
        <fieldset className="quiz">
          <legend>{lesson.question}</legend>
          <div className="quiz-choices">
            {lesson.choices.map((choice, index) => {
              const marked = given ? (index === lesson.answer ? ' right' : index === given.picked ? ' wrong' : '') : '';
              return (
                <button
                  key={index}
                  type="button"
                  className={`quiz-choice${marked}`}
                  disabled={given !== null}
                  aria-pressed={given?.picked === index}
                  onClick={() => onAnswer(lesson, index)}
                >
                  {marked === ' right' && <Check size={20} aria-hidden="true" />}
                  {marked === ' wrong' && <X size={20} aria-hidden="true" />}
                  <span>{choice}</span>
                </button>
              );
            })}
          </div>
          {given && (
            <Message tone={given.right ? 'good' : 'info'}>
              <p><strong>{t(given.right ? 'learn.right' : 'learn.notYet')}</strong></p>
              {lesson.explanation && <p>{lesson.explanation}</p>}
            </Message>
          )}
        </fieldset>
      )}
      <div className="lesson-tools">
        <Button onClick={() => onAsk(t('learn.askAbout', { title: lesson.title, source: lesson.source || t('learn.noSource') }))}>
          <MessageCircle size={20} aria-hidden="true" /> {t('learn.goDeeper')}
        </Button>
        {lesson.link && (
          <a className="btn btn-quiet" href={lesson.link} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={18} aria-hidden="true" /> {t('learn.openSource')}
          </a>
        )}
      </div>
    </div>
  );
};

interface LearnScreenProps {
  person: Person;
  getToken: Auth['getToken'];
  lesson: Reading<ReadResult<Lesson>>;
  onReload: () => void;
  onAsk: (question: string) => void;
}

const LearnScreen: React.FC<LearnScreenProps> = ({ person, getToken, lesson, onReload, onAsk }) => {
  const { t, lang } = useLanguage();
  const speaker = useSpeaker(lang);
  const [answers, setAnswers] = useState(() => readAnswers(localStorage, person.id));
  const [kept, setKept] = useState(true);
  const [earlier, reloadEarlier] = useReading(async () => gateway.lessons(await getToken()), [person.id]);

  const answer = (picked: Lesson, index: number) => {
    const result = keepAnswer(localStorage, person.id, picked, index, new Date());
    setAnswers(result.answers);
    setKept(result.kept);
  };
  const view = (one: Lesson) => (
    <LessonView lesson={one} given={answerFor(answers, one)} speaker={speaker} onAnswer={answer} onAsk={onAsk} />
  );
  const todayId = lesson.status === 'ready' ? lesson.data.items[0]?.id : undefined;

  return (
    <div className="screen">
      <h1>{t('learn.title')}</h1>
      <p className="lead">{t('learn.lead')}</p>
      {!kept && <Message tone="warn">{t('kept.full')}</Message>}
      <div className="columns">
        <Card title={t('learn.today')}>
          <Reads reading={lesson} onRetry={onReload} loading={t('learn.loading')} notConnected={t('learn.notConnected')}>
            {(result) => (result.items.length > 0 ? view(result.items[0]) : <p>{t('learn.noneToday')}</p>)}
          </Reads>
        </Card>
        <Card title={t('learn.earlier')}>
          <Reads reading={earlier} onRetry={reloadEarlier} loading={t('learn.loading')} notConnected={t('learn.notConnected')}>
            {(result) => {
              const past = result.items.filter((one) => one.id !== todayId);
              if (past.length === 0) return <p>{t('learn.noneEarlier')}</p>;
              return (
                <>
                  {past.map((one) => (
                    <details key={one.id} className="past">
                      <summary>
                        <span>{one.title}</span>
                        {answerFor(answers, one) && <span className="badge badge-stored">{t('learn.answered')}</span>}
                      </summary>
                      {view(one)}
                    </details>
                  ))}
                  {result.total > result.items.length && (
                    <p className="help">{t('learn.more', { shown: result.items.length, total: result.total })}</p>
                  )}
                </>
              );
            }}
          </Reads>
        </Card>
      </div>
      <p className="help">{t('learn.check')}</p>
    </div>
  );
};

export default LearnScreen;
