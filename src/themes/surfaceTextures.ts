// Procedural High-Craft Marble, Wood & Thematic Motif PBR Textures (Albedo + Bump + Roughness, Zero 404s)
// Engineered for razor-sharp edge definition, clear figure-ground board separation,
// and restrained architectural/cultural motifs under studio raking light.
import * as THREE from 'three';
import type { SurfaceKind } from './pieceThemes';

export interface ThemeSurfaceTextureSet {
  whitePieceMap: THREE.CanvasTexture | null;
  whitePieceBumpMap: THREE.CanvasTexture | null;
  whitePieceRoughnessMap: THREE.CanvasTexture | null;
  blackPieceMap: THREE.CanvasTexture | null;
  blackPieceBumpMap: THREE.CanvasTexture | null;
  blackPieceRoughnessMap: THREE.CanvasTexture | null;
  lightSquareMap: THREE.CanvasTexture | null;
  lightSquareBumpMap: THREE.CanvasTexture | null;
  darkSquareMap: THREE.CanvasTexture | null;
  darkSquareBumpMap: THREE.CanvasTexture | null;
}

const textureSetCache = new Map<string, ThemeSurfaceTextureSet>();

function hash2D(x: number, y: number, seed: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise2D(x: number, y: number, period: number, seed: number): number {
  const gx = ((x % period) + period) % period;
  const gy = ((y % period) + period) % period;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const fx = gx - x0;
  const fy = gy - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const n00 = hash2D(x0, y0, seed);
  const n10 = hash2D(x1, y0, seed);
  const n01 = hash2D(x0, y1, seed);
  const n11 = hash2D(x1, y1, seed);
  return (n00 + (n10 - n00) * sx) * (1 - sy) + (n01 + (n11 - n01) * sx) * sy;
}

function fbmPeriodic(u: number, v: number, basePeriod: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(u * freq, v * freq, freq, seed + i * 19.3);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function lerpRGB(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] {
  const c = Math.max(0, Math.min(1, t));
  return [
    clampByte(a[0] + (b[0] - a[0]) * c),
    clampByte(a[1] + (b[1] - a[1]) * c),
    clampByte(a[2] + (b[2] - a[2]) * c),
  ];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  maxAnisotropy: number,
  repeatX: number,
  repeatY: number
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Computes a subtle beveled tile frame factor for individual board squares:
 * - Outer 2.5% rim: darkened miter grout shadow
 * - Inner 2.5%–6% bevel: crisp chamfer highlight/shade so the 8x8 grid reads with architectural precision
 */
function tileBevelFactor(u: number, v: number): { colorMul: number; heightDelta: number } {
  const edge = Math.min(u, 1 - u, v, 1 - v);
  if (edge < 0.022) {
    return { colorMul: 0.72, heightDelta: -0.35 };
  }
  if (edge < 0.052) {
    // Directional bevel: top-left edge slightly bright, bottom-right slightly shaded
    const isLitBevel = u < 0.052 || v < 0.052;
    return { colorMul: isLitBevel ? 1.07 : 0.90, heightDelta: isLitBevel ? 0.12 : -0.10 };
  }
  return { colorMul: 1.0, heightDelta: 0.0 };
}

function createMarbleMaps(opts: {
  baseA: [number, number, number];
  baseB: [number, number, number];
  veinPrimary: [number, number, number];
  veinSecondary: [number, number, number];
  veinStrength: number;
  baseRoughnessByte: number;
  veinRoughnessDelta: number;
  seed: number;
  maxAnisotropy: number;
  repeat?: number;
  tileBevel?: boolean;
}): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 256;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;

  const colCtx = colCanvas.getContext('2d');
  const bumpCtx = bumpCanvas.getContext('2d');
  const roughCtx = roughCanvas.getContext('2d');

  if (colCtx && bumpCtx && roughCtx) {
    const colImg = colCtx.createImageData(size, size);
    const bumpImg = bumpCtx.createImageData(size, size);
    const roughImg = roughCtx.createImageData(size, size);
    const cData = colImg.data;
    const bData = bumpImg.data;
    const rData = roughImg.data;

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const warp = fbmPeriodic(u, v, 4, opts.seed, 4);
        const fine = fbmPeriodic(u + warp * 0.28, v - warp * 0.22, 8, opts.seed + 37, 3);
        const micro = valueNoise2D(u * 32, v * 32, 32, opts.seed + 71);

        // Primary sinuous mineral ribbon + sharp crystalline crackle veins
        const phase1 = (u * 2.0 + v * 1.4 + warp * 2.45) * Math.PI * 2;
        const rawVein1 = 1 - Math.abs(Math.sin(phase1));
        const vein1 = Math.pow(Math.max(0, rawVein1), 11.0) * opts.veinStrength;

        const phase2 = (u * 3.0 - v * 2.0 + fine * 2.05) * Math.PI * 2;
        const rawVein2 = 1 - Math.abs(Math.sin(phase2));
        const vein2 = Math.pow(Math.max(0, rawVein2), 16.0) * opts.veinStrength * 0.72;

        // Delicate hairline fracture web for authentic cut-stone depth
        const phase3 = (u * 5.0 + v * 3.0 - warp * 1.9 + fine * 0.9) * Math.PI * 2;
        const hairline = Math.pow(Math.max(0, 1 - Math.abs(Math.sin(phase3))), 24.0) * opts.veinStrength * 0.52;

        let rgb = lerpRGB(opts.baseA, opts.baseB, warp * 0.68 + fine * 0.32);
        rgb = lerpRGB(rgb, opts.veinPrimary, Math.min(0.92, vein1 + hairline * 0.65));
        rgb = lerpRGB(rgb, opts.veinSecondary, Math.min(0.82, vein2));

        let bumpVal = 148 + (fine - 0.5) * 24 + (micro - 0.5) * 12 - (vein1 * 56 + vein2 * 38 + hairline * 44);
        let roughVal =
          opts.baseRoughnessByte +
          (warp - 0.5) * 20 +
          (vein1 * 0.75 + vein2 * 0.5 + hairline * 0.6) * opts.veinRoughnessDelta;

        if (opts.tileBevel) {
          const bv = tileBevelFactor(u, v);
          rgb = [
            clampByte(rgb[0] * bv.colorMul),
            clampByte(rgb[1] * bv.colorMul),
            clampByte(rgb[2] * bv.colorMul),
          ];
          bumpVal += bv.heightDelta * 120;
          if (bv.heightDelta < -0.2) roughVal += 65;
        }

        const idx = (y * size + x) * 4;
        cData[idx] = rgb[0];
        cData[idx + 1] = rgb[1];
        cData[idx + 2] = rgb[2];
        cData[idx + 3] = 255;

        const bByte = clampByte(bumpVal);
        bData[idx] = bByte;
        bData[idx + 1] = bByte;
        bData[idx + 2] = bByte;
        bData[idx + 3] = 255;

        const rByte = clampByte(roughVal);
        rData[idx] = rByte;
        rData[idx + 1] = rByte;
        rData[idx + 2] = rByte;
        rData[idx + 3] = 255;
      }
    }
    colCtx.putImageData(colImg, 0, 0);
    bumpCtx.putImageData(bumpImg, 0, 0);
    roughCtx.putImageData(roughImg, 0, 0);
  }

  const rep = opts.repeat ?? 1.5;
  return {
    map: finalizeTexture(colCanvas, true, opts.maxAnisotropy, rep, rep),
    bumpMap: finalizeTexture(bumpCanvas, false, opts.maxAnisotropy, rep, rep),
    roughnessMap: finalizeTexture(roughCanvas, false, opts.maxAnisotropy, rep, rep),
  };
}

function createWoodMaps(opts: {
  baseA: [number, number, number];
  baseB: [number, number, number];
  grainDark: [number, number, number];
  grainHighlight: [number, number, number];
  baseRoughnessByte: number;
  seed: number;
  maxAnisotropy: number;
  repeatX?: number;
  repeatY?: number;
  latheMicroRings?: boolean;
  tileBevel?: boolean;
}): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 256;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;

  const colCtx = colCanvas.getContext('2d');
  const bumpCtx = bumpCanvas.getContext('2d');
  const roughCtx = roughCanvas.getContext('2d');

  if (colCtx && bumpCtx && roughCtx) {
    const colImg = colCtx.createImageData(size, size);
    const bumpImg = bumpCtx.createImageData(size, size);
    const roughImg = roughCtx.createImageData(size, size);
    const cData = colImg.data;
    const bData = bumpImg.data;
    const rData = roughImg.data;

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const swirl = fbmPeriodic(u, v, 4, opts.seed, 4);
        const fineFiber = fbmPeriodic(u * 4, v * 0.5, 8, opts.seed + 23, 3);
        const poreNoise = valueNoise2D(u * 48, v * 12, 48, opts.seed + 89);

        // Crisp concentric hardwood growth rings + sharp dark vessel fibers
        const ringPhase = (u * 11.0 + swirl * 2.45) * Math.PI * 2;
        const ringWave = 0.5 + 0.5 * Math.sin(ringPhase);
        const crispRing = Math.pow(ringWave, 3.6);
        const thinLine = Math.pow(Math.max(0, 1 - Math.abs(Math.sin(ringPhase * 0.5))), 12.0);
        const woodPore = poreNoise > 0.78 ? (poreNoise - 0.78) * 3.2 : 0;

        // Subtle horizontal lathe-turned tool sheen on chess pieces
        const latheSheen = opts.latheMicroRings
          ? 0.5 + 0.5 * Math.sin(v * Math.PI * 52.0 + fineFiber * 1.2)
          : 0.5;

        let rgb = lerpRGB(opts.baseA, opts.baseB, swirl * 0.58 + fineFiber * 0.42);
        rgb = lerpRGB(rgb, opts.grainHighlight, Math.pow(1 - ringWave, 3.0) * 0.34);
        rgb = lerpRGB(rgb, opts.grainDark, Math.min(0.84, crispRing * 0.48 + thinLine * 0.46 + woodPore * 0.35));

        if (opts.latheMicroRings) {
          const ringMod = 0.965 + latheSheen * 0.06;
          rgb = [
            clampByte(rgb[0] * ringMod),
            clampByte(rgb[1] * ringMod),
            clampByte(rgb[2] * ringMod),
          ];
        }

        let bumpVal =
          144 +
          (1 - crispRing) * 22 -
          thinLine * 46 -
          woodPore * 52 +
          (latheSheen - 0.5) * (opts.latheMicroRings ? 18 : 0);
        let roughVal =
          opts.baseRoughnessByte +
          crispRing * 28 +
          thinLine * 38 +
          woodPore * 46 -
          (1 - ringWave) * 18;

        if (opts.tileBevel) {
          const bv = tileBevelFactor(u, v);
          rgb = [
            clampByte(rgb[0] * bv.colorMul),
            clampByte(rgb[1] * bv.colorMul),
            clampByte(rgb[2] * bv.colorMul),
          ];
          bumpVal += bv.heightDelta * 125;
          if (bv.heightDelta < -0.2) roughVal += 68;
        }

        const idx = (y * size + x) * 4;
        cData[idx] = rgb[0];
        cData[idx + 1] = rgb[1];
        cData[idx + 2] = rgb[2];
        cData[idx + 3] = 255;

        const bByte = clampByte(bumpVal);
        bData[idx] = bByte;
        bData[idx + 1] = bByte;
        bData[idx + 2] = bByte;
        bData[idx + 3] = 255;

        const rByte = clampByte(roughVal);
        rData[idx] = rByte;
        rData[idx + 1] = rByte;
        rData[idx + 2] = rByte;
        rData[idx + 3] = 255;
      }
    }
    colCtx.putImageData(colImg, 0, 0);
    bumpCtx.putImageData(bumpImg, 0, 0);
    roughCtx.putImageData(roughImg, 0, 0);
  }

  const rx = opts.repeatX ?? 1.5;
  const ry = opts.repeatY ?? 1.5;
  return {
    map: finalizeTexture(colCanvas, true, opts.maxAnisotropy, rx, ry),
    bumpMap: finalizeTexture(bumpCanvas, false, opts.maxAnisotropy, rx, ry),
    roughnessMap: finalizeTexture(roughCanvas, false, opts.maxAnisotropy, rx, ry),
  };
}

/**
 * Clean, calm satin wood tile for the chessboard: smooth solid hardwood tone
 * with only a whisper-subtle bevel border and zero busy grain swirls so pieces stand out cleanly.
 */
function createCleanWoodSquareMaps(opts: {
  baseRGB: [number, number, number];
  maxAnisotropy: number;
}): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 128;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;

  const colCtx = colCanvas.getContext('2d');
  const bumpCtx = bumpCanvas.getContext('2d');

  if (colCtx && bumpCtx) {
    const colImg = colCtx.createImageData(size, size);
    const bumpImg = bumpCtx.createImageData(size, size);
    const cData = colImg.data;
    const bData = bumpImg.data;

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        // Ultra-subtle satin sheen gradient across tile (no noisy pattern or stripes)
        const sheen = 0.985 + 0.03 * (1 - (u * 0.4 + v * 0.6));
        const edge = Math.min(u, 1 - u, v, 1 - v);

        let edgeMul = 1.0;
        let bumpVal = 140;
        if (edge < 0.018) {
          edgeMul = 0.78;
          bumpVal = 96;
        } else if (edge < 0.042) {
          const isLitBevel = u < 0.042 || v < 0.042;
          edgeMul = isLitBevel ? 1.04 : 0.94;
          bumpVal = isLitBevel ? 154 : 128;
        }

        const mul = sheen * edgeMul;
        const idx = (y * size + x) * 4;
        cData[idx] = clampByte(opts.baseRGB[0] * mul);
        cData[idx + 1] = clampByte(opts.baseRGB[1] * mul);
        cData[idx + 2] = clampByte(opts.baseRGB[2] * mul);
        cData[idx + 3] = 255;

        bData[idx] = bumpVal;
        bData[idx + 1] = bumpVal;
        bData[idx + 2] = bumpVal;
        bData[idx + 3] = 255;
      }
    }
    colCtx.putImageData(colImg, 0, 0);
    bumpCtx.putImageData(bumpImg, 0, 0);
  }

  return {
    map: finalizeTexture(colCanvas, true, opts.maxAnisotropy, 1.0, 1.0),
    bumpMap: finalizeTexture(bumpCanvas, false, opts.maxAnisotropy, 1.0, 1.0),
  };
}

function rgbStr(rgb: [number, number, number], alpha = 1): string {
  return alpha >= 0.999
    ? `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`
    : `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha.toFixed(3)})`;
}

/**
 * Restrained procedural motif maps (Albedo + Bump + Roughness) tailored for
 * Classic Staunton lathe UVs (u = 0..1 around circumference, v = 0..1 bottom-to-top).
 * Designed to enrich Sanctum, Qin Bronze, Red Cliffs, and Arcane pieces with
 * tasteful, uncluttered architectural/cultural relief.
 */
function createThemedMotifMaps(opts: {
  kind: 'sanctum' | 'qin' | 'three_kingdoms' | 'arcane';
  baseA: [number, number, number];
  baseB: [number, number, number];
  motifPrimary: [number, number, number];
  motifSecondary: [number, number, number];
  recessTint: [number, number, number];
  baseRoughnessByte: number;
  motifRoughnessByte: number;
  seed: number;
  maxAnisotropy: number;
}): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 256;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;

  const colCtx = colCanvas.getContext('2d');
  const bumpCtx = bumpCanvas.getContext('2d');
  const roughCtx = roughCanvas.getContext('2d');

  if (colCtx && bumpCtx && roughCtx) {
    const colImg = colCtx.createImageData(size, size);
    const bumpImg = bumpCtx.createImageData(size, size);
    const roughImg = roughCtx.createImageData(size, size);
    const cData = colImg.data;
    const bData = bumpImg.data;
    const rData = roughImg.data;

    // Pass 1: Calm base material surface + restrained macro texture
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const nMacro = fbmPeriodic(u, v, 4, opts.seed, 3);
        const nMicro = valueNoise2D(u * 24, v * 24, 24, opts.seed + 53);

        let rgb = lerpRGB(opts.baseA, opts.baseB, nMacro * 0.72 + nMicro * 0.28);
        let bumpVal = 144 + (nMacro - 0.5) * 14 + (nMicro - 0.5) * 10;
        let roughVal = opts.baseRoughnessByte + (nMacro - 0.5) * 18;

        if (opts.kind === 'sanctum') {
          // Subtle classical vertical architectural fluting (16 smooth flutes around circumference)
          const fluteWave = 0.5 + 0.5 * Math.cos(u * 16 * Math.PI * 2);
          const fluteGroove = Math.pow(fluteWave, 3.2);
          // Fade flutes softly out near the waist fillet band so horizontal trim reads cleanly
          const waistDist = Math.abs(v - 0.44);
          const fluteMask = Math.min(1, Math.max(0, (waistDist - 0.055) / 0.06));
          const grooveAmt = fluteGroove * fluteMask * 0.36;
          rgb = lerpRGB(rgb, opts.recessTint, grooveAmt);
          bumpVal -= fluteGroove * fluteMask * 28;
          roughVal += fluteGroove * fluteMask * 24;
        } else if (opts.kind === 'qin') {
          // Subtle horizontal brushed cast-bronze patina grain
          const brush = 0.5 + 0.5 * Math.sin(v * Math.PI * 44 + nMacro * 2.2);
          rgb = lerpRGB(rgb, opts.recessTint, (1 - brush) * 0.14);
          bumpVal += (brush - 0.5) * 10;
          roughVal += (1 - brush) * 14;
        } else if (opts.kind === 'three_kingdoms') {
          // Delicate, low-contrast forged Damascus metal ripples
          const warp = fbmPeriodic(u, v, 4, opts.seed + 11, 3);
          const wave = 0.5 + 0.5 * Math.sin((u * 4.0 + v * 3.0 + warp * 1.85) * Math.PI * 2);
          const ripple = Math.pow(wave, 2.2);
          rgb = lerpRGB(rgb, opts.motifSecondary, ripple * 0.28);
          bumpVal += (ripple - 0.5) * 16;
          roughVal -= (ripple - 0.5) * 18;
        } else if (opts.kind === 'arcane') {
          // Calm frosted moonstone / twilight crystal depth with faint horizontal satin sheen
          const sheen = 0.5 + 0.5 * Math.cos((v * 2.0 + nMacro * 0.45) * Math.PI * 2);
          rgb = lerpRGB(rgb, opts.motifSecondary, sheen * 0.14);
          roughVal -= sheen * 12;
        }

        const idx = (y * size + x) * 4;
        cData[idx] = rgb[0];
        cData[idx + 1] = rgb[1];
        cData[idx + 2] = rgb[2];
        cData[idx + 3] = 255;

        const bByte = clampByte(bumpVal);
        bData[idx] = bByte;
        bData[idx + 1] = bByte;
        bData[idx + 2] = bByte;
        bData[idx + 3] = 255;

        const rByte = clampByte(roughVal);
        rData[idx] = rByte;
        rData[idx + 1] = rByte;
        rData[idx + 2] = rByte;
        rData[idx + 3] = 255;
      }
    }
    colCtx.putImageData(colImg, 0, 0);
    bumpCtx.putImageData(bumpImg, 0, 0);
    roughCtx.putImageData(roughImg, 0, 0);

    // Helper to stroke clean matching geometric motifs across Albedo, Bump, and Roughness maps
    const drawSynced = (
      drawFn: (ctx: CanvasRenderingContext2D) => void,
      colorCss: string,
      bumpGray: number,
      roughGray: number,
      lineWidth: number,
      fillMode = false
    ) => {
      const layers: Array<[CanvasRenderingContext2D, string]> = [
        [colCtx, colorCss],
        [bumpCtx, `rgb(${clampByte(bumpGray)},${clampByte(bumpGray)},${clampByte(bumpGray)})`],
        [roughCtx, `rgb(${clampByte(roughGray)},${clampByte(roughGray)},${clampByte(roughGray)})`],
      ];
      for (const [ctx, style] of layers) {
        ctx.save();
        ctx.lineCap = 'square';
        ctx.lineJoin = 'miter';
        ctx.lineWidth = lineWidth;
        if (fillMode) {
          ctx.fillStyle = style;
        } else {
          ctx.strokeStyle = style;
        }
        ctx.beginPath();
        drawFn(ctx);
        if (fillMode) ctx.fill();
        else ctx.stroke();
        ctx.restore();
      }
    };

    // Pass 2: Crisp, restrained cultural/architectural ornament bands
    if (opts.kind === 'sanctum') {
      // Quiet gothic waist fillet band (two clean border grooves + subtle central hairline + 8 small lancet diamonds)
      const yMid = Math.round(size * 0.56); // Canvas y=0 is top (v=1), so 0.56 corresponds to v=0.44
      const bandHalf = 11;

      // Subtle recessed frieze channel
      drawSynced(
        (ctx) => ctx.rect(0, yMid - bandHalf, size, bandHalf * 2),
        rgbStr(opts.recessTint, 0.32),
        118,
        opts.baseRoughnessByte + 26,
        1,
        true
      );
      // Twin architectural horizontal border fillets
      drawSynced(
        (ctx) => {
          ctx.moveTo(0, yMid - bandHalf);
          ctx.lineTo(size, yMid - bandHalf);
          ctx.moveTo(0, yMid + bandHalf);
          ctx.lineTo(size, yMid + bandHalf);
        },
        rgbStr(opts.motifPrimary, 0.85),
        178,
        opts.motifRoughnessByte,
        2.0
      );
      // 8 clean minimalist gothic diamond studs centered along the waist band
      const count = 8;
      const step = size / count;
      drawSynced(
        (ctx) => {
          for (let i = 0; i < count; i++) {
            const cx = (i + 0.5) * step;
            ctx.moveTo(cx, yMid - 5);
            ctx.lineTo(cx + 5, yMid);
            ctx.lineTo(cx, yMid + 5);
            ctx.lineTo(cx - 5, yMid);
            ctx.closePath();
          }
        },
        rgbStr(opts.motifPrimary, 0.78),
        186,
        opts.motifRoughnessByte,
        1.5
      );
      // Thin upper collar hairline
      const yUpper = Math.round(size * 0.24);
      drawSynced(
        (ctx) => {
          ctx.moveTo(0, yUpper);
          ctx.lineTo(size, yUpper);
        },
        rgbStr(opts.motifPrimary, 0.65),
        172,
        opts.motifRoughnessByte,
        1.5
      );
    } else if (opts.kind === 'qin') {
      // Archaic Qin-Han Bronze Huiwen (回纹 key-fret meander) band — crisp, iconic, uncluttered
      const yTop = Math.round(size * 0.47);
      const bandH = 28;
      const yBot = yTop + bandH;

      // Subtle recessed bronze casting channel behind the key-fret band
      drawSynced(
        (ctx) => ctx.rect(0, yTop - 3, size, bandH + 6),
        rgbStr(opts.recessTint, 0.36),
        114,
        opts.baseRoughnessByte + 30,
        1,
        true
      );

      // Clean double top/bottom border fillets
      drawSynced(
        (ctx) => {
          ctx.moveTo(0, yTop - 3);
          ctx.lineTo(size, yTop - 3);
          ctx.moveTo(0, yBot + 3);
          ctx.lineTo(size, yBot + 3);
        },
        rgbStr(opts.motifPrimary, 0.88),
        188,
        opts.motifRoughnessByte,
        2.0
      );

      // 8 repeating crisp 回纹 (square spiral key-fret) cells across 256px (32px per cell)
      const cells = 8;
      const cw = size / cells; // 32
      drawSynced(
        (ctx) => {
          for (let i = 0; i < cells; i++) {
            const x0 = i * cw;
            // Classic rectangular spiral meander path inside [x0+3..x0+29, yTop+3..yBot-3]
            ctx.moveTo(x0, yBot - 3);
            ctx.lineTo(x0 + 4, yBot - 3);
            ctx.lineTo(x0 + 4, yTop + 4);
            ctx.lineTo(x0 + cw - 4, yTop + 4);
            ctx.lineTo(x0 + cw - 4, yBot - 4);
            ctx.lineTo(x0 + 10, yBot - 4);
            ctx.lineTo(x0 + 10, yTop + 10);
            ctx.lineTo(x0 + cw - 10, yTop + 10);
            ctx.lineTo(x0 + cw - 10, yBot - 10);
            ctx.lineTo(x0 + 16, yBot - 10);
          }
        },
        rgbStr(opts.motifPrimary, 0.90),
        196,
        opts.motifRoughnessByte,
        2.2
      );

      // Subtle collar fillet ring near the upper neck
      const yCollar = Math.round(size * 0.22);
      drawSynced(
        (ctx) => {
          ctx.moveTo(0, yCollar);
          ctx.lineTo(size, yCollar);
          ctx.moveTo(0, yCollar + 5);
          ctx.lineTo(size, yCollar + 5);
        },
        rgbStr(opts.motifPrimary, 0.62),
        176,
        opts.motifRoughnessByte,
        1.4
      );
    } else if (opts.kind === 'three_kingdoms') {
      // Restrained armor waist band: twin crisp bronze hairlines + 8 clean geometric lozenges
      const yMid = Math.round(size * 0.54);
      const halfH = 12;

      drawSynced(
        (ctx) => ctx.rect(0, yMid - halfH, size, halfH * 2),
        rgbStr(opts.recessTint, 0.24),
        122,
        opts.baseRoughnessByte + 20,
        1,
        true
      );
      drawSynced(
        (ctx) => {
          ctx.moveTo(0, yMid - halfH);
          ctx.lineTo(size, yMid - halfH);
          ctx.moveTo(0, yMid + halfH);
          ctx.lineTo(size, yMid + halfH);
        },
        rgbStr(opts.motifPrimary, 0.86),
        186,
        opts.motifRoughnessByte,
        2.0
      );
      // 8 wide-spaced armor diamond chevrons (clean & martial, not dense)
      const count = 8;
      const step = size / count;
      drawSynced(
        (ctx) => {
          for (let i = 0; i < count; i++) {
            const x0 = i * step;
            const xm = x0 + step * 0.5;
            ctx.moveTo(x0 + 4, yMid);
            ctx.lineTo(xm, yMid - 7);
            ctx.lineTo(x0 + step - 4, yMid);
            ctx.lineTo(xm, yMid + 7);
            ctx.closePath();
          }
        },
        rgbStr(opts.motifPrimary, 0.80),
        184,
        opts.motifRoughnessByte,
        1.6
      );
      // Clean single shoulder fillet
      const yShoulder = Math.round(size * 0.25);
      drawSynced(
        (ctx) => {
          ctx.moveTo(0, yShoulder);
          ctx.lineTo(size, yShoulder);
        },
        rgbStr(opts.motifPrimary, 0.62),
        174,
        opts.motifRoughnessByte,
        1.4
      );
    } else if (opts.kind === 'arcane') {
      // Minimalist celestial astrolabe geometry: equatorial orbit + subtle ecliptic sine arc + 4 orbital rings + sparse tiny stars
      const yEq = Math.round(size * 0.53);

      // Crisp equatorial orbit hairline
      drawSynced(
        (ctx) => {
          ctx.moveTo(0, yEq);
          ctx.lineTo(size, yEq);
        },
        rgbStr(opts.motifPrimary, 0.78),
        178,
        opts.motifRoughnessByte,
        1.5
      );

      // Gentle tilted ecliptic orbit wave (2 seamless full cycles around circumference)
      drawSynced(
        (ctx) => {
          for (let x = 0; x <= size; x += 2) {
            const ang = (x / size) * Math.PI * 4;
            const y = yEq + Math.sin(ang) * 16;
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
        },
        rgbStr(opts.motifPrimary, 0.68),
        174,
        opts.motifRoughnessByte,
        1.3
      );

      // 4 minimalist astrolabe node circles seated along the equatorial line
      const nodes = 4;
      const step = size / nodes;
      drawSynced(
        (ctx) => {
          for (let i = 0; i < nodes; i++) {
            const cx = (i + 0.5) * step;
            ctx.moveTo(cx + 8, yEq);
            ctx.arc(cx, yEq, 8, 0, Math.PI * 2);
          }
        },
        rgbStr(opts.motifPrimary, 0.84),
        184,
        opts.motifRoughnessByte,
        1.5
      );

      // Sparse delicate 4-point star flecks at quiet upper/lower coordinates (just 8 tiny stars total)
      const starCoords: Array<[number, number, number]> = [
        [32, 62, 4.5],
        [96, 76, 3.5],
        [160, 58, 4.5],
        [224, 74, 3.5],
        [64, 186, 3.8],
        [128, 178, 3.0],
        [192, 188, 3.8],
        [256, 178, 3.0],
      ];
      drawSynced(
        (ctx) => {
          for (const [sx, sy, r] of starCoords) {
            ctx.moveTo(sx, sy - r);
            ctx.lineTo(sx + r * 0.28, sy - r * 0.28);
            ctx.lineTo(sx + r, sy);
            ctx.lineTo(sx + r * 0.28, sy + r * 0.28);
            ctx.lineTo(sx, sy + r);
            ctx.lineTo(sx - r * 0.28, sy + r * 0.28);
            ctx.lineTo(sx - r, sy);
            ctx.lineTo(sx - r * 0.28, sy - r * 0.28);
            ctx.closePath();
          }
        },
        rgbStr(opts.motifSecondary, 0.88),
        192,
        opts.motifRoughnessByte,
        1,
        true
      );
    }
  }

  return {
    map: finalizeTexture(colCanvas, true, opts.maxAnisotropy, 1.0, 1.0),
    bumpMap: finalizeTexture(bumpCanvas, false, opts.maxAnisotropy, 1.0, 1.0),
    roughnessMap: finalizeTexture(roughCanvas, false, opts.maxAnisotropy, 1.0, 1.0),
  };
}

const EMPTY_SURFACE_SET: ThemeSurfaceTextureSet = {
  whitePieceMap: null,
  whitePieceBumpMap: null,
  whitePieceRoughnessMap: null,
  blackPieceMap: null,
  blackPieceBumpMap: null,
  blackPieceRoughnessMap: null,
  lightSquareMap: null,
  lightSquareBumpMap: null,
  darkSquareMap: null,
  darkSquareBumpMap: null,
};

export function getThemeSurfaceTextures(
  surfaceKind: SurfaceKind | undefined,
  maxAnisotropy = 4
): ThemeSurfaceTextureSet {
  if (!surfaceKind || surfaceKind === 'stone') {
    return EMPTY_SURFACE_SET;
  }

  const cached = textureSetCache.get(surfaceKind);
  if (cached) return cached;

  if (surfaceKind === 'marble') {
    // White Pieces: Warm Statuario Ivory Marble with crisp graphite-taupe & warm gold veining
    const whitePiece = createMarbleMaps({
      baseA: [248, 242, 232],
      baseB: [226, 218, 204],
      veinPrimary: [116, 112, 108],
      veinSecondary: [176, 148, 98],
      veinStrength: 0.90,
      baseRoughnessByte: 52,
      veinRoughnessDelta: 48,
      seed: 11.3,
      maxAnisotropy,
      repeat: 1.5,
    });

    // Black Pieces: Nero Marquina Charcoal-Obsidian with luminous champagne-silver veins
    // Slightly lifted charcoal base ([38..62]) prevents pieces from crushing into flat black blobs
    const blackPiece = createMarbleMaps({
      baseA: [64, 70, 82],
      baseB: [36, 41, 52],
      veinPrimary: [218, 208, 188],
      veinSecondary: [152, 168, 190],
      veinStrength: 0.92,
      baseRoughnessByte: 46,
      veinRoughnessDelta: 42,
      seed: 41.7,
      maxAnisotropy,
      repeat: 1.6,
    });

    // Light Squares: Cool Dove-Travertine Marble (noticeably deeper & cooler than Warm Ivory White Pieces!)
    const lightSq = createMarbleMaps({
      baseA: [210, 207, 198],
      baseB: [188, 185, 176],
      veinPrimary: [148, 146, 140],
      veinSecondary: [168, 162, 148],
      veinStrength: 0.44,
      baseRoughnessByte: 82,
      veinRoughnessDelta: 32,
      seed: 73.1,
      maxAnisotropy,
      repeat: 1.0,
      tileBevel: true,
    });

    // Dark Squares: Classic Italian Verde-Slate Marble (mid-tone cool teal-slate so Black Pieces pop sharply!)
    const darkSq = createMarbleMaps({
      baseA: [86, 108, 116],
      baseB: [62, 82, 92],
      veinPrimary: [144, 164, 172],
      veinSecondary: [178, 164, 134],
      veinStrength: 0.48,
      baseRoughnessByte: 76,
      veinRoughnessDelta: 34,
      seed: 91.9,
      maxAnisotropy,
      repeat: 1.0,
      tileBevel: true,
    });

    const set: ThemeSurfaceTextureSet = {
      whitePieceMap: whitePiece.map,
      whitePieceBumpMap: whitePiece.bumpMap,
      whitePieceRoughnessMap: whitePiece.roughnessMap,
      blackPieceMap: blackPiece.map,
      blackPieceBumpMap: blackPiece.bumpMap,
      blackPieceRoughnessMap: blackPiece.roughnessMap,
      lightSquareMap: lightSq.map,
      lightSquareBumpMap: lightSq.bumpMap,
      darkSquareMap: darkSq.map,
      darkSquareBumpMap: darkSq.bumpMap,
    };
    textureSetCache.set(surfaceKind, set);
    return set;
  }

  if (surfaceKind === 'wood') {
    // Classic Tournament Hardwood (Turned Boxwood & Dark Rosewood Pieces on clean Maple & Chestnut Board)
    const whiteWood = createWoodMaps({
      baseA: [244, 220, 174],
      baseB: [216, 184, 130],
      grainHighlight: [252, 236, 200],
      grainDark: [144, 98, 46],
      baseRoughnessByte: 84,
      seed: 17.5,
      maxAnisotropy,
      repeatX: 1.6,
      repeatY: 1.25,
      latheMicroRings: true,
    });

    const blackWood = createWoodMaps({
      baseA: [126, 72, 42],
      baseB: [82, 42, 22],
      grainHighlight: [162, 98, 58],
      grainDark: [36, 17, 9],
      baseRoughnessByte: 74,
      seed: 59.2,
      maxAnisotropy,
      repeatX: 1.6,
      repeatY: 1.25,
      latheMicroRings: true,
    });

    // Light Squares: Clean calm satin Maple (zero distracting wood swirls!)
    const lightWoodSq = createCleanWoodSquareMaps({
      baseRGB: [212, 188, 150],
      maxAnisotropy,
    });

    // Dark Squares: Clean calm satin Chestnut-Walnut (mid-tone contrast against Rosewood Black pieces)
    const darkWoodSq = createCleanWoodSquareMaps({
      baseRGB: [128, 86, 54],
      maxAnisotropy,
    });

    const woodSet: ThemeSurfaceTextureSet = {
      whitePieceMap: whiteWood.map,
      whitePieceBumpMap: whiteWood.bumpMap,
      whitePieceRoughnessMap: whiteWood.roughnessMap,
      blackPieceMap: blackWood.map,
      blackPieceBumpMap: blackWood.bumpMap,
      blackPieceRoughnessMap: blackWood.roughnessMap,
      lightSquareMap: lightWoodSq.map,
      lightSquareBumpMap: lightWoodSq.bumpMap,
      darkSquareMap: darkWoodSq.map,
      darkSquareBumpMap: darkWoodSq.bumpMap,
    };
    textureSetCache.set(surfaceKind, woodSet);
    return woodSet;
  }

  // Themed Procedural Motifs on Traditional Pieces (boards remain solid & uncluttered!)
  if (surfaceKind === 'sanctum') {
    const whiteMotif = createThemedMotifMaps({
      kind: 'sanctum',
      baseA: [238, 230, 214],
      baseB: [218, 208, 190],
      motifPrimary: [176, 144, 88],
      motifSecondary: [204, 192, 170],
      recessTint: [152, 142, 126],
      baseRoughnessByte: 102,
      motifRoughnessByte: 64,
      seed: 103.1,
      maxAnisotropy,
    });
    const blackMotif = createThemedMotifMaps({
      kind: 'sanctum',
      baseA: [54, 60, 72],
      baseB: [34, 39, 49],
      motifPrimary: [198, 166, 98],
      motifSecondary: [92, 102, 120],
      recessTint: [18, 22, 30],
      baseRoughnessByte: 76,
      motifRoughnessByte: 52,
      seed: 117.7,
      maxAnisotropy,
    });
    const set: ThemeSurfaceTextureSet = {
      ...EMPTY_SURFACE_SET,
      whitePieceMap: whiteMotif.map,
      whitePieceBumpMap: whiteMotif.bumpMap,
      whitePieceRoughnessMap: whiteMotif.roughnessMap,
      blackPieceMap: blackMotif.map,
      blackPieceBumpMap: blackMotif.bumpMap,
      blackPieceRoughnessMap: blackMotif.roughnessMap,
    };
    textureSetCache.set(surfaceKind, set);
    return set;
  }

  if (surfaceKind === 'qin') {
    const whiteMotif = createThemedMotifMaps({
      kind: 'qin',
      baseA: [164, 202, 184],
      baseB: [132, 172, 152],
      motifPrimary: [94, 128, 108],
      motifSecondary: [196, 162, 104],
      recessTint: [72, 104, 88],
      baseRoughnessByte: 96,
      motifRoughnessByte: 68,
      seed: 131.4,
      maxAnisotropy,
    });
    const blackMotif = createThemedMotifMaps({
      kind: 'qin',
      baseA: [96, 52, 46],
      baseB: [64, 33, 30],
      motifPrimary: [198, 146, 92],
      motifSecondary: [148, 86, 62],
      recessTint: [34, 16, 14],
      baseRoughnessByte: 82,
      motifRoughnessByte: 56,
      seed: 149.2,
      maxAnisotropy,
    });
    const set: ThemeSurfaceTextureSet = {
      ...EMPTY_SURFACE_SET,
      whitePieceMap: whiteMotif.map,
      whitePieceBumpMap: whiteMotif.bumpMap,
      whitePieceRoughnessMap: whiteMotif.roughnessMap,
      blackPieceMap: blackMotif.map,
      blackPieceBumpMap: blackMotif.bumpMap,
      blackPieceRoughnessMap: blackMotif.roughnessMap,
    };
    textureSetCache.set(surfaceKind, set);
    return set;
  }

  if (surfaceKind === 'three_kingdoms') {
    // Desaturated antique champagne-brass & forged slate-indigo steel with restrained Damascus wave + armor band
    const whiteMotif = createThemedMotifMaps({
      kind: 'three_kingdoms',
      baseA: [218, 198, 160],
      baseB: [192, 170, 132],
      motifPrimary: [144, 96, 66],
      motifSecondary: [170, 146, 108],
      recessTint: [134, 112, 82],
      baseRoughnessByte: 88,
      motifRoughnessByte: 60,
      seed: 167.8,
      maxAnisotropy,
    });
    const blackMotif = createThemedMotifMaps({
      kind: 'three_kingdoms',
      baseA: [64, 82, 108],
      baseB: [44, 58, 82],
      motifPrimary: [186, 134, 96],
      motifSecondary: [108, 128, 154],
      recessTint: [26, 36, 52],
      baseRoughnessByte: 76,
      motifRoughnessByte: 52,
      seed: 181.3,
      maxAnisotropy,
    });
    const set: ThemeSurfaceTextureSet = {
      ...EMPTY_SURFACE_SET,
      whitePieceMap: whiteMotif.map,
      whitePieceBumpMap: whiteMotif.bumpMap,
      whitePieceRoughnessMap: whiteMotif.roughnessMap,
      blackPieceMap: blackMotif.map,
      blackPieceBumpMap: blackMotif.bumpMap,
      blackPieceRoughnessMap: blackMotif.roughnessMap,
    };
    textureSetCache.set(surfaceKind, set);
    return set;
  }

  // 'arcane': Desaturated frosted moonstone-silver & twilight slate-plum with minimalist astrolabe arcs
  const whiteArcane = createThemedMotifMaps({
    kind: 'arcane',
    baseA: [198, 214, 224],
    baseB: [172, 192, 206],
    motifPrimary: [102, 130, 148],
    motifSecondary: [232, 242, 248],
    recessTint: [118, 142, 158],
    baseRoughnessByte: 74,
    motifRoughnessByte: 48,
    seed: 199.5,
    maxAnisotropy,
  });
  const blackArcane = createThemedMotifMaps({
    kind: 'arcane',
    baseA: [78, 66, 104],
    baseB: [54, 46, 76],
    motifPrimary: [158, 182, 198],
    motifSecondary: [194, 214, 226],
    recessTint: [34, 28, 52],
    baseRoughnessByte: 72,
    motifRoughnessByte: 46,
    seed: 211.9,
    maxAnisotropy,
  });
  const arcaneSet: ThemeSurfaceTextureSet = {
    ...EMPTY_SURFACE_SET,
    whitePieceMap: whiteArcane.map,
    whitePieceBumpMap: whiteArcane.bumpMap,
    whitePieceRoughnessMap: whiteArcane.roughnessMap,
    blackPieceMap: blackArcane.map,
    blackPieceBumpMap: blackArcane.bumpMap,
    blackPieceRoughnessMap: blackArcane.roughnessMap,
  };
  textureSetCache.set(surfaceKind, arcaneSet);
  return arcaneSet;
}
