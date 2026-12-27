import { useSyncExternalStore } from 'react';
import { GatewayProblem } from '../../src/api/errors.ts';
import { signInWith } from '../../src/auth/signin.ts';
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

/** Stands in for Microsoft: it lets the worker in, and writes down whether the app asked for the password. */
const microsoft = {
  loginPopup: async ({ prompt }: { prompt: string }) => {
    const asked = JSON.parse(sessionStorage.getItem('phoenix-test-sign-ins') ?? '[]');
    sessionStorage.setItem('phoenix-test-sign-ins', JSON.stringify([...asked, prompt]));
    openFor(localStorage, PERSON);
    change('yes');
  },
  loginRedirect: async () => undefined,
};

export function useAuth(): Auth {
  const signedIn = useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    () => sessionStorage.getItem(TEST_IDENTITY_MARK) === 'yes',
  );
  return {
    ready: true,
    person: signedIn ? PERSON : null,
    signIn: () => signInWith(microsoft, { scopes: [] }),
    signOut: async () => { change('no'); },
    getToken: async ({ owner = PERSON.id } = {}) => {
      if (!signedIn || owner !== PERSON.id) throw new GatewayProblem({ kind: 'signin' });
      return worker.token;
    },
  };
}
