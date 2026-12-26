import { createGatewayClient } from './client.ts';

const configured = import.meta.env.VITE_API_BASE;
if (!configured && !import.meta.env.DEV) {
  throw new Error('Phoenix runtime is not configured for this build');
}

export const gateway = createGatewayClient({ base: configured || 'http://127.0.0.1:9120' });
