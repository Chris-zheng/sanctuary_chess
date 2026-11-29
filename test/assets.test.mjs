import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';

const ROOT = process.cwd();

test('all 7 compressed 3D assets decode and gunzip to valid glTF 2.0 binary models', () => {
  const expectedModels = [
    'option8_cathedral',
    'pawn_white',
    'rook_white',
    'knight_white',
    'bishop_white',
    'queen_white',
    'king_white',
  ];

  for (const name of expectedModels) {
    const b64Path = path.join(ROOT, 'public/assets/glb', `${name}.glb.gz.b64`);
    assert.ok(fs.existsSync(b64Path), `Missing 3D asset ${b64Path}`);
    const b64Text = fs.readFileSync(b64Path, 'utf-8').trim();
    assert.ok(b64Text.length > 1000, `Asset ${name}.glb.gz.b64 is unexpectedly small`);

    const glbBuf = zlib.gunzipSync(Buffer.from(b64Text, 'base64'));

    assert.equal(glbBuf.toString('ascii', 0, 4), 'glTF', `Invalid glTF magic header for ${name}`);
    assert.equal(glbBuf.readUInt32LE(4), 2, `Invalid glTF version for ${name}`);
    assert.equal(glbBuf.readUInt32LE(8), glbBuf.length, `Mismatched glTF byte length for ${name}`);
  }
});

test('stockfish worker assets referenced by the AI layer exist', () => {
  for (const rel of ['public/stockfish/stockfish.js', 'public/stockfish/stockfish.wasm.js']) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing engine asset ${rel}`);
  }
});
