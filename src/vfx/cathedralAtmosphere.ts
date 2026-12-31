import * as THREE from 'three';
import type { AtmosphereThemeSpec } from '../themes/pieceThemes.ts';

/**
 * Dynamic Volumetric God-Rays & Flickering Torchlight Shader System
 * for the Gothic Cathedral 3D Scene.
 *
 * Components:
 * 1. Volumetric God-Rays (custom GLSL ShaderMaterial cones/frustums aligned to the real
 *    stained-glass North Rose window, South Narthex Amber window, and Nave Lancet bays):
 *    - View-angle Fresnel edge feathering (zero hard silhouette edges at any orbit angle)
 *    - Longitudinal attenuation + window-origin soft ramp
 *    - Animated 3D drifting incense/dust cloud modulation + stained-glass mullion ribbons
 *    - Near-camera fade & central chessboard readability guard
 * 2. Floor Light-Pool Projections (subtle shimmering stained-glass caustics on aisle flagstones)
 * 3. Atmospheric Sunbeam Dust Motes & Rising Brazier/Torch Embers (100% GPU vertex-animated Points)
 * 4. Composite 6-Part Gothic Column Torch Sconces + Custom GLSL Flickering Torch Flame Shaders
 * 5. Synchronized Shared Uniforms for Dynamic Flickering Stone Bounce GI (consumed by cathedral stone shaders)
 */

export interface SharedStoneLightingUniforms {
  uTime: { value: number };
  uBrazierFlicker: { value: THREE.Vector2 };
  uTorchFlicker: { value: THREE.Vector4 };
  uTorchColor: { value: THREE.Color };
  uRayNorthColor: { value: THREE.Color };
  uRaySouthColor: { value: THREE.Color };
  uAtmosOpacity: { value: number };
}

interface GodRayShaftSpec {
  origin: [number, number, number];
  target: [number, number, number];
  radiusTop: number;
  radiusBottom: number;
  intensity: number;
  seed: number;
  isWarm: boolean;
  ribbonFreq: number;
  floorPool?: {
    x: number;
    z: number;
    rx: number;
    rz: number;
    rotY: number;
    opacity: number;
  };
}

export interface TorchAnchorSpec {
  x: number;
  y: number;
  z: number;
  facingDirX: number;
  facingDirZ: number;
  seed: number;
}

// Column sconce torch anchors mounted flush on the nave-facing fluted facets of the 6 stone columns
// (columns sit at x = +/-4.65 for z = +/-6.85 and x = +/-4.25 for z = -11.85; fluted shaft radius ~0.48m)
export const CATHEDRAL_TORCH_ANCHORS: readonly TorchAnchorSpec[] = [
  { x: -4.16, y: 2.58, z: -6.85, facingDirX: 1, facingDirZ: 0.12, seed: 0.7 },
  { x: 4.16, y: 2.58, z: -6.85, facingDirX: -1, facingDirZ: 0.12, seed: 2.3 },
  { x: -3.77, y: 2.72, z: -11.85, facingDirX: 1, facingDirZ: 0.08, seed: 4.1 },
  { x: 3.77, y: 2.72, z: -11.85, facingDirX: -1, facingDirZ: 0.08, seed: 5.9 },
  { x: -4.16, y: 2.58, z: 6.85, facingDirX: 1, facingDirZ: -0.12, seed: 7.4 },
  { x: 4.16, y: 2.58, z: 6.85, facingDirX: -1, facingDirZ: -0.12, seed: 9.2 },
];

// Volumetric god-ray shafts anchored precisely to the real stained-glass windows in option8_cathedral.glb:
// - North Grand Rose Window: (0, 6.05, -19.27)
// - North Sanctuary Flanking Lancets: (+/-2.91, 3.85, -19.31)
// - South Narthex Amber Great Window: (0, 6.19, +19.32)
// - East & West Nave Lancet Windows: x = +/-7.54, y = 3.19..4.35, z = -9.54, -4.95, 0.0, +4.95, +9.54
const GOD_RAY_SHAFTS: readonly GodRayShaftSpec[] = [
  // 1. Grand North Rose Window celestial beam slicing downward into the North nave
  {
    origin: [0.0, 6.12, -19.0],
    target: [0.0, 0.15, -5.4],
    radiusTop: 1.56,
    radiusBottom: 3.45,
    intensity: 0.68,
    seed: 1.1,
    isWarm: false,
    ribbonFreq: 7.0,
    floorPool: { x: 0.0, z: -7.8, rx: 3.3, rz: 4.6, rotY: 0, opacity: 0.34 },
  },
  // 1b. North Sanctuary Flanking Tall Lancet Windows (frame the Opponent throne & Rose Window!)
  {
    origin: [-2.91, 4.65, -19.05],
    target: [-1.55, 0.0, -9.2],
    radiusTop: 0.62,
    radiusBottom: 1.55,
    intensity: 0.56,
    seed: 1.8,
    isWarm: false,
    ribbonFreq: 5.0,
    floorPool: { x: -1.9, z: -10.8, rx: 1.55, rz: 2.6, rotY: 0.12, opacity: 0.26 },
  },
  {
    origin: [2.91, 4.65, -19.05],
    target: [1.55, 0.0, -9.2],
    radiusTop: 0.62,
    radiusBottom: 1.55,
    intensity: 0.56,
    seed: 2.2,
    isWarm: false,
    ribbonFreq: 5.0,
    floorPool: { x: 1.9, z: -10.8, rx: 1.55, rz: 2.6, rotY: -0.12, opacity: 0.26 },
  },
  // 2. South Narthex Great Amber Window warm sunset counter-beam
  {
    origin: [0.0, 6.22, 19.0],
    target: [0.0, 0.15, 5.8],
    radiusTop: 1.78,
    radiusBottom: 3.55,
    intensity: 0.62,
    seed: 2.6,
    isWarm: true,
    ribbonFreq: 6.0,
    floorPool: { x: 0.0, z: 8.0, rx: 3.5, rz: 4.5, rotY: 0, opacity: 0.30 },
  },
  // 3. West Nave Lancet Bays (streaming diagonally eastward & downward across the left aisle)
  {
    origin: [-7.42, 4.28, -9.54],
    target: [-1.25, 0.0, -7.8],
    radiusTop: 0.68,
    radiusBottom: 1.78,
    intensity: 0.60,
    seed: 3.4,
    isWarm: false,
    ribbonFreq: 5.0,
    floorPool: { x: -2.4, z: -8.3, rx: 2.3, rz: 1.55, rotY: 0.25, opacity: 0.28 },
  },
  {
    origin: [-7.42, 4.28, -4.95],
    target: [-1.55, 0.0, -3.5],
    radiusTop: 0.72,
    radiusBottom: 1.85,
    intensity: 0.64,
    seed: 4.8,
    isWarm: false,
    ribbonFreq: 5.5,
    floorPool: { x: -2.7, z: -4.0, rx: 2.4, rz: 1.65, rotY: 0.22, opacity: 0.30 },
  },
  {
    origin: [-7.42, 4.22, 0.0],
    target: [-2.15, 0.0, 1.2],
    radiusTop: 0.74,
    radiusBottom: 1.82,
    intensity: 0.54,
    seed: 6.1,
    isWarm: false,
    ribbonFreq: 5.0,
    floorPool: { x: -3.2, z: 0.9, rx: 2.2, rz: 1.65, rotY: 0.18, opacity: 0.24 },
  },
  {
    origin: [-7.42, 4.28, 4.95],
    target: [-1.65, 0.0, 6.2],
    radiusTop: 0.68,
    radiusBottom: 1.72,
    intensity: 0.56,
    seed: 7.5,
    isWarm: true,
    ribbonFreq: 5.0,
    floorPool: { x: -2.7, z: 5.8, rx: 2.2, rz: 1.5, rotY: 0.22, opacity: 0.25 },
  },
  // 4. East Nave Lancet Bays (streaming diagonally westward & downward across the right aisle)
  {
    origin: [7.42, 4.28, -9.54],
    target: [1.25, 0.0, -7.8],
    radiusTop: 0.68,
    radiusBottom: 1.78,
    intensity: 0.58,
    seed: 8.9,
    isWarm: false,
    ribbonFreq: 5.0,
    floorPool: { x: 2.4, z: -8.3, rx: 2.3, rz: 1.55, rotY: -0.25, opacity: 0.27 },
  },
  {
    origin: [7.42, 4.28, -4.95],
    target: [1.55, 0.0, -3.5],
    radiusTop: 0.72,
    radiusBottom: 1.85,
    intensity: 0.62,
    seed: 10.3,
    isWarm: false,
    ribbonFreq: 5.5,
    floorPool: { x: 2.7, z: -4.0, rx: 2.4, rz: 1.65, rotY: -0.22, opacity: 0.29 },
  },
  {
    origin: [7.42, 4.22, 0.0],
    target: [2.15, 0.0, 1.2],
    radiusTop: 0.74,
    radiusBottom: 1.82,
    intensity: 0.52,
    seed: 11.7,
    isWarm: false,
    ribbonFreq: 5.0,
    floorPool: { x: 3.2, z: 0.9, rx: 2.2, rz: 1.65, rotY: -0.18, opacity: 0.23 },
  },
  {
    origin: [7.42, 4.28, 4.95],
    target: [1.65, 0.0, 6.2],
    radiusTop: 0.68,
    radiusBottom: 1.72,
    intensity: 0.54,
    seed: 13.1,
    isWarm: true,
    ribbonFreq: 5.0,
    floorPool: { x: 2.7, z: 5.8, rx: 2.2, rz: 1.5, rotY: -0.22, opacity: 0.24 },
  },
];

// Deterministic pseudo-random helper so dust motes & embers stay consistent across runs
function seededRand(seed: number): () => number {
  let s = Math.floor(seed * 100000) % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/**
 * Computes organic multi-harmonic torch/brazier flame flicker in [0.76 .. 1.24].
 * Combines slow thermal breath, mid-frequency draft waves, and crisp crackle gusts.
 */
export function evaluateOrganicFlameFlicker(time: number, seed: number): number {
  const breath = Math.sin(time * 2.1 + seed * 1.7) * 0.075;
  const draft = Math.sin(time * 5.7 + seed * 3.1) * 0.085 + Math.cos(time * 8.9 + seed * 1.9) * 0.055;
  const crackle = Math.sin(time * 15.3 + seed * 5.3) * Math.sin(time * 6.4 + seed) * 0.048;
  return Math.max(0.72, Math.min(1.28, 1.0 + breath + draft + crackle));
}

// Reusable scratch objects (zero per-frame GC allocation)
const _upVec = new THREE.Vector3(0, 1, 0);
const _dirVec = new THREE.Vector3();
const _originVec = new THREE.Vector3();
const _targetVec = new THREE.Vector3();
const _midVec = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _tmpColor = new THREE.Color();

export class CathedralAtmosphereSystem {
  public readonly root: THREE.Group;
  public readonly sharedStoneUniforms: SharedStoneLightingUniforms;

  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly godRayMaterials: THREE.ShaderMaterial[] = [];
  private readonly godRayMeshes: THREE.Mesh[] = [];
  private readonly floorPoolMaterials: THREE.ShaderMaterial[] = [];
  private readonly torchFlameMaterials: THREE.ShaderMaterial[] = [];
  private readonly torchFlameMeshes: THREE.Mesh[] = [];
  private readonly torchEmberMaterials: THREE.ShaderMaterial[] = [];
  private readonly torchHaloSprites: THREE.Sprite[] = [];
  private godRayGroup: THREE.Group | null = null;
  private floorPoolGroup: THREE.Group | null = null;
  private dustMotesMaterial: THREE.ShaderMaterial | null = null;
  private dustMotesGeom: THREE.BufferGeometry | null = null;
  private dustMotesTotal = 0;
  private risingEmbersMaterial: THREE.ShaderMaterial | null = null;
  private risingEmbersGeom: THREE.BufferGeometry | null = null;
  private risingEmbersPoints: THREE.Points | null = null;
  private risingEmbersTotal = 0;

  private fadeOpacity = 1.0;
  private godRayScale = 1.0;
  private torchScale = 1.0;
  private performanceLite = false;
  private northColor = new THREE.Color(0x9bc4ff);
  private southColor = new THREE.Color(0xffb85c);
  private torchCoreColor = new THREE.Color(0xffdfa0);
  private torchMidColor = new THREE.Color(0xff8e32);
  private torchTipColor = new THREE.Color(0xd94816);

  constructor(scene: THREE.Scene) {
    this.root = new THREE.Group();
    this.root.name = 'Cathedral_Dynamic_Atmosphere';
    scene.add(this.root);

    this.sharedStoneUniforms = {
      uTime: { value: 0 },
      uBrazierFlicker: { value: new THREE.Vector2(1.0, 1.0) },
      uTorchFlicker: { value: new THREE.Vector4(1.0, 1.0, 1.0, 1.0) },
      uTorchColor: { value: new THREE.Color(0xff8e32) },
      uRayNorthColor: { value: new THREE.Color(0x9bc4ff) },
      uRaySouthColor: { value: new THREE.Color(0xffb85c) },
      uAtmosOpacity: { value: 1.0 },
    };

    this.buildVolumetricGodRays();
    this.buildFloorLightPools();
    this.buildSunbeamDustMotes();
    this.buildGothicColumnTorches();
    this.buildRisingEmberSparks();
  }

  private buildVolumetricGodRays(): void {
    const shaftGroup = new THREE.Group();
    shaftGroup.name = 'Cathedral_Volumetric_GodRays';
    this.godRayGroup = shaftGroup;

    // Shared open-ended tapered cone/frustum geometry oriented along +Y (y in [-0.5, +0.5])
    // Top (y = +0.5) is the stained-glass window origin; Bottom (y = -0.5) is the floor dispersion.
    const vertexShader = /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      varying float vAxisT;

      void main() {
        vUv = uv;
        // uv.y = 1.0 at window origin (top), 0.0 at floor end (bottom) -> flip so 0.0 = origin, 1.0 = floor
        vAxisT = 1.0 - uv.y;
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPosition.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPosition;
      }
    `;

    const fragmentShader = /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform float uSeed;
      uniform float uRibbonFreq;
      uniform float uOpacityScale;
      uniform vec3 uColor;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      varying float vAxisT;

      float hash3(vec3 p) {
        p = fract(p * vec3(443.897, 441.423, 437.195));
        p += dot(p, p.yzx + 19.19);
        return fract((p.x + p.y) * p.z);
      }

      float noise3(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(
            mix(hash3(i + vec3(0.0, 0.0, 0.0)), hash3(i + vec3(1.0, 0.0, 0.0)), f.x),
            mix(hash3(i + vec3(0.0, 1.0, 0.0)), hash3(i + vec3(1.0, 1.0, 0.0)), f.x),
            f.y
          ),
          mix(
            mix(hash3(i + vec3(0.0, 0.0, 1.0)), hash3(i + vec3(1.0, 0.0, 1.0)), f.x),
            mix(hash3(i + vec3(0.0, 1.0, 1.0)), hash3(i + vec3(1.0, 1.0, 1.0)), f.x),
            f.y
          ),
          f.z
        );
      }

      void main() {
        // 1. Soft view-angle Fresnel edge feathering: zero sharp cone edges from any orbit angle
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 N = normalize(vWorldNormal);
        float ndotv = abs(dot(N, V));
        float edgeSoft = pow(clamp(ndotv, 0.0, 1.0), 1.25);

        // 2. Longitudinal window-origin ramp + atmospheric Mie scattering attenuation
        float originRamp = smoothstep(0.0, 0.05, vAxisT);
        float lengthFade = pow(clamp(1.0 - vAxisT, 0.0, 1.0), 0.92);
        float floorFade = smoothstep(-0.05, 0.45, vWorldPos.y);

        // 3. Stained-glass tracery / mullion crepuscular sub-ray striations
        float angleRad = vUv.x * 6.2831853;
        float ribbons = 0.72
          + 0.28 * sin(angleRad * uRibbonFreq + uSeed + uTime * 0.16)
          + 0.16 * cos(angleRad * (uRibbonFreq * 2.0) - uSeed * 1.3 - uTime * 0.11);

        // 4. Drifting 3D cathedral incense & dust haze volumetric turbulence
        vec3 flowPos = vWorldPos * 0.34 + vec3(uTime * 0.055, -uTime * 0.075, uTime * 0.036) + vec3(uSeed);
        float hazeA = noise3(flowPos);
        float hazeB = noise3(flowPos * 2.15 + vec3(-uTime * 0.05, uTime * 0.04, 0.0));
        float mist = mix(0.74, 1.42, hazeA * 0.65 + hazeB * 0.35);

        // 5. Slow exterior cloud-drift breathing so the cathedral rays shimmer organically
        float cloudDrift = 0.86 + 0.14 * sin(uTime * 0.42 + uSeed * 1.4) + 0.06 * cos(uTime * 0.88 - uSeed);

        // 6. Near-camera proximity fade so flying through a shaft never pops or blinds
        float camDist = distance(cameraPosition, vWorldPos);
        float nearCamFade = smoothstep(1.25, 3.0, camDist);

        // 7. Chessboard readability guard: gently attenuate shafts directly over the playing surface
        float boardRad = length(vWorldPos.xz);
        float boardHeightMask = 1.0 - smoothstep(1.55, 2.85, vWorldPos.y);
        float boardClearance = 1.0 - (1.0 - smoothstep(1.90, 3.05, boardRad)) * boardHeightMask * 0.84;

        float alpha = clamp(
          edgeSoft * originRamp * lengthFade * floorFade * ribbons * mist * cloudDrift * nearCamFade * boardClearance * uIntensity * uOpacityScale,
          0.0,
          0.55
        );
        if (alpha < 0.002) discard;

        // Luminous volumetric radiance (un-premultiplied RGB for THREE.AdditiveBlending SRC_ALPHA, ONE)
        vec3 hotCore = mix(uColor, vec3(1.0, 0.98, 0.94), 0.46 * (1.0 - smoothstep(0.0, 0.58, vAxisT)));
        gl_FragColor = vec4(hotCore * 1.25, alpha);
      }
    `;

    for (const spec of GOD_RAY_SHAFTS) {
      _originVec.set(spec.origin[0], spec.origin[1], spec.origin[2]);
      _targetVec.set(spec.target[0], spec.target[1], spec.target[2]);
      _dirVec.subVectors(_targetVec, _originVec);
      const length = _dirVec.length();
      _midVec.addVectors(_originVec, _targetVec).multiplyScalar(0.5);
      _dirVec.normalize().negate();
      _quat.setFromUnitVectors(_upVec, _dirVec);

      // Dual nested volumetric layers (outer soft atmospheric scattering veil + inner crisp sunbeam core)
      const layerSpecs = [
        { radScale: 1.0, intScale: 0.62, seedOffset: 0.0 },
        { radScale: 0.52, intScale: 0.68, seedOffset: 3.17 },
      ];

      for (const layer of layerSpecs) {
        const geom = new THREE.CylinderGeometry(
          spec.radiusTop * layer.radScale,
          spec.radiusBottom * layer.radScale,
          length,
          24,
          1,
          true
        );
        this.disposables.push(geom);

        const baseColor = spec.isWarm ? this.southColor.clone() : this.northColor.clone();
        const mat = new THREE.ShaderMaterial({
          uniforms: {
            uTime: { value: 0 },
            uIntensity: { value: spec.intensity * layer.intScale },
            uSeed: { value: spec.seed + layer.seedOffset },
            uRibbonFreq: { value: spec.ribbonFreq },
            uOpacityScale: { value: 1.0 },
            uColor: { value: baseColor },
          },
          vertexShader,
          fragmentShader,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.FrontSide,
        });
        mat.userData.isWarm = spec.isWarm;
        this.disposables.push(mat);
        this.godRayMaterials.push(mat);

        const mesh = new THREE.Mesh(geom, mat);
        mesh.position.copy(_midVec);
        mesh.quaternion.copy(_quat);
        mesh.renderOrder = 6;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.frustumCulled = false;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        this.godRayMeshes.push(mesh);
        shaftGroup.add(mesh);
      }
    }

    this.root.add(shaftGroup);
  }

  private buildFloorLightPools(): void {
    const poolGroup = new THREE.Group();
    poolGroup.name = 'Cathedral_GodRay_FloorPools';
    this.floorPoolGroup = poolGroup;

    const poolGeom = new THREE.PlaneGeometry(1, 1);
    poolGeom.rotateX(-Math.PI / 2);
    this.disposables.push(poolGeom);

    const vertexShader = /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `;

    const fragmentShader = /* glsl */ `
      uniform float uTime;
      uniform float uSeed;
      uniform float uOpacity;
      uniform float uOpacityScale;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;

        // Soft elliptical stained-glass pool with subtle lancet mullion ribs
        float radial = pow(1.0 - r2, 1.85);
        float mullions = 0.78 + 0.22 * cos(p.x * 7.5 + sin(uTime * 0.28 + uSeed) * 0.35);
        float cloudBreath = 0.85 + 0.15 * sin(uTime * 0.42 + uSeed * 1.4);

        // Keep central obsidian altar pedestal clean
        float altarMask = smoothstep(2.25, 3.05, length(vWorldPos.xz));

        float a = clamp(radial * mullions * cloudBreath * altarMask * uOpacity * uOpacityScale, 0.0, 0.44);
        if (a < 0.002) discard;
        // Un-premultiplied RGB for AdditiveBlending (SRC_ALPHA, ONE)
        gl_FragColor = vec4(uColor * 1.05, a);
      }
    `;

    for (const spec of GOD_RAY_SHAFTS) {
      if (!spec.floorPool) continue;
      const fp = spec.floorPool;
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uSeed: { value: spec.seed },
          uOpacity: { value: fp.opacity },
          uOpacityScale: { value: 1.0 },
          uColor: { value: (spec.isWarm ? this.southColor : this.northColor).clone() },
        },
        vertexShader,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      mat.userData.isWarm = spec.isWarm;
      this.disposables.push(mat);
      this.floorPoolMaterials.push(mat);

      const mesh = new THREE.Mesh(poolGeom, mat);
      mesh.position.set(fp.x, 0.025, fp.z);
      mesh.scale.set(fp.rx * 2, 1, fp.rz * 2);
      mesh.rotation.y = fp.rotY;
      mesh.renderOrder = 3;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      poolGroup.add(mesh);
    }

    this.root.add(poolGroup);
  }

  private buildSunbeamDustMotes(): void {
    const count = 280;
    const rand = seededRand(42.73);
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const sizes = new Float32Array(count);
    const warmth = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      // Distribute motes across the sunlit nave, aisles, and rose-window corridor (avoiding dense clusters over board)
      let x = (rand() - 0.5) * 12.6;
      let z = (rand() - 0.5) * 26.0;
      const y = 0.75 + rand() * 5.85;
      // Nudge particles out of the immediate central chessboard volume so pieces stay crisp
      if (Math.abs(x) < 1.9 && Math.abs(z) < 1.9 && y < 2.2) {
        x += x >= 0 ? 2.1 : -2.1;
      }
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      phases[i] = rand() * Math.PI * 2;
      sizes[i] = 0.7 + rand() * 1.5;
      // South-side & low-nave motes catch warmer amber/torch glow; north-side catch cool moonlit rays
      warmth[i] = z > 2.5 || (Math.abs(x) > 2.6 && Math.abs(z) < 3.5 && y < 3.0) ? 1.0 : 0.0;
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geom.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geom.setAttribute('aWarmth', new THREE.BufferAttribute(warmth, 1));
    this.disposables.push(geom);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOpacityScale: { value: 1.0 },
        uCoolColor: { value: this.northColor.clone() },
        uWarmColor: { value: this.southColor.clone() },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: /* glsl */ `
        attribute float aPhase;
        attribute float aSize;
        attribute float aWarmth;
        uniform float uTime;
        uniform float uPixelRatio;
        varying float vAlpha;
        varying float vWarmth;

        void main() {
          vec3 p = position;
          // Lazy cathedral air convection drift
          p.x += sin(uTime * 0.24 + aPhase) * 0.42 + cos(uTime * 0.13 + p.y) * 0.22;
          p.y += sin(uTime * 0.19 + aPhase * 1.37) * 0.34;
          p.z += cos(uTime * 0.21 + aPhase * 0.83) * 0.45;

          vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
          float dist = max(0.5, -mvPosition.z);

          // Twinkle as dust motes drift across shafts of stained-glass light
          float twinkle = 0.45 + 0.55 * pow(0.5 + 0.5 * sin(uTime * 1.35 + aPhase * 3.1), 2.0);
          float nearFade = smoothstep(1.2, 3.2, dist);
          float farFade = 1.0 - smoothstep(18.0, 29.0, dist);
          vAlpha = twinkle * nearFade * farFade * 0.56;
          vWarmth = aWarmth;

          gl_PointSize = clamp((26.0 * aSize * uPixelRatio) / dist, 1.6, 9.5);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacityScale;
        uniform vec3 uCoolColor;
        uniform vec3 uWarmColor;
        varying float vAlpha;
        varying float vWarmth;

        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c) * 2.0;
          if (d > 1.0) discard;
          float glow = pow(1.0 - d, 2.2);
          vec3 col = mix(uCoolColor, uWarmColor, vWarmth);
          col = mix(col, vec3(1.0, 0.97, 0.90), 0.42 * glow);
          float a = glow * vAlpha * uOpacityScale;
          gl_FragColor = vec4(col, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.disposables.push(mat);
    this.dustMotesMaterial = mat;
    this.dustMotesGeom = geom;
    this.dustMotesTotal = count;

    const pts = new THREE.Points(geom, mat);
    pts.name = 'Cathedral_Sunbeam_DustMotes';
    pts.renderOrder = 7;
    pts.frustumCulled = false;
    this.root.add(pts);
  }

  private createSoftTorchHaloTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
      grad.addColorStop(0.0, 'rgba(255, 236, 175, 0.92)');
      grad.addColorStop(0.22, 'rgba(255, 162, 58, 0.52)');
      grad.addColorStop(0.55, 'rgba(240, 88, 18, 0.16)');
      grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 128);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.disposables.push(tex);
    return tex;
  }

  private buildGothicColumnTorches(): void {
    const torchGroup = new THREE.Group();
    torchGroup.name = 'Cathedral_Column_Torches';

    // Shared wrought-iron & aged-bronze materials with >= 0.25 roughness/metalness contrast
    const forgedIronMat = new THREE.MeshStandardMaterial({
      color: 0x1b1918,
      roughness: 0.72,
      metalness: 0.68,
    });
    const burnishedBronzeMat = new THREE.MeshStandardMaterial({
      color: 0x6f5434,
      roughness: 0.36,
      metalness: 0.88,
    });
    this.disposables.push(forgedIronMat, burnishedBronzeMat);

    // 1. Gothic shield backplate (beveled ExtrudeGeometry)
    const shieldShape = new THREE.Shape();
    shieldShape.moveTo(0, 0.22);
    shieldShape.quadraticCurveTo(0.11, 0.14, 0.10, -0.04);
    shieldShape.quadraticCurveTo(0.08, -0.18, 0, -0.24);
    shieldShape.quadraticCurveTo(-0.08, -0.18, -0.10, -0.04);
    shieldShape.quadraticCurveTo(-0.11, 0.14, 0, 0.22);
    const backplateGeom = new THREE.ExtrudeGeometry(shieldShape, {
      depth: 0.032,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.01,
      bevelSegments: 2,
    });
    backplateGeom.center();
    this.disposables.push(backplateGeom);

    // 2. Curved forged scroll bracket arm (TubeGeometry along CatmullRomCurve3, extending along +X)
    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.0, -0.10, 0.0),
      new THREE.Vector3(0.14, -0.06, 0.0),
      new THREE.Vector3(0.28, 0.02, 0.0),
      new THREE.Vector3(0.36, 0.10, 0.0),
    ]);
    const armGeom = new THREE.TubeGeometry(armCurve, 14, 0.022, 8, false);
    this.disposables.push(armGeom);

    // Lower decorative volute scroll brace
    const braceCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.01, -0.18, 0.0),
      new THREE.Vector3(0.12, -0.16, 0.0),
      new THREE.Vector3(0.23, -0.05, 0.0),
      new THREE.Vector3(0.31, 0.05, 0.0),
    ]);
    const braceGeom = new THREE.TubeGeometry(braceCurve, 12, 0.013, 6, false);
    this.disposables.push(braceGeom);

    // 3. Fluted medieval torch cup / basket (LatheGeometry)
    const cupPts = [
      new THREE.Vector2(0.015, -0.20),
      new THREE.Vector2(0.042, -0.13),
      new THREE.Vector2(0.032, -0.04),
      new THREE.Vector2(0.065, 0.03),
      new THREE.Vector2(0.115, 0.12),
      new THREE.Vector2(0.132, 0.16),
      new THREE.Vector2(0.112, 0.165),
      new THREE.Vector2(0.088, 0.08),
    ];
    const cupGeom = new THREE.LatheGeometry(cupPts, 14);
    this.disposables.push(cupGeom);

    // 4. Burnished bronze collar ring
    const collarGeom = new THREE.TorusGeometry(0.118, 0.015, 8, 16);
    collarGeom.rotateX(Math.PI / 2);
    this.disposables.push(collarGeom);

    // 5. Glowing ember coal mound inside the torch cup
    const emberCapGeom = new THREE.SphereGeometry(0.095, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55);
    this.disposables.push(emberCapGeom);

    // 6. Sculpted teardrop volumetric torch flame geometry (LatheGeometry with smooth tapered tip)
    const flamePts = [
      new THREE.Vector2(0.004, 0.0),
      new THREE.Vector2(0.085, 0.05),
      new THREE.Vector2(0.115, 0.16),
      new THREE.Vector2(0.098, 0.30),
      new THREE.Vector2(0.065, 0.46),
      new THREE.Vector2(0.032, 0.62),
      new THREE.Vector2(0.008, 0.76),
      new THREE.Vector2(0.0, 0.84),
    ];
    const flameGeom = new THREE.LatheGeometry(flamePts, 18);
    this.disposables.push(flameGeom);

    const haloTex = this.createSoftTorchHaloTexture();

    const flameVert = /* glsl */ `
      uniform float uTime;
      uniform float uSeed;
      uniform float uFlicker;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vH;

      void main() {
        vec3 pos = position;
        float h = clamp(pos.y / 0.84, 0.0, 1.0);
        vH = h;

        float swayPow = pow(h, 1.25);
        // Multi-harmonic turbulent draft sway pinned strictly at h = 0 inside the iron cup
        float waveX = sin(pos.y * 6.5 - uTime * 7.8 + uSeed * 2.1) * 0.058
                    + cos(pos.y * 12.2 - uTime * 13.4 + uSeed * 3.7) * 0.026;
        float waveZ = cos(pos.y * 6.1 - uTime * 7.1 + uSeed * 1.4) * 0.058
                    + sin(pos.y * 11.4 - uTime * 12.1 + uSeed * 2.9) * 0.026;

        // Thermal pinch + upward flame lick synced to live uFlicker
        float radialPulse = 1.0 + sin(uTime * 8.4 - h * 5.2 + uSeed) * 0.12 * swayPow;
        pos.x = pos.x * radialPulse + waveX * swayPow;
        pos.z = pos.z * radialPulse + waveZ * swayPow;
        pos.y *= mix(1.0, 0.88 + 0.24 * uFlicker, smoothstep(0.06, 0.9, h));

        vLocalPos = pos;
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `;

    const flameFrag = /* glsl */ `
      uniform float uTime;
      uniform float uSeed;
      uniform float uFlicker;
      uniform float uOpacityScale;
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uTipColor;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vH;

      float hash3(vec3 p) {
        p = fract(p * vec3(443.897, 441.423, 437.195));
        p += dot(p, p.yzx + 19.19);
        return fract((p.x + p.y) * p.z);
      }

      float noise3(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(
            mix(hash3(i + vec3(0.0, 0.0, 0.0)), hash3(i + vec3(1.0, 0.0, 0.0)), f.x),
            mix(hash3(i + vec3(0.0, 1.0, 0.0)), hash3(i + vec3(1.0, 1.0, 0.0)), f.x),
            f.y
          ),
          mix(
            mix(hash3(i + vec3(0.0, 0.0, 1.0)), hash3(i + vec3(1.0, 0.0, 1.0)), f.x),
            mix(hash3(i + vec3(0.0, 1.0, 1.0)), hash3(i + vec3(1.0, 1.0, 1.0)), f.x),
            f.y
          ),
          f.z
        );
      }

      void main() {
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 N = normalize(vWorldNormal);
        float facing = clamp(abs(dot(N, V)), 0.0, 1.0);
        float gaseousEdge = pow(facing, 1.65);

        float n1 = noise3(vec3(vLocalPos.x * 11.0, vLocalPos.y * 7.5 - uTime * 8.2, vLocalPos.z * 11.0 + uSeed));
        float n2 = noise3(vec3(vLocalPos.x * 20.0 + 3.1, vLocalPos.y * 14.0 - uTime * 13.6, vLocalPos.z * 20.0 - uSeed));
        float turb = mix(n1, n2, 0.42);

        float erodedH = clamp(vH + (turb - 0.48) * 0.38 * smoothstep(0.1, 0.85, vH), 0.0, 1.0);
        float heat = clamp(erodedH + (1.0 - facing) * 0.34 + (turb - 0.5) * 0.2, 0.0, 1.0);

        vec3 col = mix(uCoreColor, uMidColor, smoothstep(0.0, 0.42, heat));
        col = mix(col, uTipColor, smoothstep(0.42, 0.88, heat));

        float tipFade = 1.0 - smoothstep(0.58, 0.96, erodedH);
        float baseSoft = smoothstep(0.0, 0.08, vH);
        float alpha = clamp(tipFade * baseSoft * gaseousEdge * (0.78 + 0.36 * turb) * uFlicker * uOpacityScale, 0.0, 1.0);
        if (alpha < 0.005) discard;

        gl_FragColor = vec4(col * (1.85 * uFlicker), alpha);
      }
    `;

    const emberFrag = /* glsl */ `
      uniform float uTime;
      uniform float uSeed;
      uniform float uFlicker;
      uniform vec3 uMidColor;
      varying vec3 vLocalPos;
      void main() {
        float pulse = 0.72 + 0.28 * sin(uTime * 3.4 + vLocalPos.x * 24.0 + uSeed);
        float hot = clamp(pulse * uFlicker, 0.5, 1.4);
        vec3 charCol = vec3(0.06, 0.03, 0.02);
        vec3 col = mix(charCol, uMidColor * 1.65, smoothstep(0.01, 0.085, vLocalPos.y) * hot);
        gl_FragColor = vec4(col, 1.0);
      }
    `;

    const emberVert = /* glsl */ `
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `;

    for (let i = 0; i < CATHEDRAL_TORCH_ANCHORS.length; i++) {
      const anchor = CATHEDRAL_TORCH_ANCHORS[i];
      const sconce = new THREE.Group();
      sconce.name = `Gothic_Torch_Sconce_${i}`;
      sconce.position.set(anchor.x, anchor.y, anchor.z);
      // Orient local +X outward from the stone column into the nave
      const yaw = Math.atan2(-anchor.facingDirZ, anchor.facingDirX);
      sconce.rotation.y = yaw;

      // Part 1: Backplate flush against column face (rotated so face is perpendicular to +X)
      const backplate = new THREE.Mesh(backplateGeom, forgedIronMat);
      backplate.rotation.y = Math.PI / 2;
      backplate.position.set(0.0, -0.02, 0.0);
      sconce.add(backplate);

      // Part 2: Main scroll bracket arm & lower support brace
      const arm = new THREE.Mesh(armGeom, forgedIronMat);
      sconce.add(arm);
      const brace = new THREE.Mesh(braceGeom, burnishedBronzeMat);
      sconce.add(brace);

      // Part 3: Fluted wrought-iron torch cup
      const cup = new THREE.Mesh(cupGeom, forgedIronMat);
      cup.position.set(0.36, 0.14, 0.0);
      sconce.add(cup);

      // Part 4: Burnished bronze collar band
      const collar = new THREE.Mesh(collarGeom, burnishedBronzeMat);
      collar.position.set(0.36, 0.27, 0.0);
      sconce.add(collar);

      // Part 5: Glowing charred resin & ember crown
      const emberMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uSeed: { value: anchor.seed },
          uFlicker: { value: 1.0 },
          uMidColor: { value: this.torchMidColor.clone() },
        },
        vertexShader: emberVert,
        fragmentShader: emberFrag,
      });
      this.disposables.push(emberMat);
      this.torchEmberMaterials.push(emberMat);
      const emberCrown = new THREE.Mesh(emberCapGeom, emberMat);
      emberCrown.position.set(0.36, 0.26, 0.0);
      sconce.add(emberCrown);

      // Part 6: Volumetric GLSL Flickering Flame + Warm Thermal Glow Halo
      const flameMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uSeed: { value: anchor.seed },
          uFlicker: { value: 1.0 },
          uOpacityScale: { value: 1.0 },
          uCoreColor: { value: this.torchCoreColor.clone() },
          uMidColor: { value: this.torchMidColor.clone() },
          uTipColor: { value: this.torchTipColor.clone() },
        },
        vertexShader: flameVert,
        fragmentShader: flameFrag,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      flameMat.userData.seed = anchor.seed;
      this.disposables.push(flameMat);
      this.torchFlameMaterials.push(flameMat);

      const flameMesh = new THREE.Mesh(flameGeom, flameMat);
      flameMesh.position.set(0.36, 0.28, 0.0);
      flameMesh.renderOrder = 11;
      this.torchFlameMeshes.push(flameMesh);
      sconce.add(flameMesh);

      const haloMat = new THREE.SpriteMaterial({
        map: haloTex,
        color: this.torchMidColor.clone(),
        transparent: true,
        opacity: 0.46,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.disposables.push(haloMat);
      const haloSprite = new THREE.Sprite(haloMat);
      haloSprite.position.set(0.36, 0.56, 0.0);
      haloSprite.scale.set(1.45, 1.55, 1.0);
      haloSprite.userData = { seed: anchor.seed, baseOpacity: 0.46, baseScaleX: 1.45, baseScaleY: 1.55 };
      haloSprite.renderOrder = 10;
      sconce.add(haloSprite);
      this.torchHaloSprites.push(haloSprite);

      torchGroup.add(sconce);
    }

    this.root.add(torchGroup);
  }

  private buildRisingEmberSparks(): void {
    // 100% GPU vertex-animated rising embers above the 2 atrium braziers + 6 column sconces
    const sources: Array<[number, number, number, number]> = [
      [-3.65, 1.05, 0.0, 26], // West Atrium Brazier
      [3.65, 1.05, 0.0, 26],  // East Atrium Brazier
      ...CATHEDRAL_TORCH_ANCHORS.map(
        (a) => [a.x + a.facingDirX * 0.36, a.y + 0.42, a.z + a.facingDirZ * 0.36, 10] as [number, number, number, number]
      ),
    ];

    const total = sources.reduce((acc, s) => acc + s[3], 0);
    const rand = seededRand(19.87);
    const origins = new Float32Array(total * 3);
    const params = new Float32Array(total * 4); // x: phase, y: speed, z: swirlRadius, w: maxHeight

    let cursor = 0;
    for (let sIdx = 0; sIdx < sources.length; sIdx++) {
      const [sx, sy, sz, count] = sources[sIdx];
      const isBrazier = sIdx < 2;
      for (let j = 0; j < count; j++) {
        const spread = isBrazier ? 0.28 : 0.09;
        origins[cursor * 3] = sx + (rand() - 0.5) * spread;
        origins[cursor * 3 + 1] = sy;
        origins[cursor * 3 + 2] = sz + (rand() - 0.5) * spread;

        params[cursor * 4] = rand(); // lifecycle phase [0..1]
        params[cursor * 4 + 1] = isBrazier ? 0.24 + rand() * 0.22 : 0.30 + rand() * 0.26; // rise rate
        params[cursor * 4 + 2] = isBrazier ? 0.14 + rand() * 0.26 : 0.06 + rand() * 0.14; // swirl radius
        params[cursor * 4 + 3] = isBrazier ? 2.1 + rand() * 1.9 : 1.15 + rand() * 1.1; // max climb height
        cursor++;
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(origins, 3));
    geom.setAttribute('aParam', new THREE.BufferAttribute(params, 4));
    this.disposables.push(geom);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOpacityScale: { value: 1.0 },
        uCoreColor: { value: this.torchCoreColor.clone() },
        uMidColor: { value: this.torchMidColor.clone() },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aParam;
        uniform float uTime;
        uniform float uPixelRatio;
        varying float vLife;

        void main() {
          float life = fract(aParam.x + uTime * aParam.y);
          vLife = life;
          float angle = life * 6.28318 * 1.6 + aParam.x * 24.0;
          float r = aParam.z * smoothstep(0.0, 0.85, life);

          vec3 p = position;
          p.x += cos(angle) * r;
          p.z += sin(angle) * r;
          p.y += life * aParam.w;

          vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
          float dist = max(0.5, -mvPosition.z);
          float sizeFade = smoothstep(0.0, 0.12, life) * (1.0 - smoothstep(0.55, 1.0, life));
          gl_PointSize = clamp((16.0 * (0.65 + 0.55 * sizeFade) * uPixelRatio) / dist, 1.2, 6.5);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacityScale;
        uniform vec3 uCoreColor;
        uniform vec3 uMidColor;
        varying float vLife;

        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c) * 2.0;
          if (d > 1.0) discard;
          float spark = pow(1.0 - d, 2.2);
          float env = smoothstep(0.0, 0.10, vLife) * (1.0 - smoothstep(0.52, 1.0, vLife));
          vec3 col = mix(uCoreColor, uMidColor, smoothstep(0.0, 0.72, vLife));
          float a = spark * env * 0.88 * uOpacityScale;
          if (a < 0.004) discard;
          gl_FragColor = vec4(col * 1.9, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.disposables.push(mat);
    this.risingEmbersMaterial = mat;
    this.risingEmbersGeom = geom;
    this.risingEmbersTotal = total;

    const pts = new THREE.Points(geom, mat);
    pts.name = 'Cathedral_Rising_Embers';
    pts.renderOrder = 12;
    pts.frustumCulled = false;
    this.risingEmbersPoints = pts;
    this.root.add(pts);
  }

  private syncOpacityAndVisibility(): void {
    const f = this.fadeOpacity;
    const rayScale = f * this.godRayScale;
    const torchVis = f > 0.005 && this.torchScale > 0.01;
    const rayVis = f > 0.005 && this.godRayScale > 0.01;
    const torchOp = f * Math.min(1.35, this.torchScale);

    this.root.visible = f > 0.005;
    this.sharedStoneUniforms.uAtmosOpacity.value = f * Math.max(0.12, this.godRayScale);

    if (this.godRayGroup) {
      this.godRayGroup.visible = rayVis;
    }
    if (this.floorPoolGroup) {
      this.floorPoolGroup.visible = rayVis;
    }
    for (let i = 0; i < this.godRayMaterials.length; i++) {
      this.godRayMaterials[i].uniforms.uOpacityScale.value = rayScale;
      if (this.godRayMeshes[i]) {
        // In lite/fast mode keep outer primary shafts and skip nested inner cones to cut overdraw in half
        this.godRayMeshes[i].visible = !this.performanceLite || i % 2 === 0;
      }
    }
    for (let i = 0; i < this.floorPoolMaterials.length; i++) {
      this.floorPoolMaterials[i].uniforms.uOpacityScale.value = rayScale;
    }
    for (let i = 0; i < this.torchFlameMaterials.length; i++) {
      this.torchFlameMaterials[i].uniforms.uOpacityScale.value = torchOp;
      if (this.torchFlameMeshes[i]) {
        this.torchFlameMeshes[i].visible = torchVis;
      }
      if (this.torchHaloSprites[i]) {
        this.torchHaloSprites[i].visible = torchVis;
      }
    }
    if (this.dustMotesMaterial) {
      this.dustMotesMaterial.uniforms.uOpacityScale.value = f * Math.max(0.12, this.godRayScale);
    }
    if (this.risingEmbersMaterial) {
      this.risingEmbersMaterial.uniforms.uOpacityScale.value = torchOp;
    }
    if (this.risingEmbersPoints) {
      this.risingEmbersPoints.visible = torchVis;
    }
  }

  public setLightingControls(opts: { godRays?: number; torchIntensity?: number }): void {
    if (typeof opts.godRays === 'number' && Number.isFinite(opts.godRays)) {
      this.godRayScale = Math.max(0, Math.min(1.5, opts.godRays));
    }
    if (typeof opts.torchIntensity === 'number' && Number.isFinite(opts.torchIntensity)) {
      this.torchScale = Math.max(0, Math.min(1.6, opts.torchIntensity));
    }
    this.syncOpacityAndVisibility();
  }

  public setPerformanceLite(lite: boolean): void {
    this.performanceLite = Boolean(lite);
    if (this.dustMotesGeom) {
      this.dustMotesGeom.setDrawRange(0, this.performanceLite ? Math.min(110, this.dustMotesTotal) : this.dustMotesTotal);
    }
    if (this.risingEmbersGeom) {
      this.risingEmbersGeom.setDrawRange(
        0,
        this.performanceLite ? Math.min(54, this.risingEmbersTotal) : this.risingEmbersTotal
      );
    }
    this.syncOpacityAndVisibility();
  }

  public setFadeOpacity(opacity: number): void {
    this.fadeOpacity = Math.max(0, Math.min(1, opacity));
    this.syncOpacityAndVisibility();
  }

  public applyTheme(atm: AtmosphereThemeSpec | null | undefined): void {
    if (!atm) return;
    this.northColor.setHex(atm.northWin);
    this.southColor.setHex(atm.southWin);
    this.torchCoreColor.setHex(atm.brazierCore);
    this.torchMidColor.setHex(atm.brazierLight);
    this.torchTipColor.setHex(atm.brazierHalo);

    this.sharedStoneUniforms.uTorchColor.value.copy(this.torchMidColor);
    this.sharedStoneUniforms.uRayNorthColor.value.copy(this.northColor);
    this.sharedStoneUniforms.uRaySouthColor.value.copy(this.southColor);

    for (let i = 0; i < this.godRayMaterials.length; i++) {
      const m = this.godRayMaterials[i];
      m.uniforms.uColor.value.copy(m.userData.isWarm ? this.southColor : this.northColor);
    }
    for (let i = 0; i < this.floorPoolMaterials.length; i++) {
      const m = this.floorPoolMaterials[i];
      m.uniforms.uColor.value.copy(m.userData.isWarm ? this.southColor : this.northColor);
    }
    for (let i = 0; i < this.torchFlameMaterials.length; i++) {
      const m = this.torchFlameMaterials[i];
      m.uniforms.uCoreColor.value.copy(this.torchCoreColor);
      m.uniforms.uMidColor.value.copy(this.torchMidColor);
      m.uniforms.uTipColor.value.copy(this.torchTipColor);
    }
    for (let i = 0; i < this.torchEmberMaterials.length; i++) {
      this.torchEmberMaterials[i].uniforms.uMidColor.value.copy(this.torchMidColor);
    }
    for (let i = 0; i < this.torchHaloSprites.length; i++) {
      const sp = this.torchHaloSprites[i];
      if (sp.material && sp.material.color) {
        sp.material.color.copy(this.torchMidColor);
      }
    }
    if (this.dustMotesMaterial) {
      this.dustMotesMaterial.uniforms.uCoolColor.value.copy(this.northColor);
      this.dustMotesMaterial.uniforms.uWarmColor.value.copy(this.southColor);
    }
    if (this.risingEmbersMaterial) {
      this.risingEmbersMaterial.uniforms.uCoreColor.value.copy(this.torchCoreColor);
      this.risingEmbersMaterial.uniforms.uMidColor.value.copy(this.torchMidColor);
    }
  }

  /**
   * Advances all god-ray cloud drift, dust motes, torch flame shaders, halos,
   * and returns the live left/right brazier flicker scalars so the scene's PointLights
   * stay 100% synchronized with the stone bounce shaders.
   */
  public update(elapsedTotal: number): { brazierFlickerL: number; brazierFlickerR: number } {
    this.sharedStoneUniforms.uTime.value = elapsedTotal;

    const flL = evaluateOrganicFlameFlicker(elapsedTotal, 1.3);
    const flR = evaluateOrganicFlameFlicker(elapsedTotal, 5.8);
    const ts = this.torchScale;
    this.sharedStoneUniforms.uBrazierFlicker.value.set(flL * ts, flR * ts);

    // 4 independent torch flicker channels shared across the 6 column sconces in stone GI shader
    const t0 = evaluateOrganicFlameFlicker(elapsedTotal, CATHEDRAL_TORCH_ANCHORS[0].seed) * ts;
    const t1 = evaluateOrganicFlameFlicker(elapsedTotal, CATHEDRAL_TORCH_ANCHORS[1].seed) * ts;
    const t2 = evaluateOrganicFlameFlicker(elapsedTotal, CATHEDRAL_TORCH_ANCHORS[2].seed) * ts;
    const t3 = evaluateOrganicFlameFlicker(elapsedTotal, CATHEDRAL_TORCH_ANCHORS[4].seed) * ts;
    this.sharedStoneUniforms.uTorchFlicker.value.set(t0, t1, t2, t3);

    if (this.godRayScale > 0.01) {
      for (let i = 0; i < this.godRayMaterials.length; i++) {
        this.godRayMaterials[i].uniforms.uTime.value = elapsedTotal;
      }
      for (let i = 0; i < this.floorPoolMaterials.length; i++) {
        this.floorPoolMaterials[i].uniforms.uTime.value = elapsedTotal;
      }
    }
    if (ts > 0.01) {
      const haloScaleOp = Math.min(1.35, ts);
      for (let i = 0; i < this.torchFlameMaterials.length; i++) {
        const m = this.torchFlameMaterials[i];
        const seed = (m.userData.seed as number) || 0;
        const fl = evaluateOrganicFlameFlicker(elapsedTotal, seed);
        m.uniforms.uTime.value = elapsedTotal;
        m.uniforms.uFlicker.value = fl;
        if (this.torchEmberMaterials[i]) {
          this.torchEmberMaterials[i].uniforms.uTime.value = elapsedTotal;
          this.torchEmberMaterials[i].uniforms.uFlicker.value = fl * Math.max(0.25, ts);
        }
        const sp = this.torchHaloSprites[i];
        if (sp) {
          const baseOp = (sp.userData.baseOpacity as number) || 0.46;
          sp.material.opacity = baseOp * (0.76 + 0.34 * fl) * this.fadeOpacity * haloScaleOp;
          const sx = (sp.userData.baseScaleX as number) || 1.45;
          const sy = (sp.userData.baseScaleY as number) || 1.55;
          const scalePulse = (0.92 + 0.14 * fl) * (0.8 + 0.2 * haloScaleOp);
          sp.scale.set(sx * scalePulse, sy * scalePulse, 1.0);
        }
      }
    }

    if (this.dustMotesMaterial) {
      this.dustMotesMaterial.uniforms.uTime.value = elapsedTotal;
    }
    if (this.risingEmbersMaterial && ts > 0.01) {
      this.risingEmbersMaterial.uniforms.uTime.value = elapsedTotal;
    }

    return { brazierFlickerL: flL, brazierFlickerR: flR };
  }

  public getDiagnostics() {
    return {
      godRayCount: this.godRayMaterials.length,
      floorPoolCount: this.floorPoolMaterials.length,
      torchCount: this.torchFlameMaterials.length,
      fadeOpacity: Number(this.fadeOpacity.toFixed(3)),
      godRayScale: Number(this.godRayScale.toFixed(2)),
      torchScale: Number(this.torchScale.toFixed(2)),
      performanceLite: this.performanceLite,
      visible: this.root.visible,
      brazierFlicker: [
        Number(this.sharedStoneUniforms.uBrazierFlicker.value.x.toFixed(3)),
        Number(this.sharedStoneUniforms.uBrazierFlicker.value.y.toFixed(3)),
      ],
    };
  }

  public dispose(): void {
    this.root.parent?.remove(this.root);
    for (const item of this.disposables) {
      item.dispose();
    }
    this.disposables.length = 0;
    // Keep scratch color clean
    _tmpColor.setHex(0xffffff);
  }
}
