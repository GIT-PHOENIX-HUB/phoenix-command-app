import { useMsal, useIsAuthenticated } from '@azure/msal-react';
import { InteractionStatus } from '@azure/msal-browser';
import { GatewayProblem } from '../api/errors.ts';
import { apiRequest, loginRequest } from '../auth/msalConfig';
import { personOf } from '../auth/person.ts';
import { signInWith, tokenWith } from '../auth/signin.ts';
import type { Owner } from '../field/owner.ts';

export type Person = Owner;

export interface Auth {
  ready: boolean;
  person: Person | null;
  /** True when the sign-in window finished. It always asks for the password. */
  signIn: () => Promise<boolean>;
  signOut: () => Promise<void>;
  /**
   * A token for the gateway. Background sending passes `ask: false`, because a
   * sign-in window may open only when the worker has pressed something. With
   * `owner`, only a token of that worker, whoever is signed in by now.
   */
  getToken: (options?: { ask?: boolean; owner?: string }) => Promise<string>;
}

export function useAuth(): Auth {
  const { instance, accounts, inProgress } = useMsal();
  const isAuthenticated = useIsAuthenticated();
  // The last one to sign in, when this window has seen more than one worker.
  const account = instance.getActiveAccount() ?? accounts[0] ?? null;
  const person = isAuthenticated && account ? personOf(account) : null;

  return {
    ready: inProgress !== InteractionStatus.Startup && inProgress !== InteractionStatus.HandleRedirect,
    person,
    signIn: () => signInWith(instance, loginRequest),
    signOut: async () => {
      await instance.logoutPopup();
    },
    getToken: async ({ ask = false, owner = person?.id } = {}) => {
      if (!account || !owner || owner !== person?.id) throw new GatewayProblem({ kind: 'signin' });
      return tokenWith(instance, apiRequest, account, { owner, ask, online: navigator.onLine !== false });
    },
  };
}
