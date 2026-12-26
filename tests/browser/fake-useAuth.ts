import { useSyncExternalStore } from 'react';
import { GatewayProblem } from '../../src/api/errors.ts';
import { openFor } from '../../src/field/owner.ts';
import type { Auth } from '../../src/hooks/useAuth';
import { TEST_IDENTITY_MARK, testPerson } from './identity.js';

// The browser test puts this in the page before the app starts.
const worker = (globalThis as unknown as { phoenixTestWorker: { id: string; token: string } }).phoenixTestWorker;
const PERSON = testPerson(worker);

// Session storage, like the real sign-in: closing the app signs the worker out.
const listeners = new Set<() => void>();
const change = (value: string) => {
  sessionStorage.setItem(TEST_IDENTITY_MARK, value);
  listeners.forEach((listener) => listener());
};

export function useAuth(): Auth {
  const signedIn = useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    () => sessionStorage.getItem(TEST_IDENTITY_MARK) === 'yes',
  );
  return {
    ready: true,
    person: signedIn ? PERSON : null,
    signIn: async () => { openFor(localStorage, PERSON); change('yes'); return true; },
    signOut: async () => { change('no'); },
    getToken: async ({ owner = PERSON.id } = {}) => {
      if (!signedIn || owner !== PERSON.id) throw new GatewayProblem({ kind: 'signin' });
      return worker.token;
    },
  };
}
