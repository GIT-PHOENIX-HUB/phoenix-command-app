import type { KeyValue } from '../field/store.ts';
import type { Lesson } from './types.ts';

/** One answer a worker gave. Kept on this device, under that worker. */
export interface QuizAnswer {
  /** The lesson's id. */
  id: string;
  day: string;
  picked: number;
  right: boolean;
  at: string;
}

export const QUIZ_KEY = 'phoenix-quiz:';
const KEEP = 400;

export function readAnswers(storage: KeyValue, person: string): QuizAnswer[] {
  try {
    const kept = JSON.parse(storage.getItem(QUIZ_KEY + person) ?? '[]');
    return Array.isArray(kept) ? kept.filter((row) => row && typeof row.id === 'string' && typeof row.right === 'boolean') : [];
  } catch {
    return [];
  }
}

export const answerFor = (answers: QuizAnswer[], lesson: Pick<Lesson, 'id'>): QuizAnswer | null => (
  answers.find((answer) => answer.id === lesson.id) ?? null
);

/**
 * Keeps the first answer to a lesson. A second try changes nothing, so the
 * count says what the worker knew, not what the screen had just shown.
 * `kept` is false when this device had no room.
 */
export function keepAnswer(
  storage: KeyValue, person: string, lesson: Pick<Lesson, 'id' | 'day' | 'answer' | 'choices'>, picked: number, now: Date,
): { answers: QuizAnswer[]; kept: boolean } {
  const before = readAnswers(storage, person);
  if (lesson.answer === null || picked < 0 || picked >= lesson.choices.length || answerFor(before, lesson)) {
    return { answers: before, kept: true };
  }
  const answers = [...before, { id: lesson.id, day: lesson.day, picked, right: picked === lesson.answer, at: now.toISOString() }].slice(-KEEP);
  try {
    storage.setItem(QUIZ_KEY + person, JSON.stringify(answers));
    return { answers, kept: true };
  } catch {
    return { answers, kept: false };
  }
}

export interface QuizScore {
  answered: number;
  right: number;
}

/** Answers given from `since` on. */
export function quizScore(answers: QuizAnswer[], since: Date): QuizScore {
  const counted = answers.filter((answer) => Date.parse(answer.at) >= since.getTime());
  return { answered: counted.length, right: counted.filter((answer) => answer.right).length };
}
