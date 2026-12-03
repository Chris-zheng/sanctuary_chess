/**
 * Playwright End-to-End Regression Suite (Phase 2C / P2 Engineering)
 *
 * Covers:
 * 1. 3D Canvas mount & Camera preset switching (top / player / side / wide)
 * 2. Audio mute/unmute toggle inside Sanctum Drawer
 * 3. OTB 3D Deliberate Training Arena (Tournament Focus hides live eval bar,
 *    Deliberate Mode pre-move threat dock, 3D Blind-Spot Vision Drill interactive flow)
 * 4. 2D Arrow Review Board (GameReviewBoard) inside HistoryAnalysisModal with SVG arrows
 * 5. Mobile viewport (390x844) drawer open/close (#btn-mobile-controls & #btn-mobile-sheet-close)
 * 6. /report page longitudinal 5-axis radar & cross-week verification render
 *
 * Usage:
 *   npm run build && npm run test:e2e
 * Optional env:
 *   E2E_BASE_URL=http://127.0.0.1:3000
 *   CHROMIUM_PATH=/path/to/chromium
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildAnalyzedSeedMatch } from './fixtures.mjs';

async function loadPlaywright() {
  const candidates = [
    'playwright',
    'playwright-core',
    '/usr/local/share/bun-global/node_modules/playwright-core/index.mjs',
  ];
  for (const mod of candidates) {
    try {
      const pw = await import(mod);
      if (pw?.chromium) return pw;
    } catch {
      // try next candidate
    }
  }
  throw new Error(
    'Playwright not found. Install with `npm i -D playwright` and `npx playwright install chromium`.'
  );
}

function findExecutablePath() {
  if (process.env.CHROMIUM_PATH && fs.existsSync(process.env.CHROMIUM_PATH)) {
    return process.env.CHROMIUM_PATH;
  }
  const commonPaths = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
  ];
  for (const p of commonPaths) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

async function startLocalServerIfNeeded() {
  if (process.env.E2E_BASE_URL) {
    return { baseUrl: process.env.E2E_BASE_URL, cleanup: async () => {} };
  }

  const distDir = path.resolve(process.cwd(), 'dist');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error('dist/index.html not found. Run `npm run build` before `npm run test:e2e`.');
  }

  const dataDir = await mkdtemp(path.join(tmpdir(), 'wizard-chess-e2e-'));
  process.env.WIZARD_CHESS_DATA_DIR = dataDir;
  process.env.NODE_ENV = 'production';
  delete process.env.CLOUDFLARE_ACCOUNT_ID;
  delete process.env.CLOUDFLARE_API_TOKEN;
  delete process.env.CLOUDFLARE_D1_DATABASE_ID;

  const { createServerApp } = await import('../server.ts');
  const { listenOnSafePort } = await import('../test/listen.mjs');
  const { app, d1 } = await createServerApp({ rateLimit: { disabled: true } });
  const { server } = await listenOnSafePort(app);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  return {
    baseUrl,
    cleanup: async () => {
      await new Promise((resolve) => server.close(resolve));
      d1?.close();
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}

async function run() {
  const pw = await loadPlaywright();
  const executablePath = findExecutablePath();
  const { baseUrl, cleanup } = await startLocalServerIfNeeded();

  let browser;
  try {
    browser = await pw.chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
      ],
    });

    // =========================================================================
    // 1. Desktop 3D Board, Camera Presets, Audio Mute, OTB 3D Modes & 2D Review
    // =========================================================================
    const context = await browser.newContext({ viewport: { width: 1366, height: 840 } });
    const page = await context.newPage();

    // Seed an analyzed match before page load so 2D arrow review board is immediately testable
    const seedMatch = buildAnalyzedSeedMatch();
    await page.addInitScript((match) => {
      localStorage.setItem('wizard_chess_match_history_v1', JSON.stringify([match]));
    }, seedMatch);

    await page.goto(`${baseUrl}/?autotest=1`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('canvas', { timeout: 15_000 });
    await page.waitForFunction(() => Boolean(window.wizardChess?.getConfig), { timeout: 15_000 });

    // Verify 3D canvas has non-zero bounding box
    const canvasBox = await page.locator('canvas').first().boundingBox();
    assert.ok(canvasBox && canvasBox.width >= 600 && canvasBox.height >= 400, '3D canvas rendered');

    // Camera preset switching: player -> top -> side -> wide
    for (const preset of ['player', 'top', 'side', 'wide']) {
      await page.evaluate((p) => window.wizardChess.setCameraPreset(p), preset);
      const active = await page.evaluate(() => window.wizardChess.getConfig().activeCameraPreset);
      assert.equal(active, preset, `camera preset should switch to ${preset}`);
    }
    console.log('✓ [E2E] 3D canvas mount & camera preset switching (player/top/side/wide)');

    // Open Sanctum Drawer & toggle Audio Mute / Unmute
    await page.click('#btn-open-sanctum');
    await page.waitForSelector('.sanctum-drawer.open', { timeout: 5_000 });

    const beforeAudio = await page.evaluate(() => window.wizardChess.getConfig().audioEnabled);
    await page.evaluate((next) => window.wizardChess.setAudioEnabled(next), !beforeAudio);
    const afterAudio = await page.evaluate(() => window.wizardChess.getConfig().audioEnabled);
    assert.equal(afterAudio, !beforeAudio, 'audio mute toggle must flip audioEnabled');
    await page.evaluate((orig) => window.wizardChess.setAudioEnabled(orig), beforeAudio);
    console.log('✓ [E2E] Audio mute/unmute toggle');

    // OTB Tournament Focus Mode hides .live-eval-wrap
    assert.equal(await page.locator('.live-eval-wrap').count(), 1, 'live eval visible initially');
    await page.click('#btn-otb-focus-toggle');
    await page.waitForFunction(() => window.wizardChess.getConfig().tournamentFocusMode === true);
    assert.equal(
      await page.locator('.live-eval-wrap').count(),
      0,
      'Tournament Focus Mode must hide live eval bar'
    );
    await page.click('#btn-otb-focus-toggle');
    await page.waitForFunction(() => window.wizardChess.getConfig().tournamentFocusMode === false);

    // OTB Deliberate Pre-Move Threat Check flow
    await page.click('#btn-otb-deliberate-toggle');
    await page.waitForFunction(() => window.wizardChess.getConfig().deliberateMode === true);
    await page.click('.sanctum-close-btn');

    // Click e2 (row 6, col 4) then e4 (row 4, col 4) -> enters candidate bar
    await page.evaluate(() => {
      window.wizardChess.handleBoardSquareClick(6, 4);
      window.wizardChess.handleBoardSquareClick(4, 4);
    });
    await page.waitForSelector('#otb-deliberate-dock', { timeout: 5_000 });
    await page.click('#btn-deliberate-cancel');
    await page.waitForSelector('#otb-deliberate-dock', { state: 'detached', timeout: 5_000 });
    await page.evaluate(() => window.wizardChess.setDeliberateMode(false));

    // OTB 3D Blind-Spot Vision Drill flow
    await page.click('#btn-open-sanctum');
    await page.waitForSelector('.sanctum-drawer.open', { timeout: 5_000 });
    await page.click('#btn-otb-vision-start');
    await page.waitForSelector('#otb-vision-dock', { timeout: 5_000 });
    await page.click('#btn-otb-vision-next');
    await page.click('#btn-otb-vision-exit');
    await page.waitForSelector('#otb-vision-dock', { state: 'detached', timeout: 5_000 });
    console.log('✓ [E2E] OTB 3D Focus Mode, Deliberate Threat Check & Vision Drill');

    // Account modal: the entry point the push toggle lives behind. It once crashed with
    // React #310 (a hook added after an early `if (!open) return null`), which rendered a
    // black overlay and logged nothing the user could see.
    await page.getByRole('button', { name: /更多|More/i }).first().click();
    await page.locator('.hud-dropdown-item').filter({ has: page.locator('.hud-item-meta') }).first().click();
    await page.waitForSelector('.auth-modal', { timeout: 5000 });
    const accountModal = await page.evaluate(() => {
      const modal = document.querySelector('.auth-modal');
      return { height: modal?.getBoundingClientRect().height ?? 0, text: modal?.innerText ?? '' };
    });
    assert.ok(accountModal.height > 200, 'account modal has real height, not a blank overlay');
    assert.ok(accountModal.text.length > 20, 'account modal rendered its content');
    await page.locator('.auth-modal .sanctum-close-btn').click();
    await page.waitForSelector('.auth-modal', { state: 'detached', timeout: 5000 });
    console.log('✓ [E2E] Account modal opens and closes');
    // 2D Arrow Review Board inside HistoryAnalysisModal
    // The old #btn-open-history button is gone; the app exposes a test hook instead.
    await page.evaluate(() => window.__wizardTest.openHistory());
    await page.waitForSelector('.history-modal', { timeout: 5_000 });
    // Open analysis for seeded match
    await page.locator('.history-row').first().click();
    // Selecting a row only marks it; the 分析 button switches to the analysis tab.
    await page.locator('.history-row .history-analyze-btn').first().click();
    await page.waitForSelector('.rb-board-stage', { timeout: 5_000 });
    // The panel opens on the final ply and the keyboard handler needs the board focused.
    // Step back to ply 3, where the played move (g1f3) differs from the best (f1c4).
    await page.locator('.rb-board-stage').click();
    await page.keyboard.press('ArrowLeft');
    const arrowLines = await page.locator('.rb-arrows-svg line, .rb-arrows-svg path').count();
    assert.ok(arrowLines >= 1, '2D Review Board should render SVG best-move/played arrows');
    await page.keyboard.press('Escape');
    console.log('✓ [E2E] 2D Review Board with SVG arrows');

    await context.close();

    // =========================================================================
    // 2. Mobile Viewport (390x844) Bottom Controls Drawer
    // =========================================================================
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const mobilePage = await mobileCtx.newPage();
    await mobilePage.goto(`${baseUrl}/?autotest=1`, { waitUntil: 'domcontentloaded' });
    await mobilePage.waitForSelector('#btn-mobile-controls', { timeout: 15_000 });
    await mobilePage.click('#btn-mobile-controls');
    await mobilePage.waitForSelector('#hud-right.mobile-sheet-open', { timeout: 5_000 });
    await mobilePage.click('#btn-mobile-sheet-close');
    await mobilePage.waitForSelector('#hud-right.mobile-sheet-open', {
      state: 'detached',
      timeout: 5_000,
    });
    console.log('✓ [E2E] Mobile viewport (390x844) controls drawer open/close');
    await mobileCtx.close();

    // =========================================================================
    // 3. /report Longitudinal 5-Axis Radar & Cross-Week Proof Page
    // =========================================================================
    const reportCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const reportPage = await reportCtx.newPage();
    // Register a user via API in this browser context so /report loads authenticated
    await reportPage.goto(`${baseUrl}/report`, { waitUntil: 'domcontentloaded' });
    await reportPage.evaluate(async () => {
      await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-requested-with': 'WizardChess' },
        credentials: 'include',
        body: JSON.stringify({
          username: `e2e_rep_${Date.now().toString(36)}`,
          email: `e2e_rep_${Date.now().toString(36)}@example.com`,
          password: 'StrongPassword!123',
        }),
      });
    });
    await reportPage.reload({ waitUntil: 'domcontentloaded' });
    await reportPage.waitForSelector('.verification-card', { timeout: 10_000 });
    const heading = await reportPage.locator('.verification-card h3').textContent();
    assert.ok(heading && heading.trim().length > 0, '/report verification card rendered');
    console.log('✓ [E2E] /report longitudinal & cross-week verification render');
    await reportCtx.close();

    console.log('ALL PLAYWRIGHT E2E REGRESSION CHECKS PASSED');
  } finally {
    if (browser) await browser.close();
    await cleanup();
  }
}

run().catch((err) => {
  console.error('E2E Regression Failed:', err?.message || err);
  process.exit(1);
});
