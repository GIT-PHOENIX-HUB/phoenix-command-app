import React from 'react';
import { EventType, PublicClientApplication } from '@azure/msal-browser';
import type { AuthenticationResult } from '@azure/msal-browser';
import { MsalProvider } from '@azure/msal-react';
import { msalConfig } from './msalConfig';

/** Prepares Microsoft sign-in and wraps the app in it. */
export async function startAuth(app: React.ReactNode): Promise<React.ReactNode> {
  const instance = new PublicClientApplication(msalConfig);
  try {
    await instance.initialize();
    const [first] = instance.getAllAccounts();
    if (first) instance.setActiveAccount(first);
    instance.addEventCallback((event) => {
      const account = (event.payload as AuthenticationResult | null)?.account;
      if (event.eventType === EventType.LOGIN_SUCCESS && account) instance.setActiveAccount(account);
    });
  } catch (error) {
    console.error('[MSAL] Initialization failed:', error);
  }
  return <MsalProvider instance={instance}>{app}</MsalProvider>;
}
