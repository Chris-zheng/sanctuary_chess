// Modular 3D Chess Piece Set Registry & Museum-Grade Procedural Classic Staunton Models
// Built with split-normal crisp turned edges, architectural groove inlays, contact-shadow grounding,
// and unmistakable silhouette readability on every camera angle and lighting theme.
import * as THREE from 'three';
import type { PieceType } from '../vfx/pieceReadability';

export type PieceSetId = 'classic_staunton' | 'wizard_statue';

export interface PieceSetConfig {
  id: PieceSetId;
  name: string;
  englishName: string;
  subtitle: string;
  englishSubtitle: string;
  usesGothicReadabilityOverlays: boolean;
}

export const PIECE_SETS: PieceSetConfig[] = [
  {
    id: 'classic_staunton',
    name: '经典传统棋子',
    englishName: 'Classic Staunton',
    subtitle: '清晰剪影 · 零混淆实战',
    englishSubtitle: 'Crisp tournament silhouettes',
    usesGothicReadabilityOverlays: false,
  },
  {
    id: 'wizard_statue',
    name: '圣殿巫师雕像',
    englishName: 'Wizard Statues',
    subtitle: '哥特骨骼石雕 · 奇幻挥砍',
    englishSubtitle: 'Rigged Gothic statues',
    usesGothicReadabilityOverlays: true,
  },
];

const PIECE_SET_STORAGE_KEY = 'wizard_chess_piece_set_v2';

export function getPieceSetById(id: string | null | undefined): PieceSetConfig {
  return PIECE_SETS.find((s) => s.id === id) || PIECE_SETS[0];
}

export function getStoredPieceSetId(): PieceSetId {
  try {
    const saved = localStorage.getItem(PIECE_SET_STORAGE_KEY);
    if (saved === 'classic_staunton' || saved === 'wizard_statue') {
      return saved;
    }
  } catch {
    // ignore
  }
  return 'classic_staunton';
}

export function setStoredPieceSetId(id: PieceSetId): void {
  try {
    localStorage.setItem(PIECE_SET_STORAGE_KEY, id);
  } catch {
    // ignore
  }
}

export interface StauntonMaterials {
  primary: THREE.Material;
  trim: THREE.Material;
  groove: THREE.Material;
  felt: THREE.Material;
  accent: THREE.Material;
}

type MatSlot = 'primary' | 'trim' | 'groove' | 'felt' | 'accent' | 'shadow';

const LATHE_SEGMENTS = 44;

let sharedContactShadowMat: THREE.MeshBasicMaterial | null = null;

function getContactShadowMaterial(): THREE.MeshBasicMaterial {
  if (sharedContactShadowMat) return sharedContactShadowMat;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.14, size / 2, size / 2, size * 0.5);
    grad.addColorStop(0.0, 'rgba(6, 8, 12, 0.72)');
    grad.addColorStop(0.58, 'rgba(6, 8, 12, 0.44)');
    grad.addColorStop(0.80, 'rgba(6, 8, 12, 0.16)');
    grad.addColorStop(1.0, 'rgba(6, 8, 12, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  sharedContactShadowMat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  return sharedContactShadowMat;
}

/**
 * Builds a LatheGeometry with automatic split-normal hard creases whenever consecutive
 * 2D profile segments bend sharper than `creaseAngleDeg`, so turned collars, stepped plinths,
 * and crown lips catch crisp specular & shadow edges instead of blurry averaged shading.
 */
function makeCrispLathe(
  profile: Array<[number, number]>,
  segments = LATHE_SEGMENTS,
  creaseAngleDeg = 32
): THREE.LatheGeometry {
  const cosThreshold = Math.cos((creaseAngleDeg * Math.PI) / 180);
  const rawPts = profile.map(([r, y]) => new THREE.Vector2(Math.max(0.0002, r), y));
  const splitPts: THREE.Vector2[] = [];

  for (let i = 0; i < rawPts.length; i++) {
    const curr = rawPts[i];
    splitPts.push(curr.clone());
    if (i > 0 && i < rawPts.length - 1) {
      const prev = rawPts[i - 1];
      const next = rawPts[i + 1];
      const d1 = new THREE.Vector2().subVectors(curr, prev);
      const d2 = new THREE.Vector2().subVectors(next, curr);
      const l1 = d1.length();
      const l2 = d2.length();
      if (l1 > 1e-5 && l2 > 1e-5) {
        d1.divideScalar(l1);
        d2.divideScalar(l2);
        const dot = d1.dot(d2);
        if (dot < cosThreshold) {
          // Tiny micro-offset creates a clean normal break with zero visible gap
          splitPts.push(
            new THREE.Vector2(
              Math.max(0.0002, curr.x + d2.x * 0.0006),
              curr.y + d2.y * 0.0006
            )
          );
        }
      }
    }
  }

  const geo = new THREE.LatheGeometry(splitPts, segments);
  geo.computeVertexNormals();
  return geo;
}

function tagSlot(mesh: THREE.Mesh, slot: MatSlot): THREE.Mesh {
  mesh.userData.matSlot = slot;
  mesh.castShadow = slot !== 'felt' && slot !== 'shadow';
  mesh.receiveShadow = slot !== 'shadow';
  return mesh;
}

function addRing(
  group: THREE.Group,
  radius: number,
  tube: number,
  y: number,
  mat: THREE.Material,
  slot: MatSlot
): void {
  const geo = new THREE.TorusGeometry(radius, tube, 12, 40);
  const mesh = tagSlot(new THREE.Mesh(geo, mat), slot);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.y = y;
  group.add(mesh);
}

function addBaseFoundation(
  group: THREE.Group,
  baseRadius: number,
  plinthGrooveY: number,
  plinthGrooveR: number,
  trimRingY: number,
  trimRingR: number,
  mats: StauntonMaterials
): void {
  // Soft radial AO contact shadow grounding the piece firmly onto the board square
  const shadowGeo = new THREE.CircleGeometry(baseRadius * 1.28, 32);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMesh = tagSlot(new THREE.Mesh(shadowGeo, getContactShadowMaterial()), 'shadow');
  shadowMesh.position.y = 0.004;
  shadowMesh.renderOrder = 2;
  group.add(shadowMesh);

  // Weighted billiard-green felt pad flush at y = 0
  const feltGeo = new THREE.CylinderGeometry(baseRadius * 0.995, baseRadius * 1.005, 0.026, 36);
  const feltMesh = tagSlot(new THREE.Mesh(feltGeo, mats.felt), 'felt');
  feltMesh.position.y = 0.013;
  group.add(feltMesh);

  // Crisp contrasting base foot rim ring right above the felt (cuts the base cleanly off any square!)
  addRing(group, baseRadius * 0.985, 0.011, 0.032, mats.groove, 'groove');

  // Turned recessed architectural plinth line + brushed metallic accent ring
  addRing(group, plinthGrooveR, 0.0095, plinthGrooveY, mats.groove, 'groove');
  addRing(group, trimRingR, 0.0125, trimRingY, mats.trim, 'trim');
}

function buildPawn(mats: StauntonMaterials): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Staunton_pawn';
  addBaseFoundation(g, 0.33, 0.112, 0.308, 0.162, 0.268, mats);

  const bodyGeo = makeCrispLathe([
    [0.001, 0.026],
    [0.33, 0.026],
    [0.33, 0.072],
    [0.312, 0.105],
    [0.295, 0.125],
    [0.262, 0.155],
    [0.285, 0.185],
    [0.282, 0.205],
    [0.242, 0.238],
    [0.194, 0.35],
    [0.144, 0.57],
    [0.12, 0.715],
    [0.198, 0.742],
    [0.205, 0.772],
    [0.142, 0.798],
    [0.108, 0.822],
    [0.001, 0.822],
  ]);
  g.add(tagSlot(new THREE.Mesh(bodyGeo, mats.primary), 'primary'));

  // Crisp neck collar line right beneath the pawn's spherical head
  addRing(g, 0.196, 0.010, 0.758, mats.groove, 'groove');
  addRing(g, 0.126, 0.009, 0.816, mats.trim, 'trim');

  // Iconic clean spherical pawn head
  const headGeo = new THREE.SphereGeometry(0.184, 32, 24);
  const head = tagSlot(new THREE.Mesh(headGeo, mats.primary), 'primary');
  head.position.y = 0.965;
  g.add(head);

  return g;
}

function buildRook(mats: StauntonMaterials): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Staunton_rook';
  addBaseFoundation(g, 0.368, 0.118, 0.344, 0.172, 0.302, mats);

  const bodyGeo = makeCrispLathe([
    [0.001, 0.026],
    [0.368, 0.026],
    [0.368, 0.082],
    [0.346, 0.114],
    [0.326, 0.138],
    [0.295, 0.168],
    [0.316, 0.20],
    [0.312, 0.218],
    [0.266, 0.262],
    [0.234, 0.43],
    [0.208, 0.72],
    [0.196, 0.875],
    [0.246, 0.915],
    [0.296, 0.955],
    [0.302, 1.075],
    [0.208, 1.075],
    [0.208, 0.985],
    [0.001, 0.985],
  ]);
  g.add(tagSlot(new THREE.Mesh(bodyGeo, mats.primary), 'primary'));

  // Recessed darker inner parapet floor + crisp crossed masonry grooves so overhead view pops
  const floorGeo = new THREE.CylinderGeometry(0.204, 0.204, 0.018, 32);
  const floorMesh = tagSlot(new THREE.Mesh(floorGeo, mats.groove), 'groove');
  floorMesh.position.y = 0.996;
  g.add(floorMesh);

  for (const rot of [0, Math.PI / 2]) {
    const seam = tagSlot(new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.008, 0.014), mats.trim), 'trim');
    seam.position.y = 1.008;
    seam.rotation.y = rot;
    g.add(seam);
  }

  // Twin masonry collar lines beneath the parapet + crisp inner turret rim ring
  addRing(g, 0.246, 0.0115, 0.916, mats.trim, 'trim');
  addRing(g, 0.298, 0.010, 0.962, mats.groove, 'groove');
  addRing(g, 0.214, 0.0105, 1.076, mats.trim, 'trim');

  // 6 beveled architectural castle merlons with coping-stone top lines & cornice trim
  const merlonShape = new THREE.Shape();
  merlonShape.moveTo(-0.072, 0);
  merlonShape.lineTo(0.072, 0);
  merlonShape.lineTo(0.068, 0.155);
  merlonShape.lineTo(-0.068, 0.155);
  merlonShape.closePath();

  const merlonGeo = new THREE.ExtrudeGeometry(merlonShape, {
    depth: 0.088,
    bevelEnabled: true,
    bevelThickness: 0.014,
    bevelSize: 0.012,
    bevelSegments: 2,
  });
  merlonGeo.translate(0, 0, -0.044);
  merlonGeo.computeVertexNormals();

  // Crisp top coping cap plate & recessed cornice underline for each merlon
  const merlonCapGeo = new THREE.BoxGeometry(0.158, 0.018, 0.114);
  const merlonCorniceGeo = new THREE.BoxGeometry(0.156, 0.012, 0.112);
  const merlonRibGeo = new THREE.BoxGeometry(0.016, 0.145, 0.016);

  const merlonCount = 6;
  for (let i = 0; i < merlonCount; i++) {
    const ang = (i / merlonCount) * Math.PI * 2;
    const rad = 0.25;
    const mx = Math.sin(ang) * rad;
    const mz = Math.cos(ang) * rad;

    const merlon = tagSlot(new THREE.Mesh(merlonGeo, mats.primary), 'primary');
    merlon.position.set(mx, 1.072, mz);
    merlon.rotation.y = ang;
    g.add(merlon);

    // Contrasting coping-stone top rim highlights all 6 battlements from overhead & player view
    const cap = tagSlot(new THREE.Mesh(merlonCapGeo, mats.trim), 'trim');
    cap.position.set(mx, 1.242, mz);
    cap.rotation.y = ang;
    g.add(cap);

    const cornice = tagSlot(new THREE.Mesh(merlonCorniceGeo, mats.groove), 'groove');
    cornice.position.set(mx, 1.224, mz);
    cornice.rotation.y = ang;
    g.add(cornice);

    // Subtle outer vertical masonry highlight rib on the exterior merlon face
    const rib = tagSlot(new THREE.Mesh(merlonRibGeo, mats.groove), 'groove');
    rib.position.set(Math.sin(ang) * (rad + 0.056), 1.148, Math.cos(ang) * (rad + 0.056));
    rib.rotation.y = ang;
    g.add(rib);
  }

  return g;
}

function buildKnight(mats: StauntonMaterials): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Staunton_knight';
  addBaseFoundation(g, 0.368, 0.118, 0.344, 0.172, 0.302, mats);

  // Crisp turned circular pedestal base + double-stepped neck collar
  const baseGeo = makeCrispLathe([
    [0.001, 0.026],
    [0.368, 0.026],
    [0.368, 0.082],
    [0.346, 0.114],
    [0.326, 0.138],
    [0.295, 0.168],
    [0.316, 0.20],
    [0.312, 0.218],
    [0.268, 0.268],
    [0.236, 0.342],
    [0.264, 0.376],
    [0.260, 0.402],
    [0.215, 0.432],
    [0.001, 0.432],
  ]);
  g.add(tagSlot(new THREE.Mesh(baseGeo, mats.primary), 'primary'));

  // Crisp twin neck bridle collar bands
  addRing(g, 0.262, 0.011, 0.388, mats.trim, 'trim');
  addRing(g, 0.228, 0.0095, 0.422, mats.groove, 'groove');

  // Sculpted Staunton horse head & arched muscular neck profile (snout faces +Z)
  const horseShape = new THREE.Shape();
  horseShape.moveTo(-0.185, 0.395); // Back base of neck
  horseShape.bezierCurveTo(-0.27, 0.56, -0.28, 0.85, -0.185, 1.09); // Sweeping arched nape
  horseShape.bezierCurveTo(-0.135, 1.23, -0.05, 1.33, 0.045, 1.36); // Crown / poll
  horseShape.lineTo(0.118, 1.29); // Sculpted forehead brow
  horseShape.bezierCurveTo(0.22, 1.22, 0.32, 1.07, 0.38, 0.935); // Nose bridge to muzzle
  horseShape.bezierCurveTo(0.40, 0.87, 0.37, 0.80, 0.305, 0.785); // Snout & nostril line
  horseShape.bezierCurveTo(0.25, 0.775, 0.20, 0.805, 0.16, 0.855); // Lower lip / chin
  horseShape.bezierCurveTo(0.115, 0.905, 0.068, 0.88, 0.082, 0.795); // Sharp jaw tuck
  horseShape.bezierCurveTo(0.125, 0.675, 0.205, 0.54, 0.195, 0.395); // Proud chest curve
  horseShape.closePath();

  const headGeo = new THREE.ExtrudeGeometry(horseShape, {
    depth: 0.175,
    bevelEnabled: true,
    bevelThickness: 0.048,
    bevelSize: 0.036,
    bevelSegments: 2, // Faceted 2-segment chamfer creates crisp carved marble/wood edge lines!
    curveSegments: 22,
  });
  headGeo.translate(0, 0, -0.0875);
  headGeo.rotateY(-Math.PI / 2);
  headGeo.computeVertexNormals();
  g.add(tagSlot(new THREE.Mesh(headGeo, mats.primary), 'primary'));

  // High-relief sculpted mane crest running down the arched nape
  const maneShape = new THREE.Shape();
  maneShape.moveTo(-0.18, 0.42);
  maneShape.bezierCurveTo(-0.30, 0.58, -0.33, 0.87, -0.22, 1.15);
  maneShape.bezierCurveTo(-0.15, 1.30, -0.04, 1.39, 0.045, 1.38);
  maneShape.lineTo(-0.04, 1.26);
  maneShape.bezierCurveTo(-0.16, 1.08, -0.20, 0.78, -0.13, 0.44);
  maneShape.closePath();

  const maneGeo = new THREE.ExtrudeGeometry(maneShape, {
    depth: 0.068,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.015,
    bevelSegments: 2,
    curveSegments: 18,
  });
  maneGeo.translate(0, 0, -0.034);
  maneGeo.rotateY(-Math.PI / 2);
  maneGeo.computeVertexNormals();
  g.add(tagSlot(new THREE.Mesh(maneGeo, mats.primary), 'primary'));

  // Delicate architectural spine inlay along the mane ridge so the Knight reads razor-sharp from behind!
  const maneEdgeShape = new THREE.Shape();
  maneEdgeShape.moveTo(-0.24, 0.48);
  maneEdgeShape.bezierCurveTo(-0.32, 0.64, -0.34, 0.90, -0.23, 1.16);
  maneEdgeShape.bezierCurveTo(-0.16, 1.31, -0.06, 1.39, 0.02, 1.385);
  maneEdgeShape.lineTo(0.0, 1.355);
  maneEdgeShape.bezierCurveTo(-0.09, 1.345, -0.17, 1.24, -0.21, 1.12);
  maneEdgeShape.bezierCurveTo(-0.295, 0.89, -0.285, 0.65, -0.21, 0.48);
  maneEdgeShape.closePath();

  const maneEdgeGeo = new THREE.ExtrudeGeometry(maneEdgeShape, {
    depth: 0.024,
    bevelEnabled: false,
    curveSegments: 16,
  });
  maneEdgeGeo.translate(0, 0, -0.012);
  maneEdgeGeo.rotateY(-Math.PI / 2);
  maneEdgeGeo.computeVertexNormals();
  g.add(tagSlot(new THREE.Mesh(maneEdgeGeo, mats.groove), 'groove'));

  // Paired alert sculpted leaf-shaped horse ears with crisp outer rim edge-line & recessed inner ear cup
  const earShape = new THREE.Shape();
  earShape.moveTo(0, 0);
  earShape.bezierCurveTo(0.046, 0.025, 0.048, 0.11, 0.008, 0.175);
  earShape.lineTo(0, 0.185);
  earShape.lineTo(-0.008, 0.175);
  earShape.bezierCurveTo(-0.048, 0.11, -0.046, 0.025, 0, 0);
  earShape.closePath();

  const earBodyGeo = new THREE.ExtrudeGeometry(earShape, {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.010,
    bevelSize: 0.008,
    bevelSegments: 2,
    curveSegments: 14,
  });
  earBodyGeo.translate(0, 0, -0.016);
  earBodyGeo.computeVertexNormals();

  // Thin crisp outer silhouette edge-line tracing the pointed ear perimeter (reads from front & back!)
  const earRimGeo = new THREE.ExtrudeGeometry(earShape, {
    depth: 0.016,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.009,
    bevelSegments: 1,
    curveSegments: 14,
  });
  earRimGeo.translate(0, 0, -0.008);
  earRimGeo.computeVertexNormals();

  // Recessed dark concave inner ear contour on the front face of each ear
  const earInnerGeo = new THREE.ExtrudeGeometry(earShape, {
    depth: 0.014,
    bevelEnabled: false,
    curveSegments: 12,
  });
  earInnerGeo.scale(0.56, 0.68, 1.0);
  earInnerGeo.translate(0, 0.024, 0.016);
  earInnerGeo.computeVertexNormals();

  for (const side of [-1, 1]) {
    const earGroup = new THREE.Group();
    earGroup.position.set(side * 0.072, 1.305, 0.015);
    earGroup.rotation.z = -side * 0.22;
    earGroup.rotation.x = 0.20;
    earGroup.rotation.y = side * 0.24;

    earGroup.add(tagSlot(new THREE.Mesh(earBodyGeo, mats.primary), 'primary'));

    const earRim = tagSlot(new THREE.Mesh(earRimGeo, mats.trim), 'trim');
    earRim.scale.set(1.06, 1.03, 1.0);
    earRim.position.set(0, -0.002, -0.010);
    earGroup.add(earRim);

    const earInner = tagSlot(new THREE.Mesh(earInnerGeo, mats.groove), 'groove');
    earGroup.add(earInner);

    g.add(earGroup);
  }

  // Crisp poll / forehead brow line linking the twin ears so the crown of the head reads sharply
  const browCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.078, 1.328, 0.045),
    new THREE.Vector3(0.0, 1.345, 0.088),
    new THREE.Vector3(0.078, 1.328, 0.045),
  ]);
  const browLine = tagSlot(
    new THREE.Mesh(new THREE.TubeGeometry(browCurve, 16, 0.009, 8, false), mats.trim),
    'trim'
  );
  g.add(browLine);

  // Sculpted bridle cheek-line & metallic eye/nostril accents so the face pops from side & front
  const eyeGeo = new THREE.SphereGeometry(0.024, 12, 10);
  const nostrilGeo = new THREE.SphereGeometry(0.016, 10, 8);
  const bridleGeo = new THREE.BoxGeometry(0.245, 0.018, 0.024);
  const bridle = tagSlot(new THREE.Mesh(bridleGeo, mats.groove), 'groove');
  bridle.position.set(0, 0.955, 0.265);
  bridle.rotation.x = 0.48;
  g.add(bridle);

  for (const side of [-1, 1]) {
    const eye = tagSlot(new THREE.Mesh(eyeGeo, mats.trim), 'trim');
    eye.position.set(side * 0.118, 1.175, 0.128);
    g.add(eye);

    const nostril = tagSlot(new THREE.Mesh(nostrilGeo, mats.groove), 'groove');
    nostril.position.set(side * 0.092, 0.875, 0.342);
    g.add(nostril);
  }

  return g;
}

function buildBishop(mats: StauntonMaterials): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Staunton_bishop';
  addBaseFoundation(g, 0.358, 0.116, 0.334, 0.168, 0.292, mats);

  // Lower Staunton column + crisp flared collar flange
  const stemGeo = makeCrispLathe([
    [0.001, 0.026],
    [0.358, 0.026],
    [0.358, 0.080],
    [0.336, 0.112],
    [0.318, 0.135],
    [0.286, 0.166],
    [0.306, 0.198],
    [0.302, 0.216],
    [0.256, 0.265],
    [0.205, 0.44],
    [0.150, 0.78],
    [0.132, 0.955],
    [0.232, 0.992],
    [0.238, 1.028],
    [0.154, 1.064],
    [0.001, 1.064],
  ]);
  g.add(tagSlot(new THREE.Mesh(stemGeo, mats.primary), 'primary'));

  // Crisp double collar bands beneath the mitre
  addRing(g, 0.234, 0.0115, 1.010, mats.trim, 'trim');
  addRing(g, 0.162, 0.010, 1.064, mats.groove, 'groove');

  // Sculpted Teardrop Mitre Head with a REAL physically carved oblique Staunton cleft (zero protruding board!)
  const mitreProfile: Array<[number, number]> = [
    [0.001, 1.062],
    [0.154, 1.062],
    [0.166, 1.095],
    [0.184, 1.135],
    [0.204, 1.182],
    [0.216, 1.232],
    [0.218, 1.280],
    [0.209, 1.330],
    [0.191, 1.380],
    [0.164, 1.430],
    [0.128, 1.476],
    [0.086, 1.518],
    [0.048, 1.550],
    [0.001, 1.568],
  ];

  const mitreRadiusAtY = (y: number): number => {
    for (let i = 1; i < mitreProfile.length; i++) {
      const [r0, y0] = mitreProfile[i - 1];
      const [r1, y1] = mitreProfile[i];
      if (y >= y0 && y <= y1) {
        const t = (y - y0) / Math.max(1e-5, y1 - y0);
        return r0 + (r1 - r0) * t;
      }
    }
    return 0.16;
  };

  // Densify the mitre profile vertically so the carved oblique cleft is crisp and smooth
  const denseMitrePts: THREE.Vector2[] = [];
  for (let i = 0; i < mitreProfile.length; i++) {
    denseMitrePts.push(new THREE.Vector2(mitreProfile[i][0], mitreProfile[i][1]));
    if (i > 0 && i < mitreProfile.length - 1) {
      const [r0, y0] = mitreProfile[i];
      const [r1, y1] = mitreProfile[i + 1];
      denseMitrePts.push(new THREE.Vector2((r0 + r1) * 0.5, (y0 + y1) * 0.5));
    }
  }
  const mitreGeo = new THREE.LatheGeometry(denseMitrePts, 52);

  // Carve the classic oblique Staunton liturgical notch cleanly into the +X upper face of the mitre
  const mPos = mitreGeo.attributes.position;
  for (let i = 0; i < mPos.count; i++) {
    const vx = mPos.getX(i);
    const vy = mPos.getY(i);
    const vz = mPos.getZ(i);
    const rad = Math.hypot(vx, vz);
    if (rad > 0.02 && vx > 0.0 && vy > 1.15 && vy < 1.52) {
      const planeDist = (vy - 1.325) - 0.82 * (vx - 0.065);
      const halfWidth = 0.036;
      if (Math.abs(planeDist) < halfWidth) {
        const t = 1.0 - Math.abs(planeDist) / halfWidth;
        const sideFade = Math.min(1.0, vx / 0.085);
        const carveMul = 1.0 - 0.46 * Math.pow(t, 1.35) * sideFade;
        mPos.setX(i, vx * carveMul);
        mPos.setZ(i, vz * carveMul);
      }
    }
  }
  mPos.needsUpdate = true;
  mitreGeo.computeVertexNormals();
  g.add(tagSlot(new THREE.Mesh(mitreGeo, mats.primary), 'primary'));

  // Flush curved recessed groove line nestled INSIDE the carved oblique cleft + delicate upper-lip trim
  const cleftInnerPts: THREE.Vector3[] = [];
  const cleftRimPts: THREE.Vector3[] = [];
  const cleftSteps = 18;
  for (let i = 0; i <= cleftSteps; i++) {
    const u = i / cleftSteps;
    const ang = -Math.PI * 0.42 + u * Math.PI * 0.84; // Wraps cleanly across the +X face only
    let y = 1.34;
    let r = mitreRadiusAtY(y);
    for (let iter = 0; iter < 3; iter++) {
      const xGuess = Math.cos(ang) * r;
      y = Math.max(1.16, Math.min(1.49, 1.325 + 0.82 * (xGuess - 0.065)));
      r = mitreRadiusAtY(y);
    }
    const rInner = r * 0.72;
    cleftInnerPts.push(new THREE.Vector3(Math.cos(ang) * rInner, y, Math.sin(ang) * rInner));
    const yLip = Math.min(1.515, y + 0.028);
    const rLip = mitreRadiusAtY(yLip) * 1.005;
    cleftRimPts.push(new THREE.Vector3(Math.cos(ang) * rLip, yLip, Math.sin(ang) * rLip));
  }

  const cleftDarkTube = tagSlot(
    new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cleftInnerPts), 22, 0.015, 8, false),
      mats.groove
    ),
    'groove'
  );
  g.add(cleftDarkTube);

  const cleftLipTube = tagSlot(
    new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cleftRimPts), 22, 0.0075, 8, false),
      mats.trim
    ),
    'trim'
  );
  g.add(cleftLipTube);

  // Flush curved front & back liturgical mitre braids (hugs the teardrop profile, visible from every angle!)
  for (const zSign of [-1, 1]) {
    const braidPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 10; i++) {
      const y = 1.088 + (i / 10) * (1.542 - 1.088);
      const r = mitreRadiusAtY(y) * 1.006;
      braidPts.push(new THREE.Vector3(0, y, zSign * r));
    }
    const braid = tagSlot(
      new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(braidPts), 20, 0.0075, 8, false),
        mats.trim
      ),
      'trim'
    );
    g.add(braid);
  }

  // Stepped finial collar + spherical mitre pip encircled by a crisp equatorial trim ring
  addRing(g, 0.064, 0.010, 1.556, mats.trim, 'trim');
  const orbGeo = new THREE.SphereGeometry(0.074, 22, 16);
  const orb = tagSlot(new THREE.Mesh(orbGeo, mats.primary), 'primary');
  orb.position.y = 1.622;
  g.add(orb);
  addRing(g, 0.074, 0.0065, 1.622, mats.trim, 'trim');

  return g;
}

function buildQueen(mats: StauntonMaterials): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Staunton_queen';
  addBaseFoundation(g, 0.386, 0.122, 0.360, 0.178, 0.316, mats);

  // Regal sweeping Staunton column + crisp double collar + flared coronet cup
  const bodyGeo = makeCrispLathe([
    [0.001, 0.026],
    [0.386, 0.026],
    [0.386, 0.086],
    [0.362, 0.118],
    [0.342, 0.144],
    [0.310, 0.178],
    [0.332, 0.212],
    [0.328, 0.232],
    [0.276, 0.292],
    [0.222, 0.485],
    [0.166, 0.88],
    [0.148, 1.115],
    [0.258, 1.155],
    [0.268, 1.195],
    [0.180, 1.235],
    [0.205, 1.308],
    [0.278, 1.48],
    [0.300, 1.548],
    [0.238, 1.565],
    [0.192, 1.495],
    [0.001, 1.495],
  ]);
  g.add(tagSlot(new THREE.Mesh(bodyGeo, mats.primary), 'primary'));

  // Crisp neck & crown architectural bands
  addRing(g, 0.262, 0.012, 1.175, mats.trim, 'trim');
  addRing(g, 0.188, 0.010, 1.236, mats.groove, 'groove');
  addRing(g, 0.294, 0.013, 1.525, mats.trim, 'trim');
  addRing(g, 0.268, 0.0095, 1.465, mats.groove, 'groove');

  // Contrasting recessed inner crown well so the 8 coronet points pop sharply from overhead
  const wellGeo = new THREE.CylinderGeometry(0.226, 0.185, 0.045, 32);
  const wellMesh = tagSlot(new THREE.Mesh(wellGeo, mats.groove), 'groove');
  wellMesh.position.y = 1.522;
  g.add(wellMesh);

  // 8 crisp coronet points topped with metallic pearls
  const spikeCount = 8;
  const spikeGeo = new THREE.ConeGeometry(0.044, 0.142, 6);
  const pearlGeo = new THREE.SphereGeometry(0.038, 14, 12);
  for (let i = 0; i < spikeCount; i++) {
    const ang = (i / spikeCount) * Math.PI * 2;
    const rad = 0.262;
    const sx = Math.sin(ang) * rad;
    const sz = Math.cos(ang) * rad;

    const spike = tagSlot(new THREE.Mesh(spikeGeo, mats.primary), 'primary');
    spike.position.set(sx, 1.598, sz);
    spike.rotation.z = -Math.sin(ang) * 0.25;
    spike.rotation.x = Math.cos(ang) * 0.25;
    g.add(spike);

    const pearl = tagSlot(new THREE.Mesh(pearlGeo, mats.trim), 'trim');
    pearl.position.set(Math.sin(ang) * (rad + 0.024), 1.682, Math.cos(ang) * (rad + 0.024));
    g.add(pearl);
  }

  // Central domed coronet cap + collar ring + signature top orb
  const domeGeo = new THREE.SphereGeometry(0.182, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.55);
  const dome = tagSlot(new THREE.Mesh(domeGeo, mats.primary), 'primary');
  dome.position.y = 1.51;
  g.add(dome);

  addRing(g, 0.072, 0.0095, 1.678, mats.groove, 'groove');
  const finial = tagSlot(new THREE.Mesh(new THREE.SphereGeometry(0.070, 18, 14), mats.primary), 'primary');
  finial.position.y = 1.735;
  g.add(finial);

  return g;
}

function buildKing(mats: StauntonMaterials): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Staunton_king';
  addBaseFoundation(g, 0.406, 0.128, 0.378, 0.188, 0.336, mats);

  // Broadest, tallest imperial Staunton silhouette with crisp stepped base & stately crown cap
  const bodyGeo = makeCrispLathe([
    [0.001, 0.026],
    [0.406, 0.026],
    [0.406, 0.090],
    [0.382, 0.124],
    [0.362, 0.154],
    [0.328, 0.190],
    [0.352, 0.228],
    [0.346, 0.248],
    [0.294, 0.312],
    [0.242, 0.525],
    [0.184, 0.96],
    [0.166, 1.215],
    [0.278, 1.258],
    [0.290, 1.302],
    [0.196, 1.342],
    [0.222, 1.418],
    [0.296, 1.61],
    [0.290, 1.668],
    [0.215, 1.714],
    [0.112, 1.748],
    [0.001, 1.758],
  ]);
  g.add(tagSlot(new THREE.Mesh(bodyGeo, mats.primary), 'primary'));

  // Imperial neck & double-line crown architectural collar bands
  addRing(g, 0.282, 0.0135, 1.280, mats.trim, 'trim');
  addRing(g, 0.204, 0.0105, 1.344, mats.groove, 'groove');
  addRing(g, 0.295, 0.0145, 1.635, mats.trim, 'trim');
  addRing(g, 0.288, 0.0095, 1.668, mats.groove, 'groove');
  addRing(g, 0.268, 0.0105, 1.565, mats.groove, 'groove');

  // 8 sculpted meridian crown ribs arching over the King's closed imperial dome
  // (4 primary metallic arches + 4 secondary groove ribs make King unmistakable from overhead!)
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    const isPrimary = i % 2 === 0;
    const ribPts = [
      new THREE.Vector3(Math.sin(ang) * 0.293, 1.640, Math.cos(ang) * 0.293),
      new THREE.Vector3(Math.sin(ang) * 0.268, 1.690, Math.cos(ang) * 0.268),
      new THREE.Vector3(Math.sin(ang) * 0.195, 1.732, Math.cos(ang) * 0.195),
      new THREE.Vector3(Math.sin(ang) * 0.088, 1.756, Math.cos(ang) * 0.088),
    ];
    const ribGeo = new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(ribPts),
      14,
      isPrimary ? 0.011 : 0.0075,
      8,
      false
    );
    const ribSlot = isPrimary ? 'trim' : 'groove';
    const ribMat = isPrimary ? mats.trim : mats.groove;
    g.add(tagSlot(new THREE.Mesh(ribGeo, ribMat), ribSlot));
  }

  // Collar orb under the imperial cross with crisp equatorial trim ring
  const pedestalOrb = tagSlot(new THREE.Mesh(new THREE.SphereGeometry(0.075, 18, 14), mats.trim), 'trim');
  pedestalOrb.position.y = 1.775;
  g.add(pedestalOrb);
  addRing(g, 0.078, 0.0075, 1.775, mats.groove, 'groove');

  // Beveled imperial 3D Cross finial with inlaid contour lines & tip end-caps!
  const crossShape = new THREE.Shape();
  crossShape.moveTo(-0.036, 0.0);
  crossShape.lineTo(0.036, 0.0);
  crossShape.lineTo(0.040, 0.115);
  crossShape.lineTo(0.126, 0.118);
  crossShape.lineTo(0.126, 0.192);
  crossShape.lineTo(0.040, 0.195);
  crossShape.lineTo(0.040, 0.290);
  crossShape.lineTo(-0.040, 0.290);
  crossShape.lineTo(-0.040, 0.195);
  crossShape.lineTo(-0.126, 0.192);
  crossShape.lineTo(-0.126, 0.118);
  crossShape.lineTo(-0.040, 0.115);
  crossShape.closePath();

  const crossGeo = new THREE.ExtrudeGeometry(crossShape, {
    depth: 0.058,
    bevelEnabled: true,
    bevelThickness: 0.014,
    bevelSize: 0.012,
    bevelSegments: 2,
  });
  crossGeo.translate(0, 0, -0.029);
  crossGeo.computeVertexNormals();

  const crossMesh = tagSlot(new THREE.Mesh(crossGeo, mats.primary), 'primary');
  crossMesh.position.y = 1.805;
  g.add(crossMesh);

  // Crisp flush metallic inlaid cross-arm lines on front & back faces + top/side tip edge caps
  const crossSpineV = tagSlot(new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.275, 0.094), mats.trim), 'trim');
  crossSpineV.position.y = 1.950;
  g.add(crossSpineV);

  const crossSpineH = tagSlot(new THREE.Mesh(new THREE.BoxGeometry(0.242, 0.024, 0.094), mats.trim), 'trim');
  crossSpineH.position.y = 1.960;
  g.add(crossSpineH);

  // Top & arm end-cap collars outline the cross silhouette from every angle
  const topCap = tagSlot(new THREE.Mesh(new THREE.BoxGeometry(0.106, 0.016, 0.088), mats.trim), 'trim');
  topCap.position.y = 2.098;
  g.add(topCap);

  for (const side of [-1, 1]) {
    const armCap = tagSlot(new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.098, 0.088), mats.trim), 'trim');
    armCap.position.set(side * 0.138, 1.960, 0);
    g.add(armCap);
  }

  // Metallic & groove center jewel lock on the cross intersection
  const crossCenter = tagSlot(new THREE.Mesh(new THREE.BoxGeometry(0.094, 0.088, 0.096), mats.trim), 'trim');
  crossCenter.position.y = 1.96;
  g.add(crossCenter);

  const crossPin = tagSlot(new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.044, 0.106), mats.groove), 'groove');
  crossPin.position.y = 1.96;
  g.add(crossPin);

  return g;
}

const stauntonTemplateCache = new Map<PieceType, THREE.Group>();

/**
 * Returns a cached procedural Classic Staunton prototype Group for the requested piece type.
 * Callers clone the group and rebind materials via each mesh's `userData.matSlot`.
 */
export function getClassicStauntonTemplate(type: PieceType, dummyMats: StauntonMaterials): THREE.Group {
  const existing = stauntonTemplateCache.get(type);
  if (existing) return existing;

  let built: THREE.Group;
  switch (type) {
    case 'king':
      built = buildKing(dummyMats);
      break;
    case 'queen':
      built = buildQueen(dummyMats);
      break;
    case 'rook':
      built = buildRook(dummyMats);
      break;
    case 'bishop':
      built = buildBishop(dummyMats);
      break;
    case 'knight':
      built = buildKnight(dummyMats);
      break;
    default:
      built = buildPawn(dummyMats);
      break;
  }
  stauntonTemplateCache.set(type, built);
  return built;
}

/**
 * Step-2 Ready Helper: Normalizes any external GLB piece (e.g., exported from Meshy.ai)
 * so its bottom sits flush at y = 0, centered on XZ, scaled to canonical tournament height.
 */
const CANONICAL_HEIGHTS: Record<PieceType, number> = {
  pawn: 1.12,
  rook: 1.28,
  knight: 1.38,
  bishop: 1.56,
  queen: 1.74,
  king: 1.96,
};

export function normalizeExternalGlbPiece(
  rawScene: THREE.Object3D,
  type: PieceType,
  yawOffsetRad = 0
): THREE.Group {
  const wrapper = new THREE.Group();
  wrapper.name = `NormalizedExternal_${type}`;
  rawScene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(rawScene);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const targetH = CANONICAL_HEIGHTS[type] || 1.35;
  const scaleFactor = size.y > 1e-4 ? targetH / size.y : 1.0;

  rawScene.scale.multiplyScalar(scaleFactor);
  rawScene.position.set(
    -center.x * scaleFactor,
    -box.min.y * scaleFactor,
    -center.z * scaleFactor
  );
  if (yawOffsetRad) {
    wrapper.rotation.y = yawOffsetRad;
  }
  wrapper.add(rawScene);
  return wrapper;
}
