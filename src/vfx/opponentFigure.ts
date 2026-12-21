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
 * Sculpted Gothic Chess Sovereign / Archmage Boss seated across the chessboard from the player.
 * Composite multi-part PBR model (30+ sculpted sub-meshes using Lathe/Extrude/Tube/Torus geometries)
 * with grounded bottom-center pivot at y = 0 (cathedral floor), dedicated rim & arcane lighting,
 * zero per-frame GC allocations, dynamic ELO crown/halo tiers, thinking/move/check reactions,
 * and full theme material synchronization.
 */
export class OpponentFigure {
  private readonly scene: THREE.Scene;
  private readonly root: THREE.Group;
  private readonly bodyPivot: THREE.Group;
  private readonly headPivot: THREE.Group;
  private readonly leftArmPivot: THREE.Group;
  private readonly rightArmPivot: THREE.Group;
  private readonly orbPivot: THREE.Group;
  private readonly haloOuter: THREE.Mesh;
  private readonly haloInner: THREE.Mesh;
  private readonly shardRingGroup: THREE.Group;
  private readonly backHaloGroup: THREE.Group;
  private readonly crownGroup: THREE.Group;
  private readonly grandCrownSpire: THREE.Group;
  private readonly staffOrb: THREE.Mesh;
  private readonly staffCage: THREE.Mesh;
  private readonly chestCore: THREE.Mesh;
  private readonly orbLight: THREE.PointLight;
  private readonly rimAccentLight: THREE.PointLight;

  // Theme-reactive PBR materials (roughness varies >= 0.25 across adjacent surfaces)
  private readonly daisMat: THREE.MeshStandardMaterial;
  private readonly robeMat: THREE.MeshStandardMaterial;
  private readonly cloakInnerMat: THREE.MeshStandardMaterial;
  private readonly armorMat: THREE.MeshStandardMaterial;
  private readonly trimMat: THREE.MeshStandardMaterial;
  private readonly maskMat: THREE.MeshStandardMaterial;
  private readonly eyeMat: THREE.MeshStandardMaterial;
  private readonly orbMat: THREE.MeshStandardMaterial;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private targetZ = -2.56;
  private targetRotY = 0;
  private currentZ = -2.56;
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

    // 1. Calibrated PBR Materials with rich roughness & metallic separation
    this.daisMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x222530,
        roughness: 0.82,
        metalness: 0.12,
      })
    );
    this.robeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x191d2b,
        roughness: 0.86,
        metalness: 0.06,
      })
    );
    this.cloakInnerMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b1520,
        roughness: 0.78,
        metalness: 0.1,
      })
    );
    this.armorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x454c5e,
        roughness: 0.3,
        metalness: 0.82,
      })
    );
    this.trimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe2b84e,
        roughness: 0.2,
        metalness: 0.92,
        emissive: 0x332106,
        emissiveIntensity: 0.28,
      })
    );
    this.maskMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x262b38,
        roughness: 0.26,
        metalness: 0.84,
      })
    );
    this.eyeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfff4c4,
        roughness: 0.1,
        metalness: 0.05,
        emissive: 0xffbe42,
        emissiveIntensity: 2.5,
      })
    );
    this.orbMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffebb2,
        roughness: 0.12,
        metalness: 0.12,
        emissive: 0xffae34,
        emissiveIntensity: 1.75,
      })
    );

    // 2. Grand Octagonal Obsidian & Brass Sovereign Throne (grounded flush at y = 0)
    const daisPoints = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.76, 0.0),
      new THREE.Vector2(0.73, 0.09),
      new THREE.Vector2(0.64, 0.14),
      new THREE.Vector2(0.61, 0.22),
      new THREE.Vector2(0.56, 0.25),
      new THREE.Vector2(0.54, 0.48),
      new THREE.Vector2(0.62, 0.54),
      new THREE.Vector2(0.60, 0.60),
      new THREE.Vector2(0.0, 0.60),
    ];
    const daisGeo = this.trackGeo(new THREE.LatheGeometry(daisPoints, 8));
    const daisMesh = new THREE.Mesh(daisGeo, this.daisMat);
    daisMesh.castShadow = true;
    daisMesh.receiveShadow = true;
    this.root.add(daisMesh);

    // Dual gilded inlay rings framing pedestal base & seat lip
    const lowerRingGeo = this.trackGeo(new THREE.TorusGeometry(0.64, 0.016, 10, 32));
    const lowerRing = new THREE.Mesh(lowerRingGeo, this.trimMat);
    lowerRing.rotation.x = Math.PI / 2;
    lowerRing.position.y = 0.15;
    this.root.add(lowerRing);

    const daisRingGeo = this.trackGeo(new THREE.TorusGeometry(0.605, 0.02, 10, 32));
    const daisRing = new THREE.Mesh(daisRingGeo, this.trimMat);
    daisRing.rotation.x = Math.PI / 2;
    daisRing.position.y = 0.56;
    this.root.add(daisRing);

    // Sculpted Gothic Cathedral Throne Backrest with Wing Spires
    const throneShape = new THREE.Shape();
    throneShape.moveTo(-0.56, 0.52);
    throneShape.lineTo(-0.62, 1.56);
    throneShape.lineTo(-0.44, 1.98);
    throneShape.lineTo(-0.34, 1.84);
    throneShape.lineTo(-0.22, 2.24);
    throneShape.lineTo(0.0, 2.54);
    throneShape.lineTo(0.22, 2.24);
    throneShape.lineTo(0.34, 1.84);
    throneShape.lineTo(0.44, 1.98);
    throneShape.lineTo(0.62, 1.56);
    throneShape.lineTo(0.56, 0.52);
    throneShape.closePath();

    const throneGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(throneShape, {
        depth: 0.12,
        bevelEnabled: true,
        bevelThickness: 0.028,
        bevelSize: 0.026,
        bevelSegments: 2,
      })
    );
    const throneMesh = new THREE.Mesh(throneGeo, this.daisMat);
    throneMesh.position.set(0, 0, -0.4);
    throneMesh.castShadow = true;
    throneMesh.receiveShadow = true;
    this.root.add(throneMesh);

    // Crimson velvet recessed throne back tapestry panel
    const backTapestryShape = new THREE.Shape();
    backTapestryShape.moveTo(-0.36, 0.62);
    backTapestryShape.lineTo(-0.4, 1.54);
    backTapestryShape.lineTo(0.0, 2.22);
    backTapestryShape.lineTo(0.4, 1.54);
    backTapestryShape.lineTo(0.36, 0.62);
    backTapestryShape.closePath();
    const backTapestryGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(backTapestryShape, {
        depth: 0.03,
        bevelEnabled: true,
        bevelThickness: 0.01,
        bevelSize: 0.01,
        bevelSegments: 1,
      })
    );
    const backTapestry = new THREE.Mesh(backTapestryGeo, this.cloakInnerMat);
    backTapestry.position.set(0, 0, -0.28);
    this.root.add(backTapestry);

    // Gilded Gothic Cathedral Arch & Wing Trim framing the throne backrest
    const archCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.52, 0.6, -0.24),
      new THREE.Vector3(-0.56, 1.54, -0.24),
      new THREE.Vector3(-0.28, 2.08, -0.24),
      new THREE.Vector3(0.0, 2.42, -0.24),
      new THREE.Vector3(0.28, 2.08, -0.24),
      new THREE.Vector3(0.56, 1.54, -0.24),
      new THREE.Vector3(0.52, 0.6, -0.24),
    ]);
    const archTrimGeo = this.trackGeo(new THREE.TubeGeometry(archCurve, 32, 0.024, 8, false));
    const archTrimMesh = new THREE.Mesh(archTrimGeo, this.trimMat);
    archTrimMesh.castShadow = true;
    this.root.add(archTrimMesh);

    // Flanking Carved Throne Armrests with Golden Pommel Finials
    const armRestGeo = this.trackGeo(new THREE.BoxGeometry(0.11, 0.42, 0.56));
    const armCapGeo = this.trackGeo(new THREE.BoxGeometry(0.15, 0.06, 0.62));
    const pommelGeo = this.trackGeo(new THREE.OctahedronGeometry(0.058, 0));
    for (const side of [-1, 1]) {
      const armGroup = new THREE.Group();
      armGroup.position.set(side * 0.56, 0.78, -0.05);
      const restMesh = new THREE.Mesh(armRestGeo, this.daisMat);
      restMesh.castShadow = true;
      armGroup.add(restMesh);

      const capMesh = new THREE.Mesh(armCapGeo, this.armorMat);
      capMesh.position.y = 0.22;
      armGroup.add(capMesh);

      const pommel = new THREE.Mesh(pommelGeo, this.trimMat);
      pommel.position.set(0, 0.27, 0.29);
      armGroup.add(pommel);

      this.root.add(armGroup);
    }

    // 3. Articulated Upper Body Pivot (seated majestically atop the dais at y = 0.58)
    this.bodyPivot = new THREE.Group();
    this.bodyPivot.position.set(0, 0.58, 0.04);
    this.root.add(this.bodyPivot);

    // Draped Fluted Ceremonial Robe & Skirt (LatheGeometry)
    const robePoints = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.47, 0.0),
      new THREE.Vector2(0.42, 0.24),
      new THREE.Vector2(0.33, 0.52),
      new THREE.Vector2(0.28, 0.78),
      new THREE.Vector2(0.35, 1.0),
      new THREE.Vector2(0.21, 1.1),
      new THREE.Vector2(0.0, 1.1),
    ];
    const robeGeo = this.trackGeo(new THREE.LatheGeometry(robePoints, 18));
    const robeMesh = new THREE.Mesh(robeGeo, this.robeMat);
    robeMesh.castShadow = true;
    robeMesh.receiveShadow = true;
    this.bodyPivot.add(robeMesh);

    // Sweeping Sovereign Mantle / Cape Drape curving behind the shoulders
    const capeGeo = this.trackGeo(
      new THREE.CylinderGeometry(0.36, 0.52, 1.02, 16, 1, true, Math.PI * 0.62, Math.PI * 0.76)
    );
    const capeMesh = new THREE.Mesh(capeGeo, this.cloakInnerMat);
    capeMesh.position.set(0, 0.54, -0.05);
    capeMesh.castShadow = true;
    this.bodyPivot.add(capeMesh);

    // Front Tabard Sash with Gold Hem
    const tabardGeo = this.trackGeo(new THREE.BoxGeometry(0.22, 0.66, 0.05));
    const tabardMesh = new THREE.Mesh(tabardGeo, this.cloakInnerMat);
    tabardMesh.position.set(0, 0.34, 0.27);
    tabardMesh.rotation.x = -0.18;
    this.bodyPivot.add(tabardMesh);

    const tabardTrimGeo = this.trackGeo(new THREE.BoxGeometry(0.24, 0.036, 0.06));
    const tabardTrim = new THREE.Mesh(tabardTrimGeo, this.trimMat);
    tabardTrim.position.set(0, 0.04, 0.33);
    this.bodyPivot.add(tabardTrim);

    // Sculpted Gothic Cuirass Chestplate (broad V-taper armored torso)
    const chestGeo = this.trackGeo(new THREE.CylinderGeometry(0.33, 0.22, 0.5, 8));
    chestGeo.scale(1.18, 1.0, 0.76);
    const chestMesh = new THREE.Mesh(chestGeo, this.armorMat);
    chestMesh.position.set(0, 0.87, 0.05);
    chestMesh.castShadow = true;
    chestMesh.receiveShadow = true;
    this.bodyPivot.add(chestMesh);

    // Armored Belt Buckle & Waist Fauld Ring
    const beltGeo = this.trackGeo(new THREE.TorusGeometry(0.265, 0.024, 8, 20));
    beltGeo.scale(1.08, 0.82, 1.0);
    const beltMesh = new THREE.Mesh(beltGeo, this.trimMat);
    beltMesh.rotation.x = Math.PI / 2;
    beltMesh.position.set(0, 0.63, 0.04);
    this.bodyPivot.add(beltMesh);

    // Gold Rib Chevrons across the Cuirass
    const chevronGeo = this.trackGeo(new THREE.BoxGeometry(0.24, 0.022, 0.028));
    for (let i = 0; i < 2; i++) {
      for (const side of [-1, 1]) {
        const rib = new THREE.Mesh(chevronGeo, this.trimMat);
        rib.position.set(side * 0.13, 0.82 + i * 0.11, 0.25 - i * 0.01);
        rib.rotation.z = side * 0.36;
        rib.rotation.y = side * -0.34;
        this.bodyPivot.add(rib);
      }
    }

    // Ornate Sternum Bezel + Glowing Arcane Heart Core
    const bezelGeo = this.trackGeo(new THREE.TorusGeometry(0.085, 0.018, 10, 20));
    const bezelMesh = new THREE.Mesh(bezelGeo, this.trimMat);
    bezelMesh.position.set(0, 0.9, 0.27);
    this.bodyPivot.add(bezelMesh);

    const coreGeo = this.trackGeo(new THREE.OctahedronGeometry(0.064, 0));
    coreGeo.scale(0.85, 1.25, 0.65);
    this.chestCore = new THREE.Mesh(coreGeo, this.orbMat);
    this.chestCore.position.set(0, 0.9, 0.275);
    this.bodyPivot.add(this.chestCore);

    // Heroic Layered Winged Shoulder Pauldrons (Left & Right)
    const upperPauldronGeo = this.trackGeo(
      new THREE.SphereGeometry(0.22, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56)
    );
    upperPauldronGeo.scale(1.32, 0.92, 1.1);
    const lowerPauldronGeo = this.trackGeo(
      new THREE.SphereGeometry(0.18, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.52)
    );
    lowerPauldronGeo.scale(1.22, 0.82, 1.02);
    const pauldronRimGeo = this.trackGeo(new THREE.TorusGeometry(0.215, 0.018, 8, 22));
    pauldronRimGeo.scale(1.28, 1.06, 1.0);

    const wingFinShape = new THREE.Shape();
    wingFinShape.moveTo(0, 0);
    wingFinShape.lineTo(0.16, 0.12);
    wingFinShape.lineTo(0.24, 0.28);
    wingFinShape.lineTo(0.08, 0.21);
    wingFinShape.lineTo(-0.04, 0.08);
    wingFinShape.closePath();
    const wingFinGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(wingFinShape, {
        depth: 0.022,
        bevelEnabled: true,
        bevelThickness: 0.006,
        bevelSize: 0.006,
        bevelSegments: 2,
      })
    );

    for (const side of [-1, 1]) {
      const pGroup = new THREE.Group();
      pGroup.position.set(side * 0.4, 1.06, 0.04);
      pGroup.rotation.z = side * -0.3;

      const upperMesh = new THREE.Mesh(upperPauldronGeo, this.armorMat);
      upperMesh.castShadow = true;
      pGroup.add(upperMesh);

      const lowerMesh = new THREE.Mesh(lowerPauldronGeo, this.armorMat);
      lowerMesh.position.set(side * 0.05, -0.09, 0);
      lowerMesh.rotation.z = side * -0.18;
      pGroup.add(lowerMesh);

      const pRim = new THREE.Mesh(pauldronRimGeo, this.trimMat);
      pRim.rotation.x = Math.PI / 2;
      pRim.position.y = -0.02;
      pGroup.add(pRim);

      const wingFin = new THREE.Mesh(wingFinGeo, this.trimMat);
      wingFin.position.set(side * 0.06, 0.14, -0.02);
      wingFin.scale.x = side;
      pGroup.add(wingFin);

      this.bodyPivot.add(pGroup);
    }

    // High Winged Royal Mantle Collar framing the head
    const collarShape = new THREE.Shape();
    collarShape.moveTo(-0.28, 0.0);
    collarShape.lineTo(-0.38, 0.36);
    collarShape.lineTo(-0.18, 0.44);
    collarShape.lineTo(0.0, 0.36);
    collarShape.lineTo(0.18, 0.44);
    collarShape.lineTo(0.38, 0.36);
    collarShape.lineTo(0.28, 0.0);
    collarShape.closePath();
    const collarGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(collarShape, {
        depth: 0.036,
        bevelEnabled: true,
        bevelThickness: 0.01,
        bevelSize: 0.01,
        bevelSegments: 2,
      })
    );
    const collarMesh = new THREE.Mesh(collarGeo, this.cloakInnerMat);
    collarMesh.position.set(0, 1.05, -0.16);
    collarMesh.rotation.x = -0.24;
    collarMesh.castShadow = true;
    this.bodyPivot.add(collarMesh);

    const collarTrimCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.38, 1.38, -0.21),
      new THREE.Vector3(-0.18, 1.46, -0.22),
      new THREE.Vector3(0.0, 1.39, -0.22),
      new THREE.Vector3(0.18, 1.46, -0.22),
      new THREE.Vector3(0.38, 1.38, -0.21),
    ]);
    const collarTrimGeo = this.trackGeo(new THREE.TubeGeometry(collarTrimCurve, 24, 0.014, 8, false));
    this.bodyPivot.add(new THREE.Mesh(collarTrimGeo, this.trimMat));

    // 4. Head, Sculpted Cowl, Faceted Greathelm Mask, Luminous Eyes & Celestial Crown
    this.headPivot = new THREE.Group();
    this.headPivot.position.set(0, 1.3, 0.06);
    this.bodyPivot.add(this.headPivot);

    // Sculpted Draped Hood Cowl
    const hoodPoints = [
      new THREE.Vector2(0.0, -0.16),
      new THREE.Vector2(0.24, -0.11),
      new THREE.Vector2(0.26, 0.08),
      new THREE.Vector2(0.24, 0.24),
      new THREE.Vector2(0.15, 0.35),
      new THREE.Vector2(0.03, 0.43),
      new THREE.Vector2(0.0, 0.43),
    ];
    const hoodGeo = this.trackGeo(new THREE.LatheGeometry(hoodPoints, 16));
    hoodGeo.scale(1.04, 1.0, 1.18);
    const hoodMesh = new THREE.Mesh(hoodGeo, this.robeMat);
    hoodMesh.position.set(0, 0.0, -0.03);
    hoodMesh.castShadow = true;
    this.headPivot.add(hoodMesh);

    // Gold-embroidered hood brim framing the Sovereign's face opening
    const hoodBrimGeo = this.trackGeo(new THREE.TorusGeometry(0.19, 0.016, 10, 26, Math.PI * 1.42));
    const hoodBrim = new THREE.Mesh(hoodBrimGeo, this.trimMat);
    hoodBrim.position.set(0, 0.08, 0.14);
    hoodBrim.rotation.z = -Math.PI * 0.21;
    hoodBrim.rotation.x = 0.14;
    this.headPivot.add(hoodBrim);

    // Faceted Sculpted Sovereign Greathelm / Venetian Visor Mask
    const upperMaskGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.12, 0.16, 6));
    upperMaskGeo.scale(1.05, 1.0, 0.96);
    const upperMask = new THREE.Mesh(upperMaskGeo, this.maskMat);
    upperMask.position.set(0, 0.1, 0.1);
    this.headPivot.add(upperMask);

    const lowerMaskGeo = this.trackGeo(new THREE.CylinderGeometry(0.12, 0.055, 0.15, 6));
    lowerMaskGeo.scale(0.96, 1.0, 0.94);
    const lowerMask = new THREE.Mesh(lowerMaskGeo, this.maskMat);
    lowerMask.position.set(0, -0.04, 0.115);
    this.headPivot.add(lowerMask);

    // Angular Brow Plate & Vertical Gold Nose Crest
    const browGeo = this.trackGeo(new THREE.BoxGeometry(0.22, 0.032, 0.048));
    const browMesh = new THREE.Mesh(browGeo, this.trimMat);
    browMesh.position.set(0, 0.135, 0.205);
    this.headPivot.add(browMesh);

    const bridgeGeo = this.trackGeo(new THREE.BoxGeometry(0.026, 0.22, 0.042));
    const bridgeMesh = new THREE.Mesh(bridgeGeo, this.trimMat);
    bridgeMesh.position.set(0, 0.045, 0.212);
    this.headPivot.add(bridgeMesh);

    // Sculpted Gold Cheek Filigree Guards
    const cheekGeo = this.trackGeo(new THREE.BoxGeometry(0.082, 0.02, 0.022));
    for (const side of [-1, 1]) {
      const cheek = new THREE.Mesh(cheekGeo, this.trimMat);
      cheek.position.set(side * 0.078, 0.02, 0.202);
      cheek.rotation.z = side * 0.34;
      cheek.rotation.y = side * -0.45;
      this.headPivot.add(cheek);
    }

    // Expressive Swept Glowing Visor Eyes (almond-tapered dual emissive prisms)
    const eyeShape = new THREE.Shape();
    eyeShape.moveTo(-0.036, 0.0);
    eyeShape.quadraticCurveTo(0.0, 0.02, 0.036, 0.004);
    eyeShape.quadraticCurveTo(0.0, -0.015, -0.036, 0.0);
    const eyeGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(eyeShape, {
        depth: 0.016,
        bevelEnabled: false,
      })
    );
    for (const side of [-1, 1]) {
      const eyeMesh = new THREE.Mesh(eyeGeo, this.eyeMat);
      eyeMesh.position.set(side * 0.064, 0.088, 0.206);
      eyeMesh.rotation.z = side * 0.24;
      eyeMesh.rotation.y = side * -0.26;
      this.headPivot.add(eyeMesh);
    }

    // Floating Celestial Back Halo behind the Sovereign's Head (scales by ELO)
    this.backHaloGroup = new THREE.Group();
    this.backHaloGroup.position.set(0, 0.18, -0.14);
    this.headPivot.add(this.backHaloGroup);

    const haloDiskGeo = this.trackGeo(new THREE.TorusGeometry(0.36, 0.014, 10, 40));
    this.backHaloGroup.add(new THREE.Mesh(haloDiskGeo, this.trimMat));

    const haloRayGeo = this.trackGeo(new THREE.ConeGeometry(0.02, 0.12, 4));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const ray = new THREE.Mesh(haloRayGeo, this.trimMat);
      ray.position.set(Math.cos(a) * 0.41, Math.sin(a) * 0.41, 0);
      ray.rotation.z = a - Math.PI / 2;
      this.backHaloGroup.add(ray);
    }

    // Tiered Sovereign Chess-King Crown (scales dynamically with AI ELO)
    this.crownGroup = new THREE.Group();
    this.crownGroup.position.set(0, 0.24, 0.04);
    this.headPivot.add(this.crownGroup);

    const circletGeo = this.trackGeo(new THREE.TorusGeometry(0.19, 0.022, 10, 28));
    const circletMesh = new THREE.Mesh(circletGeo, this.trimMat);
    circletMesh.rotation.x = Math.PI / 2;
    this.crownGroup.add(circletMesh);

    const spireGeo = this.trackGeo(new THREE.ConeGeometry(0.036, 0.2, 4));
    const spireAngles = [-1.1, -0.72, -0.36, 0, 0.36, 0.72, 1.1];
    spireAngles.forEach((ang, idx) => {
      const spire = new THREE.Mesh(spireGeo, this.trimMat);
      const isCenter = idx === 3;
      const isMid = idx === 1 || idx === 5;
      const rad = 0.19;
      spire.position.set(Math.sin(ang) * rad, isCenter ? 0.13 : isMid ? 0.095 : 0.075, Math.cos(ang) * rad);
      spire.scale.setScalar(isCenter ? 1.32 : isMid ? 1.0 : 0.8);
      this.crownGroup.add(spire);
    });

    // Levitating Chess-King Cross Finial & Crown Gem (shown at ELO >= 1500)
    this.grandCrownSpire = new THREE.Group();
    this.grandCrownSpire.position.set(0, 0.29, 0.16);
    const crossVert = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.032, 0.15, 0.028)), this.trimMat);
    const crossHoriz = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.11, 0.032, 0.028)), this.trimMat);
    crossHoriz.position.y = 0.025;
    const crownGem = new THREE.Mesh(this.trackGeo(new THREE.OctahedronGeometry(0.034, 0)), this.orbMat);
    crownGem.position.set(0, -0.055, 0.02);
    this.grandCrownSpire.add(crossVert, crossHoriz, crownGem);
    this.crownGroup.add(this.grandCrownSpire);

    // 5. Left Arm gripping Grand Sovereign Astrolabe Scepter
    this.leftArmPivot = new THREE.Group();
    this.leftArmPivot.position.set(-0.42, 0.96, 0.06);
    this.bodyPivot.add(this.leftArmPivot);

    const leftArmCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.0, 0.0, 0.0),
      new THREE.Vector3(-0.08, -0.22, 0.12),
      new THREE.Vector3(-0.08, -0.18, 0.28),
    ]);
    const leftArmMesh = new THREE.Mesh(
      this.trackGeo(new THREE.TubeGeometry(leftArmCurve, 14, 0.068, 8, false)),
      this.robeMat
    );
    leftArmMesh.castShadow = true;
    this.leftArmPivot.add(leftArmMesh);

    const leftGauntletGeo = this.trackGeo(new THREE.CylinderGeometry(0.048, 0.064, 0.15, 8));
    leftGauntletGeo.rotateX(Math.PI * 0.42);
    const leftGauntlet = new THREE.Mesh(leftGauntletGeo, this.armorMat);
    leftGauntlet.position.set(-0.08, -0.16, 0.31);
    this.leftArmPivot.add(leftGauntlet);

    // Grand Staff Shaft anchored vertically through left gauntlet
    const staffCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.1, -0.96, 0.24),
      new THREE.Vector3(-0.1, -0.1, 0.31),
      new THREE.Vector3(-0.1, 0.62, 0.33),
      new THREE.Vector3(-0.06, 0.92, 0.34),
    ]);
    const staffMesh = new THREE.Mesh(
      this.trackGeo(new THREE.TubeGeometry(staffCurve, 22, 0.024, 8, false)),
      this.armorMat
    );
    staffMesh.castShadow = true;
    this.leftArmPivot.add(staffMesh);

    // Ornate Gilded Crescent Cradle + Rotating Astrolabe Cage + Glowing Crystal
    const staffCradle = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(0.11, 0.017, 8, 22, Math.PI * 1.48)),
      this.trimMat
    );
    staffCradle.position.set(-0.06, 1.0, 0.34);
    staffCradle.rotation.z = -Math.PI * 0.24;
    this.leftArmPivot.add(staffCradle);

    this.staffCage = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(0.085, 0.009, 8, 20)),
      this.trimMat
    );
    this.staffCage.position.set(-0.06, 1.01, 0.34);
    this.leftArmPivot.add(this.staffCage);

    this.staffOrb = new THREE.Mesh(
      this.trackGeo(new THREE.OctahedronGeometry(0.062, 0)),
      this.orbMat
    );
    this.staffOrb.position.set(-0.06, 1.01, 0.34);
    this.leftArmPivot.add(this.staffOrb);

    // 6. Right Arm Extended Toward Board + Levitating Arcane Astrolabe Focus & Orbiting Shards
    this.rightArmPivot = new THREE.Group();
    this.rightArmPivot.position.set(0.42, 0.96, 0.06);
    this.bodyPivot.add(this.rightArmPivot);

    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.0, 0.0, 0.0),
      new THREE.Vector3(0.08, -0.2, 0.18),
      new THREE.Vector3(0.04, -0.17, 0.44),
    ]);
    const armMesh = new THREE.Mesh(
      this.trackGeo(new THREE.TubeGeometry(armCurve, 14, 0.068, 8, false)),
      this.robeMat
    );
    armMesh.castShadow = true;
    this.rightArmPivot.add(armMesh);

    const gauntletGeo = this.trackGeo(new THREE.CylinderGeometry(0.048, 0.064, 0.16, 8));
    gauntletGeo.rotateX(Math.PI * 0.45);
    const gauntletMesh = new THREE.Mesh(gauntletGeo, this.armorMat);
    gauntletMesh.position.set(0.04, -0.16, 0.48);
    this.rightArmPivot.add(gauntletMesh);

    const cuffTrim = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(0.064, 0.012, 8, 18)),
      this.trimMat
    );
    cuffTrim.position.set(0.04, -0.17, 0.41);
    this.rightArmPivot.add(cuffTrim);

    this.orbPivot = new THREE.Group();
    this.orbPivot.position.set(0.04, 0.06, 0.56);
    this.rightArmPivot.add(this.orbPivot);

    const coreOrbMesh = new THREE.Mesh(
      this.trackGeo(new THREE.IcosahedronGeometry(0.092, 1)),
      this.orbMat
    );
    this.orbPivot.add(coreOrbMesh);

    this.haloOuter = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(0.175, 0.013, 8, 32)),
      this.trimMat
    );
    this.orbPivot.add(this.haloOuter);

    this.haloInner = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(0.132, 0.009, 8, 28)),
      this.trimMat
    );
    this.orbPivot.add(this.haloInner);

    // 4 Orbiting Golden Rune Shards around the Focus Orb
    this.shardRingGroup = new THREE.Group();
    const shardGeo = this.trackGeo(new THREE.OctahedronGeometry(0.024, 0));
    shardGeo.scale(0.65, 1.55, 0.65);
    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2;
      const shard = new THREE.Mesh(shardGeo, this.trimMat);
      shard.position.set(Math.cos(angle) * 0.22, 0, Math.sin(angle) * 0.22);
      this.shardRingGroup.add(shard);
    }
    this.orbPivot.add(this.shardRingGroup);

    // Dedicated Arcane Orb Light illuminating Boss's face, cuirass & gauntlets
    this.orbLight = new THREE.PointLight(0xffb84d, 1.05, 4.2, 1.6);
    this.orbLight.position.set(0.0, 0.06, 0.08);
    this.orbPivot.add(this.orbLight);

    // Subtle Rim / Backlight behind Crown & Pauldrons so Boss silhouette pops crisply against dark cathedral stone
    this.rimAccentLight = new THREE.PointLight(0xffe0a3, 1.15, 4.4, 1.7);
    this.rimAccentLight.position.set(0, 2.25, -0.05);
    this.root.add(this.rimAccentLight);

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
    this.targetZ = aiIsBlack ? -2.56 : 2.56;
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
    this.moveNodTimer = 0.76;
  }

  private applyEloVisuals(): void {
    const tierScale =
      this.elo >= 2200 ? 1.18 : this.elo >= 1600 ? 1.07 : this.elo >= 1000 ? 0.98 : 0.88;
    this.crownGroup.scale.setScalar(tierScale);
    this.grandCrownSpire.visible = this.elo >= 1500;
    this.haloInner.visible = this.elo >= 1100;
    this.backHaloGroup.visible = this.elo >= 1400;
    this.backHaloGroup.scale.setScalar(this.elo >= 2200 ? 1.16 : 0.94);
    this.shardRingGroup.visible = this.elo >= 1800;
  }

  public applyTheme(theme: PieceThemeConfig): void {
    const atm = theme.atmosphere;
    this.daisMat.color.setHex(atm.altarStone);
    this.robeMat.color.setHex(atm.opponentRobe);
    this.armorMat.color.setHex(atm.opponentArmor);
    this.trimMat.color.setHex(theme.goldTrim.color);
    this.trimMat.emissive.setHex(theme.goldTrim.emissive);
    this.trimMat.emissiveIntensity = Math.max(0.22, theme.goldTrim.emissiveIntensity);
    this.maskMat.color.setHex(theme.blackPiece.color);
    this.eyeMat.color.setHex(atm.opponentGlow);
    this.eyeMat.emissive.setHex(atm.opponentGlow);
    this.orbMat.color.setHex(atm.opponentGlow);
    this.orbMat.emissive.setHex(atm.opponentGlow);
    this.orbLight.color.setHex(atm.opponentGlow);
    this.rimAccentLight.color.setHex(atm.rimLight);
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
    const nodPulse = this.moveNodTimer > 0 ? Math.sin((this.moveNodTimer / 0.76) * Math.PI) : 0;

    // Calm regal breathing & authoritative posture (zero per-frame allocations)
    const breath = Math.sin(elapsed * 1.45) * 0.014;
    this.bodyPivot.position.y = 0.58 + breath;

    let torsoLeanX = 0.04 + this.thinkBlend * 0.14 + nodPulse * 0.06;
    if (this.gameOver && !this.aiWon) {
      torsoLeanX = 0.24; // Bow in defeat
    } else if (this.gameOver && this.aiWon) {
      torsoLeanX = -0.06; // Regal upright triumph
    }
    this.bodyPivot.rotation.x = torsoLeanX;
    this.bodyPivot.rotation.y = Math.sin(elapsed * 0.55) * 0.048 * (1 - this.thinkBlend * 0.45);

    // Head subtle gaze scanning across the chessboard
    this.headPivot.rotation.y = Math.sin(elapsed * 0.85) * (0.09 + this.thinkBlend * 0.07);
    this.headPivot.rotation.x = 0.11 + this.thinkBlend * 0.12 + nodPulse * 0.14;

    // Celestial back halo & crown finial slow levitation
    this.backHaloGroup.rotation.z += dt * (0.28 + this.thinkBlend * 0.75);
    this.grandCrownSpire.position.y = 0.29 + Math.sin(elapsed * 2.2) * 0.014;

    // Scepter subtle poise & crystal spin
    this.leftArmPivot.rotation.x = -0.02 - nodPulse * 0.09;
    this.staffOrb.rotation.y += dt * (0.85 + this.thinkBlend * 1.6);
    this.staffCage.rotation.x += dt * 0.65;
    this.staffCage.rotation.y -= dt * 0.9;
    this.chestCore.rotation.y += dt * 0.7;

    // Right arm & levitating focus orb + orbiting rune shards
    this.rightArmPivot.rotation.x = -0.08 - this.thinkBlend * 0.22 - nodPulse * 0.16;
    this.orbPivot.position.y =
      0.06 + Math.sin(elapsed * (2.1 + this.thinkBlend * 2.5)) * 0.03 + this.thinkBlend * 0.09;

    const orbSpin = dt * (0.95 + this.thinkBlend * 2.9);
    this.haloOuter.rotation.x += orbSpin * 0.85;
    this.haloOuter.rotation.y += orbSpin * 1.1;
    this.haloInner.rotation.y -= orbSpin * 1.45;
    this.haloInner.rotation.z += orbSpin * 0.78;
    this.shardRingGroup.rotation.y += orbSpin * 1.25;
    this.shardRingGroup.rotation.x = Math.sin(elapsed * 1.1) * 0.22;

    // Subtle intensity lift while AI is calculating or in check
    const checkBoost = this.inCheck ? 0.65 : 0;
    this.eyeMat.emissiveIntensity = 2.2 + this.thinkBlend * 1.4 + checkBoost;
    this.orbMat.emissiveIntensity = 1.55 + this.thinkBlend * 1.45 + nodPulse * 0.85;
    this.orbLight.intensity = 1.0 + this.thinkBlend * 1.15 + nodPulse * 0.55;
    this.rimAccentLight.intensity = 1.1 + this.thinkBlend * 0.45 + checkBoost * 0.35;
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
