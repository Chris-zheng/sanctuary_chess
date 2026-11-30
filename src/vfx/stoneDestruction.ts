// GPU-Instanced Particle-Based Stone Destruction System for Wizard Chess 3D
// Multi-scale chiseled stone shards, gilded/steel trim fragments, volumetric marble dust cloud,
// and mineral fracture sparks with directional strike physics & solid board/piece rebounds.
import * as THREE from 'three';

export interface StoneDestructionMaterials {
  whiteStone: THREE.MeshStandardMaterial;
  blackStone: THREE.MeshStandardMaterial;
  goldTrim: THREE.MeshStandardMaterial;
  forgedSteel: THREE.MeshStandardMaterial;
}

export interface PieceDestructionOptions {
  origin: THREE.Vector3;
  color: 'w' | 'b';
  pieceType?: string;
  pieceHeight?: number;
  strikeDir?: { x: number; z: number };
  sparkColorHex?: number;
}

interface ShardParticle {
  active: boolean;
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  vrz: number;
  sx: number;
  sy: number;
  sz: number;
  radius: number;
  restitution: number;
  friction: number;
  life: number;
  maxLife: number;
  fadeDuration: number;
  bounces: number;
  settled: boolean;
}

interface DustParticle {
  active: boolean;
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  growRate: number;
  rotation: number;
  vRot: number;
  r: number;
  g: number;
  b: number;
  baseAlpha: number;
  life: number;
  maxLife: number;
}

interface EmberParticle {
  active: boolean;
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  r: number;
  g: number;
  b: number;
  life: number;
  maxLife: number;
}

interface BoardPieceProxy {
  mesh?: THREE.Object3D | null;
}

interface InstancedShardPool {
  mesh: THREE.InstancedMesh;
  particles: ShardParticle[];
  capacity: number;
  cursor: number;
  activeCount: number;
}

// Reusable math scratchpad (zero per-frame heap allocations)
const _dummy = new THREE.Object3D();
const _zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
const _tmpColor = new THREE.Color();
const _dustBlackTint = new THREE.Color(0x6d7482);
const _dustWhiteTint = new THREE.Color(0xf6efe2);
const _sparkTmpColor = new THREE.Color();

// Deterministic pseudo-random helper for repeatable faceted rock fracture planes
function hash3(x: number, y: number, z: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.19) * 43758.5453;
  return n - Math.floor(n);
}

/**
 * Generates a jagged, flat-faceted fractured stone chunk BufferGeometry.
 * Non-indexed vertex normals give every broken marble/obsidian plane razor-sharp chiaroscuro lighting.
 */
function createChiseledShardGeometry(
  variant: 'chunk' | 'splinter' | 'trim',
  seed: number
): THREE.BufferGeometry {
  let base: THREE.BufferGeometry;
  if (variant === 'chunk') {
    base = new THREE.IcosahedronGeometry(1.0, 1);
  } else if (variant === 'splinter') {
    base = new THREE.OctahedronGeometry(1.0, 0);
  } else {
    base = new THREE.DodecahedronGeometry(1.0, 0);
  }

  // Displace shared vertices BEFORE splitting to non-indexed so adjacent faces remain watertight
  const pos = base.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();

  // Pick 3 random fracture cleave planes to flatten/chisel angular rock edges
  const planes: Array<{ nx: number; ny: number; nz: number; d: number }> = [];
  for (let p = 0; p < 3; p++) {
    const theta = hash3(p, 1.3, 2.7, seed) * Math.PI * 2;
    const phi = (hash3(p, 4.1, 0.9, seed) - 0.5) * Math.PI;
    const nx = Math.cos(phi) * Math.cos(theta);
    const ny = Math.sin(phi);
    const nz = Math.cos(phi) * Math.sin(theta);
    planes.push({ nx, ny, nz, d: 0.52 + hash3(p, 7.2, 3.1, seed) * 0.28 });
  }

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // Quantize key slightly so coincident seam vertices displace identically
    const qx = Math.round(v.x * 100) / 100;
    const qy = Math.round(v.y * 100) / 100;
    const qz = Math.round(v.z * 100) / 100;

    const jitter = 0.72 + hash3(qx, qy, qz, seed) * 0.52;
    v.multiplyScalar(jitter);

    if (variant === 'splinter') {
      v.x *= 0.44;
      v.y *= 1.55;
      v.z *= 0.58;
    } else if (variant === 'trim') {
      v.x *= 1.15;
      v.y *= 0.34;
      v.z *= 0.85;
    } else {
      v.x *= 1.05;
      v.y *= 0.88;
      v.z *= 0.96;
    }

    // Cleave protruding tips across fracture planes for sharp broken-stone facets
    for (const pl of planes) {
      const proj = v.x * pl.nx + v.y * pl.ny + v.z * pl.nz;
      if (proj > pl.d) {
        const excess = (proj - pl.d) * 0.82;
        v.x -= pl.nx * excess;
        v.y -= pl.ny * excess;
        v.z -= pl.nz * excess;
      }
    }

    pos.setXYZ(i, v.x, v.y, v.z);
  }

  const faceted = base.toNonIndexed();
  base.dispose();
  faceted.computeVertexNormals();
  faceted.computeBoundingSphere();
  return faceted;
}

function createEmptyShard(): ShardParticle {
  return {
    active: false,
    px: 0,
    py: -10,
    pz: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    rx: 0,
    ry: 0,
    rz: 0,
    vrx: 0,
    vry: 0,
    vrz: 0,
    sx: 0,
    sy: 0,
    sz: 0,
    radius: 0.03,
    restitution: 0.32,
    friction: 0.74,
    life: 0,
    maxLife: 1,
    fadeDuration: 0.55,
    bounces: 0,
    settled: false,
  };
}

export class StoneDestructionSystem {
  private scene: THREE.Scene;
  private boardSurfaceY: number;
  private materials: StoneDestructionMaterials;

  private chunkGeo: THREE.BufferGeometry;
  private splinterGeo: THREE.BufferGeometry;
  private trimGeo: THREE.BufferGeometry;

  private whiteChunkPool: InstancedShardPool;
  private blackChunkPool: InstancedShardPool;
  private whiteSplinterPool: InstancedShardPool;
  private blackSplinterPool: InstancedShardPool;
  private goldTrimPool: InstancedShardPool;
  private steelTrimPool: InstancedShardPool;
  private allPools: InstancedShardPool[];

  // Volumetric Stone Dust Cloud (custom GLSL Points shader)
  private dustCapacity = 220;
  private dustParticles: DustParticle[] = [];
  private dustCursor = 0;
  private dustActiveCount = 0;
  private dustGeo: THREE.BufferGeometry;
  private dustMat: THREE.ShaderMaterial;
  private dustPoints: THREE.Points;
  private dustPositions: Float32Array;
  private dustColors: Float32Array;
  private dustSizes: Float32Array;
  private dustAlphas: Float32Array;
  private dustRotations: Float32Array;

  // High-Energy Mineral Fracture Sparks (additive GLSL Points shader)
  private emberCapacity = 160;
  private emberParticles: EmberParticle[] = [];
  private emberCursor = 0;
  private emberActiveCount = 0;
  private emberGeo: THREE.BufferGeometry;
  private emberMat: THREE.ShaderMaterial;
  private emberPoints: THREE.Points;
  private emberPositions: Float32Array;
  private emberColors: Float32Array;
  private emberSizes: Float32Array;
  private emberAlphas: Float32Array;

  private totalDestructions = 0;

  constructor(
    scene: THREE.Scene,
    boardSurfaceY: number,
    materials: StoneDestructionMaterials
  ) {
    this.scene = scene;
    this.boardSurfaceY = boardSurfaceY;
    this.materials = materials;

    // 1. Pre-bake 3 distinct chiseled fracture geometries once
    this.chunkGeo = createChiseledShardGeometry('chunk', 11.7);
    this.splinterGeo = createChiseledShardGeometry('splinter', 27.3);
    this.trimGeo = createChiseledShardGeometry('trim', 43.9);

    // 2. Build GPU-instanced shard pools sharing the live theme-synced PBR materials
    this.whiteChunkPool = this.createPool(this.chunkGeo, materials.whiteStone, 120, true);
    this.blackChunkPool = this.createPool(this.chunkGeo, materials.blackStone, 120, true);
    this.whiteSplinterPool = this.createPool(this.splinterGeo, materials.whiteStone, 180, false);
    this.blackSplinterPool = this.createPool(this.splinterGeo, materials.blackStone, 180, false);
    this.goldTrimPool = this.createPool(this.trimGeo, materials.goldTrim, 72, false);
    this.steelTrimPool = this.createPool(this.splinterGeo, materials.forgedSteel, 64, false);

    this.allPools = [
      this.whiteChunkPool,
      this.blackChunkPool,
      this.whiteSplinterPool,
      this.blackSplinterPool,
      this.goldTrimPool,
      this.steelTrimPool,
    ];

    // 3. Build Volumetric Stone Dust Cloud (custom GLSL radial fBm puff shader)
    this.dustPositions = new Float32Array(this.dustCapacity * 3);
    this.dustColors = new Float32Array(this.dustCapacity * 3);
    this.dustSizes = new Float32Array(this.dustCapacity);
    this.dustAlphas = new Float32Array(this.dustCapacity);
    this.dustRotations = new Float32Array(this.dustCapacity);

    for (let i = 0; i < this.dustCapacity; i++) {
      this.dustParticles.push({
        active: false,
        px: 0,
        py: -20,
        pz: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        size: 0,
        growRate: 0,
        rotation: 0,
        vRot: 0,
        r: 0.8,
        g: 0.78,
        b: 0.72,
        baseAlpha: 0,
        life: 0,
        maxLife: 1,
      });
      this.dustPositions[i * 3 + 1] = -20;
      this.dustAlphas[i] = 0;
    }

    this.dustGeo = new THREE.BufferGeometry();
    this.dustGeo.setAttribute('position', new THREE.BufferAttribute(this.dustPositions, 3));
    this.dustGeo.setAttribute('aColor', new THREE.BufferAttribute(this.dustColors, 3));
    this.dustGeo.setAttribute('aSize', new THREE.BufferAttribute(this.dustSizes, 1));
    this.dustGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.dustAlphas, 1));
    this.dustGeo.setAttribute('aRot', new THREE.BufferAttribute(this.dustRotations, 1));

    this.dustMat = new THREE.ShaderMaterial({
      uniforms: {
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        attribute float aRot;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vRot;
        uniform float uPixelRatio;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vRot = aRot;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPos;
          float dist = max(0.35, -mvPos.z);
          gl_PointSize = clamp((aSize * 290.0 * uPixelRatio) / dist, 0.0, 220.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        varying float vRot;
        void main() {
          if (vAlpha <= 0.004) discard;
          vec2 uv = gl_PointCoord - 0.5;
          float c = cos(vRot);
          float s = sin(vRot);
          vec2 ruv = vec2(uv.x * c - uv.y * s, uv.x * s + uv.y * c);
          float d = length(ruv);
          if (d > 0.5) discard;
          // Soft billowing stone dust puff with procedural wispy edges
          float wisp = 0.84 + 0.16 * sin(ruv.x * 13.0 + ruv.y * 9.0) * cos(ruv.y * 11.0 - ruv.x * 7.0);
          float radial = smoothstep(0.5, 0.06, d) * wisp;
          float alpha = radial * radial * vAlpha;
          // Subtle warm top-light gradient so marble dust reads volumetrically inside the cathedral
          vec3 litColor = vColor * (0.86 + 0.24 * (0.5 - uv.y));
          gl_FragColor = vec4(litColor, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    this.dustPoints = new THREE.Points(this.dustGeo, this.dustMat);
    this.dustPoints.frustumCulled = false;
    this.dustPoints.renderOrder = 14;
    this.scene.add(this.dustPoints);

    // 4. Build Mineral Fracture Sparks (additive glowing chips)
    this.emberPositions = new Float32Array(this.emberCapacity * 3);
    this.emberColors = new Float32Array(this.emberCapacity * 3);
    this.emberSizes = new Float32Array(this.emberCapacity);
    this.emberAlphas = new Float32Array(this.emberCapacity);

    for (let i = 0; i < this.emberCapacity; i++) {
      this.emberParticles.push({
        active: false,
        px: 0,
        py: -20,
        pz: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        size: 0,
        r: 1,
        g: 0.82,
        b: 0.45,
        life: 0,
        maxLife: 1,
      });
      this.emberPositions[i * 3 + 1] = -20;
      this.emberAlphas[i] = 0;
    }

    this.emberGeo = new THREE.BufferGeometry();
    this.emberGeo.setAttribute('position', new THREE.BufferAttribute(this.emberPositions, 3));
    this.emberGeo.setAttribute('aColor', new THREE.BufferAttribute(this.emberColors, 3));
    this.emberGeo.setAttribute('aSize', new THREE.BufferAttribute(this.emberSizes, 1));
    this.emberGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.emberAlphas, 1));

    this.emberMat = new THREE.ShaderMaterial({
      uniforms: {
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        varying vec3 vColor;
        varying float vAlpha;
        uniform float uPixelRatio;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPos;
          float dist = max(0.35, -mvPos.z);
          gl_PointSize = clamp((aSize * 210.0 * uPixelRatio) / dist, 0.0, 96.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.004) discard;
          vec2 uv = gl_PointCoord - 0.5;
          float d = length(uv);
          if (d > 0.5) discard;
          float core = exp(-d * d * 24.0);
          float halo = smoothstep(0.5, 0.0, d) * 0.55;
          vec3 col = mix(vColor, vec3(1.0, 0.98, 0.92), core);
          gl_FragColor = vec4(col, (core + halo) * vAlpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.emberPoints = new THREE.Points(this.emberGeo, this.emberMat);
    this.emberPoints.frustumCulled = false;
    this.emberPoints.renderOrder = 16;
    this.scene.add(this.emberPoints);
  }

  private createPool(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    capacity: number,
    castShadow: boolean
  ): InstancedShardPool {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const particles: ShardParticle[] = [];
    for (let i = 0; i < capacity; i++) {
      particles.push(createEmptyShard());
      mesh.setMatrixAt(i, _zeroMatrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    this.scene.add(mesh);

    return {
      mesh,
      particles,
      capacity,
      cursor: 0,
      activeCount: 0,
    };
  }

  private allocShard(pool: InstancedShardPool): ShardParticle {
    const p = pool.particles[pool.cursor];
    pool.cursor = (pool.cursor + 1) % pool.capacity;
    if (!p.active) {
      p.active = true;
      pool.activeCount++;
    }
    return p;
  }

  private allocDust(): DustParticle {
    const p = this.dustParticles[this.dustCursor];
    this.dustCursor = (this.dustCursor + 1) % this.dustCapacity;
    if (!p.active) {
      p.active = true;
      this.dustActiveCount++;
    }
    return p;
  }

  private allocEmber(): EmberParticle {
    const p = this.emberParticles[this.emberCursor];
    this.emberCursor = (this.emberCursor + 1) % this.emberCapacity;
    if (!p.active) {
      p.active = true;
      this.emberActiveCount++;
    }
    return p;
  }

  private resolveDustTint(color: 'w' | 'b'): THREE.Color {
    const baseMat = color === 'w' ? this.materials.whiteStone : this.materials.blackStone;
    _tmpColor.copy(baseMat.color);
    // Lighten obsidian dust slightly so pulverized stone reads cleanly against the dark nave
    if (color === 'b') {
      _tmpColor.lerp(_dustBlackTint, 0.42);
    } else {
      _tmpColor.lerp(_dustWhiteTint, 0.25);
    }
    return _tmpColor;
  }

  /**
   * Stage 1: Tight pre-shatter stone chips, fracture sparks & dust puff at exact weapon contact frame.
   */
  public spawnContactFracture(
    contactPos: THREE.Vector3,
    defenderColor: 'w' | 'b',
    strikeDir: { x: number; z: number } = { x: 0, z: 1 },
    sparkColorHex = 0xffcf70
  ) {
    const splinterPool =
      defenderColor === 'w' ? this.whiteSplinterPool : this.blackSplinterPool;
    const dustColor = this.resolveDustTint(defenderColor);
    const dr = dustColor.r;
    const dg = dustColor.g;
    const db = dustColor.b;

    // 10 sharp micro-chips chipped off the statue's armor on blade impact
    for (let i = 0; i < 10; i++) {
      const p = this.allocShard(splinterPool);
      const spreadAng = Math.random() * Math.PI * 2;
      const radialSpd = 0.55 + Math.random() * 1.15;
      p.px = contactPos.x + (Math.random() - 0.5) * 0.06;
      p.py = Math.max(this.boardSurfaceY + 0.06, contactPos.y + (Math.random() - 0.5) * 0.08);
      p.pz = contactPos.z + (Math.random() - 0.5) * 0.06;
      p.vx = strikeDir.x * (0.4 + Math.random() * 0.7) + Math.cos(spreadAng) * radialSpd;
      p.vy = 0.85 + Math.random() * 1.35;
      p.vz = strikeDir.z * (0.4 + Math.random() * 0.7) + Math.sin(spreadAng) * radialSpd;
      p.rx = Math.random() * Math.PI * 2;
      p.ry = Math.random() * Math.PI * 2;
      p.rz = Math.random() * Math.PI * 2;
      p.vrx = (Math.random() - 0.5) * 16;
      p.vry = (Math.random() - 0.5) * 16;
      p.vrz = (Math.random() - 0.5) * 16;
      const sc = 0.011 + Math.random() * 0.014;
      p.sx = sc * (0.8 + Math.random() * 0.6);
      p.sy = sc * (0.9 + Math.random() * 0.7);
      p.sz = sc * (0.7 + Math.random() * 0.5);
      p.radius = sc * 1.05;
      p.restitution = 0.34;
      p.friction = 0.78;
      p.maxLife = 1.1 + Math.random() * 0.5;
      p.life = p.maxLife;
      p.fadeDuration = 0.4;
      p.bounces = 0;
      p.settled = false;
    }

    // 14 crisp steel-on-stone contact sparks
    const sCol = _sparkTmpColor.setHex(sparkColorHex);
    for (let i = 0; i < 14; i++) {
      const e = this.allocEmber();
      const ang = Math.random() * Math.PI * 2;
      const spd = 0.8 + Math.random() * 1.9;
      e.px = contactPos.x + (Math.random() - 0.5) * 0.04;
      e.py = contactPos.y + (Math.random() - 0.5) * 0.05;
      e.pz = contactPos.z + (Math.random() - 0.5) * 0.04;
      e.vx = -strikeDir.x * 0.45 + Math.cos(ang) * spd;
      e.vy = 0.65 + Math.random() * 1.6;
      e.vz = -strikeDir.z * 0.45 + Math.sin(ang) * spd;
      e.size = 0.06 + Math.random() * 0.06;
      e.r = sCol.r;
      e.g = sCol.g;
      e.b = sCol.b;
      e.maxLife = 0.28 + Math.random() * 0.24;
      e.life = e.maxLife;
    }

    // 6 initial stone-dust puffs at the crack point
    for (let i = 0; i < 6; i++) {
      const d = this.allocDust();
      d.px = contactPos.x + (Math.random() - 0.5) * 0.08;
      d.py = contactPos.y + (Math.random() - 0.5) * 0.08;
      d.pz = contactPos.z + (Math.random() - 0.5) * 0.08;
      d.vx = strikeDir.x * 0.25 + (Math.random() - 0.5) * 0.45;
      d.vy = 0.12 + Math.random() * 0.26;
      d.vz = strikeDir.z * 0.25 + (Math.random() - 0.5) * 0.45;
      d.size = 0.14 + Math.random() * 0.09;
      d.growRate = 0.36;
      d.rotation = Math.random() * Math.PI * 2;
      d.vRot = (Math.random() - 0.5) * 1.4;
      d.r = dr;
      d.g = dg;
      d.b = db;
      d.baseAlpha = 0.34;
      d.maxLife = 0.72 + Math.random() * 0.35;
      d.life = d.maxLife;
    }
  }

  /**
   * Stage 2: Full catastrophic stone statue destruction into multi-scale chiseled shards,
   * gilded crown/armor trim fragments, billowing marble dust, and glowing mineral sparks.
   */
  public spawnPieceDestruction(opts: PieceDestructionOptions) {
    this.totalDestructions++;
    const { origin, color, pieceType = 'pawn', sparkColorHex = 0xffcf70 } = opts;
    const height = opts.pieceHeight ?? 0.46;
    const dirX = opts.strikeDir?.x ?? 0;
    const dirZ = opts.strikeDir?.z ?? 0;
    const hasDir = Math.hypot(dirX, dirZ) > 0.01;
    const normX = hasDir ? dirX / Math.hypot(dirX, dirZ) : 0;
    const normZ = hasDir ? dirZ / Math.hypot(dirX, dirZ) : 0;

    // Scale fragment density to the mass/statue size of the captured piece
    const isHeavy = pieceType === 'king' || pieceType === 'queen' || pieceType === 'rook';
    const isMedium = pieceType === 'knight' || pieceType === 'bishop';
    const chunkCount = isHeavy ? 38 : isMedium ? 32 : 26;
    const splinterCount = isHeavy ? 56 : isMedium ? 48 : 40;
    const goldCount = isHeavy ? 12 : isMedium ? 9 : 6;
    const steelCount = isHeavy ? 8 : 6;
    const dustCount = isHeavy ? 34 : 26;
    const emberCount = 26;

    const chunkPool = color === 'w' ? this.whiteChunkPool : this.blackChunkPool;
    const splinterPool = color === 'w' ? this.whiteSplinterPool : this.blackSplinterPool;
    const dustColor = this.resolveDustTint(color);
    const dr = dustColor.r;
    const dg = dustColor.g;
    const db = dustColor.b;

    // 1. Primary Heavy Angular Stone Chunks distributed across the piece's 3D silhouette (base -> torso -> head)
    for (let i = 0; i < chunkCount; i++) {
      const p = this.allocShard(chunkPool);
      const hFrac = i / chunkCount; // 0 = plinth base, 1 = head/crown
      const cylRadius = (0.095 - hFrac * 0.042) * (0.45 + Math.random() * 0.75);
      const ang = (i * 2.39996) + (Math.random() - 0.5) * 0.55; // Golden-angle phyllotaxis volume spread

      const ox = Math.cos(ang) * cylRadius;
      const oz = Math.sin(ang) * cylRadius;
      const oy = 0.045 + hFrac * height * 0.94;

      p.px = origin.x + ox;
      p.py = this.boardSurfaceY + oy;
      p.pz = origin.z + oz;

      // Directional strike blow + radial burst (upper torso/head launches decisively along strike vector!)
      const radialBurst = 0.65 + Math.random() * 1.25;
      const forwardImpulse = hasDir ? (1.35 + hFrac * 2.15) * (0.72 + Math.random() * 0.72) : 0;
      const rxDir = cylRadius > 0.001 ? ox / cylRadius : Math.cos(ang);
      const rzDir = cylRadius > 0.001 ? oz / cylRadius : Math.sin(ang);

      p.vx = rxDir * radialBurst + normX * forwardImpulse + (Math.random() - 0.5) * 0.42;
      p.vy = 1.15 + hFrac * 1.3 + Math.random() * 1.45;
      p.vz = rzDir * radialBurst + normZ * forwardImpulse + (Math.random() - 0.5) * 0.42;

      p.rx = Math.random() * Math.PI * 2;
      p.ry = Math.random() * Math.PI * 2;
      p.rz = Math.random() * Math.PI * 2;
      p.vrx = (Math.random() - 0.5) * 14;
      p.vry = (Math.random() - 0.5) * 14;
      p.vrz = (Math.random() - 0.5) * 14;

      // Larger solid base chunks, medium sculpted torso blocks
      const baseSz = (0.022 + Math.random() * 0.026) * (isHeavy ? 1.15 : 1.0) * (1.15 - hFrac * 0.25);
      p.sx = baseSz * (0.75 + Math.random() * 0.65);
      p.sy = baseSz * (0.65 + Math.random() * 0.65);
      p.sz = baseSz * (0.75 + Math.random() * 0.65);
      p.radius = Math.max(p.sx, p.sy, p.sz) * 0.88;
      p.restitution = 0.26 + Math.random() * 0.18;
      p.friction = 0.68 + Math.random() * 0.14;
      p.maxLife = 2.4 + Math.random() * 0.95;
      p.life = p.maxLife;
      p.fadeDuration = 0.65;
      p.bounces = 0;
      p.settled = false;
    }

    // 2. High-Velocity Sharp Stone Splinters & Gravel Chips in blast cone
    for (let i = 0; i < splinterCount; i++) {
      const p = this.allocShard(splinterPool);
      const ang = Math.random() * Math.PI * 2;
      const hFrac = Math.random();
      const rOff = 0.02 + Math.random() * 0.09;

      p.px = origin.x + Math.cos(ang) * rOff;
      p.py = this.boardSurfaceY + 0.05 + hFrac * height;
      p.pz = origin.z + Math.sin(ang) * rOff;

      const radialSpd = 1.15 + Math.random() * 2.15;
      const forwardSpd = hasDir ? 0.95 + Math.random() * 1.95 : 0;
      p.vx = Math.cos(ang) * radialSpd + normX * forwardSpd;
      p.vy = 1.1 + Math.random() * 2.45;
      p.vz = Math.sin(ang) * radialSpd + normZ * forwardSpd;

      p.rx = Math.random() * Math.PI * 2;
      p.ry = Math.random() * Math.PI * 2;
      p.rz = Math.random() * Math.PI * 2;
      p.vrx = (Math.random() - 0.5) * 22;
      p.vry = (Math.random() - 0.5) * 22;
      p.vrz = (Math.random() - 0.5) * 22;

      const sc = 0.011 + Math.random() * 0.018;
      p.sx = sc * (0.7 + Math.random() * 0.6);
      p.sy = sc * (1.0 + Math.random() * 0.9);
      p.sz = sc * (0.65 + Math.random() * 0.55);
      p.radius = sc * 0.95;
      p.restitution = 0.36 + Math.random() * 0.16;
      p.friction = 0.72;
      p.maxLife = 1.7 + Math.random() * 0.85;
      p.life = p.maxLife;
      p.fadeDuration = 0.5;
      p.bounces = 0;
      p.settled = false;
    }

    // 3. Gilded Antique-Gold Trim & Crown Shards (upper half of statue)
    for (let i = 0; i < goldCount; i++) {
      const p = this.allocShard(this.goldTrimPool);
      const ang = Math.random() * Math.PI * 2;
      const hFrac = 0.45 + Math.random() * 0.55;
      p.px = origin.x + Math.cos(ang) * 0.06;
      p.py = this.boardSurfaceY + hFrac * height;
      p.pz = origin.z + Math.sin(ang) * 0.06;
      const spd = 1.0 + Math.random() * 1.65;
      p.vx = Math.cos(ang) * spd + normX * (0.9 + Math.random() * 1.2);
      p.vy = 1.45 + Math.random() * 1.9;
      p.vz = Math.sin(ang) * spd + normZ * (0.9 + Math.random() * 1.2);
      p.rx = Math.random() * Math.PI * 2;
      p.ry = Math.random() * Math.PI * 2;
      p.rz = Math.random() * Math.PI * 2;
      p.vrx = (Math.random() - 0.5) * 18;
      p.vry = (Math.random() - 0.5) * 18;
      p.vrz = (Math.random() - 0.5) * 18;
      const sc = 0.015 + Math.random() * 0.018;
      p.sx = sc * 1.15;
      p.sy = sc * 0.72;
      p.sz = sc * 1.0;
      p.radius = sc * 0.85;
      p.restitution = 0.42;
      p.friction = 0.76;
      p.maxLife = 2.3 + Math.random() * 0.7;
      p.life = p.maxLife;
      p.fadeDuration = 0.55;
      p.bounces = 0;
      p.settled = false;
    }

    // 4. Forged-Steel Weapon / Armor Splinters
    for (let i = 0; i < steelCount; i++) {
      const p = this.allocShard(this.steelTrimPool);
      const ang = Math.random() * Math.PI * 2;
      p.px = origin.x + Math.cos(ang) * 0.07;
      p.py = this.boardSurfaceY + (0.3 + Math.random() * 0.55) * height;
      p.pz = origin.z + Math.sin(ang) * 0.07;
      const spd = 1.2 + Math.random() * 1.8;
      p.vx = Math.cos(ang) * spd + normX * 1.1;
      p.vy = 1.3 + Math.random() * 1.85;
      p.vz = Math.sin(ang) * spd + normZ * 1.1;
      p.rx = Math.random() * Math.PI * 2;
      p.ry = Math.random() * Math.PI * 2;
      p.rz = Math.random() * Math.PI * 2;
      p.vrx = (Math.random() - 0.5) * 20;
      p.vry = (Math.random() - 0.5) * 20;
      p.vrz = (Math.random() - 0.5) * 20;
      const sc = 0.013 + Math.random() * 0.015;
      p.sx = sc * 0.65;
      p.sy = sc * 1.45;
      p.sz = sc * 0.6;
      p.radius = sc * 0.9;
      p.restitution = 0.44;
      p.friction = 0.78;
      p.maxLife = 2.1 + Math.random() * 0.6;
      p.life = p.maxLife;
      p.fadeDuration = 0.5;
      p.bounces = 0;
      p.settled = false;
    }

    // 5. Billowing Pulverized Stone Dust & Marble Powder Plume
    for (let i = 0; i < dustCount; i++) {
      const d = this.allocDust();
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.random() * 0.14;
      const hFrac = Math.random();
      d.px = origin.x + Math.cos(ang) * rad;
      d.py = this.boardSurfaceY + 0.06 + hFrac * height * 0.85;
      d.pz = origin.z + Math.sin(ang) * rad;

      const outSpd = 0.24 + Math.random() * 0.68;
      d.vx = Math.cos(ang) * outSpd + normX * (0.28 + Math.random() * 0.52);
      d.vy = 0.14 + Math.random() * 0.48;
      d.vz = Math.sin(ang) * outSpd + normZ * (0.28 + Math.random() * 0.52);

      d.size = 0.16 + Math.random() * 0.16;
      d.growRate = 0.42 + Math.random() * 0.34;
      d.rotation = Math.random() * Math.PI * 2;
      d.vRot = (Math.random() - 0.5) * 1.6;
      const shade = 0.86 + Math.random() * 0.24;
      d.r = Math.min(1, dr * shade);
      d.g = Math.min(1, dg * shade);
      d.b = Math.min(1, db * shade);
      d.baseAlpha = 0.36 + Math.random() * 0.18;
      d.maxLife = 1.05 + Math.random() * 0.78;
      d.life = d.maxLife;
    }

    // 6. Radiant Fracture Sparks streaking from the shattering stone core
    const eCol = new THREE.Color(sparkColorHex);
    for (let i = 0; i < emberCount; i++) {
      const e = this.allocEmber();
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.1 + Math.random() * 2.5;
      e.px = origin.x + (Math.random() - 0.5) * 0.1;
      e.py = this.boardSurfaceY + 0.12 + Math.random() * height * 0.7;
      e.pz = origin.z + (Math.random() - 0.5) * 0.1;
      e.vx = Math.cos(ang) * spd + normX * (0.8 + Math.random() * 1.0);
      e.vy = 1.1 + Math.random() * 2.1;
      e.vz = Math.sin(ang) * spd + normZ * (0.8 + Math.random() * 1.0);
      e.size = 0.065 + Math.random() * 0.065;
      e.r = eCol.r;
      e.g = eCol.g;
      e.b = eCol.b;
      e.maxLife = 0.42 + Math.random() * 0.38;
      e.life = e.maxLife;
    }
  }

  /**
   * Compact stone rubble + marble dust impact burst when a checkmated King crashes onto the board.
   */
  public spawnKingCrownImpact(worldPos: THREE.Vector3, color: 'w' | 'b') {
    const chunkPool = color === 'w' ? this.whiteChunkPool : this.blackChunkPool;
    const splinterPool = color === 'w' ? this.whiteSplinterPool : this.blackSplinterPool;
    const dustColor = this.resolveDustTint(color);
    const dr = dustColor.r;
    const dg = dustColor.g;
    const db = dustColor.b;

    for (let i = 0; i < 16; i++) {
      const p = this.allocShard(i % 2 === 0 ? chunkPool : splinterPool);
      const ang = Math.random() * Math.PI * 2;
      const spd = 0.45 + Math.random() * 1.1;
      p.px = worldPos.x + (Math.random() - 0.5) * 0.14;
      p.py = this.boardSurfaceY + 0.04 + Math.random() * 0.09;
      p.pz = worldPos.z + (Math.random() - 0.5) * 0.14;
      p.vx = Math.cos(ang) * spd;
      p.vy = 0.65 + Math.random() * 1.3;
      p.vz = Math.sin(ang) * spd;
      p.rx = Math.random() * Math.PI * 2;
      p.ry = Math.random() * Math.PI * 2;
      p.rz = Math.random() * Math.PI * 2;
      p.vrx = (Math.random() - 0.5) * 12;
      p.vry = (Math.random() - 0.5) * 12;
      p.vrz = (Math.random() - 0.5) * 12;
      const sc = 0.015 + Math.random() * 0.022;
      p.sx = sc * (0.8 + Math.random() * 0.5);
      p.sy = sc * (0.7 + Math.random() * 0.5);
      p.sz = sc * (0.8 + Math.random() * 0.5);
      p.radius = sc * 0.9;
      p.restitution = 0.32;
      p.friction = 0.72;
      p.maxLife = 1.85 + Math.random() * 0.5;
      p.life = p.maxLife;
      p.fadeDuration = 0.5;
      p.bounces = 0;
      p.settled = false;
    }

    for (let i = 0; i < 16; i++) {
      const d = this.allocDust();
      const ang = Math.random() * Math.PI * 2;
      const spd = 0.2 + Math.random() * 0.5;
      d.px = worldPos.x + Math.cos(ang) * 0.08;
      d.py = this.boardSurfaceY + 0.05;
      d.pz = worldPos.z + Math.sin(ang) * 0.08;
      d.vx = Math.cos(ang) * spd;
      d.vy = 0.1 + Math.random() * 0.25;
      d.vz = Math.sin(ang) * spd;
      d.size = 0.14 + Math.random() * 0.12;
      d.growRate = 0.36;
      d.rotation = Math.random() * Math.PI * 2;
      d.vRot = (Math.random() - 0.5) * 1.2;
      d.r = dr;
      d.g = dg;
      d.b = db;
      d.baseAlpha = 0.34;
      d.maxLife = 1.0 + Math.random() * 0.55;
      d.life = d.maxLife;
    }
  }

  /**
   * Radial stone dust ring when a Knight vaults and lands heavily onto a square.
   */
  public spawnLandingDust(worldPos: THREE.Vector3, color: 'w' | 'b', intensity = 1.0) {
    const dustColor = this.resolveDustTint(color);
    const dr = dustColor.r;
    const dg = dustColor.g;
    const db = dustColor.b;
    const count = Math.max(6, Math.round(12 * intensity));
    for (let i = 0; i < count; i++) {
      const d = this.allocDust();
      const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const spd = (0.34 + Math.random() * 0.36) * intensity;
      d.px = worldPos.x + Math.cos(ang) * 0.075;
      d.py = this.boardSurfaceY + 0.03;
      d.pz = worldPos.z + Math.sin(ang) * 0.075;
      d.vx = Math.cos(ang) * spd;
      d.vy = 0.06 + Math.random() * 0.14;
      d.vz = Math.sin(ang) * spd;
      d.size = (0.095 + Math.random() * 0.065) * Math.max(0.8, intensity);
      d.growRate = 0.28;
      d.rotation = Math.random() * Math.PI * 2;
      d.vRot = (Math.random() - 0.5) * 1.6;
      d.r = dr;
      d.g = dg;
      d.b = db;
      d.baseAlpha = Math.min(0.42, 0.28 * intensity);
      d.maxLife = 0.52 + Math.random() * 0.28;
      d.life = d.maxLife;
    }
  }

  /**
   * Low stone-powder dust wake trailing behind a heavy sliding Rook pedestal.
   */
  public spawnSlideDust(
    worldPos: THREE.Vector3,
    color: 'w' | 'b',
    moveDir: { x: number; z: number } = { x: 0, z: 1 }
  ) {
    const dustColor = this.resolveDustTint(color);
    const dr = dustColor.r;
    const dg = dustColor.g;
    const db = dustColor.b;
    const perpX = -moveDir.z;
    const perpZ = moveDir.x;

    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const d = this.allocDust();
      d.px = worldPos.x - moveDir.x * 0.09 + perpX * side * (0.07 + Math.random() * 0.03);
      d.py = this.boardSurfaceY + 0.025;
      d.pz = worldPos.z - moveDir.z * 0.09 + perpZ * side * (0.07 + Math.random() * 0.03);
      d.vx = -moveDir.x * 0.14 + perpX * side * (0.08 + Math.random() * 0.1);
      d.vy = 0.04 + Math.random() * 0.07;
      d.vz = -moveDir.z * 0.14 + perpZ * side * (0.08 + Math.random() * 0.1);
      d.size = 0.075 + Math.random() * 0.045;
      d.growRate = 0.22;
      d.rotation = Math.random() * Math.PI * 2;
      d.vRot = (Math.random() - 0.5) * 1.2;
      d.r = dr;
      d.g = dg;
      d.b = db;
      d.baseAlpha = 0.23;
      d.maxLife = 0.44 + Math.random() * 0.22;
      d.life = d.maxLife;
    }
  }

  public hasActiveDebris(): boolean {
    if (this.dustActiveCount > 0 || this.emberActiveCount > 0) return true;
    for (let i = 0; i < this.allPools.length; i++) {
      if (this.allPools[i].activeCount > 0) return true;
    }
    return false;
  }

  public getStats() {
    let activeShards = 0;
    for (let i = 0; i < this.allPools.length; i++) {
      activeShards += this.allPools[i].activeCount;
    }
    return {
      activeShards,
      activeDust: this.dustActiveCount,
      activeEmbers: this.emberActiveCount,
      totalDestructions: this.totalDestructions,
    };
  }

  public clear() {
    for (const pool of this.allPools) {
      let dirty = false;
      for (let i = 0; i < pool.capacity; i++) {
        if (pool.particles[i].active) {
          pool.particles[i].active = false;
          pool.mesh.setMatrixAt(i, _zeroMatrix);
          dirty = true;
        }
      }
      pool.activeCount = 0;
      if (dirty) pool.mesh.instanceMatrix.needsUpdate = true;
    }

    if (this.dustActiveCount > 0) {
      for (let i = 0; i < this.dustCapacity; i++) {
        this.dustParticles[i].active = false;
        this.dustAlphas[i] = 0;
        this.dustPositions[i * 3 + 1] = -20;
      }
      this.dustActiveCount = 0;
      (this.dustGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.dustGeo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    }

    if (this.emberActiveCount > 0) {
      for (let i = 0; i < this.emberCapacity; i++) {
        this.emberParticles[i].active = false;
        this.emberAlphas[i] = 0;
        this.emberPositions[i * 3 + 1] = -20;
      }
      this.emberActiveCount = 0;
      (this.emberGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.emberGeo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  public update(dt: number, boardState?: (BoardPieceProxy | null)[][]) {
    if (!this.hasActiveDebris()) return;
    const clampedDt = Math.min(dt, 0.05);
    const gravity = 9.85;

    // 1. Update Instanced Stone & Trim Shard Pools
    for (let pIdx = 0; pIdx < this.allPools.length; pIdx++) {
      const pool = this.allPools[pIdx];
      if (pool.activeCount === 0) continue;

      let dirty = false;
      const particles = pool.particles;
      for (let i = 0; i < pool.capacity; i++) {
        const d = particles[i];
        if (!d.active) continue;
        dirty = true;

        d.life -= clampedDt;
        if (d.life <= 0) {
          d.active = false;
          pool.activeCount = Math.max(0, pool.activeCount - 1);
          pool.mesh.setMatrixAt(i, _zeroMatrix);
          continue;
        }

        if (!d.settled) {
          d.vy -= gravity * clampedDt;
          d.px += d.vx * clampedDt;
          d.py += d.vy * clampedDt;
          d.pz += d.vz * clampedDt;

          // Board floor bounce with realistic stone restitution & sliding friction
          const floorY = this.boardSurfaceY + d.radius * 0.72;
          if (d.py < floorY) {
            d.py = floorY;
            if (Math.abs(d.vy) > 0.42 && d.bounces < 4) {
              d.vy = -d.vy * d.restitution;
              d.bounces++;
              // Tumbling kick on impact
              d.vrx = d.vrx * 0.65 + (Math.random() - 0.5) * 4.0;
              d.vry = d.vry * 0.65 + (Math.random() - 0.5) * 4.0;
              d.vrz = d.vrz * 0.65 + (Math.random() - 0.5) * 4.0;
            } else {
              d.vy = 0;
              d.vrx *= 0.82;
              d.vry *= 0.82;
              d.vrz *= 0.82;
            }
            d.vx *= d.friction;
            d.vz *= d.friction;

            if (
              Math.abs(d.vy) < 0.02 &&
              d.vx * d.vx + d.vz * d.vz < 0.0025
            ) {
              d.vx = 0;
              d.vy = 0;
              d.vz = 0;
              d.vrx = 0;
              d.vry = 0;
              d.vrz = 0;
              d.settled = true;
            }
          }

          // Solid collision rebounds against intact chess statues on the altar
          if (boardState && d.py < this.boardSurfaceY + 0.52) {
            for (let r = 0; r < 8; r++) {
              const row = boardState[r];
              if (!row) continue;
              for (let c = 0; c < 8; c++) {
                const piece = row[c];
                if (!piece || !piece.mesh) continue;
                const rx = d.px - piece.mesh.position.x;
                const rz = d.pz - piece.mesh.position.z;
                const rDistSq = rx * rx + rz * rz;
                const minSep = 0.155 + d.radius;
                if (rDistSq < minSep * minSep && rDistSq > 1e-8) {
                  const rDist = Math.sqrt(rDistSq);
                  const nx = rx / rDist;
                  const nz = rz / rDist;
                  d.px = piece.mesh.position.x + nx * minSep;
                  d.pz = piece.mesh.position.z + nz * minSep;
                  const vn = d.vx * nx + d.vz * nz;
                  if (vn < 0) {
                    d.vx -= 1.48 * vn * nx;
                    d.vz -= 1.48 * vn * nz;
                  }
                }
              }
            }
          }

          d.rx += d.vrx * clampedDt;
          d.ry += d.vry * clampedDt;
          d.rz += d.vrz * clampedDt;
        }

        // Smooth scale-out crumble at end of lifetime
        let fadeScale = 1.0;
        if (d.life < d.fadeDuration) {
          const u = Math.max(0, d.life / d.fadeDuration);
          fadeScale = u * u * (3 - 2 * u); // smoothstep crumble
        }

        _dummy.position.set(d.px, d.py, d.pz);
        _dummy.rotation.set(d.rx, d.ry, d.rz);
        _dummy.scale.set(
          d.sx * fadeScale,
          d.sy * fadeScale,
          d.sz * fadeScale
        );
        _dummy.updateMatrix();
        pool.mesh.setMatrixAt(i, _dummy.matrix);
      }

      if (dirty) {
        pool.mesh.instanceMatrix.needsUpdate = true;
      }
    }

    // 2. Update Volumetric Stone Dust Cloud
    if (this.dustActiveCount > 0) {
      const drag = Math.exp(-2.4 * clampedDt);
      for (let i = 0; i < this.dustCapacity; i++) {
        const d = this.dustParticles[i];
        if (!d.active) continue;

        d.life -= clampedDt;
        if (d.life <= 0) {
          d.active = false;
          this.dustActiveCount = Math.max(0, this.dustActiveCount - 1);
          this.dustAlphas[i] = 0;
          this.dustPositions[i * 3 + 1] = -20;
          continue;
        }

        d.vx *= drag;
        d.vz *= drag;
        d.vy = d.vy * drag + 0.08 * clampedDt; // gentle warm thermal lift
        d.px += d.vx * clampedDt;
        d.py = Math.max(this.boardSurfaceY + 0.04, d.py + d.vy * clampedDt);
        d.pz += d.vz * clampedDt;
        d.size += d.growRate * clampedDt;
        d.rotation += d.vRot * clampedDt;

        const progress = 1 - d.life / d.maxLife;
        const fadeIn = Math.min(1, progress / 0.14);
        const fadeOut = Math.pow(Math.max(0, 1 - progress), 1.45);
        const alpha = d.baseAlpha * fadeIn * fadeOut;

        const idx3 = i * 3;
        this.dustPositions[idx3] = d.px;
        this.dustPositions[idx3 + 1] = d.py;
        this.dustPositions[idx3 + 2] = d.pz;
        this.dustColors[idx3] = d.r;
        this.dustColors[idx3 + 1] = d.g;
        this.dustColors[idx3 + 2] = d.b;
        this.dustSizes[i] = d.size;
        this.dustAlphas[i] = alpha;
        this.dustRotations[i] = d.rotation;
      }

      (this.dustGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.dustGeo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
      (this.dustGeo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
      (this.dustGeo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
      (this.dustGeo.attributes.aRot as THREE.BufferAttribute).needsUpdate = true;
    }

    // 3. Update High-Energy Fracture Sparks
    if (this.emberActiveCount > 0) {
      for (let i = 0; i < this.emberCapacity; i++) {
        const e = this.emberParticles[i];
        if (!e.active) continue;

        e.life -= clampedDt;
        if (e.life <= 0) {
          e.active = false;
          this.emberActiveCount = Math.max(0, this.emberActiveCount - 1);
          this.emberAlphas[i] = 0;
          this.emberPositions[i * 3 + 1] = -20;
          continue;
        }

        e.vy -= 7.2 * clampedDt;
        e.px += e.vx * clampedDt;
        e.py += e.vy * clampedDt;
        e.pz += e.vz * clampedDt;

        if (e.py < this.boardSurfaceY + 0.015) {
          e.py = this.boardSurfaceY + 0.015;
          e.vy = Math.abs(e.vy) * 0.45;
          e.vx *= 0.72;
          e.vz *= 0.72;
        }

        const t = Math.max(0, e.life / e.maxLife);
        const idx3 = i * 3;
        this.emberPositions[idx3] = e.px;
        this.emberPositions[idx3 + 1] = e.py;
        this.emberPositions[idx3 + 2] = e.pz;
        this.emberColors[idx3] = e.r;
        this.emberColors[idx3 + 1] = e.g;
        this.emberColors[idx3 + 2] = e.b;
        this.emberSizes[i] = e.size * (0.45 + 0.55 * t);
        this.emberAlphas[i] = t * t;
      }

      (this.emberGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.emberGeo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
      (this.emberGeo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
      (this.emberGeo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  public dispose() {
    for (const pool of this.allPools) {
      this.scene.remove(pool.mesh);
      pool.mesh.dispose();
    }
    this.chunkGeo.dispose();
    this.splinterGeo.dispose();
    this.trimGeo.dispose();

    this.scene.remove(this.dustPoints);
    this.dustGeo.dispose();
    this.dustMat.dispose();

    this.scene.remove(this.emberPoints);
    this.emberGeo.dispose();
    this.emberMat.dispose();
  }
}
