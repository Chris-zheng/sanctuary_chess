// Genuine offline test: serve the built app locally, let the service worker install,
// then shut the server down and reload. If the page still renders, the cache works —
// no CDP network emulation involved.
import fs from 'node:fs';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';

if (!fs.existsSync(path.resolve('dist/index.html'))) throw new Error('run npm run build first');

const dataDir = await mkdtemp(path.join(tmpdir(), 'pwa-'));
process.env.WIZARD_CHESS_DATA_DIR = dataDir;
process.env.NODE_ENV = 'production';
delete process.env.CLOUDFLARE_ACCOUNT_ID;

const { createServerApp } = await import('../server.ts');
const { listenOnSafePort } = await import('../test/listen.mjs');
const { app, d1 } = await createServerApp({ rateLimit: { disabled: true } });
const { server } = await listenOnSafePort(app);
const baseUrl = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_PATH || undefined,
});
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });

await page.goto(baseUrl, { waitUntil: 'load' });
await page.waitForSelector('canvas', { timeout: 20000 });

const registered = await page.evaluate(async () => {
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return null;
  if (!reg.active) {
    await new Promise((resolve) => {
      const worker = reg.installing ?? reg.waiting;
      worker?.addEventListener('statechange', () => worker.state === 'activated' && resolve());
      setTimeout(resolve, 8000);
    });
  }
  await navigator.serviceWorker.ready;
  return { scope: reg.scope, active: reg.active?.state ?? 'none', controlled: Boolean(navigator.serviceWorker.controller) };
});
console.log('sw:', JSON.stringify(registered));

// Give the install handler time to finish filling the shell cache.
await page.waitForTimeout(2000);
const cached = await page.evaluate(async () => {
  const names = await caches.keys();
  const shell = names.find((n) => n.startsWith('wizard-shell'));
  if (!shell) return null;
  const cache = await caches.open(shell);
  const assetCache = await caches.open(names.find((n) => n.startsWith('wizard-assets')) ?? shell);
  return {
    shell,
    shellEntries: (await cache.keys()).map((r) => new URL(r.url).pathname),
    assetEntries: (await assetCache.keys()).map((r) => new URL(r.url).pathname).slice(0, 8),
  };
});
console.log('cache:', JSON.stringify(cached));

// Now the network really disappears.
await new Promise((resolve) => server.close(resolve));
console.log('server closed');

let result;
try {
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
  await page.waitForTimeout(4000);
  result = await page.evaluate(() => ({
    title: document.title,
    hasCanvas: Boolean(document.querySelector('canvas')),
    hasRoot: Boolean(document.querySelector('#root')?.children.length),
  }));
} catch (err) {
  result = { error: err.message.split('\n')[0] };
}
console.log('offline reload:', JSON.stringify(result));

await browser.close();
d1?.close();
await rm(dataDir, { recursive: true, force: true });
