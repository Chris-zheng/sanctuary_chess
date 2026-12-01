// The lockfile has drifted twice now: a commit shipped bun.lock carrying packages
// package.json never declares (@google/genai, stockfish.js), which makes
// `bun install --frozen-lockfile` fail and skips typecheck, tests and build in CI.
//
// That is indistinguishable from "the code is broken" to anyone reading the red X, and
// the cause is invisible in the diff. This test makes the drift fail locally with a
// message that says what to do.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');

/** bun.lock is JSONC: trailing commas have to go before JSON.parse accepts it. */
function readLock() {
  const raw = readFileSync(path.join(ROOT, 'bun.lock'), 'utf8').replace(/,\s*([}\]])/g, '$1');
  return JSON.parse(raw);
}

function readPackage() {
  return JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
}

test('bun.lock declares exactly what package.json declares', () => {
  const workspace = readLock().workspaces[''];
  assert.ok(workspace, 'bun.lock has a root workspace');

  const locked = {
    ...(workspace.dependencies ?? {}),
    ...(workspace.devDependencies ?? {}),
  };
  const declared = {
    ...(readPackage().dependencies ?? {}),
    ...(readPackage().devDependencies ?? {}),
  };

  const undeclared = Object.keys(locked).filter((name) => !(name in declared));
  assert.deepEqual(
    undeclared,
    [],
    `bun.lock lists ${undeclared.join(', ')} but package.json does not. Re-run \`bun install\` ` +
      'and commit the regenerated lockfile, or add the dependency on purpose.',
  );

  const unlocked = Object.keys(declared).filter((name) => !(name in locked));
  assert.deepEqual(
    unlocked,
    [],
    `${unlocked.join(', ')} is declared in package.json but missing from bun.lock; ` +
      'run `bun install` to sync it.',
  );
});
