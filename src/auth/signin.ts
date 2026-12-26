/** How the app asks Microsoft who is here. No screen code, so the rules can be tested. */
import type { AccountInfo, AuthenticationResult } from '@azure/msal-browser';
import { GatewayProblem } from '../api/errors.ts';
import { tokenOf } from './person.ts';

interface Scopes {
  scopes: string[];
}

export interface Microsoft {
  loginPopup(request: Scopes & { prompt: string }): Promise<unknown>;
  loginRedirect(request: Scopes & { prompt: string }): Promise<unknown>;
  acquireTokenSilent(request: Scopes & { account: AccountInfo }): Promise<Pick<AuthenticationResult, 'account' | 'accessToken'>>;
  acquireTokenPopup(request: Scopes & { account: AccountInfo }): Promise<Pick<AuthenticationResult, 'account' | 'accessToken'>>;
}

/** Sign-in always asks for the password. True when the sign-in window finished. */
export async function signInWith(instance: Pick<Microsoft, 'loginPopup' | 'loginRedirect'>, request: Scopes): Promise<boolean> {
  const proven = { ...request, prompt: 'login' };
  try {
    await instance.loginPopup(proven);
    return true;
  } catch (error: any) {
    console.error('Sign-in failed:', error);
    if (error?.errorCode === 'popup_window_error') await instance.loginRedirect(proven);
    return false;
  }
}

const NEEDS_WINDOW = ['interaction_required', 'consent_required', 'login_required'];

/**
 * A token for the gateway, for a worker who has signed in here. It is renewed
 * without a window. A window opens only with `ask`, which the caller sets when
 * the worker has pressed something.
 */
export async function tokenWith(
  instance: Pick<Microsoft, 'acquireTokenSilent' | 'acquireTokenPopup'>,
  request: Scopes,
  account: AccountInfo,
  { owner, ask, online }: { owner: string; ask: boolean; online: boolean },
): Promise<string> {
  try {
    return tokenOf(await instance.acquireTokenSilent({ ...request, account }), owner);
  } catch (error: any) {
    if (error instanceof GatewayProblem) throw error;
    if (!online) throw new GatewayProblem({ kind: 'offline' });
    const needsWindow = error?.name === 'InteractionRequiredAuthError' || NEEDS_WINDOW.includes(error?.errorCode);
    if (!needsWindow || !ask) throw new GatewayProblem({ kind: 'signin', detail: String(error?.errorCode ?? '') });
    return tokenOf(await instance.acquireTokenPopup({ ...request, account }), owner);
  }
}
