/** What a lesson teaches. The lesson service decides the mix. */
export type LessonKind = 'code' | 'safety' | 'construction';

/** One daily lesson, as the office's lesson service sends it. The app writes none of its own. */
export interface Lesson {
  id: string;
  /** The working day it is for, as YYYY-MM-DD. */
  day: string;
  kind: LessonKind;
  title: string;
  body: string;
  /** Where it comes from, in words: a code section, a safety standard, a book. */
  source: string;
  /** A web address for the source. Null unless it is a plain https address. */
  link: string | null;
  question: string;
  choices: string[];
  /** Which of `choices` is right. Null when the lesson has no question. */
  answer: number | null;
  explanation: string;
  fieldNote: string;
}
