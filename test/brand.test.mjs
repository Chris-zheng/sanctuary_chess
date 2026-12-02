// Brand assets are referenced from index.html and the manifest; a broken or missing file
// shows up as a blank tab icon or a failed install prompt, which nobody notices in review.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');

/** PNG IHDR sits at a fixed offset: 8-byte signature, then length/type/width/height. */
function pngSize(buffer) {
  assert.equal(buffer.subarray(1, 4).toString('ascii'), 'PNG', 'not a PNG');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

const ICONS = [
  { file: 'icons/favicon-16.png', size: 16 },
  { file: 'icons/favicon-32.png', size: 32 },
  { file: 'icons/apple-touch-icon.png', size: 180 },
  { file: 'icons/icon-192.png', size: 192 },
  { file: 'icons/icon-512.png', size: 512 },
];

test('every icon the page references exists at the right size', () => {
  for (const { file, size } of ICONS) {
    const buffer = readFileSync(path.join(ROOT, 'public', file));
    const actual = pngSize(buffer);
    assert.deepEqual(actual, { width: size, height: size }, `${file} is ${actual.width}×${actual.height}`);
    assert.ok(buffer.length > 200, `${file} looks empty (${buffer.length} bytes)`);
  }
});

test('the vector masters parse as SVG', () => {
  for (const file of ['logo.svg', 'logo-mark.svg']) {
    const svg = readFileSync(path.join(ROOT, 'public', file), 'utf8');
    assert.match(svg, /^<svg[^>]+viewBox="0 0 256 256"/, `${file} is not a 256-box SVG`);
    assert.match(svg, /<\/svg>\s*$/, `${file} is truncated`);
  }
});

test('index.html and the manifest point at assets that exist', () => {
  const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  for (const href of ['/logo.svg', '/icons/favicon-32.png', '/icons/apple-touch-icon.png', '/manifest.webmanifest']) {
    assert.ok(html.includes(href), `index.html does not reference ${href}`);
  }

  const manifest = JSON.parse(readFileSync(path.join(ROOT, 'public', 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.display, 'standalone');
  for (const icon of manifest.icons) {
    const rel = icon.src.replace(/^\//, '');
    const buffer = readFileSync(path.join(ROOT, 'public', rel));
    assert.ok(buffer.length > 200, `manifest icon ${icon.src} is missing or empty`);
    const { width } = pngSize(buffer);
    assert.equal(`${width}x${width}`, icon.sizes, `${icon.src} does not match its declared size`);
  }
});
