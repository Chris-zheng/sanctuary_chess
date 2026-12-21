import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerServiceWorker } from './pwa/register';

const rootEl = document.getElementById('root');

/**
 * Two entries share this shell:
 *
 * - `/report` loads the weekly report page lazily, so reading a report never
 *   downloads the 3D engine (three.js + the engine module are ~1 MB of the bundle)
 *   or the 17 MB of chess assets.
 * - everything else loads the game.
 *
 * Dynamic imports keep the split honest: a static `import App` would pull the engine
 * into the initial chunk and defeat the whole point.
 */
async function importPageWithRetry<T>(loader: () => Promise<T>, attempts = 4): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await loader();
    } catch (err) {
      lastError = err;
      if (i < attempts - 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 350 * (i + 1)));
      }
    }
  }
  throw lastError;
}

async function bootstrap(): Promise<void> {
  if (!rootEl) return;

  const path = window.location.pathname.replace(/\/+$/, '');
  const isReport = path === '/report' || path.endsWith('/report');
  const isReset = path === '/reset' || path.endsWith('/reset');

  const { default: Page } = await importPageWithRetry(() =>
    isReset
      ? import('./reset/ResetPage')
      : isReport
        ? import('./report/ReportPage')
        : import('./App'),
  );

  createRoot(rootEl).render(
    <StrictMode>
      <Page />
    </StrictMode>
  );
}

registerServiceWorker();
void bootstrap();
