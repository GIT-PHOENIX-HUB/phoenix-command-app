import { createGatewayClient } from './client.ts';

// From the build's settings only. No address is written here as a fallback.
const configured = import.meta.env.VITE_API_BASE;
if (!configured) {
  throw new Error('The gateway address is missing: set VITE_API_BASE (copy .env.example to .env)');
}

export const gateway = createGatewayClient({ base: configured });
