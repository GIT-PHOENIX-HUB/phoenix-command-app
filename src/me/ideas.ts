/**
 * The idea box: something that is not working, and a way to fix it. An idea
 * goes to the office without a name. Nothing is kept or sent until the worker
 * presses the button, so what is only typed, and then cleared, never existed.
 */
import type { KeyValue } from '../field/store.ts';
import { readKept, writeKept } from './kept.ts';

export interface Idea {
  id: string;
  issue: string;
  solution: string;
  /** `waiting` until the office says it stored it. */
  state: 'waiting' | 'sent';
}

export const IDEAS_KEY = 'phoenix-ideas:';
export const MAX_IDEA_LENGTH = 1500;

export const readIdeas = (storage: KeyValue, person: string): Idea[] => (
  readKept<Idea>(storage, IDEAS_KEY + person, (row) => typeof row.id === 'string' && typeof row.issue === 'string' && typeof row.solution === 'string')
);

export const saveIdeas = (storage: KeyValue, person: string, ideas: Idea[]): boolean => (
  writeKept(storage, IDEAS_KEY + person, ideas.slice(-100))
);

/** Every complaint needs a solution: an idea with only one half is not one yet. */
export const ideaReady = (issue: string, solution: string): boolean => (
  issue.trim().length > 0 && solution.trim().length > 0
  && issue.length <= MAX_IDEA_LENGTH && solution.length <= MAX_IDEA_LENGTH
);

export function addIdea(ideas: Idea[], { id, issue, solution }: { id: string; issue: string; solution: string }): Idea[] {
  if (!ideaReady(issue, solution)) return ideas;
  return [...ideas, { id, issue: issue.trim(), solution: solution.trim(), state: 'waiting' }];
}

export const markSent = (ideas: Idea[], id: string): Idea[] => ideas.map((idea) => (idea.id === id ? { ...idea, state: 'sent' } : idea));

export const dropIdea = (ideas: Idea[], id: string): Idea[] => ideas.filter((idea) => idea.id !== id);

/** For handing in by another way. It names nobody. */
export const ideaText = (idea: Idea, labels: { issue: string; solution: string }): string => (
  `${labels.issue}: ${idea.issue}\n${labels.solution}: ${idea.solution}`
);
