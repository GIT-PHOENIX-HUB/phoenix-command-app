import type { AccountInfo, AuthenticationResult } from '@azure/msal-browser';
import { GatewayProblem } from '../api/errors.ts';
import type { Owner } from '../field/owner.ts';

/** Null when the account does not say which tenant and which person it is. A username alone can be given to somebody else. */
export function personOf(account: AccountInfo): Owner | null {
  const tenant = account.idTokenClaims?.tid || account.tenantId;
  const object = account.idTokenClaims?.oid || account.localAccountId;
  if (!tenant || !object) return null;
  return {
    id: `${tenant}/${object}`.toLowerCase(),
    name: account.name || account.username,
    username: account.username.toLowerCase(),
  };
}

/** The token, once Microsoft's answer is for the worker whose records it is going to carry. */
export function tokenOf(result: Pick<AuthenticationResult, 'account' | 'accessToken'>, owner: string): string {
  if (!result.account || personOf(result.account)?.id !== owner) {
    throw new GatewayProblem({ kind: 'signin', detail: 'Signed in as somebody else' });
  }
  return result.accessToken;
}
