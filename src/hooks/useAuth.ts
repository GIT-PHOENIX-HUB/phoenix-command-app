import { useMsal, useIsAuthenticated } from '@azure/msal-react';
import { InteractionRequiredAuthError, InteractionStatus, PromptValue } from '@azure/msal-browser';
import { GatewayProblem } from '../api/errors.ts';
import { apiRequest, loginRequest } from '../auth/msalConfig';
import { personOf, tokenOf } from '../auth/person.ts';
import type { Owner } from '../field/owner.ts';

export type Person = Owner;

export interface Auth {
  ready: boolean;
  person: Person | null;
  /**
   * True when the sign-in window finished. `prove` asks for the password even
   * when Microsoft still remembers the last person on this device.
   */
  signIn: (options?: { prove?: boolean }) => Promise<boolean>;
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
    signIn: async ({ prove = false } = {}) => {
      const request = prove ? { ...loginRequest, prompt: PromptValue.LOGIN } : loginRequest;
      try {
        await instance.loginPopup(request);
        return true;
      } catch (error: any) {
        console.error('Sign-in failed:', error);
        if (error?.errorCode === 'popup_window_error') {
          await instance.loginRedirect(request);
        }
        return false;
      }
    },
    signOut: async () => {
      await instance.logoutPopup();
    },
    getToken: async ({ ask = false, owner = person?.id } = {}) => {
      if (!account || !owner || owner !== person?.id) throw new GatewayProblem({ kind: 'signin' });
      try {
        return tokenOf(await instance.acquireTokenSilent({ ...apiRequest, account }), owner);
      } catch (error: any) {
        if (error instanceof GatewayProblem) throw error;
        if (navigator.onLine === false) throw new GatewayProblem({ kind: 'offline' });
        const needsWindow = error instanceof InteractionRequiredAuthError
          || error?.errorCode === 'interaction_required'
          || error?.errorCode === 'consent_required';
        if (!needsWindow || !ask) throw new GatewayProblem({ kind: 'signin', detail: String(error?.errorCode ?? '') });
        return tokenOf(await instance.acquireTokenPopup({ ...apiRequest, account }), owner);
      }
    },
  };
}
