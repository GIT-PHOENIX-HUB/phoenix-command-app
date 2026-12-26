import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { offlineShellPlugin } from '../../build/offline-shell.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const api = process.env.TEST_API_BASE;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(api ?? '')) {
  throw new Error('TEST_API_BASE must be a gateway on this machine, such as http://127.0.0.1:9351');
}

const STAND_INS = {
  [resolve(root, 'src/auth/start')]: resolve(here, 'fake-start.tsx'),
  [resolve(root, 'src/hooks/useAuth')]: resolve(here, 'fake-useAuth.ts'),
};

/** The real app, with the Microsoft sign-in replaced by a made-up worker. */
export default defineConfig({
  root,
  plugins: [
    {
      name: 'test-identity',
      enforce: 'pre',
      resolveId: (source, importer) => (
        importer && source.startsWith('.') ? STAND_INS[resolve(dirname(importer), source)] ?? null : null
      ),
    },
    react(),
    offlineShellPlugin(),
  ],
  define: { 'import.meta.env.VITE_API_BASE': JSON.stringify(api) },
  build: {
    outDir: process.env.TEST_APP_DIR || resolve(root, '.run/test-app'),
    emptyOutDir: false,
    modulePreload: { polyfill: false },
  },
});
