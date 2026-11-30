// 3D Piece Readability Enhancer (Zero-Occlusion Model-Integrated Edition):
// 1. Option A — 4-Way Beveled Plinth Crest Plaques (front/back/left/right) hugging the stone base + faction color ring
// 2. Option B — Bone-Mounted Dorsal Heraldic Shield Emblem attached directly to the SkinnedMesh torso/spine bone
// 3. Sculpted 360° top silhouette crests + subtle height hierarchy (Pawn < Rook < Knight < Bishop < Queen < King)
// 4. Option C — 3-Mode floating overhead glyph badge ('off' | 'hover' | 'always', default 'hover' to eliminate clutter)
import * as THREE from 'three';

export type PieceType = 'pawn' | 'rook' | 'knight' | 'bishop' | 'queen' | 'king';
export type PieceBadgeMode = 'off' | 'hover' | 'always';

const BADGE_MODE_KEY = 'wizard_chess_piece_badge_mode';

export function getStoredBadgeMode(): PieceBadgeMode {
  try {
    const saved = localStorage.getItem(BADGE_MODE_KEY);
    if (saved === 'off' || saved === 'hover' || saved === 'always') return saved;
  } catch {
    // ignore
  }
  return 'hover'; // Default: hover/selected only so floating badges never overlap!
}

export function setStoredBadgeMode(mode: PieceBadgeMode): void {
  try {
    localStorage.setItem(BADGE_MODE_KEY, mode);
  } catch {
    // ignore
  }
}

export const PIECE_SCALE_HIERARCHY: Record<PieceType, number> = {
  pawn: 0.86,
  rook: 0.96,
  knight: 1.0,
  bishop: 1.02,
  queen: 1.05,
  king: 1.09,
};

const GLYPH_MAP: Record<PieceType, { w: string; b: string }> = {
  king: { w: '♔', b: '♚' },
  queen: { w: '♕', b: '♛' },
  rook: { w: '♖', b: '♜' },
  bishop: { w: '♗', b: '♝' },
  knight: { w: '♘', b: '♞' },
  pawn: { w: '♙', b: '♟' },
};

// Shared cached GPU materials (at most 12 per style across all 32 pieces)
const badgeMaterialCache = new Map<string, THREE.SpriteMaterial>();
const plinthPlaqueMatCache = new Map<string, THREE.MeshStandardMaterial>();
const dorsalShieldMatCache = new Map<string, THREE.MeshStandardMaterial>();
const factionRingMatCache = new Map<'w' | 'b', THREE.MeshStandardMaterial>();

// Shared procedural crest, plinth plaque & heraldic shield geometries (zero per-piece geometry allocations)
interface CrestGeoLibrary {
  ringSmall: THREE.TorusGeometry;
  ringMed: THREE.TorusGeometry;
  kingCrossV: THREE.BoxGeometry;
  kingCrossH: THREE.BoxGeometry;
  kingOrb: THREE.SphereGeometry;
  queenCone: THREE.ConeGeometry;
  queenGem: THREE.SphereGeometry;
  bishopFin: THREE.ExtrudeGeometry;
  bishopGem: THREE.OctahedronGeometry;
  rookMerlon: THREE.BoxGeometry;
  rookRing: THREE.CylinderGeometry;
  knightPlume: THREE.TubeGeometry;
  knightGem: THREE.OctahedronGeometry;
  baseFactionRing: THREE.TorusGeometry;
  plinthHousing: THREE.BoxGeometry;
  plinthFace: THREE.PlaneGeometry;
  dorsalShieldBack: THREE.ExtrudeGeometry;
  dorsalShieldFace: THREE.PlaneGeometry;
}

let sharedCrestGeos: CrestGeoLibrary | null = null;

function getCrestGeometries(): CrestGeoLibrary {
  if (sharedCrestGeos) return sharedCrestGeos;

  // Bishop beveled mitre blade
  const mitreShape = new THREE.Shape();
  mitreShape.moveTo(-0.075, 0);
  mitreShape.lineTo(0.075, 0);
  mitreShape.lineTo(0.04, 0.24);
  mitreShape.lineTo(0, 0.31);
  mitreShape.lineTo(-0.04, 0.24);
  mitreShape.closePath();
  const bishopFin = new THREE.ExtrudeGeometry(mitreShape, {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.008,
    bevelSegments: 2,
  });
  bishopFin.center();

  // Knight swept dorsal plume curve
  const plumeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.04, 0.14),
    new THREE.Vector3(0, 0.22, 0.02),
    new THREE.Vector3(0, 0.19, -0.15),
    new THREE.Vector3(0, 0.02, -0.24),
  ]);
  const knightPlume = new THREE.TubeGeometry(plumeCurve, 16, 0.036, 8, false);

  // Gothic heater-shield silhouette for Bone-Mounted Back Emblem
  const shieldShape = new THREE.Shape();
  shieldShape.moveTo(-0.115, 0.125);
  shieldShape.lineTo(0.115, 0.125);
  shieldShape.lineTo(0.115, -0.015);
  shieldShape.quadraticCurveTo(0.105, -0.115, 0, -0.16);
  shieldShape.quadraticCurveTo(-0.105, -0.115, -0.115, -0.015);
  shieldShape.closePath();
  const dorsalShieldBack = new THREE.ExtrudeGeometry(shieldShape, {
    depth: 0.026,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.009,
    bevelSegments: 2,
  });
  dorsalShieldBack.center();

  sharedCrestGeos = {
    ringSmall: new THREE.TorusGeometry(0.11, 0.018, 8, 20),
    ringMed: new THREE.TorusGeometry(0.155, 0.024, 10, 24),
    kingCrossV: new THREE.BoxGeometry(0.056, 0.34, 0.056),
    kingCrossH: new THREE.BoxGeometry(0.24, 0.056, 0.056),
    kingOrb: new THREE.SphereGeometry(0.068, 12, 10),
    queenCone: new THREE.ConeGeometry(0.036, 0.17, 6),
    queenGem: new THREE.SphereGeometry(0.028, 8, 8),
    bishopFin,
    bishopGem: new THREE.OctahedronGeometry(0.052, 0),
    rookMerlon: new THREE.BoxGeometry(0.085, 0.115, 0.085),
    rookRing: new THREE.CylinderGeometry(0.175, 0.185, 0.055, 16),
    knightPlume,
    knightGem: new THREE.OctahedronGeometry(0.044, 0),
    baseFactionRing: new THREE.TorusGeometry(0.415, 0.022, 8, 32),
    plinthHousing: new THREE.BoxGeometry(0.23, 0.16, 0.032),
    plinthFace: new THREE.PlaneGeometry(0.205, 0.138),
    dorsalShieldBack,
    dorsalShieldFace: new THREE.PlaneGeometry(0.205, 0.245),
  };

  return sharedCrestGeos;
}

function getFactionRingMaterial(color: 'w' | 'b'): THREE.MeshStandardMaterial {
  const cached = factionRingMatCache.get(color);
  if (cached) return cached;
  const mat = new THREE.MeshStandardMaterial({
    color: color === 'w' ? 0xf2e3be : 0x262d3d,
    emissive: color === 'w' ? 0x6e5318 : 0x3b4966,
    emissiveIntensity: color === 'w' ? 0.32 : 0.42,
    metalness: 0.72,
    roughness: 0.28,
  });
  factionRingMatCache.set(color, mat);
  return mat;
}

/**
 * High-contrast sculpted metallic-stone tablet CanvasTexture for the 4-way Plinth Crest plaques.
 */
function getPlinthPlaqueMaterial(
  type: PieceType,
  color: 'w' | 'b',
  maxAnisotropy = 4
): THREE.MeshStandardMaterial {
  const key = `${type}_${color}`;
  const cached = plinthPlaqueMatCache.get(key);
  if (cached) return cached;

  const w = 160;
  const h = 112;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    // Beveled stone-metal tablet backing
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    if (color === 'w') {
      bgGrad.addColorStop(0, '#f8f0dc');
      bgGrad.addColorStop(1, '#d9c89f');
    } else {
      bgGrad.addColorStop(0, '#272e3e');
      bgGrad.addColorStop(1, '#111520');
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Chiseled gold rim frame
    ctx.strokeStyle = color === 'w' ? '#8c6918' : '#e8c45e';
    ctx.lineWidth = 7;
    ctx.strokeRect(4, 4, w - 8, h - 8);

    // Subtle inner rivet groove
    ctx.strokeStyle = color === 'w' ? 'rgba(95, 68, 16, 0.42)' : 'rgba(245, 215, 110, 0.36)';
    ctx.lineWidth = 2;
    ctx.strokeRect(12, 12, w - 24, h - 24);

    // High-contrast embossed chess piece glyph
    const glyph = GLYPH_MAP[type][color];
    ctx.font = '700 72px "Segoe UI Symbol", "Apple Symbols", "Noto Sans Symbols 2", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (color === 'w') {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
      ctx.fillText(glyph, w / 2, h / 2 + 5);
      ctx.fillStyle = '#19140e';
      ctx.fillText(glyph, w / 2, h / 2 + 3);
    } else {
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(232, 196, 94, 0.92)';
      ctx.strokeText(glyph, w / 2, h / 2 + 3);
      ctx.fillStyle = '#fff5d8';
      ctx.fillText(glyph, w / 2, h / 2 + 3);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;

  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    metalness: 0.45,
    roughness: 0.34,
    emissive: color === 'w' ? 0x241d10 : 0x2d2412,
    emissiveIntensity: 0.28,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  plinthPlaqueMatCache.set(key, mat);
  return mat;
}

/**
 * High-contrast Gothic Heraldic Heater-Shield CanvasTexture for the Bone-Mounted Back Emblem.
 */
function getDorsalShieldMaterial(
  type: PieceType,
  color: 'w' | 'b',
  maxAnisotropy = 4
): THREE.MeshStandardMaterial {
  const key = `${type}_${color}`;
  const cached = dorsalShieldMatCache.get(key);
  if (cached) return cached;

  const w = 160;
  const h = 192;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, w, h);

    const traceShield = (inset: number) => {
      const l = 10 + inset;
      const r = w - 10 - inset;
      const t = 10 + inset;
      const midY = h * 0.54;
      const botY = h - 10 - inset;
      ctx.beginPath();
      ctx.moveTo(l, t);
      ctx.lineTo(r, t);
      ctx.lineTo(r, midY);
      ctx.quadraticCurveTo(r - 4, botY - 22, w / 2, botY);
      ctx.quadraticCurveTo(l + 4, botY - 22, l, midY);
      ctx.closePath();
    };

    // Shield enamel field
    const grad = ctx.createRadialGradient(w * 0.42, h * 0.32, 10, w / 2, h * 0.46, 110);
    if (color === 'w') {
      grad.addColorStop(0, '#fcf6e6');
      grad.addColorStop(1, '#d8c599');
    } else {
      grad.addColorStop(0, '#2c3548');
      grad.addColorStop(1, '#0f131d');
    }
    traceShield(0);
    ctx.fillStyle = grad;
    ctx.fill();

    // Metallic gold border
    ctx.lineWidth = 8;
    ctx.strokeStyle = color === 'w' ? '#9c751c' : '#ecc85c';
    ctx.stroke();

    // Subtle heraldic chevron accent
    traceShield(10);
    ctx.lineWidth = 2;
    ctx.strokeStyle = color === 'w' ? 'rgba(130, 94, 20, 0.42)' : 'rgba(245, 215, 110, 0.36)';
    ctx.stroke();

    // Crisp central chess emblem
    const glyph = GLYPH_MAP[type][color];
    ctx.font = '700 84px "Segoe UI Symbol", "Apple Symbols", "Noto Sans Symbols 2", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (color === 'w') {
      ctx.fillStyle = '#18130d';
      ctx.fillText(glyph, w / 2, h * 0.47);
    } else {
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(242, 208, 104, 0.92)';
      ctx.strokeText(glyph, w / 2, h * 0.47);
      ctx.fillStyle = '#fff6dc';
      ctx.fillText(glyph, w / 2, h * 0.47);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;

  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    alphaTest: 0.25,
    metalness: 0.42,
    roughness: 0.35,
    emissive: color === 'w' ? 0x261d0f : 0x312612,
    emissiveIntensity: 0.34,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  dorsalShieldMatCache.set(key, mat);
  return mat;
}

function getBadgeSpriteMaterial(
  type: PieceType,
  color: 'w' | 'b',
  maxAnisotropy = 4
): THREE.SpriteMaterial {
  const key = `${type}_${color}`;
  const cached = badgeMaterialCache.get(key);
  if (cached) return cached;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const cx = size / 2;
    const cy = size / 2;
    const r = 52;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(4, 6, 12, 0.55)';
    ctx.fill();
    ctx.restore();

    const grad = ctx.createRadialGradient(cx - 12, cy - 14, 6, cx, cy, r);
    if (color === 'w') {
      grad.addColorStop(0, '#fcf7e8');
      grad.addColorStop(1, '#dfd2b4');
    } else {
      grad.addColorStop(0, '#2a3040');
      grad.addColorStop(1, '#10141f');
    }

    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.lineWidth = 6;
    ctx.strokeStyle = color === 'w' ? '#9e781e' : '#e6c35c';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, r - 8, 0, Math.PI * 2);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = color === 'w' ? 'rgba(130, 96, 22, 0.35)' : 'rgba(245, 215, 110, 0.35)';
    ctx.stroke();

    const glyph = GLYPH_MAP[type][color];
    ctx.font = '700 68px "Segoe UI Symbol", "Apple Symbols", "Noto Sans Symbols 2", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (color === 'w') {
      ctx.fillStyle = '#181410';
      ctx.fillText(glyph, cx, cy + 4);
    } else {
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(245, 215, 110, 0.85)';
      ctx.strokeText(glyph, cx, cy + 4);
      ctx.fillStyle = '#fff5d6';
      ctx.fillText(glyph, cx, cy + 4);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;

  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    opacity: 0.94,
  });

  badgeMaterialCache.set(key, mat);
  return mat;
}

/**
 * Finds the best torso/spine/chest bone in a rigged GLB piece so the Dorsal Heraldic Shield
 * moves and swings naturally with Move & Attack skeletal animations without clipping.
 */
function findTorsoBone(root: THREE.Object3D, targetHeightY: number): THREE.Bone | null {
  const bones: THREE.Bone[] = [];
  root.traverse((obj) => {
    if ((obj as THREE.Bone).isBone) {
      bones.push(obj as THREE.Bone);
    }
  });
  if (bones.length === 0) return null;

  const preferred = bones.find((b) => /spine2|chest|upper.*spine|torso|upperbody/i.test(b.name));
  if (preferred) return preferred;

  const secondary = bones.find((b) => /spine|body|back|neck/i.test(b.name));
  if (secondary) return secondary;

  // Fallback: choose the bone closest in Y height to the piece's upper torso
  const tmpPos = new THREE.Vector3();
  let closest: THREE.Bone = bones[0];
  let bestDist = Infinity;
  for (const b of bones) {
    b.getWorldPosition(tmpPos);
    const d = Math.abs(tmpPos.y - targetHeightY);
    if (d < bestDist) {
      bestDist = d;
      closest = b;
    }
  }
  return closest;
}

/**
 * Enhances a cloned sculpted 3D chess piece with:
 * - Option A: 4-way beveled metallic-stone Plinth Crest Plaques (Front/Back/Left/Right) + faction ring
 * - Option B: Bone-mounted Dorsal Heraldic Shield Emblem locked to the torso bone
 * - 360°-distinct sculpted top crown/crest
 * - Option C: 3-mode floating overhead glyph badge ('off' | 'hover' | 'always')
 */
export function attachPieceReadability(params: {
  root: THREE.Object3D;
  type: PieceType;
  color: 'w' | 'b';
  goldMat: THREE.Material;
  steelMat: THREE.Material;
  glowMat: THREE.Material;
  badgeMode: PieceBadgeMode;
  maxAnisotropy?: number;
  minimalClassic?: boolean;
}): { badgeSprite: THREE.Sprite } {
  const {
    root,
    type,
    color,
    goldMat,
    steelMat,
    glowMat,
    badgeMode,
    maxAnisotropy = 4,
    minimalClassic = false,
  } = params;
  const geos = getCrestGeometries();

  // Compute exact unscaled local bounding box of the piece mesh
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const localTopY = Number.isFinite(box.max.y) && box.max.y > 0.2 ? box.max.y : 1.35;
  const backExtentZ = Number.isFinite(box.min.z) ? Math.abs(box.min.z) : 0.28;

  // Classic Staunton pieces already have unmistakable natural silhouettes; keep them pure & uncluttered!
  if (minimalClassic) {
    const badgeMat = getBadgeSpriteMaterial(type, color, maxAnisotropy);
    const badgeSprite = new THREE.Sprite(badgeMat);
    badgeSprite.name = `PieceGlyphBadge_${type}`;
    const badgeSize = type === 'pawn' ? 0.28 : type === 'king' || type === 'queen' ? 0.36 : 0.33;
    badgeSprite.scale.set(badgeSize, badgeSize, 1);
    badgeSprite.position.set(0, localTopY + 0.24, 0);
    badgeSprite.visible = badgeMode === 'always';
    badgeSprite.renderOrder = 6;
    root.add(badgeSprite);
    return { badgeSprite };
  }

  // 1. Sculpted 360° Silhouette Crest Group (sits flush at piece top)
  const crestGroup = new THREE.Group();
  crestGroup.name = `ReadabilityCrest_${type}`;
  crestGroup.position.set(0, localTopY - 0.03, 0);

  let crestExtraHeight = 0.08;
  const accentMat = color === 'w' ? goldMat : steelMat;

  if (type === 'king') {
    const circlet = new THREE.Mesh(geos.ringMed, goldMat);
    circlet.rotation.x = Math.PI / 2;
    crestGroup.add(circlet);

    const orb = new THREE.Mesh(geos.kingOrb, goldMat);
    orb.position.y = 0.06;
    crestGroup.add(orb);

    const vBar = new THREE.Mesh(geos.kingCrossV, goldMat);
    vBar.position.y = 0.25;
    vBar.castShadow = true;
    crestGroup.add(vBar);

    const hBar = new THREE.Mesh(geos.kingCrossH, goldMat);
    hBar.position.y = 0.30;
    hBar.castShadow = true;
    crestGroup.add(hBar);

    const jewel = new THREE.Mesh(geos.queenGem, glowMat);
    jewel.position.set(0, 0.30, 0);
    jewel.scale.setScalar(1.35);
    crestGroup.add(jewel);

    crestExtraHeight = 0.44;
  } else if (type === 'queen') {
    const circlet = new THREE.Mesh(geos.ringMed, goldMat);
    circlet.rotation.x = Math.PI / 2;
    crestGroup.add(circlet);

    const spikes = 6;
    for (let i = 0; i < spikes; i++) {
      const ang = (i / spikes) * Math.PI * 2;
      const rad = 0.145;
      const spire = new THREE.Mesh(geos.queenCone, goldMat);
      spire.position.set(Math.cos(ang) * rad, 0.11, Math.sin(ang) * rad);
      spire.rotation.z = -Math.cos(ang) * 0.22;
      spire.rotation.x = Math.sin(ang) * 0.22;
      spire.castShadow = true;
      crestGroup.add(spire);

      const tip = new THREE.Mesh(geos.queenGem, glowMat);
      tip.position.set(Math.cos(ang) * (rad + 0.025), 0.20, Math.sin(ang) * (rad + 0.025));
      crestGroup.add(tip);
    }
    crestExtraHeight = 0.26;
  } else if (type === 'bishop') {
    const collar = new THREE.Mesh(geos.ringSmall, goldMat);
    collar.rotation.x = Math.PI / 2;
    crestGroup.add(collar);

    const leftBlade = new THREE.Mesh(geos.bishopFin, goldMat);
    leftBlade.position.set(-0.045, 0.14, 0);
    leftBlade.rotation.z = 0.20;
    leftBlade.castShadow = true;
    crestGroup.add(leftBlade);

    const rightBlade = new THREE.Mesh(geos.bishopFin, goldMat);
    rightBlade.position.set(0.045, 0.14, 0);
    rightBlade.rotation.z = -0.20;
    rightBlade.castShadow = true;
    crestGroup.add(rightBlade);

    const gem = new THREE.Mesh(geos.bishopGem, glowMat);
    gem.position.set(0, 0.16, 0);
    crestGroup.add(gem);

    crestExtraHeight = 0.30;
  } else if (type === 'rook') {
    const parapet = new THREE.Mesh(geos.rookRing, accentMat);
    parapet.position.y = 0.02;
    parapet.castShadow = true;
    crestGroup.add(parapet);

    const merlonDirs = [
      [0.135, 0],
      [-0.135, 0],
      [0, 0.135],
      [0, -0.135],
    ];
    for (const [mx, mz] of merlonDirs) {
      const merlon = new THREE.Mesh(geos.rookMerlon, goldMat);
      merlon.position.set(mx, 0.095, mz);
      merlon.castShadow = true;
      crestGroup.add(merlon);
    }
    crestExtraHeight = 0.18;
  } else if (type === 'knight') {
    const plume = new THREE.Mesh(geos.knightPlume, goldMat);
    plume.position.set(0, -0.02, 0.04);
    plume.castShadow = true;
    crestGroup.add(plume);

    const clasp = new THREE.Mesh(geos.knightGem, glowMat);
    clasp.position.set(0, 0.19, 0.06);
    crestGroup.add(clasp);

    crestExtraHeight = 0.24;
  } else {
    const collar = new THREE.Mesh(geos.ringSmall, accentMat);
    collar.rotation.x = Math.PI / 2;
    collar.scale.setScalar(0.72);
    collar.position.y = -0.02;
    crestGroup.add(collar);
    crestExtraHeight = 0.06;
  }

  root.add(crestGroup);

  // 2. Option A — 4-Way Beveled Plinth Crest Plaques (Front/Back/Left/Right) + Faction Color Base Ring
  // Sits flush around the pedestal near the board surface — ZERO occlusion of pieces behind!
  const plinthGroup = new THREE.Group();
  plinthGroup.name = `PlinthCrestGroup_${type}`;

  const factionRing = new THREE.Mesh(
    geos.baseFactionRing,
    type === 'king' || type === 'queen' ? goldMat : getFactionRingMaterial(color)
  );
  factionRing.rotation.x = Math.PI / 2;
  factionRing.position.y = 0.028;
  if (type === 'king') factionRing.scale.setScalar(1.06);
  else if (type === 'queen') factionRing.scale.setScalar(1.03);
  plinthGroup.add(factionRing);

  const plaqueMat = getPlinthPlaqueMaterial(type, color, maxAnisotropy);
  const plaqueRadius = type === 'king' ? 0.435 : type === 'queen' ? 0.425 : 0.415;
  const plaqueY = 0.105;
  const plaqueTiltUp = -0.46; // Tilted ~26° upward so player sees it clearly from rear & overhead

  for (let dirIdx = 0; dirIdx < 4; dirIdx++) {
    const yaw = (dirIdx * Math.PI) / 2;
    const plaquePivot = new THREE.Group();
    plaquePivot.position.set(Math.sin(yaw) * plaqueRadius, plaqueY, Math.cos(yaw) * plaqueRadius);
    plaquePivot.rotation.set(0, yaw, 0);

    const plaqueTilt = new THREE.Group();
    plaqueTilt.rotation.x = plaqueTiltUp;

    const housing = new THREE.Mesh(geos.plinthHousing, goldMat);
    housing.castShadow = false;
    housing.receiveShadow = true;
    plaqueTilt.add(housing);

    const face = new THREE.Mesh(geos.plinthFace, plaqueMat);
    face.position.z = 0.017;
    plaqueTilt.add(face);

    plaquePivot.add(plaqueTilt);
    plinthGroup.add(plaquePivot);
  }

  root.add(plinthGroup);

  // 3. Option B — Bone-Mounted Dorsal Heraldic Shield Emblem on the Piece's Back
  // In local piece space, +Z is front and -Z is back (facing the player directly!)
  const torsoY = localTopY * (type === 'pawn' ? 0.56 : type === 'knight' ? 0.54 : 0.57);
  const dorsalZ = -Math.max(0.20, Math.min(0.36, backExtentZ * 0.72 + 0.03));

  const shieldGroup = new THREE.Group();
  shieldGroup.name = `DorsalShield_${type}`;

  const shieldScale = type === 'pawn' ? 0.86 : type === 'king' || type === 'queen' ? 1.12 : 1.0;
  const shieldBackMesh = new THREE.Mesh(geos.dorsalShieldBack, goldMat);
  shieldBackMesh.scale.setScalar(shieldScale);
  shieldBackMesh.castShadow = true;
  shieldGroup.add(shieldBackMesh);

  const shieldFaceMesh = new THREE.Mesh(
    geos.dorsalShieldFace,
    getDorsalShieldMaterial(type, color, maxAnisotropy)
  );
  shieldFaceMesh.scale.setScalar(shieldScale);
  shieldFaceMesh.position.z = 0.022 * shieldScale;
  shieldGroup.add(shieldFaceMesh);

  const torsoBone = findTorsoBone(root, torsoY);
  if (torsoBone) {
    root.updateMatrixWorld(true);
    // Compute exact desired root-space transform (back of torso, facing -Z toward player)
    const desiredWorldPos = new THREE.Vector3(0, torsoY, dorsalZ);
    const desiredWorldQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(-0.12, Math.PI, 0, 'YXZ')
    );

    const boneWorldPos = new THREE.Vector3();
    const boneWorldQuat = new THREE.Quaternion();
    const boneWorldScale = new THREE.Vector3();
    torsoBone.matrixWorld.decompose(boneWorldPos, boneWorldQuat, boneWorldScale);

    // Convert desired root-space position/orientation cleanly into bone-local space
    const invBoneMatrix = torsoBone.matrixWorld.clone().invert();
    const localPos = desiredWorldPos.clone().applyMatrix4(invBoneMatrix);
    const localQuat = boneWorldQuat.clone().invert().multiply(desiredWorldQuat);

    shieldGroup.position.copy(localPos);
    shieldGroup.quaternion.copy(localQuat);
    const invSx = Math.abs(boneWorldScale.x) > 1e-4 ? 1 / boneWorldScale.x : 1;
    const invSy = Math.abs(boneWorldScale.y) > 1e-4 ? 1 / boneWorldScale.y : 1;
    const invSz = Math.abs(boneWorldScale.z) > 1e-4 ? 1 / boneWorldScale.z : 1;
    shieldGroup.scale.set(invSx, invSy, invSz);
    torsoBone.add(shieldGroup);
  } else {
    shieldGroup.position.set(0, torsoY, dorsalZ);
    shieldGroup.rotation.set(-0.12, Math.PI, 0, 'YXZ');
    root.add(shieldGroup);
  }

  // 4. Option C — 3-Mode Camera-Facing Overhead Glyph Badge ('off' | 'hover' | 'always')
  const badgeMat = getBadgeSpriteMaterial(type, color, maxAnisotropy);
  const badgeSprite = new THREE.Sprite(badgeMat);
  badgeSprite.name = `PieceGlyphBadge_${type}`;
  const badgeSize = type === 'pawn' ? 0.30 : type === 'king' || type === 'queen' ? 0.38 : 0.35;
  badgeSprite.scale.set(badgeSize, badgeSize, 1);
  badgeSprite.position.set(0, localTopY + crestExtraHeight + 0.22, 0);
  badgeSprite.visible = badgeMode === 'always';
  badgeSprite.renderOrder = 6;
  root.add(badgeSprite);

  return { badgeSprite };
}
