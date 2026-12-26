// Draws the app icons (public/icons/*.png). Run: node scripts/make-icons.mjs
// Placeholder artwork made for this proposal; swap in the real Phoenix logo when there is one.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/icons');
const svg = (pad) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="#0b0b0c"/>
  <g transform="translate(256 256) scale(${pad}) translate(-256 -256)">
    <path d="M150 400V112h128c62 0 104 38 104 96s-42 96-104 96h-64v96z M214 168v80h58c28 0 46-16 46-40s-18-40-46-40z" fill="#f6f3ec" fill-rule="evenodd"/>
    <rect x="150" y="424" width="232" height="20" fill="#e5231a"/>
    <path d="M330 60l-50 84h34l-18 60 62-92h-36z" fill="#e7bd42"/>
  </g>
</svg>`;
const browser = await chromium.launch();
for (const [name, size, pad] of [['icon-192', 192, 1], ['icon-512', 512, 1], ['maskable-512', 512, 0.72]]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg(pad)}`);
  await page.screenshot({ path: path.join(out, `${name}.png`) });
  await page.close();
}
await browser.close();
console.log('icons written to', out);
