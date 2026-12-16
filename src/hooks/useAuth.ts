import { useMsal, useIsAuthenticated } from '@azure/msal-react';
import { InteractionRequiredAuthError, InteractionStatus } from '@azure/msal-browser';
import { GatewayProblem } from '../api/errors.ts';
import { apiRequest, loginRequest } from '../auth/msalConfig';

export interface Person {
  /** Separates one worker's records from another's on a shared device. */
  id: string;
  name: string;
}

export interface Auth {
  ready: boolean;
  person: Person | null;
  /** True when the sign-in window finished. */
  signIn: () => Promise<boolean>;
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
    person: isAuthenticated && account
      ? { id: account.username.toLowerCase(), name: account.name || account.username }
      : null,
    signIn: async () => {
      try {
        await instance.loginPopup(loginRequest);
        return true;
      } catch (error: any) {
        console.error('Sign-in failed:', error);
        if (error?.errorCode === 'popup_window_error') {
          await instance.loginRedirect(loginRequest);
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
