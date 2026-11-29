import * as THREE from 'three';
import type { PieceThemeConfig } from '../themes/pieceThemes';

export interface OpponentStateInput {
  aiThinking: boolean;
  elo: number;
  inCheck: boolean;
  gameOver: boolean;
  aiWon: boolean;
}

/**
 * Sculpted Gothic Archmage / Chess Sovereign seated across the chessboard from the player.
 * Composite multi-part PBR model (12+ sculpted sub-meshes using Lathe/Extrude/Tube geometries)
 * with grounded bottom-center pivot at y = 0 (cathedral floor), zero per-frame GC allocations,
 * dynamic ELO crown tiers, thinking/move/check reactions, and full theme material synchronization.
 */
export class OpponentFigure {
  private readonly scene: THREE.Scene;
  private readonly root: THREE.Group;
  private readonly bodyPivot: THREE.Group;
  private readonly headPivot: THREE.Group;
  private readonly rightArmPivot: THREE.Group;
  private readonly orbPivot: THREE.Group;
  private readonly haloOuter: THREE.Mesh;
  private readonly haloInner: THREE.Mesh;
  private readonly crownGroup: THREE.Group;
  private readonly grandCrownSpire: THREE.Mesh;
  private readonly staffOrb: THREE.Mesh;
  private readonly orbLight: THREE.PointLight;

  // Theme-reactive PBR materials (roughness varies >= 0.25 across adjacent surfaces)
  private readonly daisMat: THREE.MeshStandardMaterial;
  private readonly robeMat: THREE.MeshStandardMaterial;
  private readonly armorMat: THREE.MeshStandardMaterial;
  private readonly trimMat: THREE.MeshStandardMaterial;
  private readonly maskMat: THREE.MeshStandardMaterial;
  private readonly eyeMat: THREE.MeshStandardMaterial;
  private readonly orbMat: THREE.MeshStandardMaterial;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private targetZ = -2.72;
  private targetRotY = 0;
  private currentZ = -2.72;
  private currentRotY = 0;

  private aiThinking = false;
  private elo = 1200;
  private inCheck = false;
  private gameOver = false;
  private aiWon = false;

  private thinkBlend = 0;
  private moveNodTimer = 0;
  private disposed = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.root.name = 'OpponentArchmageFigure';

    // 1. Varied PBR Materials
    this.daisMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x22242c,
        roughness: 0.86,
        metalness: 0.08,
      })
    );
    this.robeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1a1e2a,
        roughness: 0.84,
        metalness: 0.08,
      })
    );
    this.armorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b4150,
        roughness: 0.36,
        metalness: 0.72,
      })
    );
    this.trimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd8ad45,
        roughness: 0.24,
        metalness: 0.88,
        emissive: 0x2c1c05,
        emissiveIntensity: 0.22,
      })
    );
    this.maskMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x161820,
        roughness: 0.32,
        metalness: 0.78,
      })
    );
    this.eyeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfff0b8,
        roughness: 0.12,
        metalness: 0.05,
        emissive: 0xffb83c,
        emissiveIntensity: 2.2,
      })
    );
    this.orbMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffe49e,
        roughness: 0.14,
        metalness: 0.1,
        emissive: 0xffa62b,
        emissiveIntensity: 1.5,
      })
    );

    // 2. Stepped Stone Dais / Throne Pedestal (LatheGeometry grounded at y = 0)
    const daisPoints = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.68, 0.0),
      new THREE.Vector2(0.64, 0.1),
      new THREE.Vector2(0.56, 0.14),
      new THREE.Vector2(0.52, 0.42),
      new THREE.Vector2(0.58, 0.48),
      new THREE.Vector2(0.55, 0.56),
      new THREE.Vector2(0.0, 0.56),
    ];
    const daisGeo = this.trackGeo(new THREE.LatheGeometry(daisPoints, 10));
    const daisMesh = new THREE.Mesh(daisGeo, this.daisMat);
    daisMesh.castShadow = true;
    daisMesh.receiveShadow = true;
    this.root.add(daisMesh);

    // Metallic inlay ring around dais lip
    const daisRingGeo = this.trackGeo(new THREE.TorusGeometry(0.555, 0.018, 10, 24));
    const daisRing = new THREE.Mesh(daisRingGeo, this.trimMat);
    daisRing.rotation.x = Math.PI / 2;
    daisRing.position.y = 0.51;
    this.root.add(daisRing);

    // Sculpted Gothic High-Back Throne Spine behind the Archmage (ExtrudeGeometry)
    const throneShape = new THREE.Shape();
    throneShape.moveTo(-0.46, 0.45);
    throneShape.lineTo(-0.52, 1.52);
    throneShape.lineTo(-0.24, 2.02);
    throneShape.lineTo(0.0, 2.32);
    throneShape.lineTo(0.24, 2.02);
    throneShape.lineTo(0.52, 1.52);
    throneShape.lineTo(0.46, 0.45);
    throneShape.closePath();

    const throneGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(throneShape, {
        depth: 0.1,
        bevelEnabled: true,
        bevelThickness: 0.025,
        bevelSize: 0.025,
        bevelSegments: 2,
      })
    );
    const throneMesh = new THREE.Mesh(throneGeo, this.daisMat);
    throneMesh.position.set(0, 0, -0.34);
    throneMesh.castShadow = true;
    throneMesh.receiveShadow = true;
    this.root.add(throneMesh);

    // Gilded Gothic arch trim framing the throne backrest
    const archCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.44, 0.56, -0.22),
      new THREE.Vector3(-0.47, 1.48, -0.22),
      new THREE.Vector3(-0.22, 1.96, -0.22),
      new THREE.Vector3(0.0, 2.24, -0.22),
      new THREE.Vector3(0.22, 1.96, -0.22),
      new THREE.Vector3(0.47, 1.48, -0.22),
      new THREE.Vector3(0.44, 0.56, -0.22),
    ]);
    const archTrimGeo = this.trackGeo(new THREE.TubeGeometry(archCurve, 28, 0.022, 8, false));
    const archTrimMesh = new THREE.Mesh(archTrimGeo, this.trimMat);
    archTrimMesh.castShadow = true;
    this.root.add(archTrimMesh);

    // 3. Articulated Upper Body Pivot (sits atop the dais at y = 0.54)
    this.bodyPivot = new THREE.Group();
    this.bodyPivot.position.set(0, 0.54, 0.02);
    this.root.add(this.bodyPivot);

    // Draped Ceremonial Robe / Mantle (sculpted LatheGeometry)
    const robePoints = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.44, 0.0),
      new THREE.Vector2(0.4, 0.25),
      new THREE.Vector2(0.32, 0.56),
      new THREE.Vector2(0.26, 0.8),
      new THREE.Vector2(0.31, 0.96),
      new THREE.Vector2(0.18, 1.06),
      new THREE.Vector2(0.0, 1.06),
    ];
    const robeGeo = this.trackGeo(new THREE.LatheGeometry(robePoints, 16));
    const robeMesh = new THREE.Mesh(robeGeo, this.robeMat);
    robeMesh.castShadow = true;
    robeMesh.receiveShadow = true;
    this.bodyPivot.add(robeMesh);

    // Armored Cuirass Chestplate
    const chestGeo = this.trackGeo(new THREE.CylinderGeometry(0.27, 0.21, 0.44, 8));
    chestGeo.scale(1.18, 1.0, 0.78);
    const chestMesh = new THREE.Mesh(chestGeo, this.armorMat);
    chestMesh.position.set(0, 0.84, 0.05);
    chestMesh.castShadow = true;
    chestMesh.receiveShadow = true;
    this.bodyPivot.add(chestMesh);

    // Sculpted Chest Crest / Diamond Medallion (ExtrudeGeometry)
    const crestShape = new THREE.Shape();
    crestShape.moveTo(0, 0.14);
    crestShape.lineTo(0.085, 0.02);
    crestShape.lineTo(0, -0.14);
    crestShape.lineTo(-0.085, 0.02);
    crestShape.closePath();
    const crestGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(crestShape, {
        depth: 0.026,
        bevelEnabled: true,
        bevelThickness: 0.01,
        bevelSize: 0.008,
        bevelSegments: 2,
      })
    );
    const crestMesh = new THREE.Mesh(crestGeo, this.trimMat);
    crestMesh.position.set(0, 0.86, 0.23);
    this.bodyPivot.add(crestMesh);

    // Flared Layered Shoulder Pauldrons (Left & Right)
    const pauldronGeo = this.trackGeo(
      new THREE.SphereGeometry(0.19, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.58)
    );
    pauldronGeo.scale(1.25, 0.92, 1.05);
    const pauldronRimGeo = this.trackGeo(new THREE.TorusGeometry(0.185, 0.015, 8, 20));
    pauldronRimGeo.scale(1.22, 1.04, 1.0);

    for (const side of [-1, 1]) {
      const pGroup = new THREE.Group();
      pGroup.position.set(side * 0.34, 1.01, 0.03);
      pGroup.rotation.z = side * -0.34;
      const pMesh = new THREE.Mesh(pauldronGeo, this.armorMat);
      pMesh.castShadow = true;
      pGroup.add(pMesh);

      const pRim = new THREE.Mesh(pauldronRimGeo, this.trimMat);
      pRim.rotation.x = Math.PI / 2;
      pRim.position.y = -0.02;
      pGroup.add(pRim);
      this.bodyPivot.add(pGroup);
    }

    // High Upturned Gothic Mantle Collar behind neck
    const collarShape = new THREE.Shape();
    collarShape.moveTo(-0.24, 0.0);
    collarShape.lineTo(-0.31, 0.3);
    collarShape.lineTo(-0.15, 0.36);
    collarShape.lineTo(0.0, 0.3);
    collarShape.lineTo(0.15, 0.36);
    collarShape.lineTo(0.31, 0.3);
    collarShape.lineTo(0.24, 0.0);
    collarShape.closePath();
    const collarGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(collarShape, {
        depth: 0.03,
        bevelEnabled: true,
        bevelThickness: 0.008,
        bevelSize: 0.008,
        bevelSegments: 2,
      })
    );
    const collarMesh = new THREE.Mesh(collarGeo, this.robeMat);
    collarMesh.position.set(0, 1.02, -0.14);
    collarMesh.rotation.x = -0.22;
    collarMesh.castShadow = true;
    this.bodyPivot.add(collarMesh);

    // 4. Head, Hooded Cowl, Visor Mask, Luminous Eyes & Tiered Crown
    this.headPivot = new THREE.Group();
    this.headPivot.position.set(0, 1.24, 0.04);
    this.bodyPivot.add(this.headPivot);

    // Sculpted Pointed Hood Cowl
    const hoodPoints = [
      new THREE.Vector2(0.0, -0.14),
      new THREE.Vector2(0.21, -0.1),
      new THREE.Vector2(0.23, 0.06),
      new THREE.Vector2(0.21, 0.21),
      new THREE.Vector2(0.13, 0.31),
      new THREE.Vector2(0.02, 0.38),
      new THREE.Vector2(0.0, 0.38),
    ];
    const hoodGeo = this.trackGeo(new THREE.LatheGeometry(hoodPoints, 14));
    hoodGeo.scale(1.0, 1.0, 1.15);
    const hoodMesh = new THREE.Mesh(hoodGeo, this.robeMat);
    hoodMesh.position.set(0, 0.0, -0.02);
    hoodMesh.castShadow = true;
    this.headPivot.add(hoodMesh);

    // Armored Visor Mask recessed inside hood
    const maskGeo = this.trackGeo(new THREE.CylinderGeometry(0.12, 0.085, 0.24, 7));
    maskGeo.scale(1.05, 1.0, 0.92);
    const maskMesh = new THREE.Mesh(maskGeo, this.maskMat);
    maskMesh.position.set(0, 0.04, 0.09);
    this.headPivot.add(maskMesh);

    // Metallic Nose Bridge / Mask Crest
    const bridgeGeo = this.trackGeo(new THREE.BoxGeometry(0.022, 0.16, 0.036));
    const bridgeMesh = new THREE.Mesh(bridgeGeo, this.trimMat);
    bridgeMesh.position.set(0, 0.05, 0.195);
    this.headPivot.add(bridgeMesh);

    // Luminous Glowing Eyes (2 angled visor slits)
    const eyeGeo = this.trackGeo(new THREE.BoxGeometry(0.052, 0.018, 0.018));
    for (const side of [-1, 1]) {
      const eyeMesh = new THREE.Mesh(eyeGeo, this.eyeMat);
      eyeMesh.position.set(side * 0.052, 0.075, 0.192);
      eyeMesh.rotation.z = side * 0.18;
      eyeMesh.rotation.y = side * -0.2;
      this.headPivot.add(eyeMesh);
    }

    // Tiered Sovereign Crown (scales dynamically with AI ELO)
    this.crownGroup = new THREE.Group();
    this.crownGroup.position.set(0, 0.22, 0.04);
    this.headPivot.add(this.crownGroup);

    const circletGeo = this.trackGeo(new THREE.TorusGeometry(0.165, 0.018, 8, 22));
    const circletMesh = new THREE.Mesh(circletGeo, this.trimMat);
    circletMesh.rotation.x = Math.PI / 2;
    this.crownGroup.add(circletMesh);

    const spireGeo = this.trackGeo(new THREE.ConeGeometry(0.032, 0.16, 4));
    const spireAngles = [-0.72, -0.36, 0, 0.36, 0.72];
    spireAngles.forEach((ang, idx) => {
      const spire = new THREE.Mesh(spireGeo, this.trimMat);
      const isCenter = idx === 2;
      const rad = 0.165;
      spire.position.set(Math.sin(ang) * rad, isCenter ? 0.1 : 0.075, Math.cos(ang) * rad);
      spire.scale.setScalar(isCenter ? 1.25 : 0.85);
      this.crownGroup.add(spire);
    });

    // Extra Grandmaster Sovereign Spire (shown at ELO >= 1800)
    const grandSpireGeo = this.trackGeo(new THREE.OctahedronGeometry(0.048, 0));
    grandSpireGeo.scale(0.85, 1.65, 0.85);
    this.grandCrownSpire = new THREE.Mesh(grandSpireGeo, this.orbMat);
    this.grandCrownSpire.position.set(0, 0.24, 0.14);
    this.crownGroup.add(this.grandCrownSpire);

    // 5. Left Arm holding Tall Arcane Staff
    const staffCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.46, 0.02, 0.16),
      new THREE.Vector3(-0.48, 0.85, 0.22),
      new THREE.Vector3(-0.5, 1.48, 0.24),
      new THREE.Vector3(-0.44, 1.72, 0.26),
    ]);
    const staffGeo = this.trackGeo(new THREE.TubeGeometry(staffCurve, 20, 0.022, 8, false));
    const staffMesh = new THREE.Mesh(staffGeo, this.armorMat);
    staffMesh.castShadow = true;
    this.bodyPivot.add(staffMesh);

    const staffCradleGeo = this.trackGeo(new THREE.TorusGeometry(0.085, 0.015, 8, 18, Math.PI * 1.45));
    const staffCradle = new THREE.Mesh(staffCradleGeo, this.trimMat);
    staffCradle.position.set(-0.44, 1.78, 0.26);
    staffCradle.rotation.z = -Math.PI * 0.22;
    this.bodyPivot.add(staffCradle);

    const staffGemGeo = this.trackGeo(new THREE.OctahedronGeometry(0.055, 0));
    this.staffOrb = new THREE.Mesh(staffGemGeo, this.orbMat);
    this.staffOrb.position.set(-0.44, 1.79, 0.26);
    this.bodyPivot.add(this.staffOrb);

    // 6. Right Arm Extended Toward Board + Levitating Arcane Focus Orb & Astrolabe Rings
    this.rightArmPivot = new THREE.Group();
    this.rightArmPivot.position.set(0.36, 0.94, 0.06);
    this.bodyPivot.add(this.rightArmPivot);

    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.0, 0.0, 0.0),
      new THREE.Vector3(0.08, -0.18, 0.16),
      new THREE.Vector3(0.04, -0.16, 0.38),
    ]);
    const armGeo = this.trackGeo(new THREE.TubeGeometry(armCurve, 14, 0.062, 8, false));
    const armMesh = new THREE.Mesh(armGeo, this.robeMat);
    armMesh.castShadow = true;
    this.rightArmPivot.add(armMesh);

    const gauntletGeo = this.trackGeo(new THREE.CylinderGeometry(0.045, 0.058, 0.14, 8));
    gauntletGeo.rotateX(Math.PI * 0.45);
    const gauntletMesh = new THREE.Mesh(gauntletGeo, this.armorMat);
    gauntletMesh.position.set(0.04, -0.15, 0.42);
    this.rightArmPivot.add(gauntletMesh);

    this.orbPivot = new THREE.Group();
    this.orbPivot.position.set(0.04, 0.04, 0.48);
    this.rightArmPivot.add(this.orbPivot);

    const coreOrbGeo = this.trackGeo(new THREE.IcosahedronGeometry(0.082, 1));
    const coreOrbMesh = new THREE.Mesh(coreOrbGeo, this.orbMat);
    this.orbPivot.add(coreOrbMesh);

    const outerHaloGeo = this.trackGeo(new THREE.TorusGeometry(0.145, 0.011, 8, 28));
    this.haloOuter = new THREE.Mesh(outerHaloGeo, this.trimMat);
    this.orbPivot.add(this.haloOuter);

    const innerHaloGeo = this.trackGeo(new THREE.TorusGeometry(0.112, 0.008, 8, 24));
    this.haloInner = new THREE.Mesh(innerHaloGeo, this.trimMat);
    this.orbPivot.add(this.haloInner);

    // Subtle local light casting gentle glow onto the opponent's mask & armor
    this.orbLight = new THREE.PointLight(0xffb44c, 0.85, 3.4, 1.7);
    this.orbLight.position.set(0.0, 0.04, 0.05);
    this.orbPivot.add(this.orbLight);

    // Ground solidly on cathedral floor across from White by default
    this.root.position.set(0, 0, this.currentZ);
    this.root.rotation.y = this.currentRotY;
    this.scene.add(this.root);
    this.applyEloVisuals();
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }

  /**
   * Position the opponent across the chessboard from the player.
   * When player is White (+Z), AI sits at -Z facing +Z (rotY = 0).
   * When player is Black (-Z), AI sits at +Z facing -Z (rotY = Math.PI).
   */
  public setPlayerSide(playerColor: 'w' | 'b' | string, immediate = false): void {
    const aiIsBlack = playerColor !== 'b';
    this.targetZ = aiIsBlack ? -2.72 : 2.72;
    this.targetRotY = aiIsBlack ? 0 : Math.PI;
    if (immediate) {
      this.currentZ = this.targetZ;
      this.currentRotY = this.targetRotY;
      this.root.position.set(0, 0, this.currentZ);
      this.root.rotation.y = this.currentRotY;
    }
  }

  public setState(input: Partial<OpponentStateInput>): void {
    if (typeof input.aiThinking === 'boolean') this.aiThinking = input.aiThinking;
    if (typeof input.elo === 'number' && input.elo !== this.elo) {
      this.elo = input.elo;
      this.applyEloVisuals();
    }
    if (typeof input.inCheck === 'boolean') this.inCheck = input.inCheck;
    if (typeof input.gameOver === 'boolean') this.gameOver = input.gameOver;
    if (typeof input.aiWon === 'boolean') this.aiWon = input.aiWon;
  }

  public pulseMoveReaction(): void {
    this.moveNodTimer = 0.72;
  }

  private applyEloVisuals(): void {
    const tierScale =
      this.elo >= 2200 ? 1.18 : this.elo >= 1600 ? 1.06 : this.elo >= 1000 ? 0.96 : 0.85;
    this.crownGroup.scale.setScalar(tierScale);
    this.grandCrownSpire.visible = this.elo >= 1600;
    this.haloInner.visible = this.elo >= 1200;
  }

  public applyTheme(theme: PieceThemeConfig): void {
    const atm = theme.atmosphere;
    this.daisMat.color.setHex(atm.altarStone);
    this.robeMat.color.setHex(atm.opponentRobe);
    this.armorMat.color.setHex(atm.opponentArmor);
    this.trimMat.color.setHex(theme.goldTrim.color);
    this.trimMat.emissive.setHex(theme.goldTrim.emissive);
    this.trimMat.emissiveIntensity = Math.max(0.18, theme.goldTrim.emissiveIntensity);
    this.maskMat.color.setHex(theme.blackPiece.color);
    this.eyeMat.color.setHex(atm.opponentGlow);
    this.eyeMat.emissive.setHex(atm.opponentGlow);
    this.orbMat.color.setHex(atm.opponentGlow);
    this.orbMat.emissive.setHex(atm.opponentGlow);
    this.orbLight.color.setHex(atm.opponentGlow);
  }

  public update(dt: number, elapsed: number): void {
    if (this.disposed) return;

    // Smoothly transition across sides if player switched color
    const lerpAlpha = Math.min(1, dt * 5.0);
    if (Math.abs(this.currentZ - this.targetZ) > 0.002) {
      this.currentZ += (this.targetZ - this.currentZ) * lerpAlpha;
      this.root.position.z = this.currentZ;
    }
    if (Math.abs(this.currentRotY - this.targetRotY) > 0.002) {
      this.currentRotY += (this.targetRotY - this.currentRotY) * lerpAlpha;
      this.root.rotation.y = this.currentRotY;
    }

    // Smooth blend into focused "thinking" posture
    const thinkTarget = this.aiThinking ? 1.0 : 0.0;
    this.thinkBlend += (thinkTarget - this.thinkBlend) * Math.min(1, dt * 4.5);

    if (this.moveNodTimer > 0) {
      this.moveNodTimer = Math.max(0, this.moveNodTimer - dt);
    }
    const nodPulse = this.moveNodTimer > 0 ? Math.sin((this.moveNodTimer / 0.72) * Math.PI) : 0;

    // Calm breathing & posture animation (zero allocations)
    const breath = Math.sin(elapsed * 1.45) * 0.012;
    this.bodyPivot.position.y = 0.54 + breath;

    let torsoLeanX = 0.03 + this.thinkBlend * 0.13 + nodPulse * 0.06;
    if (this.gameOver && !this.aiWon) {
      torsoLeanX = 0.22; // Bow in defeat
    } else if (this.gameOver && this.aiWon) {
      torsoLeanX = -0.05; // Regal upright triumph
    }
    this.bodyPivot.rotation.x = torsoLeanX;
    this.bodyPivot.rotation.y = Math.sin(elapsed * 0.55) * 0.045 * (1 - this.thinkBlend * 0.5);

    // Head subtle gaze scanning across the board
    this.headPivot.rotation.y = Math.sin(elapsed * 0.9) * (0.08 + this.thinkBlend * 0.07);
    this.headPivot.rotation.x = 0.1 + this.thinkBlend * 0.12 + nodPulse * 0.14;

    // Right arm & levitating focus orb
    this.rightArmPivot.rotation.x = -0.08 - this.thinkBlend * 0.22 - nodPulse * 0.15;
    this.orbPivot.position.y =
      0.05 + Math.sin(elapsed * (2.1 + this.thinkBlend * 2.5)) * 0.028 + this.thinkBlend * 0.08;

    const orbSpin = dt * (0.9 + this.thinkBlend * 2.8);
    this.haloOuter.rotation.x += orbSpin * 0.85;
    this.haloOuter.rotation.y += orbSpin * 1.1;
    this.haloInner.rotation.y -= orbSpin * 1.4;
    this.haloInner.rotation.z += orbSpin * 0.75;
    this.staffOrb.rotation.y += dt * 0.7;

    // Subtle intensity lift while AI is calculating or in check
    const checkBoost = this.inCheck ? 0.5 : 0;
    this.eyeMat.emissiveIntensity = 1.9 + this.thinkBlend * 1.3 + checkBoost;
    this.orbMat.emissiveIntensity = 1.3 + this.thinkBlend * 1.4 + nodPulse * 0.8;
    this.orbLight.intensity = 0.8 + this.thinkBlend * 1.05 + nodPulse * 0.5;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.remove(this.root);
    for (const geo of this.geometries) {
      geo.dispose();
    }
    for (const mat of this.materials) {
      mat.dispose();
    }
  }
}
