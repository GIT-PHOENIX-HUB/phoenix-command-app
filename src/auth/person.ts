import type { AccountInfo } from '@azure/msal-browser';
import type { Owner } from '../field/owner.ts';

export const personOf = (account: AccountInfo): Owner => ({
  id: account.username.toLowerCase(),
  name: account.name || account.username,
});
