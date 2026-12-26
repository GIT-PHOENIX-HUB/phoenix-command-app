import React from 'react';
import { EventType, InteractionType, PublicClientApplication } from '@azure/msal-browser';
import type { AuthenticationResult } from '@azure/msal-browser';
import { MsalProvider } from '@azure/msal-react';
import { openFor } from '../field/owner.ts';
import { msalConfig } from './msalConfig';
import { personOf } from './person.ts';

/** Prepares Microsoft sign-in and wraps the app in it. */
export async function startAuth(app: React.ReactNode): Promise<React.ReactNode> {
  const instance = new PublicClientApplication(msalConfig);
  try {
    await instance.initialize();
    const [first] = instance.getAllAccounts();
    if (first && !instance.getActiveAccount()) instance.setActiveAccount(first);
    instance.addEventCallback((event) => {
      const account = (event.payload as AuthenticationResult | null)?.account;
      if (!account) return;
      // An account this window already knew comes back as ACQUIRE_TOKEN_SUCCESS. A silent one proves nothing.
      const signedIn = event.eventType === EventType.LOGIN_SUCCESS || event.eventType === EventType.ACQUIRE_TOKEN_SUCCESS;
      if (signedIn && event.interactionType && event.interactionType !== InteractionType.Silent) {
        instance.setActiveAccount(account);
        const person = personOf(account);
        if (person) openFor(localStorage, person);
      }
    });
  } catch (error) {
    console.error('[MSAL] Initialization failed:', error);
  }
  return <MsalProvider instance={instance}>{app}</MsalProvider>;
}
