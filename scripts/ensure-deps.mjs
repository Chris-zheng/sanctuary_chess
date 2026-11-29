// Cross-platform replacement for the previous `[ -d node_modules/.bin ] || ...`
// pre-script, which is POSIX-only shell syntax: npm runs scripts through cmd.exe
// on Windows, so it printed "'[' is not recognized" and always re-ran an install.
//
// Behavior: exit 0 when dependencies are present, otherwise install them once
// with bun (fast) or npm, and fail loudly if neither is available.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const binDir = path.join(process.cwd(), 'node_modules', '.bin');
if (existsSync(binDir)) {
  process.exit(0);
}

const isWindows = process.platform === 'win32';

for (const manager of ['bun', 'npm']) {
  const probe = spawnSync(manager, ['--version'], { shell: isWindows, stdio: 'ignore' });
  if (probe.status !== 0) continue;

  console.log(`[ensure-deps] node_modules missing, running "${manager} install"...`);
  const install = spawnSync(manager, ['install'], { stdio: 'inherit', shell: isWindows });
  if (install.status === 0) {
    process.exit(0);
  }
  console.error(`[ensure-deps] "${manager} install" exited with code ${install.status}.`);
}

console.error('[ensure-deps] Could not install dependencies. Install Node.js 24+ and run');
console.error('[ensure-deps] "bun install" or "npm install" manually.');
process.exit(1);
