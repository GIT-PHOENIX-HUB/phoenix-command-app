import { useSyncExternalStore } from 'react';
import { GatewayProblem } from '../../src/api/errors.ts';
import type { Auth } from '../../src/hooks/useAuth';
import { TEST_PERSON, testToken } from './identity.js';

// Session storage, like the real sign-in: closing the app signs the worker out.
const KEY = 'test-signed-in';
const listeners = new Set<() => void>();
const change = (value: string) => {
  sessionStorage.setItem(KEY, value);
  listeners.forEach((listener) => listener());
};

export function useAuth(): Auth {
  const signedIn = useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    () => sessionStorage.getItem(KEY) === 'yes',
  );
  return {
    ready: true,
    person: signedIn ? TEST_PERSON : null,
    signIn: async () => { change('yes'); return true; },
    signOut: async () => { change('no'); },
    getToken: async () => {
      if (!signedIn) throw new GatewayProblem({ kind: 'signin' });
      return testToken();
    },
  };
}
