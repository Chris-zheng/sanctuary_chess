/**
 * Playwright End-to-End Regression Suite (Phase 2C / P2 Engineering)
 *
 * Covers:
 * 1. /api/health endpoint liveness check
 * 2. 3D Canvas mount & Camera preset switching (player / top / side / wide)
 * 3. Audio mute/unmute real UI toggle inside Sanctum Drawer (#btn-drawer-audio-toggle)
 * 4. OTB 3D Deliberate Training Arena:
 *    - Tournament Focus hides .live-eval-wrap
 *    - Deliberate Mode pre-move threat dock (#otb-deliberate-dock)
 *    - 3D Blind-Spot Vision Drill interactive flow (#otb-vision-dock)
 * 5. 2D Arrow Review Board (GameReviewBoard) via Coach Tip (#btn-hud-coach-tip) with SVG arrows
 * 6. Mobile viewport (390x844) drawer open/close (#btn-mobile-controls & #btn-mobile-sheet-close)
 * 7. /report page longitudinal & cross-week verification render
 *
 * Usage:
 *   npm run build && npm run test:e2e
 * Optional env:
 *   E2E_BASE_URL=http://127.0.0.1:3000
 *   CHROMIUM_PATH=/path/to/chromium
 *   PLAYWRIGHT_MODULE_PATH=/path/to/playwright-core/index.mjs
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

async function loadPlaywright() {
  const candidates = [
    ...(process.env.PLAYWRIGHT_MODULE_PATH ? [process.env.PLAYWRIGHT_MODULE_PATH] : []),
    'playwright',
    'playwright-core',
    '/usr/local/share/bun-global/node_modules/playwright-core/index.mjs',
  ];
  for (const mod of candidates) {
    try {
      const target =
        mod.startsWith('/') || /^[A-Za-z]:[\\/]/.test(mod) ? pathToFileURL(mod).href : mod;
      const pw = await import(target);
      if (pw?.chromium) return pw;
      if (pw?.default?.chromium) return pw.default;
    } catch {
      // try next candidate
    }
  }
  throw new Error(
    'Playwright not found. Install playwright-core + chromium (or set PLAYWRIGHT_MODULE_PATH).'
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

function buildAnalyzedSeedMatch() {
  const zeroSummary = {
    book: 0,
    best: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
    miss: 0,
  };

  return {
    id: 'e2e-analyzed-match-1',
    timestamp: Date.now() - 60_000,
    playerColor: 'w',
    aiElo: 1400,
    aiEloLabel: '1400',
    trainingMode: 'balanced',
    trainingModeName: '均衡实战',
    trainingGoal: 'adaptive_mix',
    trainingGoalName: '自由混合',
    timeControlId: '10+0',
    timeControlLabel: '10+0',
    result: 'loss',
    winnerColor: 'b',
    termination: 'resign',
    movesCount: 4,
    uciMoves: ['e2e4', 'e7e5', 'g1f3', 'b8c6'],
    displayMoves: ['e4', 'e5', 'Nf3', 'Nc6'],
    startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    openingName: 'Italian Game',
    themeId: 'classic_marble',
    newBadges: [],
    analysis: {
      analyzedAt: Date.now() - 30_000,
      whiteAccuracy: 74,
      blackAccuracy: 88,
      summary: {
        w: { ...zeroSummary, best: 1, mistake: 1 },
        b: { ...zeroSummary, best: 2 },
      },
      moves: [
        {
          ply: 1,
          moveNumber: 1,
          side: 'w',
          uci: 'e2e4',
          displayMove: 'e4',
          evalAfterWhiteCp: 24,
          whiteWinPct: 52,
          winLossPct: 0,
          quality: 'best',
          bestUci: 'e2e4',
          phase: 'opening',
          coachNote: 'Solid central control.',
        },
        {
          ply: 2,
          moveNumber: 1,
          side: 'b',
          uci: 'e7e5',
          displayMove: 'e5',
          evalAfterWhiteCp: 18,
          whiteWinPct: 51,
          winLossPct: 0,
          quality: 'best',
          bestUci: 'e7e5',
          phase: 'opening',
          coachNote: 'Symmetrical response.',
        },
        {
          ply: 3,
          moveNumber: 2,
          side: 'w',
          uci: 'g1f3',
          displayMove: 'Nf3',
          evalAfterWhiteCp: -95,
          whiteWinPct: 38,
          winLossPct: 13,
          quality: 'mistake',
          bestUci: 'f1c4',
          phase: 'opening',
          coachNote: 'Engine preferred Bc4.',
        },
        {
          ply: 4,
          moveNumber: 2,
          side: 'b',
          uci: 'b8c6',
          displayMove: 'Nc6',
          evalAfterWhiteCp: -85,
          whiteWinPct: 39,
          winLossPct: 0,
          quality: 'best',
          bestUci: 'b8c6',
          phase: 'opening',
          coachNote: 'Defends e5 cleanly.',
        },
      ],
    },
  };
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
    // 0. Health check
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200, '/api/health must return 200');
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true, '/api/health ok must be true');
    console.log('✓ [E2E] /api/health check passed');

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
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err?.message || err)));

    // Seed an analyzed match before page load so Coach Tip & 2D arrow review board are testable
    const seedMatch = buildAnalyzedSeedMatch();
    await page.addInitScript((match) => {
      localStorage.setItem('wizard_chess_match_history_v1', JSON.stringify([match]));
    }, seedMatch);

    await page.goto(`${baseUrl}/?autotest=1`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('canvas', { timeout: 20_000 });
    await page.waitForFunction(() => Boolean(window.wizardChess?.getConfig), { timeout: 20_000 });

    // getConfig exists as soon as the engine object is built, but the async startup still
    // has to finish loading assets and call resetChessBoard(orientCamera) — which sets the
    // camera preset back to 'top'. Without waiting for the loading overlay to hide, the
    // first setCameraPreset('player') can be overwritten a frame later (flaky by ~1 in 3).
    await page.waitForSelector('#loading-overlay.hidden', { timeout: 30_000 });
    await page.waitForTimeout(200);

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

    // Open Sanctum Drawer & toggle Audio Mute / Unmute via real UI button
    await page.click('#btn-open-sanctum');
    await page.waitForSelector('.sanctum-drawer.open', { timeout: 5_000 });

    const beforeAudio = await page.evaluate(() => window.wizardChess.getConfig().audioEnabled);
    await page.click('#btn-drawer-audio-toggle');
    await page.waitForFunction(
      (expected) => window.wizardChess.getConfig().audioEnabled === expected,
      !beforeAudio
    );
    await page.click('#btn-drawer-audio-toggle');
    await page.waitForFunction(
      (expected) => window.wizardChess.getConfig().audioEnabled === expected,
      beforeAudio
    );
    console.log('✓ [E2E] Audio mute/unmute UI toggle');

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

    // 2D Arrow Review Board via Coach Tip button -> opens HistoryAnalysisModal directly on analysis tab
    await page.waitForSelector('#btn-hud-coach-tip', { timeout: 5_000 });
    await page.click('#btn-hud-coach-tip');
    await page.waitForSelector('.history-modal', { timeout: 5_000 });
    await page.waitForSelector('.rb-board-stage', { timeout: 5_000 });
    // Step to ply 3 (g1f3 mistake vs f1c4 best) -> SVG arrows rendered
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.waitForSelector('.rb-arrows-svg line', { timeout: 5_000 });
    const arrowLines = await page.locator('.rb-arrows-svg line').count();
    assert.ok(arrowLines >= 1, '2D Review Board should render SVG best-move/played arrows');
    await page.keyboard.press('Escape');
    console.log('✓ [E2E] 2D Review Board with SVG arrows');

    assert.deepEqual(pageErrors, [], `Unexpected desktop pageerror(s): ${pageErrors.join(' | ')}`);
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
    await mobilePage.waitForSelector('#btn-mobile-controls', { timeout: 20_000 });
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
    const reportErrors = [];
    reportPage.on('pageerror', (err) => reportErrors.push(String(err?.message || err)));

    await reportPage.goto(`${baseUrl}/report`, { waitUntil: 'domcontentloaded' });
    const regOk = await reportPage.evaluate(async () => {
      const id = Date.now().toString(36);
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-requested-with': 'WizardChess' },
        credentials: 'include',
        body: JSON.stringify({
          username: `e2e_rep_${id}`,
          email: `e2e_rep_${id}@example.com`,
          password: 'StrongPassword!123',
        }),
      });
      return res.ok;
    });
    assert.equal(regOk, true, 'E2E user registration for /report must succeed');

    await reportPage.reload({ waitUntil: 'domcontentloaded' });
    await reportPage.waitForSelector('.verification-card', { timeout: 10_000 });
    const heading = await reportPage.locator('.verification-card h3').textContent();
    assert.ok(heading && heading.trim().length > 0, '/report verification card rendered');
    assert.deepEqual(reportErrors, [], `Unexpected /report pageerror(s): ${reportErrors.join(' | ')}`);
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
