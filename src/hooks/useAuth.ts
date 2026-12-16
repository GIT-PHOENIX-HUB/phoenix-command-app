import { useMsal, useIsAuthenticated } from '@azure/msal-react';
import { InteractionRequiredAuthError, InteractionStatus, PromptValue } from '@azure/msal-browser';
import { GatewayProblem } from '../api/errors.ts';
import { apiRequest, loginRequest } from '../auth/msalConfig';
import { personOf } from '../auth/person.ts';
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
   * sign-in window may open only when the worker has pressed something.
   */
  getToken: (options?: { ask?: boolean }) => Promise<string>;
}

export function useAuth(): Auth {
  const { instance, accounts, inProgress } = useMsal();
  const isAuthenticated = useIsAuthenticated();
  const account = accounts[0] ?? null;

  return {
    ready: inProgress !== InteractionStatus.Startup && inProgress !== InteractionStatus.HandleRedirect,
    person: isAuthenticated && account ? personOf(account) : null,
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
    getToken: async ({ ask = false } = {}) => {
      if (!account) throw new GatewayProblem({ kind: 'signin' });
      try {
        return (await instance.acquireTokenSilent({ ...apiRequest, account })).accessToken;
      } catch (error: any) {
        if (navigator.onLine === false) throw new GatewayProblem({ kind: 'offline' });
        const needsWindow = error instanceof InteractionRequiredAuthError
          || error?.errorCode === 'interaction_required'
          || error?.errorCode === 'consent_required';
        if (!needsWindow || !ask) throw new GatewayProblem({ kind: 'signin', detail: String(error?.errorCode ?? '') });
        return (await instance.acquireTokenPopup({ ...apiRequest, account })).accessToken;
      }
    },
  };
}
