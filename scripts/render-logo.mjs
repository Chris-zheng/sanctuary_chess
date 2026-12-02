/**
 * Renders the SVG masters into the PNG sizes the app needs.
 *
 * Chromium does the rasterising (it is already available for the E2E suite), which keeps
 * the pipeline dependency-free: no sharp, no ImageMagick, no design tool in the loop.
 *
 *   node scripts/render-logo.mjs
 */
import { chromium } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, 'public', 'icons');

// Small sizes use the simplified mark: the arched-gate composition turns to mush below
// roughly 48px, while a bare crown still reads at 16.
const SIZES = [
  { name: 'favicon-16.png', size: 16, mark: true },
  { name: 'favicon-32.png', size: 32, mark: true },
  { name: 'apple-touch-icon.png', size: 180, mark: false },
  { name: 'icon-192.png', size: 192, mark: false },
  { name: 'icon-512.png', size: 512, mark: false },
];

const sources = {
  full: await readFile(path.join(ROOT, 'public', 'logo.svg'), 'utf8'),
  mark: await readFile(path.join(ROOT, 'public', 'logo-mark.svg'), 'utf8'),
};

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const page = await browser.newPage({ deviceScaleFactor: 1 });

for (const { name, size, mark } of SIZES) {
  const svg = sources[mark ? 'mark' : 'full'];
  const scaled = svg.replace('<svg ', `<svg width="${size}" height="${size}" `);
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<!doctype html><html><body style="margin:0;background:transparent">
       <div style="width:${size}px;height:${size}px">${scaled}</div>
     </body></html>`,
  );
  const bytes = await page.screenshot({ omitBackground: true });
  await writeFile(path.join(OUT_DIR, name), bytes);
  console.log(`${name.padEnd(22)} ${size}×${size}  ${(bytes.length / 1024).toFixed(1)} KB`);
}

await browser.close();
