// 3D Gothic Cathedral Trophy & Crest Wall mounted on the West Sanctuary Wall
// Displays 8 carved recessed badge plaques; defeating milestones physically hangs sculpted heraldic shields
import * as THREE from 'three';
import { TROPHY_BADGES, TrophyBadgeDef } from '../data/matchRecords';

interface BadgeSlotVisual {
  id: string;
  def: TrophyBadgeDef;
  slotGroup: THREE.Group;
  lockedPlaque: THREE.Mesh;
  shieldGroup: THREE.Group;
  glowMesh: THREE.Mesh;
  unlocked: boolean;
  revealAnim: number; // 0..1 settle animation on unlock
}

export class CathedralTrophyWall {
  public readonly group: THREE.Group;
  private slots: BadgeSlotVisual[] = [];
  private wallAccentLights: THREE.PointLight[] = [];

  constructor(scene: THREE.Scene, maxAnisotropy = 8) {
    this.group = new THREE.Group();
    // Mount cleanly on the unobstructed West Cathedral Atrium Wall facing +X toward the chessboard altar
    this.group.position.set(-6.44, 2.75, 0.0);
    this.group.rotation.y = Math.PI / 2;

    this.buildArchitecturalFrame(maxAnisotropy);
    this.buildBadgeSlots(maxAnisotropy);
    this.buildGalleryLights();

    scene.add(this.group);
  }

  private buildArchitecturalFrame(maxAniso: number) {
    const wallW = 5.4;
    const wallH = 2.75;

    // 1. Dark carved Gothic basalt & oak backing slab
    const backingGeo = new THREE.BoxGeometry(wallW, wallH, 0.14);
    const backingMat = new THREE.MeshStandardMaterial({
      color: 0x16141a,
      roughness: 0.72,
      metalness: 0.14,
    });
    const backing = new THREE.Mesh(backingGeo, backingMat);
    backing.receiveShadow = true;
    this.group.add(backing);

    // 2. Sculpted outer bronze-gold cornice frame (top, bottom, left, right + vertical gothic pilasters)
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x8d6e2e,
      roughness: 0.34,
      metalness: 0.78,
    });
    const darkStoneMat = new THREE.MeshStandardMaterial({
      color: 0x26242b,
      roughness: 0.65,
      metalness: 0.16,
    });

    const topBeam = new THREE.Mesh(new THREE.BoxGeometry(wallW + 0.24, 0.14, 0.22), frameMat);
    topBeam.position.set(0, wallH / 2 + 0.05, 0.04);
    this.group.add(topBeam);

    const topCornice = new THREE.Mesh(new THREE.BoxGeometry(wallW + 0.42, 0.1, 0.28), darkStoneMat);
    topCornice.position.set(0, wallH / 2 + 0.15, 0.06);
    this.group.add(topCornice);

    const botLedge = new THREE.Mesh(new THREE.BoxGeometry(wallW + 0.32, 0.14, 0.26), darkStoneMat);
    botLedge.position.set(0, -wallH / 2 - 0.06, 0.06);
    this.group.add(botLedge);

    for (const s of [-1, 1]) {
      const sideTrim = new THREE.Mesh(new THREE.BoxGeometry(0.14, wallH + 0.16, 0.22), frameMat);
      sideTrim.position.set(s * (wallW / 2 + 0.05), 0, 0.04);
      this.group.add(sideTrim);
    }

    // Center divider molding
    const midBar = new THREE.Mesh(new THREE.BoxGeometry(wallW - 0.3, 0.04, 0.12), frameMat);
    midBar.position.set(0, -0.08, 0.06);
    this.group.add(midBar);

    // 3. Engraved Header Banner Plaque ("SANCTUM HALL OF VICTORY · 圣殿勋章墙")
    const headerTex = this.createHeaderBannerTexture(maxAniso);
    const headerGeo = new THREE.PlaneGeometry(3.5, 0.42);
    const headerMat = new THREE.MeshStandardMaterial({
      map: headerTex,
      roughness: 0.42,
      metalness: 0.45,
      emissive: 0x2a1d06,
      emissiveIntensity: 0.25,
    });
    const headerMesh = new THREE.Mesh(headerGeo, headerMat);
    headerMesh.position.set(0, wallH / 2 - 0.26, 0.082);
    this.group.add(headerMesh);
  }

  private buildGalleryLights() {
    // Two warm gallery wall-wash lights illuminating the 8 heraldic shields
    for (const lx of [-1.65, 1.65]) {
      const light = new THREE.PointLight(0xffcb80, 2.2, 6.2, 1.5);
      light.position.set(lx, 1.15, 0.95);
      this.group.add(light);
      this.wallAccentLights.push(light);
    }
  }

  private createHeaderBannerTexture(maxAniso: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#121016';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = '#c9a23f';
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);

    ctx.strokeStyle = 'rgba(212,175,55,0.45)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(16, 16, canvas.width - 32, canvas.height - 32);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f5d76e';
    ctx.font = 'bold 40px Georgia, "Noto Serif SC", serif';
    ctx.fillText('✦   圣 殿 勋 章 墙   ·   HALL OF CRESTS   ✦', canvas.width / 2, 66);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    return tex;
  }

  private createShieldGeometry(): THREE.ExtrudeGeometry {
    // Classic Gothic heater shield silhouette
    const s = new THREE.Shape();
    s.moveTo(-0.32, 0.36);
    s.lineTo(0.32, 0.36);
    s.lineTo(0.32, 0.02);
    s.quadraticCurveTo(0.3, -0.24, 0, -0.4);
    s.quadraticCurveTo(-0.3, -0.24, -0.32, 0.02);
    s.closePath();

    const geo = new THREE.ExtrudeGeometry(s, {
      depth: 0.06,
      bevelEnabled: true,
      bevelThickness: 0.022,
      bevelSize: 0.018,
      bevelSegments: 3,
      curveSegments: 16,
    });
    geo.computeVertexNormals();
    return geo;
  }

  private drawEmblemCanvas(def: TrophyBadgeDef, unlocked: boolean, maxAniso: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    const cx = 256;
    const cy = 236;

    // Background heraldic field
    const bgGrad = ctx.createRadialGradient(cx, cy - 30, 20, cx, cy, 240);
    if (unlocked) {
      bgGrad.addColorStop(0, def.primaryHex);
      bgGrad.addColorStop(1, '#0d0c12');
    } else {
      bgGrad.addColorStop(0, '#1c1b22');
      bgGrad.addColorStop(1, '#0e0d12');
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, 512, 512);

    // Heraldic double border ring
    ctx.strokeStyle = unlocked ? def.rimHex : 'rgba(130, 126, 138, 0.28)';
    ctx.lineWidth = unlocked ? 10 : 6;
    ctx.beginPath();
    ctx.arc(cx, cy - 12, 148, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = unlocked ? 'rgba(255, 244, 204, 0.55)' : 'rgba(130, 126, 138, 0.16)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy - 12, 130, 0, Math.PI * 2);
    ctx.stroke();

    // Draw custom vector crest glyph
    ctx.save();
    ctx.translate(cx, cy - 16);
    ctx.strokeStyle = unlocked ? def.rimHex : 'rgba(145, 142, 152, 0.32)';
    ctx.fillStyle = unlocked ? def.rimHex : 'rgba(145, 142, 152, 0.24)';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (def.symbol === 'sword') {
      // Crossed broadswords
      for (const ang of [-0.65, 0.65]) {
        ctx.save();
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(0, -82);
        ctx.lineTo(12, -52);
        ctx.lineTo(8, 36);
        ctx.lineTo(-8, 36);
        ctx.lineTo(-12, -52);
        ctx.closePath();
        ctx.fill();
        ctx.fillRect(-30, 34, 60, 11);
        ctx.fillRect(-6, 45, 12, 26);
        ctx.restore();
      }
    } else if (def.symbol === 'knight') {
      // Stylized chess knight silhouette
      ctx.beginPath();
      ctx.moveTo(-42, 68);
      ctx.lineTo(48, 68);
      ctx.lineTo(42, 46);
      ctx.quadraticCurveTo(32, -8, 12, -48);
      ctx.lineTo(38, -32);
      ctx.lineTo(44, -44);
      ctx.lineTo(10, -76);
      ctx.lineTo(-10, -78);
      ctx.lineTo(-22, -62);
      ctx.lineTo(-48, -32);
      ctx.lineTo(-34, -14);
      ctx.lineTo(-8, -22);
      ctx.quadraticCurveTo(-24, 14, -42, 68);
      ctx.closePath();
      ctx.fill();
    } else if (def.symbol === 'tower') {
      // Crenellated Gothic Rook Tower
      ctx.fillRect(-46, -68, 22, 26);
      ctx.fillRect(-11, -68, 22, 26);
      ctx.fillRect(24, -68, 22, 26);
      ctx.fillRect(-46, -42, 92, 24);
      ctx.fillRect(-36, -18, 72, 70);
      ctx.fillRect(-52, 52, 104, 20);
      ctx.fillStyle = unlocked ? def.primaryHex : '#141318';
      ctx.beginPath();
      ctx.arc(0, 22, 16, Math.PI, 0);
      ctx.lineTo(16, 52);
      ctx.lineTo(-16, 52);
      ctx.closePath();
      ctx.fill();
    } else if (def.symbol === 'star') {
      // 8-pointed Arcane Star
      ctx.beginPath();
      for (let i = 0; i < 16; i++) {
        const r = i % 2 === 0 ? 86 : 34;
        const a = (i * Math.PI) / 8 - Math.PI / 2;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, 18, 0, Math.PI * 2);
      ctx.fillStyle = unlocked ? '#ffffff' : '#26242c';
      ctx.fill();
    } else if (def.symbol === 'crown') {
      // Royal Crown
      ctx.beginPath();
      ctx.moveTo(-64, 42);
      ctx.lineTo(-76, -34);
      ctx.lineTo(-32, 4);
      ctx.lineTo(0, -64);
      ctx.lineTo(32, 4);
      ctx.lineTo(76, -34);
      ctx.lineTo(64, 42);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(-66, 50, 132, 18);
    } else if (def.symbol === 'dragon') {
      // Grandmaster Winged Sovereign Crown
      ctx.beginPath();
      ctx.moveTo(0, -76);
      ctx.lineTo(18, -28);
      ctx.lineTo(86, -54);
      ctx.lineTo(54, 10);
      ctx.lineTo(76, 42);
      ctx.lineTo(18, 30);
      ctx.lineTo(0, 74);
      ctx.lineTo(-18, 30);
      ctx.lineTo(-76, 42);
      ctx.lineTo(-54, 10);
      ctx.lineTo(-86, -54);
      ctx.lineTo(-18, -28);
      ctx.closePath();
      ctx.fill();
    } else if (def.symbol === 'dagger') {
      // Shattered Trap Blade & Eye
      ctx.beginPath();
      ctx.moveTo(0, -82);
      ctx.lineTo(24, -10);
      ctx.lineTo(10, 68);
      ctx.lineTo(-10, 68);
      ctx.lineTo(-24, -10);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-66, -40);
      ctx.lineTo(66, 36);
      ctx.stroke();
    } else {
      // Blitz Hourglass & Lightning
      ctx.beginPath();
      ctx.moveTo(-48, -68);
      ctx.lineTo(48, -68);
      ctx.lineTo(8, 0);
      ctx.lineTo(48, 68);
      ctx.lineTo(-48, 68);
      ctx.lineTo(-8, 0);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(10, -44);
      ctx.lineTo(-18, 6);
      ctx.lineTo(6, 6);
      ctx.lineTo(-10, 48);
      ctx.lineTo(20, -4);
      ctx.lineTo(-4, -4);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Bottom Engraved Ribbon Label
    ctx.fillStyle = unlocked ? 'rgba(10, 12, 18, 0.84)' : 'rgba(12, 12, 16, 0.72)';
    ctx.fillRect(58, 386, 396, 86);
    ctx.strokeStyle = unlocked ? def.rimHex : 'rgba(140, 140, 150, 0.26)';
    ctx.lineWidth = 3;
    ctx.strokeRect(58, 386, 396, 86);

    ctx.textAlign = 'center';
    ctx.fillStyle = unlocked ? '#f8f0d8' : '#7b7c86';
    ctx.font = 'bold 34px "Noto Sans SC", "PingFang SC", sans-serif';
    ctx.fillText(def.title, cx, 422);

    ctx.fillStyle = unlocked ? def.rimHex : '#5a5c66';
    ctx.font = '600 20px Georgia, serif';
    ctx.fillText(unlocked ? def.ribbonText : '未解锁 · LOCKED', cx, 456);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    return tex;
  }

  private buildBadgeSlots(maxAniso: number) {
    const shieldGeo = this.createShieldGeometry();
    const glowGeo = new THREE.CircleGeometry(0.46, 32);

    const colPositions = [-1.86, -0.62, 0.62, 1.86];
    const rowPositions = [0.48, -0.68];

    TROPHY_BADGES.forEach((def, idx) => {
      const row = Math.floor(idx / 4);
      const col = idx % 4;
      const slotGroup = new THREE.Group();
      slotGroup.position.set(colPositions[col], rowPositions[row], 0.08);
      this.group.add(slotGroup);

      // 1. Recessed locked stone socket plaque
      const lockedTex = this.drawEmblemCanvas(def, false, maxAniso);
      const lockedMat = new THREE.MeshStandardMaterial({
        map: lockedTex,
        roughness: 0.84,
        metalness: 0.12,
      });
      const lockedPlaque = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.86, 0.04), lockedMat);
      lockedPlaque.position.set(0, 0, 0.01);
      slotGroup.add(lockedPlaque);

      // 2. Sculpted 3D Unlocked Heraldic Shield Group (hidden until unlocked)
      const shieldGroup = new THREE.Group();
      shieldGroup.visible = false;
      shieldGroup.position.set(0, 0.02, 0.05);

      // Metallic beveled shield body
      const rimMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(def.rimHex),
        roughness: 0.24,
        metalness: 0.88,
        emissive: def.emissiveHex,
        emissiveIntensity: 0.14,
      });
      const shieldBody = new THREE.Mesh(shieldGeo, rimMat);
      shieldBody.scale.set(1.22, 1.12, 1.0);
      shieldGroup.add(shieldBody);

      // Front embossed emblem face plate
      const unlockedTex = this.drawEmblemCanvas(def, true, maxAniso);
      const faceMat = new THREE.MeshStandardMaterial({
        map: unlockedTex,
        roughness: 0.3,
        metalness: 0.42,
        emissive: def.emissiveHex,
        emissiveIntensity: 0.12,
      });
      const facePlate = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.68), faceMat);
      facePlate.position.set(0, 0.02, 0.085);
      shieldGroup.add(facePlate);

      // Top hanging gilded mounting peg & ring
      const peg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.08, 12), rimMat);
      peg.rotation.x = Math.PI / 2;
      peg.position.set(0, 0.43, 0.02);
      shieldGroup.add(peg);

      // Subtle glowing halo behind unlocked crest
      const glowMat = new THREE.MeshBasicMaterial({
        color: def.emissiveHex,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const glowMesh = new THREE.Mesh(glowGeo, glowMat);
      glowMesh.position.set(0, 0.0, -0.01);
      shieldGroup.add(glowMesh);

      slotGroup.add(shieldGroup);

      this.slots.push({
        id: def.id,
        def,
        slotGroup,
        lockedPlaque,
        shieldGroup,
        glowMesh,
        unlocked: false,
        revealAnim: 1,
      });
    });
  }

  public syncUnlockedBadges(unlockedIds: string[], animateNewIds: string[] = []) {
    const owned = new Set(unlockedIds);
    const animateSet = new Set(animateNewIds);

    for (const slot of this.slots) {
      const isNowUnlocked = owned.has(slot.id);
      slot.unlocked = isNowUnlocked;
      slot.shieldGroup.visible = isNowUnlocked;
      slot.lockedPlaque.visible = !isNowUnlocked;

      if (isNowUnlocked && animateSet.has(slot.id)) {
        slot.revealAnim = 0;
      } else if (isNowUnlocked) {
        slot.revealAnim = 1;
        slot.shieldGroup.scale.setScalar(1);
        slot.shieldGroup.position.z = 0.05;
      }
    }
  }

  public update(dt: number, elapsedTotal: number) {
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (!slot.unlocked) continue;

      if (slot.revealAnim < 1) {
        slot.revealAnim = Math.min(1, slot.revealAnim + dt * 1.4);
        const eased = 1 - Math.pow(1 - slot.revealAnim, 3);
        const overshoot = 1 + Math.sin(slot.revealAnim * Math.PI) * 0.16;
        slot.shieldGroup.scale.setScalar(Math.max(0.2, eased * overshoot));
        slot.shieldGroup.position.z = 0.05 + (1 - eased) * 0.35;
      }

      const mat = slot.glowMesh.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.16 + Math.sin(elapsedTotal * 2.1 + i * 0.9) * 0.06;
    }
  }
}
