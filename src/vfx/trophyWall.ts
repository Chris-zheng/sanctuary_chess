// 3D Medieval Castle Wall-Mounted Heraldic War Crests & Hanging Tapestry Banners
// Anchored directly onto the bare West Gothic Cathedral Stone Wall (no blackboard backing).
import * as THREE from 'three';
import { TROPHY_BADGES, type TrophyBadgeDef } from '../data/matchRecords';

interface BannerSlotVisual {
  id: string;
  def: TrophyBadgeDef;
  slotGroup: THREE.Group;
  bannerPivot: THREE.Group;
  lockedBannerMesh: THREE.Mesh;
  emptyHookGroup: THREE.Group;
  unlockedBannerMesh: THREE.Mesh;
  shieldGroup: THREE.Group;
  glowMesh: THREE.Mesh;
  unlocked: boolean;
  revealAnim: number; // 0..1 pendulum settle on unlock
  phaseOffset: number;
}

interface SconceVisual {
  light: THREE.PointLight;
  flameCore: THREE.Mesh;
  flameHalo: THREE.Mesh;
  phase: number;
}

export class CathedralTrophyWall {
  public readonly group: THREE.Group;
  private slots: BannerSlotVisual[] = [];
  private sconces: SconceVisual[] = [];

  constructor(scene: THREE.Scene, maxAnisotropy = 8) {
    this.group = new THREE.Group();
    // Flush against the unobstructed West Gothic Stone Wall facing +X toward the chessboard altar
    this.group.position.set(-6.50, 2.74, 0.0);
    this.group.rotation.y = Math.PI / 2;

    this.buildTopHeraldicRail(maxAnisotropy);
    this.buildWallSconces();
    this.buildBannerSlots(maxAnisotropy);

    scene.add(this.group);
  }

  /**
   * Forged wrought-iron horizontal gallery crest rail bolted straight onto the bare castle masonry
   * with gilded spearhead finials and a central sculpted royal crest seal (no dark slab/blackboard).
   */
  private buildTopHeraldicRail(maxAniso: number) {
    const ironMat = new THREE.MeshStandardMaterial({
      color: 0x222328,
      roughness: 0.52,
      metalness: 0.82,
    });
    const antiqueGoldMat = new THREE.MeshStandardMaterial({
      color: 0xc89d3c,
      roughness: 0.28,
      metalness: 0.88,
    });

    const railY = 1.48;
    const railLen = 4.95;

    // Slender wrought-iron wall rail
    const rail = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.022, railLen, 12),
      ironMat
    );
    rail.rotation.z = Math.PI / 2;
    rail.position.set(0, railY, 0.09);
    this.group.add(rail);

    // 4 stone-bolted wrought-iron wall brackets + decorative rivet plates
    for (const bx of [-2.28, -0.78, 0.78, 2.28]) {
      const wallPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.02, 8), ironMat);
      wallPlate.rotation.x = Math.PI / 2;
      wallPlate.position.set(bx, railY, 0.01);
      this.group.add(wallPlate);

      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.032, 0.1), ironMat);
      arm.position.set(bx, railY, 0.05);
      this.group.add(arm);

      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.009, 8, 14), antiqueGoldMat);
      collar.rotation.y = Math.PI / 2;
      collar.position.set(bx, railY, 0.09);
      this.group.add(collar);
    }

    // Gilded Gothic spearhead finials on both ends of the top rail
    const finialGeo = new THREE.ConeGeometry(0.048, 0.18, 6);
    for (const s of [-1, 1]) {
      const collar = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 10), antiqueGoldMat);
      collar.position.set(s * (railLen / 2 + 0.01), railY, 0.09);
      this.group.add(collar);

      const tip = new THREE.Mesh(finialGeo, antiqueGoldMat);
      tip.rotation.z = -s * (Math.PI / 2);
      tip.position.set(s * (railLen / 2 + 0.12), railY, 0.09);
      this.group.add(tip);
    }

    // Central sculpted bronze-gold heraldic crest medallion & small crimson royal scroll pennon
    const medGroup = new THREE.Group();
    medGroup.position.set(0, railY + 0.02, 0.11);

    const outerRing = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.024, 10, 24), antiqueGoldMat);
    medGroup.add(outerRing);

    const medBack = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.15, 0.03, 20),
      new THREE.MeshStandardMaterial({ color: 0x4c161b, roughness: 0.45, metalness: 0.35 })
    );
    medBack.rotation.x = Math.PI / 2;
    medGroup.add(medBack);

    const crownTex = this.createRoyalCrestMedallionTexture(maxAniso);
    const medFace = new THREE.Mesh(
      new THREE.CircleGeometry(0.145, 24),
      new THREE.MeshStandardMaterial({
        map: crownTex,
        roughness: 0.32,
        metalness: 0.55,
        emissive: 0x3b2608,
        emissiveIntensity: 0.25,
      })
    );
    medFace.position.z = 0.018;
    medGroup.add(medFace);

    this.group.add(medGroup);
  }

  private createRoyalCrestMedallionTexture(maxAniso: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;

    const grad = ctx.createRadialGradient(128, 112, 16, 128, 128, 128);
    grad.addColorStop(0, '#78222a');
    grad.addColorStop(1, '#260b10');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    ctx.strokeStyle = '#e8c468';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(128, 128, 110, 0, Math.PI * 2);
    ctx.stroke();

    // Sculpted gold crown emblem
    ctx.fillStyle = '#f5d76e';
    ctx.beginPath();
    ctx.moveTo(64, 164);
    ctx.lineTo(54, 96);
    ctx.lineTo(94, 128);
    ctx.lineTo(128, 72);
    ctx.lineTo(162, 128);
    ctx.lineTo(202, 96);
    ctx.lineTo(192, 164);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(64, 172, 128, 16);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    return tex;
  }

  /**
   * Flanking medieval wrought-iron castle wall sconces with warm flickering torchlight
   * casting authentic raking light across the stone wall, hanging tapestries, and metallic crests.
   */
  private buildWallSconces() {
    const ironMat = new THREE.MeshStandardMaterial({
      color: 0x1e2026,
      roughness: 0.56,
      metalness: 0.80,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xb88b32,
      roughness: 0.34,
      metalness: 0.85,
    });

    for (const [idx, sx] of [-2.82, 2.82].entries()) {
      const sconce = new THREE.Group();
      sconce.position.set(sx, 0.36, 0.0);

      // Wall anchor shield plate
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.36, 0.025), ironMat);
      plate.position.set(0, -0.06, 0.015);
      sconce.add(plate);

      // Forged angled arm reaching out from stone wall
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.32, 8), ironMat);
      arm.rotation.x = Math.PI / 2.6;
      arm.position.set(0, 0.02, 0.14);
      sconce.add(arm);

      // Brass torch cup
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.044, 0.12, 12), brassMat);
      cup.position.set(0, 0.14, 0.25);
      sconce.add(cup);

      // Rim ring
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.084, 0.012, 8, 16), ironMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(0, 0.20, 0.25);
      sconce.add(rim);

      // Animated ember flame core + soft outer aura
      const flameCore = new THREE.Mesh(
        new THREE.ConeGeometry(0.048, 0.16, 10),
        new THREE.MeshBasicMaterial({ color: 0xffe49e })
      );
      flameCore.position.set(0, 0.27, 0.25);
      sconce.add(flameCore);

      const flameHalo = new THREE.Mesh(
        new THREE.SphereGeometry(0.09, 12, 10),
        new THREE.MeshBasicMaterial({
          color: 0xff8c2b,
          transparent: true,
          opacity: 0.38,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      flameHalo.scale.set(0.9, 1.35, 0.9);
      flameHalo.position.set(0, 0.27, 0.25);
      sconce.add(flameHalo);

      // Warm wall-wash light illuminating the banners & shields
      const light = new THREE.PointLight(0xffc675, 2.5, 6.8, 1.45);
      light.position.set(sx * 0.62, 0.65, 1.05);
      this.group.add(light);

      this.group.add(sconce);
      this.sconces.push({ light, flameCore, flameHalo, phase: idx * 2.4 });
    }
  }

  /**
   * Creates a subdivided medieval swallowtail (V-notched) tapestry banner geometry
   * pivoted at the top hanging hem (y = 0) extending downward to y = -bannerH,
   * with subtle sculpted cloth pleat waves so torchlight models real woven fabric folds.
   */
  private createSwallowtailBannerGeometry(width: number, height: number): THREE.BufferGeometry {
    const segX = 16;
    const segY = 20;
    const notchDepth = height * 0.17;

    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let iy = 0; iy <= segY; iy++) {
      const vFrac = iy / segY; // 0 at top bar, 1 at bottom hem
      for (let ix = 0; ix <= segX; ix++) {
        const uFrac = ix / segX; // 0 left, 1 right
        const x = (uFrac - 0.5) * width;

        // Taper very slightly along sides + carve deep medieval swallowtail V-notch at bottom
        const distFromCenter = Math.abs(uFrac - 0.5) * 2; // 0 at center, 1 at side edges
        const bottomY = -(height - (1 - distFromCenter) * notchDepth);
        const y = bottomY * vFrac;

        // Gentle cloth drapery pleats growing smoothly from taut top bar toward hanging hem
        const pleat = Math.sin(uFrac * Math.PI * 5) * 0.011 * Math.pow(vFrac, 0.85);
        const belly = Math.sin(vFrac * Math.PI) * 0.012;
        const z = pleat + belly;

        positions.push(x, y, z);
        uvs.push(uFrac, 1 - vFrac);
      }
    }

    const rowStride = segX + 1;
    for (let iy = 0; iy < segY; iy++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = iy * rowStride + ix;
        const b = a + 1;
        const c = (iy + 1) * rowStride + ix;
        const d = c + 1;
        indices.push(a, c, b);
        indices.push(b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Classic Gothic heater shield 3D extruded body with crisp metallic bevels.
   */
  private createShieldExtrudeGeometry(): THREE.ExtrudeGeometry {
    const s = new THREE.Shape();
    s.moveTo(-0.27, 0.30);
    s.lineTo(0.27, 0.30);
    s.lineTo(0.27, 0.02);
    s.quadraticCurveTo(0.255, -0.20, 0, -0.34);
    s.quadraticCurveTo(-0.255, -0.20, -0.27, 0.02);
    s.closePath();

    const geo = new THREE.ExtrudeGeometry(s, {
      depth: 0.052,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.016,
      bevelSegments: 3,
      curveSegments: 18,
    });
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Contoured heater-shield inner face geometry (matches shield silhouette exactly, no square corners!)
   * with normalized 0..1 UVs so the heraldic emblem fills the shield cleanly.
   */
  private createShieldFaceGeometry(): THREE.ShapeGeometry {
    const s = new THREE.Shape();
    const minX = -0.245;
    const maxX = 0.245;
    const minY = -0.308;
    const maxY = 0.275;

    s.moveTo(minX, maxY);
    s.lineTo(maxX, maxY);
    s.lineTo(maxX, 0.02);
    s.quadraticCurveTo(0.23, -0.18, 0, minY);
    s.quadraticCurveTo(-0.23, -0.18, minX, 0.02);
    s.closePath();

    const geo = new THREE.ShapeGeometry(s, 18);
    const pos = geo.attributes.position;
    const uvArr = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      uvArr[i * 2] = (px - minX) / (maxX - minX);
      uvArr[i * 2 + 1] = (py - minY) / (maxY - minY);
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Shared vector heraldic crest glyph drawer used on both shields and subtle unclaimed banner embroidery.
   */
  private drawHeraldicGlyph(
    ctx: CanvasRenderingContext2D,
    symbol: TrophyBadgeDef['symbol'],
    cx: number,
    cy: number,
    scale: number,
    strokeColor: string,
    fillColor: string,
    accentFill: string
  ) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.strokeStyle = strokeColor;
    ctx.fillStyle = fillColor;
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (symbol === 'sword') {
      for (const ang of [-0.62, 0.62]) {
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
    } else if (symbol === 'knight') {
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
    } else if (symbol === 'tower') {
      ctx.fillRect(-46, -68, 22, 26);
      ctx.fillRect(-11, -68, 22, 26);
      ctx.fillRect(24, -68, 22, 26);
      ctx.fillRect(-46, -42, 92, 24);
      ctx.fillRect(-36, -18, 72, 70);
      ctx.fillRect(-52, 52, 104, 20);
      ctx.fillStyle = accentFill;
      ctx.beginPath();
      ctx.arc(0, 22, 16, Math.PI, 0);
      ctx.lineTo(16, 52);
      ctx.lineTo(-16, 52);
      ctx.closePath();
      ctx.fill();
    } else if (symbol === 'star') {
      ctx.beginPath();
      for (let i = 0; i < 16; i++) {
        const r = i % 2 === 0 ? 84 : 33;
        const a = (i * Math.PI) / 8 - Math.PI / 2;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, 17, 0, Math.PI * 2);
      ctx.fillStyle = accentFill;
      ctx.fill();
    } else if (symbol === 'crown') {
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
    } else if (symbol === 'dragon') {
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
    } else if (symbol === 'dagger') {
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
  }

  /**
   * Procedural medieval woven tapestry banner texture (512 × 640):
   * - Unlocked: rich dyed castle velvet/damask weave, gold brocade side trims, bottom gold fringe,
   *   woven motto & Chinese title in the lower scroll band.
   * - Locked: weathered stone-linen unclaimed banner with subtle stitched emblem outline & muted hem.
   */
  private createBannerTexture(
    def: TrophyBadgeDef,
    unlocked: boolean,
    maxAniso: number
  ): THREE.CanvasTexture {
    const w = 512;
    const h = 640;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    // 1. Base woven fabric gradient
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    if (unlocked) {
      bgGrad.addColorStop(0, def.primaryHex);
      bgGrad.addColorStop(0.58, def.primaryHex);
      bgGrad.addColorStop(1, '#121018');
    } else {
      // Weathered medieval slate-linen banner (warm stone-parchment grey, NOT black)
      bgGrad.addColorStop(0, '#3e3b36');
      bgGrad.addColorStop(0.65, '#302e2a');
      bgGrad.addColorStop(1, '#23211e');
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // 2. Subtle vertical woven warp & horizontal weft tapestry grain
    ctx.fillStyle = unlocked ? 'rgba(255, 245, 220, 0.035)' : 'rgba(255, 248, 230, 0.03)';
    for (let x = 0; x < w; x += 6) {
      ctx.fillRect(x, 0, 2, h);
    }
    ctx.fillStyle = 'rgba(0, 0, 0, 0.065)';
    for (let y = 0; y < h; y += 5) {
      ctx.fillRect(0, y, w, 1.5);
    }

    // Subtle diamond damask tapestry pattern on unlocked banners
    if (unlocked) {
      ctx.strokeStyle = 'rgba(255, 232, 170, 0.065)';
      ctx.lineWidth = 2;
      const step = 44;
      for (let y = -step; y < h + step; y += step) {
        for (let x = -step; x < w + step; x += step) {
          ctx.beginPath();
          ctx.moveTo(x, y - 16);
          ctx.lineTo(x + 16, y);
          ctx.lineTo(x, y + 16);
          ctx.lineTo(x - 16, y);
          ctx.closePath();
          ctx.stroke();
        }
      }
    }

    // 3. Top stitched rod hem & side brocade trim bands
    const trimColor = unlocked ? def.rimHex : 'rgba(164, 152, 130, 0.42)';
    const innerTrim = unlocked ? 'rgba(255, 242, 198, 0.48)' : 'rgba(140, 130, 114, 0.22)';

    // Top horizontal rod casing stitch
    ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
    ctx.fillRect(0, 0, w, 34);
    ctx.strokeStyle = trimColor;
    ctx.lineWidth = unlocked ? 6 : 3;
    ctx.beginPath();
    ctx.moveTo(16, 36);
    ctx.lineTo(w - 16, 36);
    ctx.stroke();

    // Left & right vertical brocade borders
    ctx.strokeStyle = trimColor;
    ctx.lineWidth = unlocked ? 12 : 6;
    ctx.beginPath();
    ctx.moveTo(22, 36);
    ctx.lineTo(22, h);
    ctx.moveTo(w - 22, 36);
    ctx.lineTo(w - 22, h);
    ctx.stroke();

    ctx.strokeStyle = innerTrim;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(38, 44);
    ctx.lineTo(38, h);
    ctx.moveTo(w - 38, 44);
    ctx.lineTo(w - 38, h);
    ctx.stroke();

    // 4. Center stitched crest silhouette (for locked banners, gives an atmospheric woven placeholder)
    if (!unlocked) {
      ctx.save();
      ctx.strokeStyle = 'rgba(182, 170, 148, 0.26)';
      ctx.lineWidth = 5;
      ctx.setLineDash([12, 8]);
      ctx.beginPath();
      ctx.moveTo(156, 108);
      ctx.lineTo(356, 108);
      ctx.lineTo(356, 224);
      ctx.quadraticCurveTo(350, 314, 256, 366);
      ctx.quadraticCurveTo(162, 314, 156, 224);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();

      this.drawHeraldicGlyph(
        ctx,
        def.symbol,
        256,
        224,
        0.72,
        'rgba(182, 172, 154, 0.30)',
        'rgba(176, 166, 148, 0.22)',
        '#302e2a'
      );
    }

    // 5. Lower woven title scroll band (positioned cleanly above the bottom swallowtail notch)
    const bandY = 404;
    const bandH = 104;
    ctx.fillStyle = unlocked ? 'rgba(10, 8, 14, 0.62)' : 'rgba(20, 18, 16, 0.48)';
    ctx.fillRect(42, bandY, w - 84, bandH);

    ctx.strokeStyle = trimColor;
    ctx.lineWidth = unlocked ? 4 : 2;
    ctx.beginPath();
    ctx.moveTo(42, bandY);
    ctx.lineTo(w - 42, bandY);
    ctx.moveTo(42, bandY + bandH);
    ctx.lineTo(w - 42, bandY + bandH);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = unlocked ? '#fcf3da' : '#b2aa9a';
    ctx.font = 'bold 42px "Noto Sans SC", "PingFang SC", serif';
    ctx.fillText(def.title, w / 2, bandY + 38);

    ctx.fillStyle = unlocked ? def.rimHex : '#8a8275';
    ctx.font = '600 22px Georgia, serif';
    ctx.fillText(unlocked ? def.ribbonText : 'UNCLAIMED · 待征', w / 2, bandY + 78);

    // 6. Decorative gold/linen fringe tassels along the bottom hem
    ctx.strokeStyle = unlocked ? def.rimHex : 'rgba(165, 154, 134, 0.45)';
    ctx.lineWidth = 4;
    for (let x = 28; x <= w - 28; x += 12) {
      const distFromCenter = Math.abs(x / w - 0.5) * 2;
      const hemY = h - (1 - distFromCenter) * (h * 0.17);
      ctx.beginPath();
      ctx.moveTo(x, hemY - 22);
      ctx.lineTo(x, hemY);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    return tex;
  }

  /**
   * Procedural sculpted enamel face texture for the 3D beveled heraldic war shield.
   */
  private createShieldEmblemTexture(def: TrophyBadgeDef, maxAniso: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    const cx = 256;
    const cy = 232;

    // Rich radial metallic-enamel field
    const bgGrad = ctx.createRadialGradient(cx, cy - 40, 24, cx, cy + 20, 290);
    bgGrad.addColorStop(0, def.primaryHex);
    bgGrad.addColorStop(0.72, def.primaryHex);
    bgGrad.addColorStop(1, '#09080e');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, 512, 512);

    // Subtle heraldic quartering / cross sheen
    ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.fillRect(0, 0, 256, 240);
    ctx.fillRect(256, 240, 256, 272);

    // Fine inner gilded ring framing the central war symbol
    ctx.strokeStyle = def.rimHex;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(cx, cy - 6, 156, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 245, 210, 0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy - 6, 138, 0, Math.PI * 2);
    ctx.stroke();

    // Central high-contrast war crest glyph
    this.drawHeraldicGlyph(
      ctx,
      def.symbol,
      cx,
      cy - 8,
      1.12,
      def.rimHex,
      def.rimHex,
      def.symbol === 'star' ? '#ffffff' : def.primaryHex
    );

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    return tex;
  }

  private buildBannerSlots(maxAniso: number) {
    const bannerW = 0.90;
    const bannerH = 1.06;
    const bannerGeo = this.createSwallowtailBannerGeometry(bannerW, bannerH);
    const shieldBodyGeo = this.createShieldExtrudeGeometry();
    const shieldFaceGeo = this.createShieldFaceGeometry();
    const glowGeo = new THREE.CircleGeometry(0.38, 28);

    const ironMat = new THREE.MeshStandardMaterial({
      color: 0x202228,
      roughness: 0.54,
      metalness: 0.82,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xc2973b,
      roughness: 0.30,
      metalness: 0.88,
    });
    const rivetGeo = new THREE.SphereGeometry(0.016, 8, 8);
    const rodGeo = new THREE.CylinderGeometry(0.016, 0.016, 1.04, 10);
    const finialGeo = new THREE.ConeGeometry(0.032, 0.11, 6);
    const ringGeo = new THREE.TorusGeometry(0.024, 0.007, 8, 12);

    const colPositions = [-1.92, -0.64, 0.64, 1.92];
    const rowTopBarY = [1.14, -0.18];

    TROPHY_BADGES.forEach((def, idx) => {
      const row = Math.floor(idx / 4);
      const col = idx % 4;
      const slotGroup = new THREE.Group();
      slotGroup.position.set(colPositions[col], rowTopBarY[row], 0.0);
      this.group.add(slotGroup);

      // 1. Stone-bolted wrought-iron hanging crossbar & spear finials (directly on castle wall)
      const rod = new THREE.Mesh(rodGeo, ironMat);
      rod.rotation.z = Math.PI / 2;
      rod.position.set(0, 0, 0.075);
      slotGroup.add(rod);

      for (const s of [-1, 1]) {
        // Wall mount bracket bolted straight into castle masonry
        const wallPlate = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.085, 0.02), ironMat);
        wallPlate.position.set(s * 0.43, 0, 0.01);
        slotGroup.add(wallPlate);

        const standoff = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.024, 0.075), ironMat);
        standoff.position.set(s * 0.43, 0, 0.042);
        slotGroup.add(standoff);

        // Antique brass spearhead finial at each rod end
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 8), brassMat);
        bulb.position.set(s * 0.52, 0, 0.075);
        slotGroup.add(bulb);

        const tip = new THREE.Mesh(finialGeo, brassMat);
        tip.rotation.z = -s * (Math.PI / 2);
        tip.position.set(s * 0.59, 0, 0.075);
        slotGroup.add(tip);
      }

      // Iron suspension rings along crossbar
      for (const rx of [-0.30, 0, 0.30]) {
        const ring = new THREE.Mesh(ringGeo, ironMat);
        ring.rotation.y = Math.PI / 2;
        ring.position.set(rx, -0.01, 0.075);
        slotGroup.add(ring);
      }

      // 2. Pivoting hanging banner assembly (sways gently from the top iron crossbar)
      const bannerPivot = new THREE.Group();
      bannerPivot.position.set(0, -0.02, 0.078);
      slotGroup.add(bannerPivot);

      // 2a. Locked State: Weathered slate-linen castle banner + empty wrought-iron shield hook
      const lockedTex = this.createBannerTexture(def, false, maxAniso);
      const lockedMat = new THREE.MeshStandardMaterial({
        map: lockedTex,
        roughness: 0.90,
        metalness: 0.04,
        side: THREE.DoubleSide,
      });
      const lockedBannerMesh = new THREE.Mesh(bannerGeo, lockedMat);
      lockedBannerMesh.receiveShadow = true;
      bannerPivot.add(lockedBannerMesh);

      const emptyHookGroup = new THREE.Group();
      emptyHookGroup.position.set(0, -0.34, 0.032);
      const hookRing = new THREE.Mesh(new THREE.TorusGeometry(0.034, 0.008, 8, 14), ironMat);
      emptyHookGroup.add(hookRing);
      const hookPeg = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.018, 0.045, 8), ironMat);
      hookPeg.rotation.x = Math.PI / 2;
      hookPeg.position.set(0, 0.032, -0.01);
      emptyHookGroup.add(hookPeg);
      bannerPivot.add(emptyHookGroup);

      // 2b. Unlocked State: Royal dyed velvet war banner + sculpted 3D metallic war shield
      const unlockedTex = this.createBannerTexture(def, true, maxAniso);
      const unlockedMat = new THREE.MeshStandardMaterial({
        map: unlockedTex,
        roughness: 0.80,
        metalness: 0.08,
        emissive: def.emissiveHex,
        emissiveIntensity: 0.05,
        side: THREE.DoubleSide,
      });
      const unlockedBannerMesh = new THREE.Mesh(bannerGeo, unlockedMat);
      unlockedBannerMesh.visible = false;
      unlockedBannerMesh.receiveShadow = true;
      bannerPivot.add(unlockedBannerMesh);

      // 3D Sculpted Heraldic War Shield mounted on the upper field of the royal banner
      const shieldGroup = new THREE.Group();
      shieldGroup.visible = false;
      shieldGroup.position.set(0, -0.35, 0.045);

      const rimMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(def.rimHex),
        roughness: 0.22,
        metalness: 0.90,
        emissive: def.emissiveHex,
        emissiveIntensity: 0.14,
      });

      // Beveled metallic heater shield frame
      const shieldBody = new THREE.Mesh(shieldBodyGeo, rimMat);
      shieldBody.castShadow = false;
      shieldGroup.add(shieldBody);

      // Matching contoured shield enamel face (zero square corners!)
      const emblemTex = this.createShieldEmblemTexture(def, maxAniso);
      const faceMat = new THREE.MeshStandardMaterial({
        map: emblemTex,
        roughness: 0.28,
        metalness: 0.42,
        emissive: def.emissiveHex,
        emissiveIntensity: 0.10,
      });
      const facePlate = new THREE.Mesh(shieldFaceGeo, faceMat);
      facePlate.position.set(0, 0, 0.074);
      shieldGroup.add(facePlate);

      // 6 sculpted perimeter metallic rivets around the shield rim
      const rivetCoords: [number, number][] = [
        [-0.23, 0.26],
        [0.0, 0.27],
        [0.23, 0.26],
        [-0.23, 0.02],
        [0.23, 0.02],
        [0.0, -0.295],
      ];
      for (const [rx, ry] of rivetCoords) {
        const rivet = new THREE.Mesh(rivetGeo, rimMat);
        rivet.position.set(rx, ry, 0.076);
        shieldGroup.add(rivet);
      }

      // Top forged gilded clasp & suspension ring linking shield to banner
      const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.055, 0.04), rimMat);
      clasp.position.set(0, 0.315, 0.036);
      shieldGroup.add(clasp);

      const hangRing = new THREE.Mesh(new THREE.TorusGeometry(0.034, 0.009, 8, 16), rimMat);
      hangRing.position.set(0, 0.36, 0.036);
      shieldGroup.add(hangRing);

      // Tasteful heraldic glow behind the unlocked war shield
      const glowMat = new THREE.MeshBasicMaterial({
        color: def.emissiveHex,
        transparent: true,
        opacity: 0.18,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const glowMesh = new THREE.Mesh(glowGeo, glowMat);
      glowMesh.position.set(0, -0.01, -0.006);
      shieldGroup.add(glowMesh);

      bannerPivot.add(shieldGroup);

      this.slots.push({
        id: def.id,
        def,
        slotGroup,
        bannerPivot,
        lockedBannerMesh,
        emptyHookGroup,
        unlockedBannerMesh,
        shieldGroup,
        glowMesh,
        unlocked: false,
        revealAnim: 1,
        phaseOffset: idx * 0.85 + row * 1.3,
      });
    });
  }

  public syncUnlockedBadges(unlockedIds: string[], animateNewIds: string[] = []) {
    const owned = new Set(unlockedIds);
    const animateSet = new Set(animateNewIds);

    for (const slot of this.slots) {
      const isNowUnlocked = owned.has(slot.id);
      slot.unlocked = isNowUnlocked;
      slot.unlockedBannerMesh.visible = isNowUnlocked;
      slot.shieldGroup.visible = isNowUnlocked;
      slot.lockedBannerMesh.visible = !isNowUnlocked;
      slot.emptyHookGroup.visible = !isNowUnlocked;

      if (isNowUnlocked && animateSet.has(slot.id)) {
        slot.revealAnim = 0;
      } else if (isNowUnlocked) {
        slot.revealAnim = 1;
        slot.shieldGroup.scale.setScalar(1);
        slot.shieldGroup.position.z = 0.045;
      }
    }
  }

  public update(dt: number, elapsedTotal: number) {
    // 1. Subtle castle-draft tapestry sway on all 8 hanging banners + unlock settle animation
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      const baseSway =
        0.022 +
        Math.sin(elapsedTotal * 1.15 + slot.phaseOffset) * 0.014 +
        Math.sin(elapsedTotal * 2.05 + slot.phaseOffset * 1.7) * 0.005;

      if (slot.unlocked && slot.revealAnim < 1) {
        slot.revealAnim = Math.min(1, slot.revealAnim + dt * 1.25);
        const eased = 1 - Math.pow(1 - slot.revealAnim, 3);
        const overshoot = 1 + Math.sin(slot.revealAnim * Math.PI) * 0.14;
        slot.shieldGroup.scale.setScalar(Math.max(0.25, eased * overshoot));
        slot.shieldGroup.position.z = 0.045 + (1 - eased) * 0.34;
        // Damped pendulum swing as the heavy shield mounts onto the castle banner
        const swing = Math.sin(slot.revealAnim * Math.PI * 3) * (1 - slot.revealAnim) * 0.14;
        slot.bannerPivot.rotation.x = baseSway + swing;
      } else {
        slot.bannerPivot.rotation.x = baseSway;
      }

      if (slot.unlocked) {
        const mat = slot.glowMesh.material as THREE.MeshBasicMaterial;
        mat.opacity = 0.13 + Math.sin(elapsedTotal * 2.0 + i * 0.9) * 0.05;
      }
    }

    // 2. Gentle medieval torchlight flicker on the two flanking wall sconces
    for (let i = 0; i < this.sconces.length; i++) {
      const sc = this.sconces[i];
      const f =
        Math.sin(elapsedTotal * 6.5 + sc.phase) * 0.5 +
        Math.sin(elapsedTotal * 11.3 + sc.phase * 1.9) * 0.35 +
        Math.sin(elapsedTotal * 17.1 + sc.phase * 0.7) * 0.15;
      sc.light.intensity = 2.45 + f * 0.28;
      sc.flameCore.scale.set(1 + f * 0.06, 1 + f * 0.14, 1 + f * 0.06);
      sc.flameHalo.scale.set(0.9 + f * 0.07, 1.35 + f * 0.12, 0.9 + f * 0.07);
    }
  }
}
