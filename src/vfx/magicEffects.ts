// Procedural Three.js Magic VFX for Wizard Chess 3D
// Pooled particles, rotating arcane rune rings, shockwave pulses, and check halo (zero external assets)
import * as THREE from 'three';

interface SparkParticle {
  mesh: THREE.Sprite;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  baseScale: number;
  gravity: number;
}

interface ShockwaveRing {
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

  private sparks: SparkParticle[] = [];
  private shockwaves: ShockwaveRing[] = [];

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

    this.shockwaveGeo = new THREE.RingGeometry(0.08, 0.14, 36);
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
    if (side === 'w') return this.palette.whiteColor;
    if (side === 'b') return this.palette.blackColor;
    return this.palette.accentColor;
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

    // Outer glow aura
    const aura = ctx.createRadialGradient(cx, cy, 44, cx, cy, 122);
    aura.addColorStop(0, 'rgba(255,255,255,0.0)');
    aura.addColorStop(0.68, 'rgba(255,255,255,0.16)');
    aura.addColorStop(0.86, 'rgba(255,255,255,0.45)');
    aura.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, 122, 0, Math.PI * 2);
    ctx.fill();

    // Crisp outer & inner arcane rings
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

    // 8-point sacred geometry star & glyph ticks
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

    // 16 rune tick marks between rings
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
    if (this.sparks.length > 140) return; // strict cap for steady FPS

    const mat = new THREE.SpriteMaterial({
      map: this.sparkTexture,
      color: this.getSideColor(side),
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(
      worldPos.x + (Math.random() - 0.5) * 0.12,
      worldPos.y + 0.04 + Math.random() * 0.16,
      worldPos.z + (Math.random() - 0.5) * 0.12
    );
    sprite.scale.setScalar(scale);
    sprite.renderOrder = 15;
    this.scene.add(sprite);

    const life = 0.35 + Math.random() * 0.32;
    this.sparks.push({
      mesh: sprite,
      vel: new THREE.Vector3(
        (Math.random() - 0.5) * 0.25,
        0.25 + Math.random() * 0.42,
        (Math.random() - 0.5) * 0.25
      ),
      life,
      maxLife: life,
      baseScale: scale,
      gravity: -0.25,
    });
  }

  public spawnShockwave(
    worldPos: THREE.Vector3,
    side: 'w' | 'b' | 'accent',
    startScale = 0.65,
    endScale = 2.6,
    duration = 0.52
  ) {
    if (!this.enabled) return;
    const mat = new THREE.MeshBasicMaterial({
      color: this.getSideColor(side),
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
    ring.position.set(worldPos.x, this.boardSurfaceY + 0.015, worldPos.z);
    ring.scale.setScalar(startScale);
    ring.renderOrder = 14;
    this.scene.add(ring);

    this.shockwaves.push({
      mesh: ring,
      mat,
      life: duration,
      maxLife: duration,
      startScale,
      endScale,
    });
  }

  public spawnLandingBurst(worldPos: THREE.Vector3, side: 'w' | 'b') {
    if (!this.enabled) return;
    this.spawnShockwave(worldPos, side, 0.55, 1.9, 0.42);
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2 + Math.random() * 0.3;
      const spd = 0.35 + Math.random() * 0.35;
      const mat = new THREE.SpriteMaterial({
        map: this.sparkTexture,
        color: this.getSideColor(side),
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(worldPos.x, this.boardSurfaceY + 0.05, worldPos.z);
      const sc = 0.075 + Math.random() * 0.04;
      sprite.scale.setScalar(sc);
      sprite.renderOrder = 15;
      this.scene.add(sprite);

      const life = 0.36 + Math.random() * 0.25;
      this.sparks.push({
        mesh: sprite,
        vel: new THREE.Vector3(Math.cos(ang) * spd, 0.28 + Math.random() * 0.38, Math.sin(ang) * spd),
        life,
        maxLife: life,
        baseScale: sc,
        gravity: 0.55,
      });
    }
  }

  public spawnCaptureExplosion(worldPos: THREE.Vector3, attackerSide: 'w' | 'b') {
    if (!this.enabled) return;
    this.spawnShockwave(worldPos, attackerSide, 0.7, 3.3, 0.58);
    this.spawnShockwave(worldPos, 'accent', 0.4, 2.2, 0.44);

    for (let i = 0; i < 24; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 0.65 + Math.random() * 1.45;
      const useAccent = i % 3 === 0;
      const mat = new THREE.SpriteMaterial({
        map: this.sparkTexture,
        color: this.getSideColor(useAccent ? 'accent' : attackerSide),
        transparent: true,
        opacity: 1.0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(
        worldPos.x + (Math.random() - 0.5) * 0.14,
        this.boardSurfaceY + 0.14 + Math.random() * 0.22,
        worldPos.z + (Math.random() - 0.5) * 0.14
      );
      const sc = 0.09 + Math.random() * 0.07;
      sprite.scale.setScalar(sc);
      sprite.renderOrder = 16;
      this.scene.add(sprite);

      const life = 0.52 + Math.random() * 0.42;
      this.sparks.push({
        mesh: sprite,
        vel: new THREE.Vector3(Math.cos(ang) * spd, 0.75 + Math.random() * 1.35, Math.sin(ang) * spd),
        life,
        maxLife: life,
        baseScale: sc,
        gravity: 2.2,
      });
    }
  }

  public spawnPromotionPillar(worldPos: THREE.Vector3, side: 'w' | 'b') {
    if (!this.enabled) return;
    this.spawnShockwave(worldPos, side, 0.5, 3.0, 0.75);
    this.spawnShockwave(worldPos, 'accent', 0.3, 2.1, 0.6);

    for (let i = 0; i < 28; i++) {
      const ang = (i / 28) * Math.PI * 2;
      const radius = 0.06 + Math.random() * 0.14;
      const mat = new THREE.SpriteMaterial({
        map: this.sparkTexture,
        color: this.getSideColor(i % 2 === 0 ? side : 'accent'),
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(
        worldPos.x + Math.cos(ang) * radius,
        this.boardSurfaceY + 0.04 + Math.random() * 0.2,
        worldPos.z + Math.sin(ang) * radius
      );
      const sc = 0.08 + Math.random() * 0.05;
      sprite.scale.setScalar(sc);
      sprite.renderOrder = 16;
      this.scene.add(sprite);

      const life = 0.75 + Math.random() * 0.5;
      this.sparks.push({
        mesh: sprite,
        vel: new THREE.Vector3(Math.cos(ang) * 0.12, 0.9 + Math.random() * 0.9, Math.sin(ang) * 0.12),
        life,
        maxLife: life,
        baseScale: sc,
        gravity: -0.35,
      });
    }
  }

  public clearTransient() {
    for (const s of this.sparks) {
      this.scene.remove(s.mesh);
      (s.mesh.material as THREE.SpriteMaterial).dispose();
    }
    this.sparks.length = 0;

    for (const r of this.shockwaves) {
      this.scene.remove(r.mesh);
      r.mat.dispose();
    }
    this.shockwaves.length = 0;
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

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const p = this.sparks[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        (p.mesh.material as THREE.SpriteMaterial).dispose();
        this.sparks.splice(i, 1);
        continue;
      }
      p.vel.y -= p.gravity * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      const t = p.life / p.maxLife;
      (p.mesh.material as THREE.SpriteMaterial).opacity = t * 0.92;
      p.mesh.scale.setScalar(p.baseScale * (0.4 + 0.6 * t));
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const r = this.shockwaves[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.scene.remove(r.mesh);
        r.mat.dispose();
        this.shockwaves.splice(i, 1);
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
