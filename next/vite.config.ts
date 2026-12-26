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

/** Local, private-network and reserved names. Same rule as build/runtime-origin.js in the existing app. */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || /\.(localhost|local|internal|invalid|test|example)$/.test(host) || (!host.includes('.') && !host.includes(':'))) return true;
  const o = host.split('.').map(Number);
  if (o.length === 4 && o.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const [a, b] = o;
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  return host.includes(':') && (host === '::' || host === '::1' || /^(fc|fd|fe[89ab])/.test(host) || host.startsWith('::ffff:') || host.startsWith('64:ff9b:'));
}

/**
 * The gateway's origin, or null when the gateway is served from the app's own address
 * (VITE_API_BASE left empty). Throws on anything that is not a plain https:// address.
 */
export function gatewayOrigin(raw: string | undefined): string | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('VITE_API_BASE must be a plain https:// address');
  }
  if (isPrivateHost(url.hostname)) throw new Error('VITE_API_BASE must be a public address, not a private or local one');
  return url.origin;
}

/** Adds the gateway to the hosting config's connect-src, so the browser is allowed to call it. */
export function allowGateway(config: { globalHeaders: Record<string, string> }, origin: string | null) {
  if (!origin) return config;
  const csp = config.globalHeaders['Content-Security-Policy'];
  if (!/connect-src [^;]*/.test(csp)) throw new Error('hosting config has no connect-src');
  const next = csp.replace(/connect-src ([^;]*)/, (all, sources: string) => (sources.split(/\s+/).includes(origin) ? all : `connect-src ${sources} ${origin}`));
  return { ...config, globalHeaders: { ...config.globalHeaders, 'Content-Security-Policy': next } };
}

/** Writes dist/sw.js with the exact list of built files, so the app works with no signal. */
function offlineWorker(mode: string): Plugin {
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
      // Let the browser reach the configured gateway (same idea as build/runtime-origin.js in the existing app).
      const env = loadEnv(mode, process.cwd(), 'VITE_');
      const hosting = join(outDir, 'staticwebapp.config.json');
      const patched = allowGateway(JSON.parse(readFileSync(hosting, 'utf8')), env.VITE_AUTH_MODE === 'demo' ? null : gatewayOrigin(env.VITE_API_BASE));
      writeFileSync(hosting, `${JSON.stringify(patched, null, 2)}\n`);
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
      // Every VITE_ value ends up in the browser, in sample builds too.
      for (const key of Object.keys(env)) {
        if (/KEY|SECRET|PASSWORD|TOKEN/i.test(key)) throw new Error(`${key}: nothing secret may be given to the browser build`);
      }
      if (env.VITE_AUTH_MODE === 'demo') return;
      const missing = ['VITE_AZURE_CLIENT_ID', 'VITE_AZURE_TENANT_ID'].filter((k) => !(env[k] ?? '').trim());
      if (missing.length) {
        throw new Error(`Cannot build: ${missing.join(', ')} not set. For a sample-data build use VITE_AUTH_MODE=demo (npm run demo).`);
      }
      gatewayOrigin(env.VITE_API_BASE);
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), checkSettings(mode), offlineWorker(mode)],
  build: { target: 'es2022', sourcemap: false },
  server: {
    port: 5173,
    proxy: { '/v1': 'http://127.0.0.1:4173', '/demo': 'http://127.0.0.1:4173', '/__test': 'http://127.0.0.1:4173' },
  },
}));
