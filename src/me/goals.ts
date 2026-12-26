/**
 * Goals a worker sets for the day. They are the worker's own: kept on this
 * device, never sent, and counted only on the worker's own screen.
 */
import type { KeyValue } from '../field/store.ts';
import { readKept, writeKept } from './kept.ts';

export interface Goal {
  id: string;
  /** The working day it is for, as YYYY-MM-DD. */
  day: string;
  text: string;
  done: boolean;
  doneAt: string | null;
  madeAt: string;
}

export const GOALS_KEY = 'phoenix-goals:';
export const MAX_GOAL_LENGTH = 160;
export const MAX_GOALS_A_DAY = 8;
const KEEP = 600;

export const readGoals = (storage: KeyValue, person: string): Goal[] => (
  readKept<Goal>(storage, GOALS_KEY + person, (row) => typeof row.id === 'string' && typeof row.day === 'string' && typeof row.text === 'string')
);

export const saveGoals = (storage: KeyValue, person: string, goals: Goal[]): boolean => (
  writeKept(storage, GOALS_KEY + person, goals.slice(-KEEP))
);

export const goalsFor = (goals: Goal[], day: string): Goal[] => goals.filter((goal) => goal.day === day);

/** The same list when the goal is empty or the day is full. */
export function addGoal(goals: Goal[], { id, day, text, now }: { id: string; day: string; text: string; now: Date }): Goal[] {
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, MAX_GOAL_LENGTH);
  if (!clean || goalsFor(goals, day).length >= MAX_GOALS_A_DAY) return goals;
  return [...goals, { id, day, text: clean, done: false, doneAt: null, madeAt: now.toISOString() }];
}

export const setGoalDone = (goals: Goal[], id: string, done: boolean, now: Date): Goal[] => goals.map((goal) => (
  goal.id === id ? { ...goal, done, doneAt: done ? now.toISOString() : null } : goal
));

export const dropGoal = (goals: Goal[], id: string): Goal[] => goals.filter((goal) => goal.id !== id);

export interface GoalCount {
  set: number;
  met: number;
}

/** Goals for the days from `from` up to and including `to`, both as YYYY-MM-DD. */
export function goalCount(goals: Goal[], from: string, to: string): GoalCount {
  const counted = goals.filter((goal) => goal.day >= from && goal.day <= to);
  return { set: counted.length, met: counted.filter((goal) => goal.done).length };
}
