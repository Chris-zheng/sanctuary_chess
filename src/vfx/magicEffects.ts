// Procedural Three.js Magic VFX for Wizard Chess 3D
// Zero-GC pre-allocated pooled particles, rotating arcane rune rings, shockwave pulses, and check halo
import * as THREE from 'three';

interface SparkParticle {
  active: boolean;
  mesh: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  baseScale: number;
  gravity: number;
}

interface ShockwaveRing {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  startScale: number;
  endScale: number;
}

export interface MagicPalette {
  whiteColor: number;
  blackColor: number;
  accentColor: number;
}

const SPARK_POOL_SIZE = 96;
const SHOCKWAVE_POOL_SIZE = 12;

export class WizardMagicVFX {
  private scene: THREE.Scene;
  private boardSurfaceY: number;
  private enabled = true;
  private palette: MagicPalette = {
    whiteColor: 0xf5d76e,
    blackColor: 0xe65c4f,
    accentColor: 0x60b8ff,
  };

  private sparkTexture: THREE.CanvasTexture;
  private runeTexture: THREE.CanvasTexture;
  private shockwaveGeo: THREE.RingGeometry;
  private runeGeo: THREE.PlaneGeometry;

  private selectionRune: THREE.Mesh;
  private selectionRuneMat: THREE.MeshBasicMaterial;
  private checkHalo: THREE.Mesh;
  private checkHaloMat: THREE.MeshBasicMaterial;

  private sparkPool: SparkParticle[] = [];
  private sparkCursor = 0;
  private shockwavePool: ShockwaveRing[] = [];
  private shockwaveCursor = 0;

  constructor(scene: THREE.Scene, boardSurfaceY: number) {
    this.scene = scene;
    this.boardSurfaceY = boardSurfaceY;

    try {
      const saved = localStorage.getItem('wizard_chess_vfx_enabled');
      if (saved !== null) this.enabled = saved === 'true';
    } catch {
      // ignore
    }

    this.sparkTexture = this.createSparkTexture();
    this.runeTexture = this.createRuneCircleTexture();

    this.shockwaveGeo = new THREE.RingGeometry(0.08, 0.14, 32);
    this.shockwaveGeo.rotateX(-Math.PI / 2);

    this.runeGeo = new THREE.PlaneGeometry(0.42, 0.42);
    this.runeGeo.rotateX(-Math.PI / 2);

    this.selectionRuneMat = new THREE.MeshBasicMaterial({
      map: this.runeTexture,
      color: this.palette.whiteColor,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.selectionRune = new THREE.Mesh(this.runeGeo, this.selectionRuneMat);
    this.selectionRune.visible = false;
    this.selectionRune.renderOrder = 12;
    this.scene.add(this.selectionRune);

    this.checkHaloMat = new THREE.MeshBasicMaterial({
      map: this.runeTexture,
      color: 0xff3b4e,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.checkHalo = new THREE.Mesh(this.runeGeo, this.checkHaloMat);
    this.checkHalo.visible = false;
    this.checkHalo.scale.setScalar(1.22);
    this.checkHalo.renderOrder = 11;
    this.scene.add(this.checkHalo);

    // Pre-allocate spark sprites & shockwave rings once so gameplay has ZERO material/scene allocations
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.sparkTexture,
        color: this.palette.whiteColor,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.renderOrder = 15;
      sprite.frustumCulled = false;
      this.scene.add(sprite);
      this.sparkPool.push({
        active: false,
        mesh: sprite,
        mat,
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        baseScale: 0.08,
        gravity: 0,
      });
    }

    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: this.palette.whiteColor,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const ring = new THREE.Mesh(this.shockwaveGeo, mat);
      ring.visible = false;
      ring.renderOrder = 14;
      ring.frustumCulled = false;
      this.scene.add(ring);
      this.shockwavePool.push({
        active: false,
        mesh: ring,
        mat,
        life: 0,
        maxLife: 1,
        startScale: 0.5,
        endScale: 2.0,
      });
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(val: boolean) {
    this.enabled = Boolean(val);
    try {
      localStorage.setItem('wizard_chess_vfx_enabled', String(this.enabled));
    } catch {
      // ignore
    }
    if (!this.enabled) {
      this.selectionRune.visible = false;
      this.checkHalo.visible = false;
      this.clearTransient();
    }
  }

  public setPalette(palette: MagicPalette) {
    this.palette = { ...palette };
  }

  private getSideColor(side: 'w' | 'b' | 'accent'): number {
    if (side === 'w') return this.palette.whiteColor ?? 0xf5d76e;
    if (side === 'b') return this.palette.blackColor ?? 0xe65c4f;
    return this.palette.accentColor ?? 0x60b8ff;
  }

  private acquireSpark(): SparkParticle {
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      const idx = (this.sparkCursor + i) % SPARK_POOL_SIZE;
      if (!this.sparkPool[idx].active) {
        this.sparkCursor = (idx + 1) % SPARK_POOL_SIZE;
        return this.sparkPool[idx];
      }
    }
    const recycled = this.sparkPool[this.sparkCursor];
    this.sparkCursor = (this.sparkCursor + 1) % SPARK_POOL_SIZE;
    return recycled;
  }

  private acquireShockwave(): ShockwaveRing {
    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
      const idx = (this.shockwaveCursor + i) % SHOCKWAVE_POOL_SIZE;
      if (!this.shockwavePool[idx].active) {
        this.shockwaveCursor = (idx + 1) % SHOCKWAVE_POOL_SIZE;
        return this.shockwavePool[idx];
      }
    }
    const recycled = this.shockwavePool[this.shockwaveCursor];
    this.shockwaveCursor = (this.shockwaveCursor + 1) % SHOCKWAVE_POOL_SIZE;
    return recycled;
  }

  private createSparkTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.28, 'rgba(255, 245, 210, 0.85)');
    grad.addColorStop(0.6, 'rgba(255, 215, 130, 0.25)');
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createRuneCircleTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const cx = size / 2;
    const cy = size / 2;

    ctx.clearRect(0, 0, size, size);

    const aura = ctx.createRadialGradient(cx, cy, 44, cx, cy, 122);
    aura.addColorStop(0, 'rgba(255,255,255,0.0)');
    aura.addColorStop(0.68, 'rgba(255,255,255,0.16)');
    aura.addColorStop(0.86, 'rgba(255,255,255,0.45)');
    aura.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, 122, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 108, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 90, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 1.6;
    for (let k = 0; k < 2; k++) {
      ctx.beginPath();
      for (let i = 0; i <= 4; i++) {
        const ang = (i * Math.PI) / 2 + (k * Math.PI) / 4;
        const px = cx + Math.cos(ang) * 90;
        const py = cy + Math.sin(ang) * 90;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    ctx.lineWidth = 2.2;
    for (let i = 0; i < 16; i++) {
      const ang = (i * Math.PI * 2) / 16;
      const r1 = 94;
      const r2 = i % 2 === 0 ? 106 : 102;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
      ctx.lineTo(cx + Math.cos(ang) * r2, cy + Math.sin(ang) * r2);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  public showSelectionRune(worldPos: THREE.Vector3, side: 'w' | 'b') {
    if (!this.enabled) return;
    this.selectionRuneMat.color.setHex(this.getSideColor(side));
    this.selectionRune.position.set(worldPos.x, this.boardSurfaceY + 0.012, worldPos.z);
    this.selectionRune.visible = true;
  }

  public hideSelectionRune() {
    this.selectionRune.visible = false;
  }

  public setCheckHalo(worldPos: THREE.Vector3 | null) {
    if (!this.enabled || !worldPos) {
      this.checkHalo.visible = false;
      return;
    }
    this.checkHalo.position.set(worldPos.x, this.boardSurfaceY + 0.014, worldPos.z);
    this.checkHalo.visible = true;
  }

  public spawnTrailSpark(worldPos: THREE.Vector3, side: 'w' | 'b' | 'accent', scale = 0.09) {
    if (!this.enabled) return;
    const p = this.acquireSpark();
    p.active = true;
    p.mat.color.setHex(this.getSideColor(side));
    p.mat.opacity = 0.9;
    p.mesh.position.set(
      worldPos.x + (Math.random() - 0.5) * 0.12,
      worldPos.y + 0.04 + Math.random() * 0.16,
      worldPos.z + (Math.random() - 0.5) * 0.12
    );
    p.mesh.scale.setScalar(scale);
    p.mesh.renderOrder = 15;
    p.mesh.visible = true;

    const life = 0.35 + Math.random() * 0.32;
    p.vel.set(
      (Math.random() - 0.5) * 0.25,
      0.25 + Math.random() * 0.42,
      (Math.random() - 0.5) * 0.25
    );
    p.life = life;
    p.maxLife = life;
    p.baseScale = scale;
    p.gravity = -0.25;
  }

  public spawnShockwave(
    worldPos: THREE.Vector3,
    side: 'w' | 'b' | 'accent',
    startScale = 0.65,
    endScale = 2.6,
    duration = 0.52
  ) {
    if (!this.enabled) return;
    const r = this.acquireShockwave();
    r.active = true;
    r.mat.color.setHex(this.getSideColor(side));
    r.mat.opacity = 0.85;
    r.mesh.position.set(worldPos.x, this.boardSurfaceY + 0.015, worldPos.z);
    r.mesh.scale.setScalar(startScale);
    r.mesh.visible = true;
    r.life = duration;
    r.maxLife = duration;
    r.startScale = startScale;
    r.endScale = endScale;
  }

  public spawnLandingBurst(worldPos: THREE.Vector3, side: 'w' | 'b') {
    if (!this.enabled) return;
    this.spawnShockwave(worldPos, side, 0.55, 1.9, 0.42);
    const colHex = this.getSideColor(side);
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + Math.random() * 0.3;
      const spd = 0.35 + Math.random() * 0.35;
      const p = this.acquireSpark();
      p.active = true;
      p.mat.color.setHex(colHex);
      p.mat.opacity = 0.92;
      p.mesh.position.set(worldPos.x, this.boardSurfaceY + 0.05, worldPos.z);
      const sc = 0.075 + Math.random() * 0.04;
      p.mesh.scale.setScalar(sc);
      p.mesh.renderOrder = 15;
      p.mesh.visible = true;

      const life = 0.36 + Math.random() * 0.25;
      p.vel.set(Math.cos(ang) * spd, 0.28 + Math.random() * 0.38, Math.sin(ang) * spd);
      p.life = life;
      p.maxLife = life;
      p.baseScale = sc;
      p.gravity = 0.55;
    }
  }

  public spawnCaptureExplosion(worldPos: THREE.Vector3, attackerSide: 'w' | 'b') {
    if (!this.enabled) return;
    this.spawnShockwave(worldPos, attackerSide, 0.7, 3.3, 0.58);
    this.spawnShockwave(worldPos, 'accent', 0.4, 2.2, 0.44);

    for (let i = 0; i < 20; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 0.65 + Math.random() * 1.45;
      const useAccent = i % 3 === 0;
      const p = this.acquireSpark();
      p.active = true;
      p.mat.color.setHex(this.getSideColor(useAccent ? 'accent' : attackerSide));
      p.mat.opacity = 1.0;
      p.mesh.position.set(
        worldPos.x + (Math.random() - 0.5) * 0.14,
        this.boardSurfaceY + 0.14 + Math.random() * 0.22,
        worldPos.z + (Math.random() - 0.5) * 0.14
      );
      const sc = 0.09 + Math.random() * 0.07;
      p.mesh.scale.setScalar(sc);
      p.mesh.renderOrder = 16;
      p.mesh.visible = true;

      const life = 0.52 + Math.random() * 0.42;
      p.vel.set(Math.cos(ang) * spd, 0.75 + Math.random() * 1.35, Math.sin(ang) * spd);
      p.life = life;
      p.maxLife = life;
      p.baseScale = sc;
      p.gravity = 2.2;
    }
  }

  public spawnPromotionPillar(worldPos: THREE.Vector3, side: 'w' | 'b') {
    if (!this.enabled) return;
    this.spawnShockwave(worldPos, side, 0.5, 3.0, 0.75);
    this.spawnShockwave(worldPos, 'accent', 0.3, 2.1, 0.6);

    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * Math.PI * 2;
      const radius = 0.06 + Math.random() * 0.14;
      const p = this.acquireSpark();
      p.active = true;
      p.mat.color.setHex(this.getSideColor(i % 2 === 0 ? side : 'accent'));
      p.mat.opacity = 0.95;
      p.mesh.position.set(
        worldPos.x + Math.cos(ang) * radius,
        this.boardSurfaceY + 0.04 + Math.random() * 0.2,
        worldPos.z + Math.sin(ang) * radius
      );
      const sc = 0.08 + Math.random() * 0.05;
      p.mesh.scale.setScalar(sc);
      p.mesh.renderOrder = 16;
      p.mesh.visible = true;

      const life = 0.75 + Math.random() * 0.5;
      p.vel.set(Math.cos(ang) * 0.12, 0.9 + Math.random() * 0.9, Math.sin(ang) * 0.12);
      p.life = life;
      p.maxLife = life;
      p.baseScale = sc;
      p.gravity = -0.35;
    }
  }

  public clearTransient() {
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      const s = this.sparkPool[i];
      s.active = false;
      s.life = 0;
      s.mesh.visible = false;
    }
    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
      const r = this.shockwavePool[i];
      r.active = false;
      r.life = 0;
      r.mesh.visible = false;
    }
  }

  public update(dt: number, elapsedTotal: number) {
    if (this.selectionRune.visible) {
      this.selectionRune.rotation.y = elapsedTotal * 0.85;
      const pulse = 1.0 + Math.sin(elapsedTotal * 3.8) * 0.05;
      this.selectionRune.scale.setScalar(pulse);
    }

    if (this.checkHalo.visible) {
      this.checkHalo.rotation.y = -elapsedTotal * 1.3;
      this.checkHaloMat.opacity = 0.55 + Math.sin(elapsedTotal * 6.5) * 0.35;
    }

    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      const p = this.sparkPool[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      p.vel.y -= p.gravity * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      const t = p.life / p.maxLife;
      p.mat.opacity = t * 0.92;
      p.mesh.scale.setScalar(p.baseScale * (0.4 + 0.6 * t));
    }

    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
      const r = this.shockwavePool[i];
      if (!r.active) continue;
      r.life -= dt;
      if (r.life <= 0) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const progress = 1 - r.life / r.maxLife;
      const eased = 1 - Math.pow(1 - progress, 3);
      const scale = r.startScale + (r.endScale - r.startScale) * eased;
      r.mesh.scale.setScalar(scale);
      r.mat.opacity = (1 - progress) * 0.85;
    }
  }
}
