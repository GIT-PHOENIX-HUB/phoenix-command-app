// Serves a build the way the host does, with the same security headers.
// node tests/browser/serve.js <build directory> <port> [gateway origin]
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';

import { injectConnectSource } from '../../build/runtime-origin.js';

const [directory, port, gatewayOrigin] = process.argv.slice(2);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png',
};
let config = JSON.parse(await readFile(join(directory, 'staticwebapp.config.json'), 'utf8'));
if (gatewayOrigin) config = injectConnectSource(config, gatewayOrigin);
const { 'Strict-Transport-Security': _, ...headers } = config.globalHeaders;

createServer(async (request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
  const name = path === '/' ? '/index.html' : path;
  try {
    const body = await readFile(join(directory, name));
    response.writeHead(200, { ...headers, 'Content-Type': TYPES[extname(name)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
    response.end(body);
  } catch {
    response.writeHead(404, headers);
    response.end();
  }
}).listen(Number(port), '127.0.0.1', () => console.log(`serving ${directory} on ${port}`));
