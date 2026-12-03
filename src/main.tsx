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
async function bootstrap(): Promise<void> {
  if (!rootEl) return;

  const path = window.location.pathname.replace(/\/+$/, '');
  const isReport = path === '/report' || path.endsWith('/report');
  const isReset = path === '/reset' || path.endsWith('/reset');

  const { default: Page } = isReset
    ? await import('./reset/ResetPage')
    : isReport
      ? await import('./report/ReportPage')
      : await import('./App');

  createRoot(rootEl).render(
    <StrictMode>
      <Page />
    </StrictMode>
  );
}

registerServiceWorker();
void bootstrap();
