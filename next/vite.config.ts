import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

/** Writes dist/sw.js with the exact list of built files, so the app works with no signal. */
function offlineWorker(): Plugin {
  let outDir = 'dist';
  return {
    name: 'phoenix-offline-worker',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      const skip = new Set(['sw.js', 'staticwebapp.config.json']);
      const files = listFiles(outDir)
        .map((f) => relative(outDir, f).split(sep).join('/'))
        .filter((f) => !skip.has(f) && !f.endsWith('.map') && !f.endsWith('.woff'))
        .sort();
      const hash = createHash('sha256');
      for (const f of files) hash.update(f).update(readFileSync(join(outDir, f)));
      const version = hash.digest('hex').slice(0, 12);
      const sw = readFileSync('src/sw.template.js', 'utf8')
        .replace('__VERSION__', version)
        .replace('__FILES__', JSON.stringify(files.map((f) => `/${f}`), null, 2));
      writeFileSync(join(outDir, 'sw.js'), sw);
    },
  };
}

/**
 * Refuses to build a real (Microsoft sign-in) version that could not work or that
 * points at a private address. Mirrors build/runtime-origin.js in the existing app.
 */
function checkSettings(mode: string): Plugin {
  return {
    name: 'phoenix-check-settings',
    apply: 'build',
    config() {
      const env = loadEnv(mode, process.cwd(), 'VITE_');
      if (env.VITE_AUTH_MODE === 'demo') return;
      const missing = ['VITE_AZURE_CLIENT_ID', 'VITE_AZURE_TENANT_ID', 'VITE_API_BASE'].filter((k) => !(env[k] ?? '').trim());
      if (missing.length) {
        throw new Error(`Cannot build: ${missing.join(', ')} not set. For a sample-data build use VITE_AUTH_MODE=demo (npm run demo).`);
      }
      const url = new URL(env.VITE_API_BASE);
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('VITE_API_BASE must be a plain https:// address');
      for (const key of Object.keys(env)) {
        if (/KEY|SECRET|PASSWORD|TOKEN/i.test(key)) throw new Error(`${key}: nothing secret may be given to the browser build`);
      }
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), checkSettings(mode), offlineWorker()],
  build: { target: 'es2022', sourcemap: false },
  server: {
    port: 5173,
    proxy: { '/v1': 'http://127.0.0.1:4173', '/demo': 'http://127.0.0.1:4173', '/__test': 'http://127.0.0.1:4173' },
  },
}));
