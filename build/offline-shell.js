import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';

const NOT_SERVED_OFFLINE = new Set(['/index.html', '/sw.js', '/staticwebapp.config.json']);
const PLACEHOLDER = "const SHELL = { version: 'development', files: ['/'] };";

export function writeShell(worker, files, fingerprint) {
  if (!worker.includes(PLACEHOLDER)) throw new Error('public/sw.js has lost the line the build fills in');
  return worker.replace(PLACEHOLDER, `const SHELL = ${JSON.stringify({ version: fingerprint, files })};`);
}

async function listFiles(directory, root = directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? listFiles(path, root) : [`/${relative(root, path).split(sep).join('/')}`];
  }));
  return nested.flat().sort();
}

/** Gives the offline worker the exact files of this build. */
export function offlineShellPlugin() {
  let output = '';
  return {
    name: 'phoenix-offline-shell',
    apply: 'build',
    configResolved(config) {
      output = resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      const all = await listFiles(output);
      const hash = createHash('sha256');
      for (const path of all.filter((name) => name !== '/sw.js')) hash.update(path).update(await readFile(join(output, path)));
      const files = ['/', ...all.filter((path) => !NOT_SERVED_OFFLINE.has(path))];
      const workerPath = join(output, 'sw.js');
      const worker = await readFile(workerPath, 'utf8');
      await writeFile(workerPath, writeShell(worker, files, hash.digest('hex').slice(0, 16)));
    },
  };
}
