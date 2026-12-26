/**
 * What is connected, as the office's own answers to this phone say. Nothing
 * here is a promise or a setting: a line reads "stored" only because the last
 * answer about that kind of record said it was stored.
 */
import { problemFrom } from '../api/errors.ts';
import type { Problem } from '../api/errors.ts';

/**
 *  - `yes`: the last answer said stored (for a write) or was live (for a read).
 *  - `not_stored`: the office answered, and did not store it or had no live data behind it.
 *  - `no_route`: the office has no such route.
 *  - `shut`: the route is there and does not take this sign-in.
 *  - `unknown`: nothing has been tried from this phone, or no answer came.
 */
export type Link = 'yes' | 'not_stored' | 'no_route' | 'shut' | 'unknown';

export interface Evidence {
  state?: string;
  problem?: Problem | null;
}

const fromProblem = (problem: Problem | null | undefined): Link | null => {
  if (!problem) return null;
  if (problem.kind === 'missing') return 'no_route';
  if (problem.kind === 'refused' || (problem.kind === 'signin' && problem.status === 401)) return 'shut';
  return null;
};

/** The newest piece of evidence that says anything decides. `evidence` is oldest first. */
export function linkOf(evidence: Evidence[]): Link {
  for (let index = evidence.length - 1; index >= 0; index -= 1) {
    const { state, problem } = evidence[index];
    if (state === 'stored') return 'yes';
    if (state === 'received') return 'not_stored';
    const said = fromProblem(problem);
    if (said) return said;
  }
  return 'unknown';
}

/** Asks a read route now. `live` says whether the answer had live data behind it. */
export async function probe(ask: () => Promise<boolean>): Promise<Link> {
  try {
    return (await ask()) ? 'yes' : 'not_stored';
  } catch (error) {
    return fromProblem(problemFrom(error)) ?? 'unknown';
  }
}
