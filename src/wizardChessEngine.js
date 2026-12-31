import * as THREE_NS from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { wizardAudio } from './audio/wizardAudio.ts';
import { WizardMagicVFX } from './vfx/magicEffects.ts';
import { StoneDestructionSystem } from './vfx/stoneDestruction.ts';
import { CathedralTrophyWall } from './vfx/trophyWall.ts';
import { CathedralAtmosphereSystem } from './vfx/cathedralAtmosphere.ts';
import {
  DEFAULT_LIGHTING_CONFIG,
  applyLightingPresetToConfig,
  getLightingPresetSpec,
  loadStoredLightingConfig,
  normalizeLightingConfig,
  saveLightingConfig
} from './vfx/lightingConfig.ts';
import { OpponentFigure } from './vfx/opponentFigure.ts';
import { getPieceThemeById } from './themes/pieceThemes.ts';
import {
  getClassicStauntonTemplate,
  getPieceSetById,
  getStoredPieceSetId,
  setStoredPieceSetId
} from './themes/pieceSets.ts';
import { getThemeSurfaceTextures } from './themes/surfaceTextures.ts';
import { stockfishAgent, moveToUci, uciToCoords, boardToFen } from './ai/stockfishAgent.ts';
import {
  detectOpeningName,
  ENDGAME_DRILLS,
  getEloPreset,
  getTrainingGoal,
  getTrainingMode,
  OPENING_LINES
} from './ai/trainingData.ts';
import {
  evaluateSparringMove,
  isOpeningBookExempt,
  normalizeSparringThreatTiming,
  shouldInterruptAfterMove,
} from '../shared/sparringCoach.ts';
import { analyzeOpponentLastMoveThreat } from '../shared/tacticalAnalyzer.ts';
import { Chess } from 'chess.js';
import { getOpeningCourseById } from '../shared/openingCourses.ts';
import { recordOpeningCourseRun } from './data/openingMastery.ts';
import {
  getTimeControlById,
  formatClock,
  saveMatchRecord,
  loadMatchHistory,
  clearMatchHistory,
  loadUnlockedBadges,
  evaluateAndUnlockBadges
} from './data/matchRecords.ts';
import { uciToFileRankLabel } from './ai/postGameAnalyzer.ts';
import {
  attachPieceReadability,
  getStoredBadgeMode,
  PIECE_SCALE_HIERARCHY,
  setStoredBadgeMode
} from './vfx/pieceReadability.ts';
import {
  algebraicToRc,
  evaluateVisionClick,
  generateVisionChallenge,
  rcToAlgebraic
} from '../shared/otbVisionDrill.ts';
import {
  buildNeutralMoveChronicle,
  getStoredChronicleMode,
  setStoredChronicleMode
} from './ai/moveChronicle.ts';
import {
  getStoredLocale,
  PIECE_LABEL,
  setStoredLocale,
  TRAINING_GOAL_EN,
  TRAINING_MODE_EN
} from './i18n/locale.ts';

/** @type {any} */
const THREE = THREE_NS;
const SkeletonUtils = { clone: cloneSkeleton };

export function initWizardChess() {
    // =========================================================================
    // Constants & Board Coordinates
    // =========================================================================
    const PIECE_TYPES = ['pawn', 'rook', 'knight', 'bishop', 'queen', 'king'];
    const PIECE_VALUES = { pawn: 100, knight: 320, bishop: 330, rook: 500, queen: 900, king: 20000 };
    const BOARD_SQ_SIZE = 0.34;
    const BOARD_SURFACE_Y = 0.775;

    function boardToWorld(r, c) {
      return new THREE.Vector3(
        (c - 3.5) * BOARD_SQ_SIZE,
        BOARD_SURFACE_Y,
        (r - 3.5) * BOARD_SQ_SIZE
      );
    }

    function easeInOutCubic(x) {
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    }

    function lerpAngle(a, b, t) {
      const diff = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      return a + diff * t;
    }

    function easeOutCubic(x) {
      return 1 - Math.pow(1 - x, 3);
    }

    // =========================================================================
    // Scene, Camera, Renderer, and Cathedral Lighting
    // =========================================================================
    const container = document.getElementById('canvas-container') || document.getElementById('viewport-container');
    if (container) container.innerHTML = '';
    const isAutomatedTest = Boolean(
      navigator.webdriver || new URLSearchParams(window.location.search).get('autotest') === '1'
    );
    const isSoftwareGl = (() => {
      try {
        const probeCanvas = document.createElement('canvas');
        const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param) || '');
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch (e) {
        return false;
      }
    })();
    const isTouchMobileOrTablet = (() => {
      try {
        const ua = navigator.userAgent || '';
        const isIpadOs = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
        const isMobileUa = /iPad|iPhone|iPod|Android|Mobile|Tablet/i.test(ua);
        const coarseViewport =
          Boolean(window.matchMedia?.('(pointer: coarse)')?.matches) &&
          Math.min(window.innerWidth, window.innerHeight) <= 1024;
        return Boolean(isIpadOs || isMobileUa || coarseViewport);
      } catch {
        return false;
      }
    })();

    const GRAPHICS_QUALITY_KEY = 'wizard_chess_graphics_quality_v1';
    let graphicsQuality = (() => {
      try {
        const saved = localStorage.getItem(GRAPHICS_QUALITY_KEY);
        if (saved === 'balanced' || saved === 'ultra' || saved === 'auto') return saved;
      } catch {}
      return 'auto';
    })();
    function isLiteGraphicsActive() {
      return graphicsQuality === 'balanced' || (graphicsQuality === 'auto' && isTouchMobileOrTablet);
    }

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: isTouchMobileOrTablet ? 'default' : 'high-performance',
      preserveDrawingBuffer: isAutomatedTest
    });
    renderer.setSize(window.innerWidth, window.innerHeight);
    // Cap pixelRatio at 1.25 on mobile/iPad balanced profile (61% less fragment fill vs 2.0) and 1.5 on desktop GPUs
    function getTargetPixelRatio() {
      if (isSoftwareGl) return 1;
      const cap = isLiteGraphicsActive() ? 1.25 : 1.5;
      return Math.min(window.devicePixelRatio || 1, cap);
    }
    renderer.setPixelRatio(getTargetPixelRatio());
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = isLiteGraphicsActive() ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = !isSoftwareGl;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.24;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    let webglContextLost = false;
    renderer.domElement.addEventListener(
      'webglcontextlost',
      (ev) => {
        ev.preventDefault();
        webglContextLost = true;
      },
      false
    );
    renderer.domElement.addEventListener(
      'webglcontextrestored',
      () => {
        webglContextLost = false;
        renderer.shadowMap.needsUpdate = !isSoftwareGl;
        renderer.setSize(window.innerWidth, window.innerHeight);
        if (typeof clock !== 'undefined' && clock) {
          clock.getDelta();
        }
      },
      false
    );

    let cachedCanvasRect = null;
    function getCachedCanvasRect() {
      if (!cachedCanvasRect || cachedCanvasRect.width <= 0 || cachedCanvasRect.height <= 0) {
        cachedCanvasRect = renderer.domElement.getBoundingClientRect();
      }
      return cachedCanvasRect;
    }

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070a12);
    scene.fog = new THREE.FogExp2(0x080b14, 0.015);

    // Self-contained Studio-Cathedral PMREM Environment with crisp vertical softbox strips
    // Alternating bright reflection bands & dark negative-fill gaps produce sharp edge ribbons
    // on curved marble and satin-varnished wood chess pieces.
    function createCathedralPMREMEnvironment(glRenderer) {
      const pmremGen = new THREE.PMREMGenerator(glRenderer);
      pmremGen.compileEquirectangularShader();
      const envScene = new THREE.Scene();
      envScene.background = new THREE.Color(0x0c0e14);
      const boxGeo = new THREE.BoxGeometry(1, 1, 1);
      const addPanel = (colorHex, intensity, pos, scl) => {
        const mat = new THREE.MeshBasicMaterial({
          color: new THREE.Color(colorHex).multiplyScalar(intensity)
        });
        const m = new THREE.Mesh(boxGeo, mat);
        m.position.fromArray(pos);
        m.scale.fromArray(scl);
        envScene.add(m);
      };
      // Crisp overhead gallery skylight + North/South studio softboxes
      addPanel(0xf5f8ff, 3.0, [0, 10.5, 0.0], [4.2, 0.6, 8.0]);
      addPanel(0xd6e6ff, 3.2, [0, 8.5, -11.5], [9.5, 1.8, 1.2]);
      addPanel(0xffe6c0, 2.8, [0, 8.5, 11.5], [9.5, 1.8, 1.2]);
      // High-contrast vertical side rim strips (create crisp specular contour lines down turned shafts!)
      addPanel(0xe8f0ff, 3.4, [-9.5, 5.2, -3.5], [0.8, 6.2, 2.4]);
      addPanel(0xfff1dc, 3.4, [9.5, 5.2, 3.5], [0.8, 6.2, 2.4]);
      addPanel(0xd4e2f8, 2.0, [-9.5, 5.8, 5.5], [0.8, 4.5, 2.2]);
      addPanel(0xffe4be, 2.0, [9.5, 5.8, -5.5], [0.8, 4.5, 2.2]);
      // Warm twin fire cauldron & muted stone floor bounce
      addPanel(0xff9b42, 2.8, [-4.8, 1.6, 0.0], [1.8, 1.8, 3.4]);
      addPanel(0xff9b42, 2.8, [4.8, 1.6, 0.0], [1.8, 1.8, 3.4]);
      addPanel(0x52483c, 0.75, [0, -4.5, 0.0], [16.0, 1.0, 24.0]);
      const envTex = pmremGen.fromScene(envScene, 0.03).texture;
      boxGeo.dispose();
      pmremGen.dispose();
      return envTex;
    }

    scene.environment = createCathedralPMREMEnvironment(renderer);
    if ('environmentIntensity' in scene) {
      scene.environmentIntensity = 0.62;
    }

    const camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.22, 65);

    function getBoardFramingScale() {
      const aspect = Math.max(0.55, window.innerWidth / Math.max(1, window.innerHeight));
      // Keep all 8 files (a-h), coordinate borders, and top HUD clearance comfortably framed across desktop & mobile
      return Math.min(1.56, Math.max(1.0, 1.62 / aspect));
    }

    function getOverheadCameraPose(color) {
      const zSign = color === 'b' ? -1 : 1;
      const scale = getBoardFramingScale();
      return {
        pos: new THREE.Vector3(0, 0.78 + 4.46 * scale, zSign * (1.36 * scale)),
        target: new THREE.Vector3(0, 0.78, zSign * -0.22)
      };
    }

    const initPose = getOverheadCameraPose('w');
    camera.position.copy(initPose.pos);

    const orbitControls = new OrbitControls(camera, renderer.domElement);
    orbitControls.enableDamping = true;
    orbitControls.dampingFactor = 0.16;
    orbitControls.maxPolarAngle = Math.PI * 0.88;
    orbitControls.minPolarAngle = 0.05;
    orbitControls.minDistance = 0.95;
    orbitControls.maxDistance = 36.0;
    orbitControls.target.copy(initPose.target);
    orbitControls.update();

    // =========================================================================
    // Feature 5: Hold Shift + Mouse Drag (Left=Rotate, Right=Pan) Axis Lock (X or Y)
    // =========================================================================
    let isShiftKeyDown = false;
    const shiftDragState = {
      active: false,
      startX: 0,
      startY: 0,
      lockedAxis: null // 'x' | 'y' | null
    };

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Shift') isShiftKeyDown = true;
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === 'Shift') {
        isShiftKeyDown = false;
        shiftDragState.lockedAxis = null;
      }
    });

    // Capture pointerdown BEFORE OrbitControls so Shift+LeftClick stays ROTATE (instead of OrbitControls' default Shift->PAN swap)
    renderer.domElement.addEventListener(
      'pointerdown',
      (e) => {
        shiftDragState.active = true;
        shiftDragState.startX = e.clientX;
        shiftDragState.startY = e.clientY;
        shiftDragState.lockedAxis = null;
        if (e.shiftKey) {
          isShiftKeyDown = true;
          if (e.button === 0) {
            try {
              Object.defineProperty(e, 'shiftKey', {
                get: () => false,
                configurable: true
              });
            } catch (err) {}
          }
        }
      },
      { capture: true }
    );

    window.addEventListener('pointerup', () => {
      shiftDragState.active = false;
      shiftDragState.lockedAxis = null;
    });

    const origHandleMouseMoveRotate = orbitControls._handleMouseMoveRotate.bind(orbitControls);
    orbitControls._handleMouseMoveRotate = function (event) {
      if (event.shiftKey || isShiftKeyDown) {
        const dx = Math.abs(event.clientX - shiftDragState.startX);
        const dy = Math.abs(event.clientY - shiftDragState.startY);
        if (!shiftDragState.lockedAxis && (dx > 2 || dy > 2)) {
          shiftDragState.lockedAxis = dx >= dy ? 'x' : 'y';
        }
        if (shiftDragState.lockedAxis === 'x') {
          return origHandleMouseMoveRotate({
            clientX: event.clientX,
            clientY: this._rotateStart.y
          });
        } else if (shiftDragState.lockedAxis === 'y') {
          return origHandleMouseMoveRotate({
            clientX: this._rotateStart.x,
            clientY: event.clientY
          });
        }
      } else {
        shiftDragState.lockedAxis = null;
      }
      return origHandleMouseMoveRotate(event);
    };

    const origHandleMouseMovePan = orbitControls._handleMouseMovePan.bind(orbitControls);
    orbitControls._handleMouseMovePan = function (event) {
      if (event.shiftKey || isShiftKeyDown) {
        const dx = Math.abs(event.clientX - shiftDragState.startX);
        const dy = Math.abs(event.clientY - shiftDragState.startY);
        if (!shiftDragState.lockedAxis && (dx > 2 || dy > 2)) {
          shiftDragState.lockedAxis = dx >= dy ? 'x' : 'y';
        }
        if (shiftDragState.lockedAxis === 'x') {
          return origHandleMouseMovePan({
            clientX: event.clientX,
            clientY: this._panStart.y
          });
        } else if (shiftDragState.lockedAxis === 'y') {
          return origHandleMouseMovePan({
            clientX: this._panStart.x,
            clientY: event.clientY
          });
        }
      } else {
        shiftDragState.lockedAxis = null;
      }
      return origHandleMouseMovePan(event);
    };

    // Dramatic Chiaroscuro Cathedral & Board Lighting (restoring original-example 3D stone relief & warm firelight contrast)
    const hemiLight = new THREE.HemisphereLight(0xd8ccb8, 0x261d14, 0.62);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff0d6, 2.55);
    keyLight.position.set(3.8, 8.5, 4.2);
    keyLight.castShadow = !isSoftwareGl;
    // 512x512 on mobile/iPad balanced mode (4x less VRAM & shadow cost), 1024x1024 on desktop ultra
    const initShadowSize = isLiteGraphicsActive() ? 512 : 1024;
    keyLight.shadow.mapSize.width = initShadowSize;
    keyLight.shadow.mapSize.height = initShadowSize;
    keyLight.shadow.camera.near = 1.0;
    keyLight.shadow.camera.far = 22.0;
    const d = 3.2;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    // Subtle directional rim/fill (kept low so opposing directional lights never cancel normal-map mortar shadows)
    const rimLight = new THREE.DirectionalLight(0xd8cbb8, 0.72);
    rimLight.position.set(-4.5, 6.0, -6.5);
    scene.add(rimLight);

    const southFillLight = new THREE.DirectionalLight(0xffe4c0, 0.52);
    southFillLight.position.set(4.2, 5.8, 7.5);
    scene.add(southFillLight);

    // Twin Flickering Brazier Point Lights (centered at x = +/-3.65, z = 0.00; flanking column bounce is evaluated in shader)
    const brazierCoords = [
      { pos: [-3.65, 1.08, 0.00], baseIntensity: 4.35, dist: 18.0 },
      { pos: [3.65, 1.08, 0.00], baseIntensity: 4.35, dist: 18.0 }
    ];
    const brazierLights = [];
    for (const cfg of brazierCoords) {
      const pLight = new THREE.PointLight(0xff8e32, cfg.baseIntensity, cfg.dist, 1.40);
      pLight.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2]);
      pLight.userData.baseIntensity = cfg.baseIntensity;
      pLight.userData.basePos = [cfg.pos[0], cfg.pos[1], cfg.pos[2]];
      pLight.userData.baseColor = new THREE.Color(0xff8e32);
      scene.add(pLight);
      brazierLights.push(pLight);
    }

    // Realistic Gaseous GLSL Brazier Flames & Soft Warm Firelight Glow (zero bouncing shapes)
    const brazierFireUniforms = [];
    const brazierGlowSprites = [];

    function createSoftGlowTexture() {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 256;
      const ctx = canvas.getContext('2d');
      const grad = ctx.createRadialGradient(128, 128, 2, 128, 128, 128);
      grad.addColorStop(0.0, 'rgba(255, 226, 155, 0.88)');
      grad.addColorStop(0.18, 'rgba(255, 154, 52, 0.50)');
      grad.addColorStop(0.45, 'rgba(255, 92, 16, 0.18)');
      grad.addColorStop(0.75, 'rgba(210, 48, 4, 0.04)');
      grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 256, 256);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    }

    // Strip the 14 tiny static icosphere spark balls baked above Opt8_Brazier_Flame_Mid (y > 1.26, height < 0.10)
    // while preserving 100% of the sculpted flame tongues (which start at y = 0.59..0.61)
    function stripIcosphereSparksFromFlameGeometry(geometry) {
      if (!geometry || !geometry.attributes || !geometry.attributes.position) return;
      const pos = geometry.attributes.position;
      if (geometry.index) {
        const idx = geometry.index.array;
        for (let i = 0; i < idx.length; i += 3) {
          const i0 = idx[i];
          const i1 = idx[i + 1];
          const i2 = idx[i + 2];
          const y0 = pos.getY(i0);
          const y1 = pos.getY(i1);
          const y2 = pos.getY(i2);
          const minY = Math.min(y0, y1, y2);
          if (minY > 1.25) {
            idx[i] = 0;
            idx[i + 1] = 0;
            idx[i + 2] = 0;
          }
        }
        geometry.index.needsUpdate = true;
      } else {
        for (let i = 0; i < pos.count; i += 3) {
          const y0 = pos.getY(i);
          const y1 = pos.getY(i + 1);
          const y2 = pos.getY(i + 2);
          if (Math.min(y0, y1, y2) > 1.25) {
            pos.setXYZ(i, 0, 0, 0);
            pos.setXYZ(i + 1, 0, 0, 0);
            pos.setXYZ(i + 2, 0, 0, 0);
          }
        }
        pos.needsUpdate = true;
      }
    }

    // =========================================================================
    // Cathedral Room Boundary Clamping (Floor, Ceiling, Side & End Walls)
    // & Solid Cylindrical Column Collision / Circumferential Sliding Solver
    // =========================================================================
    const CATHEDRAL_BOUNDS = {
      minX: -6.65,
      maxX: 6.65,
      minY: 0.34,
      maxY: 8.85,
      minZ: -18.10,
      maxZ: 18.10
    };

    // 12 freestanding columns spread wider across the nave; the 4 columns closest to the chessboard (z = +/-2.20)
    // have been removed to create a grand 13.70m open Atrium around the altar and centered fire braziers
    const CATHEDRAL_COLUMN_ROWS = [
      { z: -16.65, xAbs: 4.25 },
      { z: -11.85, xAbs: 4.25 },
      { z: -6.85,  xAbs: 4.65 },
      { z: 6.85,   xAbs: 4.65 },
      { z: 11.85,  xAbs: 4.25 },
      { z: 16.65,  xAbs: 4.25 }
    ];
    const CATHEDRAL_SOLID_PILLARS = [
      ...CATHEDRAL_COLUMN_ROWS.flatMap(({ z, xAbs }) => [
        { x: -xAbs, z, r: 0.86, maxY: 9.65, isColumn: true },
        { x: xAbs,  z, r: 0.86, maxY: 9.65, isColumn: true }
      ]),
      { x: -3.65, z: 0.00, r: 0.68, maxY: 1.95, isColumn: false },
      { x: 3.65,  z: 0.00, r: 0.68, maxY: 1.95, isColumn: false }
    ];

    function clampPointToCathedralRoom(pt, isTarget = false) {
      const margin = isTarget ? 0.15 : 0.0;
      pt.x = Math.max(CATHEDRAL_BOUNDS.minX - margin, Math.min(CATHEDRAL_BOUNDS.maxX + margin, pt.x));
      pt.z = Math.max(CATHEDRAL_BOUNDS.minZ - margin, Math.min(CATHEDRAL_BOUNDS.maxZ + margin, pt.z));
      // Account for the sloped side-aisle ceiling vault outside x = +/-4.15
      const aisleDrop = Math.max(0, Math.abs(pt.x) - 4.15) * 0.55;
      const localMaxY = Math.min(CATHEDRAL_BOUNDS.maxY, 9.05 - aisleDrop);
      const localMinY = isTarget ? 0.20 : CATHEDRAL_BOUNDS.minY;
      pt.y = Math.max(localMinY, Math.min(localMaxY, pt.y));
    }

    function enforceCathedralBoundsAndSolidColumns(prevPos, curPos, targetPos) {
      clampPointToCathedralRoom(targetPos, true);
      clampPointToCathedralRoom(curPos, false);

      if (isAnimatingMove) {
        if (Math.abs(curPos.x) < 2.48 && Math.abs(curPos.z) < 2.38) {
          curPos.y = Math.max(curPos.y, BOARD_SURFACE_Y + 0.30);
        }
        return;
      }

      const x0 = prevPos ? prevPos.x : curPos.x;
      const z0 = prevPos ? prevPos.z : curPos.z;
      let x1 = curPos.x;
      let z1 = curPos.z;
      const moveDx = x1 - x0;
      const moveDz = z1 - z0;
      const moveLenSq = moveDx * moveDx + moveDz * moveDz;
      const moveLen = Math.sqrt(moveLenSq);
      const isContinuousStep = Boolean(prevPos) && moveLen > 1e-5 && moveLen < 8.0;

      for (const p of CATHEDRAL_SOLID_PILLARS) {
        if (curPos.y > p.maxY) continue;

        let tClosest = 1.0;
        if (isContinuousStep) {
          tClosest = ((p.x - x0) * moveDx + (p.z - z0) * moveDz) / moveLenSq;
          tClosest = Math.max(0.0, Math.min(1.0, tClosest));
        }
        const cxSeg = x0 + moveDx * tClosest;
        const czSeg = z0 + moveDz * tClosest;
        const dSeg = isContinuousStep ? Math.hypot(cxSeg - p.x, czSeg - p.z) : Infinity;
        const dEnd = Math.hypot(x1 - p.x, z1 - p.z);

        if (dSeg < p.r || dEnd < p.r) {
          if (typeof window.__wizardChessTelemetry === 'object' && window.__wizardChessTelemetry && p.isColumn) {
            window.__wizardChessTelemetry.columnDeflections = (window.__wizardChessTelemetry.columnDeflections || 0) + 1;
          }

          if (isContinuousStep) {
            // Smooth tangential circumferential slide around the column
            const startAng = Math.atan2(z0 - p.z, x0 - p.x);
            const endAng = Math.atan2(z1 - p.z, x1 - p.x);
            let deltaAng = endAng - startAng;
            while (deltaAng > Math.PI) deltaAng -= Math.PI * 2;
            while (deltaAng < -Math.PI) deltaAng += Math.PI * 2;

            // Project step onto unit tangent at startAng; if pushing dead-on into column center, bias toward center aisle
            const tanX = -Math.sin(startAng);
            const tanZ = Math.cos(startAng);
            let tangMove = moveDx * tanX + moveDz * tanZ;
            if (Math.abs(tangMove) < moveLen * 0.18) {
              const aisleSign = (p.x >= 0 ? -1 : 1) * Math.sign(moveDz || 1);
              tangMove = (tangMove >= 0 ? 1 : aisleSign || 1) * moveLen * 0.65;
            }
            const arcStep = Math.sign(deltaAng || tangMove || 1) * Math.max(Math.abs(deltaAng), Math.min(Math.PI * 0.35, Math.abs(tangMove) / p.r));
            const newAng = startAng + arcStep;
            x1 = p.x + Math.cos(newAng) * p.r;
            z1 = p.z + Math.sin(newAng) * p.r;
          } else {
            const radX = x1 - p.x;
            const radZ = z1 - p.z;
            const radLen = Math.hypot(radX, radZ);
            if (radLen > 1e-4) {
              x1 = p.x + (radX / radLen) * p.r;
              z1 = p.z + (radZ / radLen) * p.r;
            } else {
              x1 = p.x + (p.x >= 0 ? -p.r : p.r);
              z1 = p.z;
            }
          }
        }
      }

      // Solid Black Marble Altar (4.40m x 4.20m slab + pedestal) & Chessboard collision
      // Prevents the camera from passing down through either the chessboard OR the surrounding black marble altar rim
      const ALTAR_TOP_Y = 0.722;
      const ALTAR_HALF_X = 2.48; // 2.22m black marble slab half-width + 0.26m camera frustum near-clip margin
      const ALTAR_HALF_Z = 2.38; // 2.12m black marble slab half-depth + 0.26m camera frustum near-clip margin
      const BOARD_HALF_XZ = 1.66;
      if (Math.abs(targetPos.x) < 2.36 && Math.abs(targetPos.z) < 2.26) {
        const minTargetY =
          Math.abs(targetPos.x) < 1.56 && Math.abs(targetPos.z) < 1.56
            ? BOARD_SURFACE_Y + 0.05
            : ALTAR_TOP_Y + 0.05;
        if (targetPos.y < minTargetY) {
          targetPos.y = minTargetY;
        }
      }
      if (Math.abs(x1) < ALTAR_HALF_X && Math.abs(z1) < ALTAR_HALF_Z) {
        const isOverChessboard = Math.abs(x1) < BOARD_HALF_XZ && Math.abs(z1) < BOARD_HALF_XZ;
        const solidAltarTopY = isOverChessboard ? (BOARD_SURFACE_Y + 0.25) : (ALTAR_TOP_Y + 0.28); // 1.035m on board, 1.002m on black marble altar
        if (curPos.y < solidAltarTopY) {
          const wasInsideAltarFootprint =
            Boolean(prevPos) &&
            Math.abs(x0) < ALTAR_HALF_X - 0.005 &&
            Math.abs(z0) < ALTAR_HALF_Z - 0.005;
          const wasAboveAltarSlab =
            wasInsideAltarFootprint ||
            (Boolean(prevPos) && prevPos.y >= ALTAR_TOP_Y - 0.04) ||
            curPos.y >= ALTAR_TOP_Y - 0.10;
          if (wasAboveAltarSlab) {
            curPos.y = Math.max(curPos.y, solidAltarTopY);
          } else {
            const penX = ALTAR_HALF_X - Math.abs(x1);
            const penZ = ALTAR_HALF_Z - Math.abs(z1);
            if (penX < penZ) {
              x1 = (x1 >= 0 ? 1 : -1) * ALTAR_HALF_X;
            } else {
              z1 = (z1 >= 0 ? 1 : -1) * ALTAR_HALF_Z;
            }
          }
        }
      }

      // Solid Marble & Obsidian Chess Pieces collision during manual camera movement
      // (Bypassed when isAnimatingMove is true so automated duel/attack camera choreography never gets pinned between statues)
      if (
        !isAnimatingMove &&
        curPos.y < BOARD_SURFACE_Y + 0.85 &&
        typeof boardState === 'object' &&
        Array.isArray(boardState)
      ) {
        const pieceRad = 0.185;
        for (let r = 0; r < 8; r++) {
          const row = boardState[r];
          if (!row) continue;
          for (let c = 0; c < 8; c++) {
            const pc = row[c];
            if (!pc || !pc.mesh || !pc.mesh.parent) continue;
            const px = pc.mesh.position.x;
            const pz = pc.mesh.position.z;
            const pieceH = (typeof PIECE_HEIGHTS === 'object' && PIECE_HEIGHTS[pc.type]) ? PIECE_HEIGHTS[pc.type] : 0.42;
            const pieceTopY = pc.mesh.position.y + pieceH + 0.10;
            if (curPos.y >= pieceTopY) continue;

            let tPiece = 1.0;
            if (isContinuousStep) {
              tPiece = ((px - x0) * moveDx + (pz - z0) * moveDz) / moveLenSq;
              tPiece = Math.max(0.0, Math.min(1.0, tPiece));
            }
            const cxP = x0 + moveDx * tPiece;
            const czP = z0 + moveDz * tPiece;
            const dSegP = isContinuousStep ? Math.hypot(cxP - px, czP - pz) : Infinity;
            const dEndP = Math.hypot(x1 - px, z1 - pz);

            if (dSegP < pieceRad || dEndP < pieceRad) {
              if (
                prevPos &&
                prevPos.y >= pieceTopY - 0.08 &&
                Math.hypot(x0 - px, z0 - pz) < pieceRad * 0.85
              ) {
                curPos.y = Math.max(curPos.y, pieceTopY);
              } else {
                const radX = x1 - px;
                const radZ = z1 - pz;
                const radLen = Math.hypot(radX, radZ);
                if (radLen > 1e-4) {
                  x1 = px + (radX / radLen) * pieceRad;
                  z1 = pz + (radZ / radLen) * pieceRad;
                } else {
                  x1 = px + pieceRad;
                }
              }
            }
          }
        }
      }

      curPos.x = x1;
      curPos.z = z1;
      clampPointToCathedralRoom(curPos, false);

      // Update minimum column clearance telemetry across all 12 freestanding columns
      if (typeof window.__wizardChessTelemetry === 'object' && window.__wizardChessTelemetry) {
        let minClear = Infinity;
        for (const p of CATHEDRAL_SOLID_PILLARS) {
          if (!p.isColumn) continue;
          const d = Math.hypot(curPos.x - p.x, curPos.z - p.z);
          if (d < minClear) minClear = d;
        }
        window.__wizardChessTelemetry.lastColumnClearance = Number(minClear.toFixed(3));
        if (
          window.__wizardChessTelemetry.minColumnClearance === undefined ||
          minClear < window.__wizardChessTelemetry.minColumnClearance
        ) {
          window.__wizardChessTelemetry.minColumnClearance = Number(minClear.toFixed(3));
        }
      }
    }

    function createSculptedFlameTongueShader(cfg) {
      const uniforms = {
        uTime: { value: 0 },
        uZMin: { value: cfg.zMin },
        uZMax: { value: cfg.zMax },
        uLayerSeed: { value: cfg.layerSeed },
        uStrength: { value: cfg.strength },
        uOpacity: { value: cfg.opacity },
        uBaseColor: { value: new THREE.Color(...cfg.baseColor) },
        uMidColor: { value: new THREE.Color(...cfg.midColor) },
        uTipColor: { value: new THREE.Color(...cfg.tipColor) }
      };
      brazierFireUniforms.push(uniforms);

      return new THREE.ShaderMaterial({
        uniforms,
        vertexShader: `
          uniform float uTime;
          uniform float uZMin;
          uniform float uZMax;
          uniform float uLayerSeed;
          varying vec3 vLocalPos;
          varying vec3 vWorldPos;
          varying vec3 vWorldNormal;
          varying float vHeightNorm;

          void main() {
            vec3 pos = position;
            float h = clamp((pos.y - uZMin) / max(0.01, uZMax - uZMin), 0.0, 1.0);
            vHeightNorm = h;

            // Each brazier is centered at X = +/- 3.65, Z = 0.65 in local mesh space (world Z = 0.00)
            vec2 bCenter = vec2(sign(pos.x) * 3.65, 0.65);
            vec2 relXZ = vec2(pos.x, pos.z) - bCenter;

            // Distinct phase per sculpted tongue & fire layer so all 27 tongues dance independently
            float tonguePhase = relXZ.x * 14.0 + relXZ.y * 12.0 + uLayerSeed * 1.9;
            float sway = pow(h, 1.05);

            // Multi-frequency upward-propagating lateral flame wave (pinned at h = 0 in the logs)
            float waveX = sin(pos.y * 4.6 - uTime * 6.4 + tonguePhase) * 0.088
                        + cos(pos.y * 8.2 - uTime * 9.8 + tonguePhase * 1.35) * 0.048;
            float waveZ = cos(pos.y * 4.3 - uTime * 5.9 + tonguePhase * 1.15) * 0.088
                        + sin(pos.y * 7.8 - uTime * 9.1 + tonguePhase * 0.85) * 0.048;

            // Swirling thermal vortex twist + radial breathing around each brazier bowl
            float twistAngle = sin(uTime * 4.2 + pos.y * 4.5 + uLayerSeed) * 0.30 * sway;
            float cA = cos(twistAngle);
            float sA = sin(twistAngle);
            vec2 twistedXZ = vec2(relXZ.x * cA - relXZ.y * sA, relXZ.x * sA + relXZ.y * cA);
            float radialPulse = 1.0 + sin(uTime * 5.2 - h * 4.0 + tonguePhase) * 0.14 * sway;

            pos.x = bCenter.x + twistedXZ.x * radialPulse + waveX * sway;
            pos.z = bCenter.y + twistedXZ.y * radialPulse + waveZ * sway;

            // Active vertical flame-tongue licking (base h = 0 stays strictly anchored at uZMin)
            float lickStretch = 1.0 + (
              sin(uTime * 5.8 + tonguePhase * 1.3) * 0.22 +
              cos(uTime * 9.2 - tonguePhase * 0.9) * 0.12
            ) * smoothstep(0.05, 0.85, h);
            pos.y = uZMin + (pos.y - uZMin) * lickStretch;

            vLocalPos = pos;
            vec4 worldPosition = modelMatrix * vec4(pos, 1.0);
            vWorldPos = worldPosition.xyz;
            vWorldNormal = normalize(mat3(modelMatrix) * normal);
            gl_Position = projectionMatrix * viewMatrix * worldPosition;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uZMin;
          uniform float uZMax;
          uniform float uLayerSeed;
          uniform float uStrength;
          uniform float uOpacity;
          uniform vec3 uBaseColor;
          uniform vec3 uMidColor;
          uniform vec3 uTipColor;
          varying vec3 vLocalPos;
          varying vec3 vWorldPos;
          varying vec3 vWorldNormal;
          varying float vHeightNorm;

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
            float h = clamp(vHeightNorm, 0.0, 1.0);
            vec3 V = normalize(cameraPosition - vWorldPos);
            vec3 N = normalize(vWorldNormal);

            // Real-time port of Cycles LayerWeight.Facing^2.4 gaseous feathering
            float facing = clamp(abs(dot(N, V)), 0.0, 1.0);
            float powFacing = pow(facing, 2.25);

            // Fast upward-convecting 3D flame turbulence that actively carves the flame tips
            float n1 = noise3(vec3(vLocalPos.x * 5.4, vLocalPos.y * 4.8 - uTime * 6.8, vLocalPos.z * 5.4 + uLayerSeed));
            float n2 = noise3(vec3(vLocalPos.x * 10.2 + 1.9, vLocalPos.y * 8.5 - uTime * 10.5, vLocalPos.z * 10.2 - uLayerSeed));
            float shimmer = mix(n1, n2, 0.45);

            // Dynamic tip erosion so flame tongues visibly lick up and recede
            float erodedH = clamp(h + (shimmer - 0.48) * 0.42 * smoothstep(0.08, 0.85, h), 0.0, 1.0);

            // Combine eroded height and (1.0 - facing) so grazing edges shift toward fiery orange-crimson
            float heatCoord = clamp(erodedH + (1.0 - facing) * 0.36 + (shimmer - 0.5) * 0.22, 0.0, 1.0);
            vec3 col = mix(uBaseColor, uMidColor, smoothstep(0.0, 0.45, heatCoord));
            col = mix(col, uTipColor, smoothstep(0.45, 0.90, heatCoord));

            float zAlpha = mix(0.96, 0.72, smoothstep(0.0, 0.68, erodedH)) * (1.0 - smoothstep(0.64, 0.98, erodedH));
            float baseSoft = smoothstep(0.0, 0.06, h);
            float flickerPulse = 0.76 + 0.48 * shimmer;
            float alpha = clamp(zAlpha * baseSoft * powFacing * uOpacity * flickerPulse, 0.0, 1.0);
            if (alpha < 0.004) discard;

            gl_FragColor = vec4(col * uStrength, alpha);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide
      });
    }

    function createCharredEmberLogsShader() {
      const uniforms = {
        uTime: { value: 0 }
      };
      brazierFireUniforms.push(uniforms);

      return new THREE.ShaderMaterial({
        uniforms,
        vertexShader: `
          varying vec3 vLocalPos;
          varying vec3 vWorldNormal;
          void main() {
            vLocalPos = position;
            vWorldNormal = normalize(mat3(modelMatrix) * normal);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          varying vec3 vLocalPos;
          varying vec3 vWorldNormal;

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
            // Dark charred timber bark (#0B0807) fissured with glowing incandescent 2200K orange cracks & glowing coal bed base
            float nCrack = noise3(vLocalPos * 18.0);
            float nFine = noise3(vLocalPos * 38.0 + vec3(0.0, uTime * 0.25, 0.0));
            float pulse = 0.88 + 0.12 * sin(uTime * 2.3 + vLocalPos.x * 4.0 + vLocalPos.z * 4.0);

            // Lower coal cone (y < 0.59) vs upper charred logs (y >= 0.59)
            float isCoalBed = 1.0 - smoothstep(0.56, 0.61, vLocalPos.y);
            float crackMask = smoothstep(0.68, 0.88, nCrack * 0.7 + nFine * 0.3);
            float underGlow = clamp(-vWorldNormal.y * 0.45 + 0.35, 0.0, 1.0) * smoothstep(0.72, 0.56, vLocalPos.y);

            vec3 charBark = vec3(0.035, 0.025, 0.020);
            vec3 emberOrange = vec3(1.0, 0.36, 0.04) * 1.45 * pulse;
            vec3 hotCoal = vec3(1.0, 0.58, 0.12) * 1.65 * pulse;

            float emberWeight = clamp(isCoalBed * (0.45 + 0.55 * nFine) + crackMask * 0.85 + underGlow * 0.45, 0.0, 1.0);
            vec3 col = mix(charBark, emberOrange, emberWeight);
            col = mix(col, hotCoal, smoothstep(0.72, 0.96, emberWeight));

            gl_FragColor = vec4(col, 1.0);
          }
        `
      });
    }

    function createBrazierWarmGlowHalos() {
      const glowTex = createSoftGlowTexture();
      const brazierCenters = [
        { x: -3.65, y: 0.56, z: 0.00, seed: 1.3 },
        { x: 3.65, y: 0.56, z: 0.00, seed: 5.8 }
      ];

      for (const b of brazierCenters) {
        // Layer 1: Inner warm hearth core glow halo centered in the flame body
        const coreGlowMat = new THREE.SpriteMaterial({
          map: glowTex,
          color: 0xffb866,
          transparent: true,
          opacity: 0.42,
          depthWrite: false,
          blending: THREE.AdditiveBlending
        });
        const coreSprite = new THREE.Sprite(coreGlowMat);
        coreSprite.position.set(b.x, b.y + 0.28, b.z);
        coreSprite.scale.set(1.15, 1.25, 1.0);
        coreSprite.userData = { baseOpacity: 0.42, seed: b.seed };
        scene.add(coreSprite);
        brazierGlowSprites.push(coreSprite);

        // Layer 2: Wide, soft atmospheric warm glow halo bathing the surrounding air & ironwork
        const haloGlowMat = new THREE.SpriteMaterial({
          map: glowTex,
          color: 0xff8524,
          transparent: true,
          opacity: 0.28,
          depthWrite: false,
          blending: THREE.AdditiveBlending
        });
        const haloSprite = new THREE.Sprite(haloGlowMat);
        haloSprite.position.set(b.x, b.y + 0.38, b.z);
        haloSprite.scale.set(2.45, 2.30, 1.0);
        haloSprite.userData = { baseOpacity: 0.28, seed: b.seed + 2.1 };
        scene.add(haloSprite);
        brazierGlowSprites.push(haloSprite);
      }
    }

    createBrazierWarmGlowHalos();

    // Dynamic Volumetric God-Rays, Sunbeam Dust Motes & Flickering Gothic Column Torch Sconces
    const cathedralAtmosphere = new CathedralAtmosphereSystem(scene);
    let lightingConfig = loadStoredLightingConfig();
    cathedralAtmosphere.setPerformanceLite(isLiteGraphicsActive());
    const _lightingTmpColorA = new THREE.Color();
    const _lightingTmpColorB = new THREE.Color();
    const themeLightingBase = {
      exposure: 1.18,
      envIntensity: 0.62,
      hemiIntensity: 1.4,
      hemiSky: 0xd0dffc,
      hemiGround: 0x3b2c20,
      keyIntensity: 2.8,
      keyColor: 0xfff5e4,
      rimIntensity: 1.25,
      southFillIntensity: 0.46,
      boardFaceSouthIntensity: 1.25,
      boardFaceNorthIntensity: 1.05,
      fogColor: 0x0b0f18,
    };
    let atmosThrottleTick = 0;
    cathedralAtmosphere.setFadeOpacity(0);

    // Consolidated Window Point Lights (4 side-aisle + 2 end-wall lights instead of 22 separate PointLights;
    // fine local window & column raking relief is evaluated analytically in applyCathedralStoneRealismShader)
    const sideWinLights = [];
    for (const wz of [-8.8, 8.2]) {
      for (const sideSign of [-1, 1]) {
        const winLight = new THREE.PointLight(0x90beff, 4.2, 16.5, 1.35);
        winLight.position.set(sideSign * 5.3, 4.1, wz);
        scene.add(winLight);
        sideWinLights.push(winLight);
      }
    }
    const northWinLight = new THREE.PointLight(0x9bc4ff, 6.4, 20.0, 1.30);
    northWinLight.position.set(0, 5.2, -18.2);
    scene.add(northWinLight);

    const southWinLight = new THREE.PointLight(0xffb85c, 6.4, 20.0, 1.30);
    southWinLight.position.set(0, 5.2, 18.2);
    scene.add(southWinLight);

    // Impact Flash Light (kept visible=true with intensity=0 when idle so Three.js never recompiles shaders mid-attack!)
    const impactFlashLight = new THREE.PointLight(0xffb74d, 0, 6.0, 1.5);
    impactFlashLight.visible = true;
    scene.add(impactFlashLight);

    // Sculpted Facial Relief Key/Fill Lights (non-shadow-casting warm modeling lights for clear brow/eye/helmet definition)
    const boardFaceLightSouth = new THREE.PointLight(0xffefd6, 1.25, 5.8, 1.6);
    boardFaceLightSouth.position.set(0.35, 1.92, 1.38);
    scene.add(boardFaceLightSouth);

    const boardFaceLightNorth = new THREE.PointLight(0xdde8ff, 1.05, 5.8, 1.6);
    boardFaceLightNorth.position.set(-0.35, 1.92, -1.38);
    scene.add(boardFaceLightNorth);

    // =========================================================================
    // Materials for White & Black Marble / Wood / Sculpted Stone Chess Pieces
    // =========================================================================
    const whitePieceMat = new THREE.MeshPhysicalMaterial({
      color: 0xe6dfd0,
      roughness: 0.28,
      metalness: 0.03,
      clearcoat: 0.78,
      clearcoatRoughness: 0.10,
      reflectivity: 0.75
    });

    const blackPieceMat = new THREE.MeshPhysicalMaterial({
      color: 0x222630,
      roughness: 0.24,
      metalness: 0.08,
      clearcoat: 0.84,
      clearcoatRoughness: 0.08,
      reflectivity: 0.85
    });

    const goldTrimMat = new THREE.MeshStandardMaterial({
      color: 0xd4af37,
      roughness: 0.22,
      metalness: 0.88
    });

    const forgedSteelMat = new THREE.MeshStandardMaterial({
      color: 0xdce4ee,
      roughness: 0.20,
      metalness: 0.88,
      emissive: 0x222832,
      emissiveIntensity: 0.25
    });

    // Dedicated architectural groove & inlay contour materials (crisp dark bronze on White,
    // brushed champagne-silver/gold on Black so every turned collar & carved line reads sharply)
    const whiteGrooveMat = new THREE.MeshStandardMaterial({
      color: 0x433a31,
      roughness: 0.56,
      metalness: 0.28,
      emissive: 0x080604,
      emissiveIntensity: 0.04
    });

    const blackGrooveMat = new THREE.MeshStandardMaterial({
      color: 0xd8c398,
      roughness: 0.26,
      metalness: 0.74,
      emissive: 0x241d10,
      emissiveIntensity: 0.18
    });

    // Dedicated luminous PBR materials for sculpted facial eyes, visors, and crown jewels (HogwartsGlow_Gold slots)
    const whiteEyeGlowMat = new THREE.MeshStandardMaterial({
      color: 0xfff3c4,
      roughness: 0.14,
      metalness: 0.35,
      emissive: 0xffc845,
      emissiveIntensity: 1.55
    });

    const blackEyeGlowMat = new THREE.MeshStandardMaterial({
      color: 0xffb199,
      roughness: 0.14,
      metalness: 0.35,
      emissive: 0xe84828,
      emissiveIntensity: 1.55
    });

    // Classic weighted billiard-green felt pad beneath tournament Staunton pieces
    const feltBaseMat = new THREE.MeshStandardMaterial({
      color: 0x15442b,
      roughness: 0.94,
      metalness: 0.0
    });

    // Dedicated Solid Opaque Double-Sided Material Suite for Gothic Wizard Statues:
    // - DoubleSide closes all thin-shell armor/cape/mirror faces so backface culling never creates see-through holes
    // - Matte-satin stone + faction-separated metals eliminate white glare, black silvering, and ghost-glow bleed
    const wizardWhiteStoneMat = new THREE.MeshStandardMaterial({
      color: 0xeae0cc,
      roughness: 0.56,
      metalness: 0.04,
      envMapIntensity: 0.56,
      side: THREE.DoubleSide,
      transparent: false,
      depthWrite: true,
      depthTest: true
    });

    const wizardBlackStoneMat = new THREE.MeshStandardMaterial({
      color: 0x2a2f3a,
      roughness: 0.50,
      metalness: 0.12,
      envMapIntensity: 0.48,
      emissive: 0x07090e,
      emissiveIntensity: 0.08,
      side: THREE.DoubleSide,
      transparent: false,
      depthWrite: true,
      depthTest: true
    });

    const wizardWhiteTrimMat = new THREE.MeshStandardMaterial({
      color: 0xcfa84e,
      roughness: 0.34,
      metalness: 0.78,
      envMapIntensity: 0.80,
      emissive: 0x1c1304,
      emissiveIntensity: 0.10,
      side: THREE.DoubleSide,
      transparent: false,
      depthWrite: true,
      depthTest: true
    });

    const wizardBlackTrimMat = new THREE.MeshStandardMaterial({
      color: 0x7c5e34,
      roughness: 0.42,
      metalness: 0.70,
      envMapIntensity: 0.58,
      emissive: 0x120b03,
      emissiveIntensity: 0.08,
      side: THREE.DoubleSide,
      transparent: false,
      depthWrite: true,
      depthTest: true
    });

    const wizardWhiteSteelMat = new THREE.MeshStandardMaterial({
      color: 0xbcc6d2,
      roughness: 0.34,
      metalness: 0.74,
      envMapIntensity: 0.75,
      emissive: 0x0c0f15,
      emissiveIntensity: 0.06,
      side: THREE.DoubleSide,
      transparent: false,
      depthWrite: true,
      depthTest: true
    });

    const wizardBlackSteelMat = new THREE.MeshStandardMaterial({
      color: 0x2d3340,
      roughness: 0.40,
      metalness: 0.76,
      envMapIntensity: 0.54,
      emissive: 0x07090f,
      emissiveIntensity: 0.08,
      side: THREE.DoubleSide,
      transparent: false,
      depthWrite: true,
      depthTest: true
    });

    // Replaces blinding HogwartsGlow_Gold (24-33% of King/Queen/Bishop mesh) with solid gilded relief / dark inlaid bronze
    const wizardWhiteOrnamentMat = new THREE.MeshStandardMaterial({
      color: 0xc59f4c,
      roughness: 0.38,
      metalness: 0.58,
      envMapIntensity: 0.72,
      emissive: 0x3b2a0b,
      emissiveIntensity: 0.14,
      side: THREE.DoubleSide,
      transparent: false,
      depthWrite: true,
      depthTest: true
    });

    const wizardBlackOrnamentMat = new THREE.MeshStandardMaterial({
      color: 0x5c4427,
      roughness: 0.44,
      metalness: 0.58,
      envMapIntensity: 0.52,
      emissive: 0x2a1408,
      emissiveIntensity: 0.16,
      side: THREE.DoubleSide,
      transparent: false,
      depthWrite: true,
      depthTest: true
    });

    // Solid internal occlusion core materials (matte opaque backing tucked inside statue silhouettes)
    const wizardWhiteCoreMat = new THREE.MeshStandardMaterial({
      color: 0xbcae96,
      roughness: 0.88,
      metalness: 0.02,
      envMapIntensity: 0.25,
      side: THREE.DoubleSide,
      transparent: false,
      depthWrite: true,
      depthTest: true
    });

    const wizardBlackCoreMat = new THREE.MeshStandardMaterial({
      color: 0x12151c,
      roughness: 0.90,
      metalness: 0.04,
      envMapIntensity: 0.20,
      side: THREE.DoubleSide,
      transparent: false,
      depthWrite: true,
      depthTest: true
    });

    // =========================================================================
    // Asset Loading (Cathedral GLB + 12 Rigged Piece GLBs)
    // =========================================================================
    const gltfLoader = new GLTFLoader();
    const pieceTemplates = {};
    const activeMixers = [];
    const shatterDebris = [];
    const clock = new THREE.Clock();

    const boardGroup = new THREE.Group();
    scene.add(boardGroup);
    const squareHighlightsGroup = new THREE.Group();
    scene.add(squareHighlightsGroup);
    const boardSquareMeshes = [];
    const magicVfx = new WizardMagicVFX(scene, BOARD_SURFACE_Y);
    const stoneDestruction = new StoneDestructionSystem(scene, BOARD_SURFACE_Y, {
      whiteStone: whitePieceMat,
      blackStone: blackPieceMat,
      goldTrim: goldTrimMat,
      forgedSteel: forgedSteelMat
    });
    const trophyWall = new CathedralTrophyWall(scene, renderer.capabilities.getMaxAnisotropy() || 8);
    const opponentFigure = new OpponentFigure(scene);

    const lightSqMat = new THREE.MeshStandardMaterial({
      color: 0xdcd3c2,
      roughness: 0.38,
      metalness: 0.06
    });
    const darkSqMat = new THREE.MeshStandardMaterial({
      color: 0x14171f,
      roughness: 0.28,
      metalness: 0.18
    });

    const boardCoordStrips = {
      south: null,
      north: null,
      west: null,
      east: null,
      textures: null,
      facing: 'w'
    };

    function createBoardCoordinateTexture(labels, orientation) {
      const isHorizontal = orientation === 'horizontal';
      const canvas = document.createElement('canvas');
      canvas.width = isHorizontal ? 1024 : 128;
      canvas.height = isHorizontal ? 128 : 1024;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // Subtle recessed dark-obsidian slate strip behind engraved coordinates
        const grad = isHorizontal
          ? ctx.createLinearGradient(0, 0, 0, canvas.height)
          : ctx.createLinearGradient(0, 0, canvas.width, 0);
        grad.addColorStop(0, 'rgba(13, 16, 24, 0.96)');
        grad.addColorStop(0.5, 'rgba(20, 24, 34, 0.96)');
        grad.addColorStop(1, 'rgba(13, 16, 24, 0.96)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        // Delicate gold hairlines along strip edges & tick marks between squares
        ctx.strokeStyle = 'rgba(218, 180, 86, 0.34)';
        ctx.lineWidth = 2;
        if (isHorizontal) {
          ctx.beginPath();
          ctx.moveTo(0, 4);
          ctx.lineTo(canvas.width, 4);
          ctx.moveTo(0, canvas.height - 4);
          ctx.lineTo(canvas.width, canvas.height - 4);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.moveTo(4, 0);
          ctx.lineTo(4, canvas.height);
          ctx.moveTo(canvas.width - 4, 0);
          ctx.lineTo(canvas.width - 4, canvas.height);
          ctx.stroke();
        }

        // Subtle square divider ticks
        ctx.strokeStyle = 'rgba(218, 180, 86, 0.18)';
        ctx.lineWidth = 2;
        for (let i = 1; i < 8; i++) {
          ctx.beginPath();
          if (isHorizontal) {
            const x = (i / 8) * canvas.width;
            ctx.moveTo(x, 18);
            ctx.lineTo(x, canvas.height - 18);
          } else {
            const y = (i / 8) * canvas.height;
            ctx.moveTo(18, y);
            ctx.lineTo(canvas.width - 18, y);
          }
          ctx.stroke();
        }

        // Crisp luminous antique-gold serif labels centered on each square
        ctx.font = '700 66px Georgia, "Times New Roman", serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        for (let i = 0; i < 8; i++) {
          const ch = labels[i];
          const cx = isHorizontal ? ((i + 0.5) / 8) * canvas.width : canvas.width * 0.5;
          const cy = isHorizontal ? canvas.height * 0.53 : ((i + 0.5) / 8) * canvas.height + 2;

          // Subtle engraved drop shadow for crisp grazing-angle legibility
          ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
          ctx.fillText(ch, cx + 2, cy + 3);
          ctx.fillStyle = '#f2d98c';
          ctx.fillText(ch, cx, cy);
        }
      }

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy() || 8);
      tex.needsUpdate = true;
      return tex;
    }

    function setBoardCoordinateOrientation(facingSide) {
      const side = facingSide === 'b' ? 'b' : 'w';
      if (!boardCoordStrips.textures || !boardCoordStrips.south) return;
      if (boardCoordStrips.facing === side) return;
      boardCoordStrips.facing = side;

      const isBlack = side === 'b';
      const fileTex = isBlack ? boardCoordStrips.textures.filesBlack : boardCoordStrips.textures.filesWhite;
      const rankTex = isBlack ? boardCoordStrips.textures.ranksBlack : boardCoordStrips.textures.ranksWhite;
      const rotY = isBlack ? Math.PI : 0;

      for (const mesh of [boardCoordStrips.south, boardCoordStrips.north]) {
        mesh.material.map = fileTex;
        mesh.material.needsUpdate = true;
        mesh.rotation.y = rotY;
      }
      for (const mesh of [boardCoordStrips.west, boardCoordStrips.east]) {
        mesh.material.map = rankTex;
        mesh.material.needsUpdate = true;
        mesh.rotation.y = rotY;
      }
    }

    function buildChessBoardGrid() {
      const tileH = 0.036;
      const sqGeo = new THREE.BoxGeometry(BOARD_SQ_SIZE * 0.985, tileH, BOARD_SQ_SIZE * 0.985);

      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const isLight = (r + c) % 2 === 0;
          const sqMesh = new THREE.Mesh(sqGeo, isLight ? lightSqMat : darkSqMat);
          const pos = boardToWorld(r, c);
          sqMesh.position.set(pos.x, BOARD_SURFACE_Y - tileH * 0.5, pos.z);
          sqMesh.receiveShadow = true;
          sqMesh.userData = { r, c, isSquare: true };
          boardGroup.add(sqMesh);
          boardSquareMeshes.push(sqMesh);
        }
      }

      // Sculpted Multi-Tier Border Frame + Engraved Algebraic Coordinates (a-h, 1-8)
      const boardSpan = 8.0 * BOARD_SQ_SIZE;
      const halfB = 4.0 * BOARD_SQ_SIZE;
      const innerRim = 0.018;
      const coordBandW = 0.145;
      const outerRim = 0.028;
      const frameH = 0.040;
      const bandBaseMat = new THREE.MeshStandardMaterial({
        color: 0x12151e,
        roughness: 0.52,
        metalness: 0.24
      });

      // Inner fine gold trim right around the 64 squares
      const innerHGeo = new THREE.BoxGeometry(boardSpan + innerRim * 2, frameH, innerRim);
      const innerVGeo = new THREE.BoxGeometry(innerRim, frameH, boardSpan);
      for (const s of [-1, 1]) {
        const ih = new THREE.Mesh(innerHGeo, goldTrimMat);
        ih.position.set(0, BOARD_SURFACE_Y - frameH * 0.48, s * (halfB + innerRim * 0.5));
        ih.receiveShadow = true;
        boardGroup.add(ih);

        const iv = new THREE.Mesh(innerVGeo, goldTrimMat);
        iv.position.set(s * (halfB + innerRim * 0.5), BOARD_SURFACE_Y - frameH * 0.48, 0);
        iv.receiveShadow = true;
        boardGroup.add(iv);
      }

      // Obsidian coordinate apron backing slabs around all 4 sides + 4 gilded corner plaques
      const bandCenter = halfB + innerRim + coordBandW * 0.5;
      const bandHGeo = new THREE.BoxGeometry(boardSpan, frameH * 0.96, coordBandW);
      const bandVGeo = new THREE.BoxGeometry(coordBandW, frameH * 0.96, boardSpan);
      for (const s of [-1, 1]) {
        const bh = new THREE.Mesh(bandHGeo, bandBaseMat);
        bh.position.set(0, BOARD_SURFACE_Y - frameH * 0.5, s * bandCenter);
        bh.receiveShadow = true;
        boardGroup.add(bh);

        const bv = new THREE.Mesh(bandVGeo, bandBaseMat);
        bv.position.set(s * bandCenter, BOARD_SURFACE_Y - frameH * 0.5, 0);
        bv.receiveShadow = true;
        boardGroup.add(bv);
      }

      const cornerGeo = new THREE.BoxGeometry(coordBandW + innerRim * 2, frameH * 1.02, coordBandW + innerRim * 2);
      const cornerCenter = halfB + innerRim + coordBandW * 0.5;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const corner = new THREE.Mesh(cornerGeo, bandBaseMat);
          corner.position.set(sx * cornerCenter, BOARD_SURFACE_Y - frameH * 0.49, sz * cornerCenter);
          corner.receiveShadow = true;
          boardGroup.add(corner);

          const studGeo = new THREE.OctahedronGeometry(0.022, 0);
          studGeo.scale(1, 0.42, 1);
          const stud = new THREE.Mesh(studGeo, goldTrimMat);
          stud.position.set(sx * cornerCenter, BOARD_SURFACE_Y + 0.005, sz * cornerCenter);
          boardGroup.add(stud);
        }
      }

      // Outer gilded molding border enclosing the coordinate apron
      const outerSpan = boardSpan + (innerRim + coordBandW) * 2;
      const outerCenter = halfB + innerRim + coordBandW + outerRim * 0.5;
      const outerHGeo = new THREE.BoxGeometry(outerSpan + outerRim * 2, frameH * 1.08, outerRim);
      const outerVGeo = new THREE.BoxGeometry(outerRim, frameH * 1.08, outerSpan);
      for (const s of [-1, 1]) {
        const oh = new THREE.Mesh(outerHGeo, goldTrimMat);
        oh.position.set(0, BOARD_SURFACE_Y - frameH * 0.44, s * outerCenter);
        oh.receiveShadow = true;
        boardGroup.add(oh);

        const ov = new THREE.Mesh(outerVGeo, goldTrimMat);
        ov.position.set(s * outerCenter, BOARD_SURFACE_Y - frameH * 0.44, 0);
        ov.receiveShadow = true;
        boardGroup.add(ov);
      }

      // High-anisotropy engraved coordinate strips (a-h files, 1-8 ranks) on all 4 edges
      const textures = {
        filesWhite: createBoardCoordinateTexture(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], 'horizontal'),
        filesBlack: createBoardCoordinateTexture(['h', 'g', 'f', 'e', 'd', 'c', 'b', 'a'], 'horizontal'),
        ranksWhite: createBoardCoordinateTexture(['8', '7', '6', '5', '4', '3', '2', '1'], 'vertical'),
        ranksBlack: createBoardCoordinateTexture(['1', '2', '3', '4', '5', '6', '7', '8'], 'vertical')
      };
      boardCoordStrips.textures = textures;

      const makeCoordMat = (tex) =>
        new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.42,
          metalness: 0.25,
          emissive: 0x3b2c0c,
          emissiveIntensity: 0.24,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2
        });

      const hPlaneGeo = new THREE.PlaneGeometry(boardSpan, coordBandW * 0.94);
      hPlaneGeo.rotateX(-Math.PI / 2);
      const vPlaneGeo = new THREE.PlaneGeometry(coordBandW * 0.94, boardSpan);
      vPlaneGeo.rotateX(-Math.PI / 2);

      const coordY = BOARD_SURFACE_Y + 0.0025;

      const southStrip = new THREE.Mesh(hPlaneGeo, makeCoordMat(textures.filesWhite));
      southStrip.position.set(0, coordY, bandCenter);
      southStrip.receiveShadow = true;
      boardGroup.add(southStrip);

      const northStrip = new THREE.Mesh(hPlaneGeo, makeCoordMat(textures.filesWhite));
      northStrip.position.set(0, coordY, -bandCenter);
      northStrip.receiveShadow = true;
      boardGroup.add(northStrip);

      const westStrip = new THREE.Mesh(vPlaneGeo, makeCoordMat(textures.ranksWhite));
      westStrip.position.set(-bandCenter, coordY, 0);
      westStrip.receiveShadow = true;
      boardGroup.add(westStrip);

      const eastStrip = new THREE.Mesh(vPlaneGeo, makeCoordMat(textures.ranksWhite));
      eastStrip.position.set(bandCenter, coordY, 0);
      eastStrip.receiveShadow = true;
      boardGroup.add(eastStrip);

      boardCoordStrips.south = southStrip;
      boardCoordStrips.north = northStrip;
      boardCoordStrips.west = westStrip;
      boardCoordStrips.east = eastStrip;
    }

    buildChessBoardGrid();

    // =========================================================================
    // Native Baked Wall/Column Stone (Original Ashlar) & Floor Stone (Abbey Flagstone)
    // =========================================================================
    const WALL_STONE_LOOKS = [
      {
        name: 'Original Ashlar',
        fullName: 'Original Ashlar',
        useOriginalBaked: true,
        roughness: 0.78,
        normalScale: 1.18,
        colNormalScale: 1.06
      }
    ];

    const FLOOR_STONE_LOOKS = [
      {
        name: 'Abbey Flagstone',
        fullName: 'Abbey Flagstone',
        useOriginalBaked: true,
        roughness: 0.80,
        metalness: 0.02,
        normalScale: 1.18
      }
    ];

    let currentWallStoneLookIdx = 0;
    let currentFloorStoneLookIdx = 0;
    const cathedralWallMats = [];
    const cathedralColumnMats = [];
    const cathedralFloorMats = [];

    // Precomputed 128x128 tileable micro-chisel grain DataTexture (replaces 32 per-pixel 3D hashes every frame)
    const stoneMicroGrainTex = (() => {
      const size = 128;
      const data = new Uint8Array(size * size * 4);
      const fract = (v) => v - Math.floor(v);
      const hash2 = (x, y, s) => fract(Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453);
      const smoothNoise = (u, v, period, seed) => {
        const gx = u * period;
        const gy = v * period;
        const x0 = Math.floor(gx) % period;
        const y0 = Math.floor(gy) % period;
        const x1 = (x0 + 1) % period;
        const y1 = (y0 + 1) % period;
        const fx = gx - Math.floor(gx);
        const fy = gy - Math.floor(gy);
        const sx = fx * fx * (3 - 2 * fx);
        const sy = fy * fy * (3 - 2 * fy);
        const n00 = hash2(x0, y0, seed);
        const n10 = hash2(x1, y0, seed);
        const n01 = hash2(x0, y1, seed);
        const n11 = hash2(x1, y1, seed);
        return (n00 + (n10 - n00) * sx) * (1 - sy) + (n01 + (n11 - n01) * sx) * sy;
      };
      for (let y = 0; y < size; y++) {
        const v = y / size;
        for (let x = 0; x < size; x++) {
          const u = x / size;
          const mG1 = smoothNoise(u, v, 24, 1.7);
          const mG2 = smoothNoise(u, v, 64, 7.3);
          const idx = (y * size + x) * 4;
          data[idx] = Math.max(0, Math.min(255, Math.round(mG1 * 255)));
          data[idx + 1] = Math.max(0, Math.min(255, Math.round(mG2 * 255)));
          data[idx + 2] = Math.max(0, Math.min(255, Math.round((0.5 + (mG1 - mG2) * 0.7) * 255)));
          data[idx + 3] = 255;
        }
      }
      const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.generateMipmaps = true;
      tex.needsUpdate = true;
      return tex;
    })();

    // =========================================================================
    // Sculpted Edge Relief, Lathe-Crease Chiaroscuro & Silhouette Separation Shader
    // Sharpens turned collars, carved Knight/Rook/Crown bevels, and guarantees
    // crisp piece-to-piece and piece-to-board separation on both White & Black!
    // =========================================================================
    function applyPieceFacialReliefShader(mat, variant = 'white') {
      if (!mat || mat.userData.hasPieceReliefShader) return;
      mat.userData.hasPieceReliefShader = true;
      mat.customProgramCacheKey = () => `wizard-piece-edge-relief-v2-${variant}`;
      const isDark = variant === 'black';
      const isGold = variant === 'gold';

      // Pre-allocate live uniforms BEFORE first compile so applyPieceTheme works on frame 1
      const uniforms = {
        uPieceGrainMap: { value: stoneMicroGrainTex },
        uCavityDepth: { value: isGold ? 0.34 : isDark ? 0.36 : 0.46 },
        uCrestHighlight: { value: isGold ? 0.18 : isDark ? 0.38 : 0.24 },
        uGrainStrength: { value: isGold ? 0.04 : 0.025 },
        uBaseAO: { value: isGold ? 0.08 : 0.24 },
        uRimStrength: { value: isGold ? 0.16 : isDark ? 0.50 : 0.08 },
        uRimPower: { value: isDark ? 2.55 : 3.2 },
        uRimColor: {
          value: new THREE.Color(isGold ? 0xffe49e : isDark ? 0xe8dcc4 : 0xfff5e0)
        },
        // Studio "negative-fill" grazing contour deepening for White pieces (separates white-on-white!)
        uSilhouetteDarken: { value: isGold ? 0.0 : isDark ? 0.0 : 0.32 },
        uSilhouetteTint: { value: new THREE.Color(0x52473c) },
        uCreaseTint: { value: new THREE.Color(isDark ? 0x0c0e14 : 0x5c4f42) }
      };
      mat.userData.reliefUniforms = uniforms;

      mat.onBeforeCompile = (shader) => {
        mat.userData.reliefShader = shader;
        Object.assign(shader.uniforms, uniforms);

        shader.vertexShader = shader.vertexShader.replace(
          '#include <common>',
          `#include <common>
          varying vec3 vPieceLocalPos;
          varying vec3 vPieceWorldNormal;`
        );
        shader.vertexShader = shader.vertexShader.replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vPieceLocalPos = transformed;
          #ifdef USE_INSTANCING
            vPieceWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
          #else
            vPieceWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
          #endif`
        );

        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <common>',
          `#include <common>
          varying vec3 vPieceLocalPos;
          varying vec3 vPieceWorldNormal;
          uniform sampler2D uPieceGrainMap;
          uniform float uCavityDepth;
          uniform float uCrestHighlight;
          uniform float uGrainStrength;
          uniform float uBaseAO;
          uniform float uRimStrength;
          uniform float uRimPower;
          uniform vec3 uRimColor;
          uniform float uSilhouetteDarken;
          uniform vec3 uSilhouetteTint;
          uniform vec3 uCreaseTint;`
        );

        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          // High-precision screen-space normal curvature detects lathe collars, bevel edges & carved grooves
          vec3 dNdx = dFdx(normal);
          vec3 dNdy = dFdy(normal);
          float sculptCurv = clamp((length(dNdx) + length(dNdy)) * 1.85, 0.0, 1.0);
          vec3 wN = normalize(vPieceWorldNormal);

          // Downward-facing collar overhangs & sharp concave creases darken cleanly
          float underLip = smoothstep(0.18, -0.45, wN.y);
          float creaseMask = clamp(smoothstep(0.08, 0.56, sculptCurv) * (0.62 + 0.58 * underLip) + underLip * 0.32, 0.0, 1.0);

          // Upward/outward sharp bevel crests (lathe rims, battlements, horse mane, crown edges) catch crisp highlights
          float crestMask = smoothstep(0.16, 0.68, sculptCurv) * smoothstep(-0.12, 0.55, wN.y);

          // Subtle grounding AO near the plinth base so pieces sit solidly on light & dark squares
          float baseShadow = (1.0 - smoothstep(0.02, 0.22, vPieceLocalPos.y)) * uBaseAO;

          // Subtle micro-grain (kept delicate on smooth marble/wood, stronger on Gothic stone)
          vec2 pGrainUv = (vPieceLocalPos.xz * 2.4 + vec2(vPieceLocalPos.y * 1.9, -vPieceLocalPos.y * 1.1));
          vec3 pGrain = texture2D(uPieceGrainMap, pGrainUv).rgb - 0.5;

          // Grazing-angle view factor for silhouette edge crispness
          float silNdotV = clamp(dot(normalize(vViewPosition), normalize(normal)), 0.0, 1.0);
          float silGrazing = pow(1.0 - silNdotV, 2.25);

          // 1) Deepen concave crevices & collar undercuts toward warm mineral/wood shadow tint
          vec3 shadedRgb = mix(diffuseColor.rgb, diffuseColor.rgb * uCreaseTint, creaseMask * uCavityDepth);
          // 2) Apply base grounding AO
          shadedRgb *= (1.0 - baseShadow);
          // 3) Negative-fill silhouette contour deepening on White marble/wood so overlapping pieces never merge
          shadedRgb = mix(shadedRgb, shadedRgb * uSilhouetteTint, silGrazing * uSilhouetteDarken);
          // 4) Crisp bevel-crest edge highlight + micro-grain
          shadedRgb += mix(diffuseColor.rgb, vec3(1.0), 0.35) * (crestMask * uCrestHighlight) + diffuseColor.rgb * (pGrain.r * uGrainStrength);

          diffuseColor.rgb = max(shadedRgb, vec3(0.0));
          roughnessFactor = clamp(roughnessFactor + creaseMask * 0.18 - crestMask * 0.22 + pGrain.g * (uGrainStrength * 0.8), 0.08, 0.96);`
        );

        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          float rimNdotV = clamp(dot(normalize(vViewPosition), normalize(normal)), 0.0, 1.0);
          float rimBaseFade = smoothstep(0.025, 0.16, vPieceLocalPos.y);
          float silFresnel = pow(1.0 - rimNdotV, uRimPower) * rimBaseFade;
          // Combine full-height silhouette rim with subtle bevel-crest gleam on dark pieces
          vec3 dNdxE = dFdx(normal);
          vec3 dNdyE = dFdy(normal);
          float edgeCrestGlow = smoothstep(0.22, 0.72, clamp((length(dNdxE) + length(dNdyE)) * 1.85, 0.0, 1.0)) * smoothstep(0.0, 0.65, normalize(vPieceWorldNormal).y);
          totalEmissiveRadiance += uRimColor * (silFresnel * uRimStrength + edgeCrestGlow * uRimStrength * 0.26);`
        );
      };
      mat.needsUpdate = true;
    }

    applyPieceFacialReliefShader(whitePieceMat, 'white');
    applyPieceFacialReliefShader(blackPieceMat, 'black');
    applyPieceFacialReliefShader(goldTrimMat, 'gold');
    applyPieceFacialReliefShader(wizardWhiteStoneMat, 'white');
    applyPieceFacialReliefShader(wizardBlackStoneMat, 'black');

    // =========================================================================
    // Realism Stone Shader Enhancement (inspired by 0beqz/realism-effects HBAO/HBIL
    // & gkjohnson/three-gpu-pathtracer Cavity Micro-Occlusion + Specular Occlusion)
    // =========================================================================
    function applyCathedralStoneRealismShader(mat, isFloor = false) {
      if (!mat || mat.userData.hasRealismStoneShader) return;
      mat.userData.hasRealismStoneShader = true;
      mat.customProgramCacheKey = () => (isFloor ? 'cathedral-floor-realism-v4' : 'cathedral-stone-realism-v4');

      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uCavityStrength = { value: isFloor ? 0.58 : 0.72 };
        shader.uniforms.uMicroDetailStrength = { value: isFloor ? 0.14 : 0.18 };
        shader.uniforms.uFireBounceStrength = { value: isFloor ? 0.19 : 0.28 };
        shader.uniforms.uMicroGrainMap = { value: stoneMicroGrainTex };
        // Share live dynamic torchlight & volumetric ray uniforms directly from CathedralAtmosphereSystem
        shader.uniforms.uAtmosTime = cathedralAtmosphere.sharedStoneUniforms.uTime;
        shader.uniforms.uBrazierFlicker = cathedralAtmosphere.sharedStoneUniforms.uBrazierFlicker;
        shader.uniforms.uTorchFlicker = cathedralAtmosphere.sharedStoneUniforms.uTorchFlicker;
        shader.uniforms.uTorchColor = cathedralAtmosphere.sharedStoneUniforms.uTorchColor;
        shader.uniforms.uRayNorthColor = cathedralAtmosphere.sharedStoneUniforms.uRayNorthColor;
        shader.uniforms.uRaySouthColor = cathedralAtmosphere.sharedStoneUniforms.uRaySouthColor;
        shader.uniforms.uAtmosOpacity = cathedralAtmosphere.sharedStoneUniforms.uAtmosOpacity;

        shader.vertexShader = shader.vertexShader.replace(
          '#include <common>',
          `#include <common>
          varying vec3 vStoneWorldPos;`
        );
        shader.vertexShader = shader.vertexShader.replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vStoneWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );

        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <common>',
          `#include <common>
          varying vec3 vStoneWorldPos;
          uniform float uCavityStrength;
          uniform float uMicroDetailStrength;
          uniform float uFireBounceStrength;
          uniform sampler2D uMicroGrainMap;
          uniform float uAtmosTime;
          uniform vec2 uBrazierFlicker;
          uniform vec4 uTorchFlicker;
          uniform vec3 uTorchColor;
          uniform vec3 uRayNorthColor;
          uniform vec3 uRaySouthColor;
          uniform float uAtmosOpacity;`
        );

        // Extract normal-map slope magnitude for Mortar/Crevice Cavity AO & Specular Micro-Occlusion,
        // plus precomputed tileable micro-chisel grain lookup (zero per-pixel 3D hash loops!).
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <normal_fragment_maps>',
          `float stoneCavityAO = 1.0;
          #include <normal_fragment_maps>
          #ifdef USE_NORMALMAP_TANGENTSPACE
            vec2 rawNrmXY = texture2D(normalMap, vNormalMapUv).xy * 2.0 - 1.0;
            float slopeSq = dot(rawNrmXY, rawNrmXY);
            stoneCavityAO = clamp(1.0 - slopeSq * uCavityStrength, 0.36, 1.0);
          #endif
          vec2 microUv = (vStoneWorldPos.xz + vStoneWorldPos.xy * 0.618) * 0.85;
          vec3 mgSample = texture2D(uMicroGrainMap, microUv).rgb - 0.5;
          float mG1 = mgSample.r;
          float mG2 = mgSample.g;
          vec3 microPerturb = vec3(mG1, mG2, mgSample.b) * uMicroDetailStrength;
          normal = normalize(normal + microPerturb * 0.22);
          diffuseColor.rgb *= mix(0.92, 1.07, clamp(0.5 + (mG1 * 0.65 + mG2 * 0.35), 0.0, 1.0));
          diffuseColor.rgb *= mix(1.0, stoneCavityAO, 0.68);
          roughnessFactor = clamp(roughnessFactor + (1.0 - stoneCavityAO) * 0.34 - mG1 * 0.06, 0.14, 0.99);`
        );

        // Dynamic Flickering Torchlight GI + Volumetric Window Shaft Spill + Cavity Specular Occlusion
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
          reflectedLight.directDiffuse *= mix(1.0, stoneCavityAO, 0.45);
          reflectedLight.indirectDiffuse *= stoneCavityAO;
          reflectedLight.directSpecular *= stoneCavityAO * stoneCavityAO;
          reflectedLight.indirectSpecular *= stoneCavityAO * stoneCavityAO;

          vec3 wNormal = inverseTransformDirection(normal, viewMatrix);

          // 1. Dynamic flickering firelight GI from the twin atrium braziers with subtle heat-wave ripple
          float heatWaveL = 0.90 + 0.10 * sin(vStoneWorldPos.y * 2.1 - uAtmosTime * 4.9 + vStoneWorldPos.z * 1.1);
          float heatWaveR = 0.90 + 0.10 * cos(vStoneWorldPos.y * 2.3 - uAtmosTime * 5.4 - vStoneWorldPos.z * 1.2);
          vec3 toBrazierL = vec3(-3.65, 1.38, 0.0) - vStoneWorldPos;
          vec3 toBrazierR = vec3(3.65, 1.38, 0.0) - vStoneWorldPos;
          float distSqL = dot(toBrazierL, toBrazierL) + 2.4;
          float distSqR = dot(toBrazierR, toBrazierR) + 2.4;
          float bounceL = max(0.0, dot(wNormal, normalize(toBrazierL)) * 0.68 + 0.32) / distSqL * uBrazierFlicker.x * heatWaveL;
          float bounceR = max(0.0, dot(wNormal, normalize(toBrazierR)) * 0.68 + 0.32) / distSqR * uBrazierFlicker.y * heatWaveR;

          // 2. Analytical flickering torchlight from all 6 Gothic column sconces (zero extra PointLights!)
          float sideSignT = vStoneWorldPos.x >= 0.0 ? 1.0 : -1.0;
          vec3 toTorchMidN = vec3(sideSignT * 3.80, 3.04, -6.85) - vStoneWorldPos;
          vec3 toTorchFarN = vec3(sideSignT * 3.41, 3.18, -11.85) - vStoneWorldPos;
          vec3 toTorchMidS = vec3(sideSignT * 3.80, 3.04, 6.85) - vStoneWorldPos;
          float fMidN = sideSignT < 0.0 ? uTorchFlicker.x : uTorchFlicker.y;
          float fFarN = uTorchFlicker.z;
          float fMidS = uTorchFlicker.w;
          float torchRipple = 0.86 + 0.14 * sin(vStoneWorldPos.y * 3.8 - uAtmosTime * 7.2 + sideSignT * 1.7);
          float sconceGI = (
            max(0.0, dot(wNormal, normalize(toTorchMidN)) * 0.65 + 0.35) / (dot(toTorchMidN, toTorchMidN) + 0.62) * fMidN +
            max(0.0, dot(wNormal, normalize(toTorchFarN)) * 0.65 + 0.35) / (dot(toTorchFarN, toTorchFarN) + 0.68) * fFarN +
            max(0.0, dot(wNormal, normalize(toTorchMidS)) * 0.65 + 0.35) / (dot(toTorchMidS, toTorchMidS) + 0.62) * fMidS
          ) * 4.4 * torchRipple * uAtmosOpacity;

          vec3 fireTint = mix(vec3(1.0, 0.54, 0.20), uTorchColor, 0.72);
          vec3 fireBounceGI = fireTint * ((bounceL + bounceR) * 5.6 + sconceGI) * uFireBounceStrength * stoneCavityAO;

          // 3. Analytic raking stained-glass window grazing & drifting cloud-modulated ray spill
          vec3 toSideWin = vec3(sign(vStoneWorldPos.x) * 6.8, 3.8, vStoneWorldPos.z) - vStoneWorldPos;
          float sideWinDistSq = dot(toSideWin, toSideWin) + 3.2;
          float sideWinGraze = max(0.0, dot(wNormal, normalize(toSideWin)) * 0.75 + 0.25) / sideWinDistSq;
          float rayCloud = 0.86 + 0.14 * sin(uAtmosTime * 0.38 + vStoneWorldPos.z * 0.22);
          vec3 rayTint = mix(uRayNorthColor, uRaySouthColor, smoothstep(1.5, 9.0, vStoneWorldPos.z));
          vec3 windowGrazeGI = mix(vec3(0.84, 0.89, 0.96), rayTint, 0.55) * sideWinGraze * 1.05 * rayCloud * stoneCavityAO;

          reflectedLight.indirectDiffuse += (fireBounceGI + windowGrazeGI) * diffuseColor.rgb;`
        );
      };
      mat.needsUpdate = true;
    }

    function setWallStoneLook() {
      currentWallStoneLookIdx = 0;
      const cfg = WALL_STONE_LOOKS[0];

      for (const mat of cathedralWallMats) {
        mat.map = mat.userData.origMap || mat.map;
        mat.normalMap = mat.userData.origNormalMap || mat.normalMap;
        mat.roughnessMap = mat.userData.origRoughnessMap || mat.roughnessMap;
        mat.emissiveMap = mat.userData.origEmissiveMap || null;
        mat.emissiveIntensity = 0.08;
        mat.roughness = cfg.roughness;
        mat.metalness = 0.02;
        if ('envMapIntensity' in mat) mat.envMapIntensity = 0.45;
        if (mat.color) mat.color.setRGB(1, 1, 1);
        if (mat.normalScale) mat.normalScale.set(cfg.normalScale, cfg.normalScale);
        mat.needsUpdate = true;
      }

      for (const mat of cathedralColumnMats) {
        mat.map = mat.userData.origMap || mat.map;
        mat.normalMap = mat.userData.origNormalMap || mat.normalMap;
        mat.roughnessMap = mat.userData.origRoughnessMap || mat.roughnessMap;
        mat.emissiveMap = mat.userData.origEmissiveMap || null;
        mat.emissiveIntensity = 0.08;
        mat.roughness = cfg.roughness;
        mat.metalness = 0.02;
        if ('envMapIntensity' in mat) mat.envMapIntensity = 0.48;
        if (mat.color) mat.color.setRGB(1, 1, 1);
        if (mat.normalScale) mat.normalScale.set(cfg.colNormalScale, cfg.colNormalScale);
        mat.needsUpdate = true;
      }

      return { index: 0, name: cfg.name, fullName: cfg.fullName };
    }

    function setFloorStoneLook() {
      currentFloorStoneLookIdx = 0;
      const cfg = FLOOR_STONE_LOOKS[0];

      for (const mat of cathedralFloorMats) {
        mat.map = mat.userData.origMap || mat.map;
        mat.normalMap = mat.userData.origNormalMap || mat.normalMap;
        mat.roughnessMap = mat.userData.origRoughnessMap || mat.roughnessMap;
        mat.emissiveMap = mat.userData.origEmissiveMap || null;
        mat.emissiveIntensity = 0.06;
        mat.roughness = cfg.roughness;
        mat.metalness = cfg.metalness;
        if (mat.color) mat.color.setRGB(1, 1, 1);
        if ('envMapIntensity' in mat) mat.envMapIntensity = 0.36;
        if (mat.normalScale) mat.normalScale.set(cfg.normalScale, cfg.normalScale);
        mat.needsUpdate = true;
      }

      return { index: 0, name: cfg.name, fullName: cfg.fullName };
    }

    function nextWallStoneLook() {
      return setWallStoneLook(0);
    }
    function prevWallStoneLook() {
      return setWallStoneLook(0);
    }
    function nextFloorStoneLook() {
      return setFloorStoneLook(0);
    }
    function prevFloorStoneLook() {
      return setFloorStoneLook(0);
    }

    // Grounding obsidian table stand-in shown immediately before the async cathedral GLB fades in
    const instantAltarStandIn = (() => {
      const grp = new THREE.Group();
      const slabGeo = new THREE.BoxGeometry(5.8, 0.72, 5.8);
      const slabMat = new THREE.MeshStandardMaterial({
        color: 0x0b0e15,
        roughness: 0.34,
        metalness: 0.22,
      });
      const slab = new THREE.Mesh(slabGeo, slabMat);
      slab.position.set(0, 0.355, 0);
      slab.receiveShadow = true;
      grp.add(slab);

      const floorGeo = new THREE.CircleGeometry(14, 32);
      const floorMat = new THREE.MeshStandardMaterial({
        color: 0x10131b,
        roughness: 0.92,
        metalness: 0.04,
      });
      const floor = new THREE.Mesh(floorGeo, floorMat);
      floor.rotation.x = -Math.PI / 2;
      floor.position.y = 0.0;
      floor.receiveShadow = true;
      grp.add(floor);
      return grp;
    })();
    scene.add(instantAltarStandIn);

    let cathedralRootRef = null;
    let cathedralLoaded = false;
    let cathedralLoadPromise = null;
    let statuesLoaded = false;
    let statuesLoadPromise = null;
    let pendingStatueHotSwap = false;
    const cathedralFadeState = {
      active: false,
      elapsed: 0,
      duration: 0.65,
      entries: [],
    };

    async function loadGltfModel(baseName) {
      let arrayBuffer = null;

      // 1. Primary path: pure binary .glb.gz (25% smaller than Base64, zero main-thread atob/charCodeAt loop)
      try {
        const resGz = await fetch(`./assets/glb/${baseName}.glb.gz`);
        if (resGz.ok) {
          const rawBuf = await resGz.arrayBuffer();
          const head = new Uint8Array(rawBuf, 0, Math.min(4, rawBuf.byteLength));
          if (head.length >= 4 && head[0] === 0x67 && head[1] === 0x6c && head[2] === 0x54 && head[3] === 0x46) {
            // Proxy/CDN already decoded Content-Encoding: gzip -> direct glTF binary
            arrayBuffer = rawBuf;
          } else if (head.length >= 2 && head[0] === 0x1f && head[1] === 0x8b) {
            const ds = new DecompressionStream('gzip');
            const stream = new Blob([rawBuf]).stream().pipeThrough(ds);
            arrayBuffer = await new Response(stream).arrayBuffer();
          }
        }
      } catch (e) {}

      // 2. Fallback: raw .glb
      if (!arrayBuffer) {
        const resGlb = await fetch(`./assets/glb/${baseName}.glb`);
        if (!resGlb.ok) throw new Error(`Failed to fetch ${baseName}`);
        arrayBuffer = await resGlb.arrayBuffer();
      }

      return new Promise((resolve, reject) => {
        gltfLoader.parse(arrayBuffer, './assets/glb/', (gltf) => resolve(gltf), (err) => reject(err));
      });
    }

    function applyGraphicsQualityProfile(nextQuality) {
      if (nextQuality === 'balanced' || nextQuality === 'ultra' || nextQuality === 'auto') {
        graphicsQuality = nextQuality;
        try {
          localStorage.setItem(GRAPHICS_QUALITY_KEY, graphicsQuality);
        } catch {}
      }
      const lite = isLiteGraphicsActive();
      cathedralAtmosphere.setPerformanceLite(lite);
      renderer.setPixelRatio(getTargetPixelRatio());
      renderer.setSize(window.innerWidth, window.innerHeight);
      if (!isSoftwareGl) {
        const allowShadows = Boolean(lightingConfig.shadowsEnabled);
        keyLight.castShadow = allowShadows;
        renderer.shadowMap.enabled = allowShadows;
        renderer.shadowMap.type = lite ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
        const targetShadow = lite ? 512 : 1024;
        if (keyLight.shadow.mapSize.width !== targetShadow) {
          keyLight.shadow.mapSize.width = targetShadow;
          keyLight.shadow.mapSize.height = targetShadow;
          if (keyLight.shadow.map) {
            keyLight.shadow.map.dispose();
            keyLight.shadow.map = null;
          }
        }
        if (allowShadows) {
          renderer.shadowMap.needsUpdate = true;
        }
      }
      notifyConfigChange();
    }

    function hotSwapAllBoardPiecesInPlace() {
      if (isAnimatingMove) {
        pendingStatueHotSwap = true;
        return;
      }
      pendingStatueHotSwap = false;
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const oldPiece = boardState[r][c];
          if (!oldPiece) continue;
          if (oldPiece.mesh) {
            scene.remove(oldPiece.mesh);
          }
          if (oldPiece.mixer) {
            const mIdx = activeMixers.indexOf(oldPiece.mixer);
            if (mIdx >= 0) activeMixers.splice(mIdx, 1);
          }
          const rebuilt = instantiatePiece(oldPiece.type, oldPiece.color, r, c);
          rebuilt.hasMoved = oldPiece.hasMoved;
          boardState[r][c] = rebuilt;
          if (hoveredPiece === oldPiece) {
            hoveredPiece = rebuilt;
          }
        }
      }
      if (renderer.shadowMap.enabled) {
        renderer.shadowMap.needsUpdate = true;
      }
    }

    function ensureWizardStatuesLoaded() {
      if (statuesLoaded) return Promise.resolve();
      if (statuesLoadPromise) return statuesLoadPromise;

      statuesLoadPromise = Promise.all(
        PIECE_TYPES.map((type) =>
          loadGltfModel(`${type}_white`)
            .then((gltf) => {
              const toRemove = [];
              gltf.scene.traverse((child) => {
                const nm = child.name || '';
                if (nm.includes('Icosphere') || nm.includes('glTF_not_exported')) {
                  child.visible = false;
                  toRemove.push(child);
                }
              });
              for (const rem of toRemove) {
                if (rem.parent) rem.parent.remove(rem);
              }
              const tpl = {
                scene: gltf.scene,
                animations: gltf.animations || []
              };
              pieceTemplates[`${type}_w`] = tpl;
              pieceTemplates[`${type}_b`] = tpl;
            })
            .catch((err) => {
              console.warn(`Piece load warning (${type}):`, err);
            })
        )
      ).then(() => {
        statuesLoaded = true;
        if (activePieceSetId === 'wizard_statue') {
          hotSwapAllBoardPiecesInPlace();
        }
        notifyConfigChange();
      });

      return statuesLoadPromise;
    }

    function loadCathedralInBackground() {
      if (cathedralLoaded) return Promise.resolve();
      if (cathedralLoadPromise) return cathedralLoadPromise;

      const flameCoreShader = createSculptedFlameTongueShader({
        baseColor: [1.0, 0.96, 0.72],
        midColor: [1.0, 0.64, 0.12],
        tipColor: [1.0, 0.36, 0.03],
        strength: 1.85,
        opacity: 0.92,
        zMin: 0.60,
        zMax: 1.64,
        layerSeed: 0.0
      });
      const flameMidShader = createSculptedFlameTongueShader({
        baseColor: [1.0, 0.78, 0.25],
        midColor: [1.0, 0.40, 0.04],
        tipColor: [0.92, 0.16, 0.01],
        strength: 1.35,
        opacity: 0.82,
        zMin: 0.60,
        zMax: 1.52,
        layerSeed: 2.1
      });
      const flameOuterShader = createSculptedFlameTongueShader({
        baseColor: [1.0, 0.45, 0.06],
        midColor: [0.88, 0.18, 0.015],
        tipColor: [0.45, 0.03, 0.002],
        strength: 0.95,
        opacity: 0.68,
        zMin: 0.60,
        zMax: 1.36,
        layerSeed: 4.4
      });
      const charredEmberLogsShader = createCharredEmberLogsShader();
      const maxAniso = isLiteGraphicsActive()
        ? Math.min(renderer.capabilities.getMaxAnisotropy() || 2, 2)
        : Math.min(renderer.capabilities.getMaxAnisotropy() || 8, 8);

      cathedralLoadPromise = loadGltfModel('option8_cathedral')
        .then((gltf) => {
          const cathedralRoot = gltf.scene;
          cathedralRoot.position.set(0, 0, -0.65);
          const fadeMaterialSet = new Set();

          cathedralRoot.traverse((child) => {
            if (!child.isMesh) return;
            child.receiveShadow = true;
            const meshName = child.name || '';
            const mNameFirst = (Array.isArray(child.material) ? child.material[0]?.name : child.material?.name) || '';

            if (meshName.includes('Brazier_Flame_Core') || mNameFirst.includes('Flame_Core')) {
              child.material = flameCoreShader;
              child.castShadow = false;
              child.receiveShadow = false;
              child.renderOrder = 12;
              return;
            }
            if (meshName.includes('Brazier_Flame_Mid') || mNameFirst.includes('Flame_Mid')) {
              stripIcosphereSparksFromFlameGeometry(child.geometry);
              child.material = flameMidShader;
              child.castShadow = false;
              child.receiveShadow = false;
              child.renderOrder = 11;
              return;
            }
            if (meshName.includes('Brazier_Flame_Outer') || mNameFirst.includes('Flame_Outer')) {
              child.material = flameOuterShader;
              child.castShadow = false;
              child.receiveShadow = false;
              child.renderOrder = 10;
              return;
            }
            if (meshName.includes('Embers_Logs') || mNameFirst.includes('Ember')) {
              child.material = charredEmberLogsShader;
              child.castShadow = false;
              child.receiveShadow = false;
              return;
            }

            const isShadowCasterProp =
              meshName.includes('Obsidian_Altar') ||
              meshName.includes('Altar_Golden_Runes');

            const mats = Array.isArray(child.material) ? child.material : [child.material];
            for (const mat of mats) {
              if (!mat) continue;
              const mName = mat.name || '';
              const isAmberGlass =
                mName.includes('Amber') ||
                mName.includes('Narthex_Amber') ||
                meshName.includes('Narthex_Amber');
              const isGlass =
                isAmberGlass ||
                mName.includes('Glass') ||
                mName.includes('Lancet') ||
                mName.includes('Rose') ||
                meshName.includes('Glass') ||
                meshName.includes('Window');
              const isRay = mName.includes('GodRay') || meshName.includes('GodRay');

              for (const texKey of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) {
                if (mat[texKey]) {
                  mat[texKey].anisotropy = maxAniso;
                  mat[texKey].needsUpdate = true;
                }
              }

              if (!mat.userData.origCaptured) {
                mat.userData.origCaptured = true;
                mat.userData.origMap = mat.map || null;
                mat.userData.origNormalMap = mat.normalMap || null;
                mat.userData.origRoughnessMap = mat.roughnessMap || null;
                mat.userData.origEmissiveMap = mat.emissiveMap || null;
              }

              if (mat.normalMap && mat.normalScale) {
                const isDoorMat = mName.includes('Oak') || mName.includes('Door') || meshName.includes('Door');
                const nScale = isDoorMat ? 1.05 : 1.15;
                mat.normalScale.set(nScale, nScale);
              }

              if (isAmberGlass) {
                mat.vertexColors = false;
                mat.color = new THREE.Color(0xffe6b8);
                mat.emissive = new THREE.Color(0xffa033);
                mat.emissiveIntensity = 2.45;
                mat.roughness = 0.15;
                mat.metalness = 0.0;
                mat.side = THREE.DoubleSide;
                child.castShadow = false;
              } else if (isGlass) {
                mat.vertexColors = false;
                mat.color = new THREE.Color(0xdbeeff);
                mat.emissive = new THREE.Color(0x68a8ff);
                mat.emissiveIntensity = 2.65;
                mat.roughness = 0.15;
                mat.metalness = 0.0;
                mat.side = THREE.DoubleSide;
                child.castShadow = false;
              } else if (isRay) {
                child.visible = false;
                child.castShadow = false;
                child.receiveShadow = false;
              } else {
                if (mat.map) {
                  mat.vertexColors = true;
                }
                child.castShadow = isShadowCasterProp;

                if (mName.includes('Floor') || mName.includes('Flagstone') || meshName.includes('Floor')) {
                  applyCathedralStoneRealismShader(mat, true);
                  if (!cathedralFloorMats.includes(mat)) cathedralFloorMats.push(mat);
                } else if (
                  mName.includes('Column_Stone') ||
                  mName.includes('Tracery') ||
                  meshName.includes('Plinth') ||
                  meshName.includes('Tracery')
                ) {
                  applyCathedralStoneRealismShader(mat, false);
                  if (!cathedralColumnMats.includes(mat)) cathedralColumnMats.push(mat);
                } else if (
                  mName.includes('Gothic_Ashlar') ||
                  mName.includes('Ashlar') ||
                  mName.includes('Vault') ||
                  meshName.includes('Cathedral_Stone')
                ) {
                  applyCathedralStoneRealismShader(mat, false);
                  if (!cathedralWallMats.includes(mat)) cathedralWallMats.push(mat);
                }
              }
              if (!isRay && typeof mat.opacity === 'number') {
                fadeMaterialSet.add(mat);
              }
              mat.needsUpdate = true;
            }
          });

          setWallStoneLook(0);
          setFloorStoneLook(0);
          // Freeze transform matrices on static cathedral architecture to eliminate redundant per-frame matrix updates
          cathedralRoot.updateMatrixWorld(true);
          cathedralRoot.traverse((node) => {
            node.matrixAutoUpdate = false;
            node.updateMatrix();
          });
          cathedralRootRef = cathedralRoot;
          scene.add(cathedralRoot);
          instantAltarStandIn.visible = false;
          cathedralLoaded = true;

          // Smooth 650ms async fade-in for real users (instant full opacity in automated webdriver tests)
          if (!navigator.webdriver && fadeMaterialSet.size > 0) {
            cathedralFadeState.entries = Array.from(fadeMaterialSet).map((mat) => {
              const origTransparent = Boolean(mat.transparent);
              const origOpacity = typeof mat.opacity === 'number' ? mat.opacity : 1;
              mat.transparent = true;
              mat.depthWrite = true;
              mat.opacity = 0.01;
              return { mat, origTransparent, origOpacity };
            });
            cathedralFadeState.elapsed = 0;
            cathedralFadeState.active = true;
            cathedralAtmosphere.setFadeOpacity(0.01);
          } else {
            cathedralAtmosphere.setFadeOpacity(1.0);
          }

          if (renderer.shadowMap.enabled) {
            renderer.shadowMap.needsUpdate = true;
          }
          notifyConfigChange();
        })
        .catch((err) => {
          console.warn('Cathedral GLB load warning:', err);
          cathedralLoaded = true;
          // No fade-in will run for the fallback scene, so light it and the
          // atmosphere up immediately; otherwise they stay hidden all session.
          cathedralAtmosphere.setFadeOpacity(1.0);
          notifyConfigChange();
        });

      return cathedralLoadPromise;
    }

    async function loadAllAssets() {
      applyPieceTheme(activeThemeId);
      const loaderBar = document.getElementById('loader-bar');
      const loaderText = document.getElementById('loader-text');

      // Automated visual tests await full asset hydration for deterministic screenshots.
      if (navigator.webdriver) {
        if (loaderBar) loaderBar.style.width = '35%';
        if (loaderText) loaderText.textContent = 'Summoning Cathedral & Statues...';
        await Promise.all([loadCathedralInBackground(), ensureWizardStatuesLoaded()]);
        if (loaderBar) loaderBar.style.width = '100%';
        document.getElementById('loading-overlay')?.classList.add('hidden');
        return;
      }

      // Real users (especially iPad & mobile): hide overlay immediately so the procedural board
      // & Home screen become interactive in <1s; stream cathedral & statues after first paint.
      if (loaderBar) loaderBar.style.width = '100%';
      document.getElementById('loading-overlay')?.classList.add('hidden');

      const hydrateSecondaryAssets = () => {
        void loadCathedralInBackground();
        if (activePieceSetId === 'wizard_statue') {
          void ensureWizardStatuesLoaded();
        }
      };
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(hydrateSecondaryAssets, { timeout: 220 });
      } else {
        window.setTimeout(hydrateSecondaryAssets, 80);
      }
    }

    // Pre-allocated, pre-warmed capture fracture material so impacts never trigger mid-animation shader compiles
    const defenderCrackMat = new THREE.MeshStandardMaterial({
      color: 0x999999,
      roughness: 0.45,
      metalness: 0.18,
      emissive: 0xf5d76e,
      emissiveIntensity: 0.85
    });
    const crackWarmupMesh = new THREE.Mesh(new THREE.BoxGeometry(0.001, 0.001, 0.001), defenderCrackMat);
    crackWarmupMesh.position.set(0, -10, 0);
    crackWarmupMesh.frustumCulled = false;
    scene.add(crackWarmupMesh);

    let renderPaused = false;

    // =========================================================================
    // Chess Game State, Complete Move Rules, and AI Engine
    // =========================================================================
    let boardState = Array.from({ length: 8 }, () => Array(8).fill(null));
    let currentTurn = 'w';
    let selectedSquare = null;
    let validMoves = [];
    let isAnimatingMove = false;
    let gameOver = false;
    let capturedByWhite = 0;
    let capturedByBlack = 0;
    // The tray shows the actual pieces, not just a count, so the types are tracked
    // alongside the counters. Each list holds the pieces that side has won.
    const capturedPieces = { w: [], b: [] };
    // The engine names pieces in full ('knight'); the tray keys them by letter.
    const PIECE_LETTER = {
      pawn: 'p',
      knight: 'n',
      bishop: 'b',
      rook: 'r',
      queen: 'q',
      king: 'k',
    };

    // Player Configuration
    let playerColor = 'w';   // 'w' | 'b'
    let aiAutoPlay = true;
    let aiTimer = null;
    let aiThinking = false;
    let aiSearchSeq = 0;
    let aiElo = (() => {
      try {
        const saved = parseInt(localStorage.getItem('wizard_chess_ai_elo') || '1200', 10);
        return getEloPreset(Number.isNaN(saved) ? 1200 : saved).elo;
      } catch (e) {
        return 1200;
      }
    })();
    let aiTrainingMode = (() => {
      try {
        return localStorage.getItem('wizard_chess_ai_mode') || 'balanced';
      } catch (e) {
        return 'balanced';
      }
    })();
    let aiTrainingGoal = (() => {
      try {
        return getTrainingGoal(localStorage.getItem('wizard_chess_ai_goal') || 'adaptive_mix').id;
      } catch (e) {
        return 'adaptive_mix';
      }
    })();
    let uiLocale = getStoredLocale();
    let pieceBadgeMode = getStoredBadgeMode();
    let hoveredPiece = null;
    let activeCameraPreset = 'top';
    let lockGlobalView = false;
    try {
      lockGlobalView = localStorage.getItem('wizard_chess_lock_global_view') === '1';
    } catch (e) {}
    let tournamentFocusMode = false;
    try {
      tournamentFocusMode = localStorage.getItem('wizard_chess_otb_focus') === '1';
    } catch (e) {}
    let deliberateMode = false;
    try {
      deliberateMode = localStorage.getItem('wizard_chess_otb_deliberate') === '1';
    } catch (e) {}
    let deliberateCandidate = null;
    const deliberateStats = { reviewed: 0, reconsidered: 0, threatsSpotted: 0 };
    const visionDrillState = {
      active: false,
      category: 'mixed',
      challenge: null,
      challengeIndex: 0,
      foundSquares: [],
      wrongSquares: [],
      revealed: false,
      solvedCount: 0,
      streak: 0,
      attempts: 0,
      startedAtMs: 0,
      reactionTimesMs: [],
      avgReactionMs: null,
      lastFeedback: null
    };

    // Phase 4A: Live Guided Sparring Coach state
    let sparringMode = false;
    try {
      sparringMode = localStorage.getItem('wizard_chess_sparring_mode') === '1';
    } catch (e) {}
    let sparringStrictness = 'gentle';
    try {
      const savedStrict = localStorage.getItem('wizard_chess_sparring_strictness');
      if (savedStrict === 'strict' || savedStrict === 'gentle') sparringStrictness = savedStrict;
    } catch (e) {}
    let sparringIntervention = 'quiet'; // 'quiet' | 'blunder_only' | 'active'
    try {
      const savedIntv = localStorage.getItem('wizard_chess_sparring_intervention');
      if (savedIntv === 'quiet' || savedIntv === 'blunder_only' || savedIntv === 'active') {
        sparringIntervention = savedIntv;
      }
    } catch (e) {}
    let sparringThreatRadar = true;
    try {
      const savedRadar = localStorage.getItem('wizard_chess_sparring_threat_radar');
      if (savedRadar === '0') sparringThreatRadar = false;
    } catch (e) {}
    let sparringThreatTiming = normalizeSparringThreatTiming(
      (() => {
        try {
          return localStorage.getItem('wizard_chess_sparring_threat_timing');
        } catch (e) {
          return null;
        }
      })(),
      sparringThreatRadar,
      sparringIntervention
    );
    sparringThreatRadar = sparringThreatTiming !== 'off';
    let sparringShowLiveDots = true;
    try {
      if (localStorage.getItem('wizard_chess_sparring_live_dots') === '0') {
        sparringShowLiveDots = false;
      }
    } catch (e) {}
    let sparringChecking = false;
    let sparringPrompt = null; // { stage: 1 | 2, decision, fenBefore, fenAfter, ply, savedToVault, verifiedDeep }
    let sparringRetryHint = null; // persisted 3D cue while user tries again after Undo
    let sparringPraise = null; // { textZh, textEn, seq }
    let sparringPraiseSeq = 0;
    let sparringOpponentThreat = null; // OpponentThreatAnalysis | null
    let sparringShowThreatArrow = false;
    let sparringLastOppMove = null; // { fenBefore, uci, fenAfter }
    let sparringDemoActive = false;
    let sparringDemoStepLabel = '';
    let sparringDemoSnap = null;
    let sparringDemoTimers = [];
    let sparringTimeline = []; // per-ply entries: { ply, fenBefore, fenAfter, uci, san, moverColor, decision, verifiedDeep, savedToVault, opponentThreat }
    let sparringReviewPly = null; // null = live play; 0..sparringTimeline.length = read-only review ply
    let sparringReviewLiveSnap = null; // live board snapshot captured when entering read-only review
    let sparringManualHintSq = null; // optional origin square lit when user pulls a hint in quiet mode
    const sparringStats = { prompts: 0, selfCorrected: 0, acceptedBest: 0, savedMistakes: 0 };
    let sparringPreEval = null; // { fen, candidates }
    let sparringCheckToken = 0;
    let sparringQuietEvalInFlight = false;
    let pendingLiveEvalAfterQuiet = false;

    // Phase 4A: Interactive Opening & Trap Course Trainer state
    const openingCourseState = {
      active: false,
      courseId: null,
      blindMode: false,
      stepIndex: 0,
      completed: false,
      mistakesTotal: 0,
      mistakesOnStep: 0,
      hintRevealed: false,
      feedbackKind: 'idle',
      feedbackZh: '',
      feedbackEn: '',
      expectedUci: null,
      opponentTimer: null
    };
    let chronicleMode = getStoredChronicleMode();
    let lastChronicleText = null;
    let lastChronicleSeq = 0;
    let announcedEndgame = false;
    let liveEval = { cpWhite: 0, isMate: false, mateWhite: null, winPctWhite: 50 };
    let materialDiff = { whiteAdvantage: 0, whiteScore: 39, blackScore: 39 };
    let liveEvalRequestToken = 0;
    let hitStopRemaining = 0;
    let slowMoRemaining = 0;
    let slowMoScale = 1.0;
    let cameraShakeTime = 0;
    let cameraShakeDuration = 0.24;
    let cameraShakeMag = 0;
    const activeVisualTweens = [];
    const _shakeOffset = new THREE.Vector3();
    let lastBoardMove = null;
    let activePieceSetId = getStoredPieceSetId();
    let activeThemeId = (() => {
      try {
        const v2 = localStorage.getItem('wizard_chess_theme_v2');
        if (v2) return getPieceThemeById(v2).id;
        return 'classic_marble';
      } catch (e) {
        return 'classic_marble';
      }
    })();
    let uciMoveHistory = [];
    let displayMoveHistory = [];
    let currentStartFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    let detectedOpening = null;
    let activeDrillId = null;
    let lastCheckedSide = null;
    let timeControlId = (() => {
      try {
        return localStorage.getItem('wizard_chess_time_control') || '15+10';
      } catch (e) {
        return '15+10';
      }
    })();
    let whiteTimeLeft = getTimeControlById(timeControlId).initialSec;
    let blackTimeLeft = getTimeControlById(timeControlId).initialSec;
    let clockUiAccum = 0;
    let lastLowTimeTickSec = -1;
    const autoSkipHome =
      typeof navigator !== 'undefined' &&
      (Boolean(navigator.webdriver) || new URLSearchParams(window.location.search).get('autotest') === '1');
    let inHomeScreen = !autoSkipHome;
    let viewingTrophyWall = false;
    let matchRecorded = false;
    let lastRecordedMatch = null;
    let lastNewlyUnlockedBadges = [];
    let gameEndMeta = null;
    const configListeners = new Set();

    // Sync Cathedral Trophy Wall with persisted unlocked badges
    trophyWall.syncUnlockedBadges(loadUnlockedBadges().map((b) => b.id));

    const MATERIAL_UNIT = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 0 };

    function computeMaterialSummary() {
      let whiteScore = 0;
      let blackScore = 0;
      let queensOnBoard = 0;
      for (let r = 0; r < 8; r++) {
        const row = boardState[r];
        if (!row) continue;
        for (let c = 0; c < 8; c++) {
          const p = row[c];
          if (!p) continue;
          const val = MATERIAL_UNIT[p.type] || 0;
          if (p.color === 'w') whiteScore += val;
          else blackScore += val;
          if (p.type === 'queen') queensOnBoard++;
        }
      }
      return {
        whiteAdvantage: whiteScore - blackScore,
        whiteScore,
        blackScore,
        totalMaterial: whiteScore + blackScore,
        queensOnBoard
      };
    }

    function cpToWhiteWinPct(cpWhite) {
      const clamped = Math.max(-1800, Math.min(1800, cpWhite));
      const pct = 50 + 50 * (2 / (1 + Math.exp(-0.00368 * clamped)) - 1);
      return Math.max(4, Math.min(96, Math.round(pct)));
    }

    function triggerLiveEvalUpdate() {
      const mat = computeMaterialSummary();
      materialDiff = {
        whiteAdvantage: mat.whiteAdvantage,
        whiteScore: mat.whiteScore,
        blackScore: mat.blackScore
      };

      if (sparringQuietEvalInFlight) {
        pendingLiveEvalAfterQuiet = true;
        notifyConfigChange();
        return;
      }

      const token = ++liveEvalRequestToken;
      if (gameOver && gameEndMeta) {
        if (gameEndMeta.winnerColor === 'w') {
          liveEval = { cpWhite: 10000, isMate: true, mateWhite: 0, winPctWhite: 98 };
        } else if (gameEndMeta.winnerColor === 'b') {
          liveEval = { cpWhite: -10000, isMate: true, mateWhite: 0, winPctWhite: 2 };
        } else {
          liveEval = { cpWhite: 0, isMate: false, mateWhite: null, winPctWhite: 50 };
        }
        notifyConfigChange();
        return;
      }

      if (uciMoveHistory.length === 0 && !activeDrillId) {
        liveEval = { cpWhite: 20, isMate: false, mateWhite: null, winPctWhite: 52 };
        notifyConfigChange();
        return;
      }

      const evalTurn = currentTurn;
      const fullMoveNum = Math.floor(uciMoveHistory.length / 2) + 1;
      const fen = boardToFen(boardState, evalTurn, fullMoveNum);

      // When Live Guided Sparring is enabled on the player's turn, run a single MultiPV=3 search
      // on the secondary evalWorker so BOTH the Live Eval Bar and pre-move sparring candidates are populated
      // with zero worker contention.
      const shouldPreCacheSparring =
        sparringMode &&
        !openingCourseState.active &&
        !visionDrillState.active &&
        !scriptedGameActive &&
        !inHomeScreen &&
        !viewingTrophyWall &&
        !gameOver &&
        evalTurn === playerColor;

      if (shouldPreCacheSparring) {
        stockfishAgent
          .evaluatePositionMultiPv(fen, 10, 220, 3)
          .then((candidates) => {
            if (token !== liveEvalRequestToken || !candidates || candidates.length === 0) return;
            sparringPreEval = { fen, candidates };
            const top = candidates[0];
            const sign = evalTurn === 'w' ? 1 : -1;
            const cpWhite = Math.round(top.cp * sign);
            const mateWhite = top.isMate && typeof top.mateIn === 'number' ? top.mateIn * sign : null;
            let winPctWhite = cpToWhiteWinPct(cpWhite);
            if (top.isMate && mateWhite !== null) {
              winPctWhite = mateWhite > 0 ? 98 : 2;
            }
            liveEval = {
              cpWhite,
              isMate: Boolean(top.isMate && mateWhite !== null),
              mateWhite,
              winPctWhite
            };
            notifyConfigChange();

            // P1 Opponent Threat Radar: run lightweight Null-Move probe right after MultiPV cache
            // finishes so there is zero evalWorker contention.
            if (
              sparringThreatRadar &&
              sparringLastOppMove &&
              sparringLastOppMove.fenAfter === fen &&
              !sparringPrompt &&
              !isKingInCheck(playerColor)
            ) {
              const oppCtx = sparringLastOppMove;
              stockfishAgent
                .evaluateNullMoveThreat(fen, 7, 90)
                .then((probe) => {
                  if (token !== liveEvalRequestToken || !sparringMode || !sparringThreatRadar || sparringPrompt) {
                    return;
                  }
                  const analysis = analyzeOpponentLastMoveThreat({
                    fenBeforeOpp: oppCtx.fenBefore,
                    oppMoveUci: oppCtx.uci,
                    fenAfterOpp: oppCtx.fenAfter,
                    nullMoveBestUci: probe?.bestMove ?? null,
                    nullMovePv: probe?.pv ?? [],
                    nullMoveCp: probe?.cp,
                    nullMoveIsMate: probe?.isMate,
                    nullMoveMateIn: probe?.mateIn
                  });
                  sparringOpponentThreat = analysis.hasThreat ? analysis : null;
                  sparringShowThreatArrow = false;
                  const lastTl = sparringTimeline[sparringTimeline.length - 1];
                  if (lastTl && lastTl.fenAfter === oppCtx.fenAfter) {
                    lastTl.opponentThreat = analysis.hasThreat ? analysis : null;
                  }
                  notifyConfigChange();
                })
                .catch(() => {});
            }
          })
          .catch(() => {});
        return;
      }

      stockfishAgent
        .evaluatePositionLive(fen, 8, 105)
        .then((res) => {
          if (token !== liveEvalRequestToken || !res) return;
          const sign = evalTurn === 'w' ? 1 : -1;
          const cpWhite = Math.round(res.cp * sign);
          const mateWhite = res.isMate && typeof res.mateIn === 'number' ? res.mateIn * sign : null;
          let winPctWhite = cpToWhiteWinPct(cpWhite);
          if (res.isMate && mateWhite !== null) {
            winPctWhite = mateWhite > 0 ? 98 : 2;
          }
          liveEval = {
            cpWhite,
            isMate: Boolean(res.isMate && mateWhite !== null),
            mateWhite,
            winPctWhite
          };
          notifyConfigChange();
        })
        .catch(() => {});
    }

    function syncFloatingBadgeVisibility() {
      const selPiece =
        selectedSquare && boardState[selectedSquare.r]
          ? boardState[selectedSquare.r][selectedSquare.c]
          : null;
      for (let r = 0; r < 8; r++) {
        const row = boardState[r];
        if (!row) continue;
        for (let c = 0; c < 8; c++) {
          const p = row[c];
          if (!p || !p.badgeSprite) continue;
          if (tournamentFocusMode) {
            p.badgeSprite.visible = false;
          } else if (pieceBadgeMode === 'always') {
            p.badgeSprite.visible = true;
          } else if (pieceBadgeMode === 'hover') {
            p.badgeSprite.visible = p === hoveredPiece || p === selPiece;
          } else {
            p.badgeSprite.visible = false;
          }
        }
      }
    }

    function spawnSettleBounce(pieceObj, strength = 1.0) {
      if (!pieceObj || !pieceObj.mesh) return;
      const baseScale = BOARD_SQ_SIZE * (PIECE_SCALE_HIERARCHY[pieceObj.type] || 1.0);
      const duration = 0.22;
      let t = 0;
      activeVisualTweens.push((dt) => {
        if (!pieceObj.mesh || !pieceObj.mesh.parent) return true;
        t += dt;
        const u = Math.min(1, t / duration);
        // Quick downward compression then crisp elastic recovery
        const squash = Math.sin(u * Math.PI) * Math.exp(-u * 2.2) * 0.085 * strength;
        const stretchXZ = 1 + squash * 0.55;
        const squashY = 1 - squash;
        pieceObj.mesh.scale.set(baseScale * stretchXZ, baseScale * squashY, baseScale * stretchXZ);
        if (u >= 1) {
          pieceObj.mesh.scale.set(baseScale, baseScale, baseScale);
          return true;
        }
        return false;
      });
    }

    function syncClocksForTimeControl() {
      const tc = getTimeControlById(timeControlId);
      whiteTimeLeft = tc.initialSec;
      blackTimeLeft = tc.initialSec;
      lastLowTimeTickSec = -1;
      updateClockDOM();
    }

    function updateClockDOM() {
      const tc = getTimeControlById(timeControlId);
      const wrap = document.getElementById('chess-clocks-bar');
      const wBox = document.getElementById('clock-white');
      const bBox = document.getElementById('clock-black');
      const wVal = document.getElementById('clock-white-time');
      const bVal = document.getElementById('clock-black-time');
      if (!wrap) return;
      if (tc.initialSec <= 0 || inHomeScreen || viewingTrophyWall) {
        wrap.classList.remove('visible');
        return;
      }
      wrap.classList.add('visible');
      if (wVal) wVal.textContent = formatClock(whiteTimeLeft);
      if (bVal) bVal.textContent = formatClock(blackTimeLeft);
      if (wBox) {
        wBox.classList.toggle('active', !gameOver && currentTurn === 'w');
        wBox.classList.toggle('low', !gameOver && whiteTimeLeft > 0 && whiteTimeLeft <= 30);
      }
      if (bBox) {
        bBox.classList.toggle('active', !gameOver && currentTurn === 'b');
        bBox.classList.toggle('low', !gameOver && blackTimeLeft > 0 && blackTimeLeft <= 30);
      }
    }

    function finalizeMatch(winnerColor, termination) {
      if (matchRecorded || scriptedGameActive) return;
      matchRecorded = true;
      gameOver = true;
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      aiThinking = false;
      stockfishAgent.cancelActiveSearch();

      const tc = getTimeControlById(timeControlId);
      const result =
        winnerColor === 'draw'
          ? 'draw'
          : winnerColor === playerColor
          ? 'win'
          : 'loss';

      const record = {
        id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
        playerColor: playerColor === 'b' ? 'b' : 'w',
        aiElo,
        aiEloLabel: getEloPreset(aiElo).label,
        trainingMode: aiTrainingMode,
        trainingModeName: getTrainingMode(aiTrainingMode).name,
        trainingGoal: aiTrainingGoal,
        trainingGoalName: getTrainingGoal(aiTrainingGoal).name,
        timeControlId: tc.id,
        timeControlLabel: tc.label,
        result,
        winnerColor: winnerColor === 'draw' ? null : winnerColor,
        termination,
        movesCount: uciMoveHistory.length,
        uciMoves: [...uciMoveHistory],
        displayMoves: [...displayMoveHistory],
        startFen: currentStartFen,
        openingName: detectedOpening,
        themeId: activeThemeId,
        newBadges: [],
      };

      const { unlockedAll, newlyUnlocked } = evaluateAndUnlockBadges(record);
      record.newBadges = newlyUnlocked;
      saveMatchRecord(record);
      lastRecordedMatch = record;

      lastNewlyUnlockedBadges = newlyUnlocked;
      if (newlyUnlocked.length > 0) {
        trophyWall.syncUnlockedBadges(
          unlockedAll.map((b) => b.id),
          newlyUnlocked
        );
        wizardAudio.playBadgeUnlock();
      }

      gameEndMeta = {
        termination,
        winnerColor,
        result,
        matchId: record.id,
        newBadges: newlyUnlocked,
      };
      updateClockDOM();
      notifyConfigChange();
    }

    function saveCurrentGameReplay(customLabel) {
      if (!uciMoveHistory || uciMoveHistory.length === 0) {
        return { ok: false, reason: 'no_moves' };
      }

      // Avoid duplicating if the exact same finished game is already saved
      if (
        lastRecordedMatch &&
        lastRecordedMatch.movesCount === uciMoveHistory.length &&
        lastRecordedMatch.startFen === currentStartFen &&
        lastRecordedMatch.uciMoves[lastRecordedMatch.uciMoves.length - 1] ===
          uciMoveHistory[uciMoveHistory.length - 1]
      ) {
        return { ok: true, record: lastRecordedMatch, alreadySaved: true };
      }

      const tc = getTimeControlById(timeControlId);
      const isFinished = Boolean(gameOver && gameEndMeta);
      const result = isFinished ? gameEndMeta.result : 'draw';
      const winnerColor = isFinished
        ? gameEndMeta.winnerColor === 'draw'
          ? null
          : gameEndMeta.winnerColor
        : null;
      const termination = isFinished ? gameEndMeta.termination : 'saved';

      const record = {
        id: `rep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
        playerColor: playerColor === 'b' ? 'b' : 'w',
        aiElo,
        aiEloLabel: getEloPreset(aiElo).label,
        trainingMode: aiTrainingMode,
        trainingModeName: getTrainingMode(aiTrainingMode).name,
        trainingGoal: aiTrainingGoal,
        trainingGoalName: getTrainingGoal(aiTrainingGoal).name,
        timeControlId: tc.id,
        timeControlLabel: tc.label,
        result,
        winnerColor,
        termination,
        movesCount: uciMoveHistory.length,
        uciMoves: [...uciMoveHistory],
        displayMoves: [...displayMoveHistory],
        startFen: currentStartFen,
        openingName: detectedOpening,
        themeId: activeThemeId,
        newBadges: [],
        savedLabel:
          typeof customLabel === 'string' && customLabel.trim() ? customLabel.trim() : undefined,
      };

      saveMatchRecord(record);
      lastRecordedMatch = record;
      notifyConfigChange();
      return { ok: true, record, alreadySaved: false };
    }

    function buildMinimapSnapshot() {
      let checkedKing = null;
      if (lastCheckedSide) {
        for (let r = 0; r < 8; r++) {
          for (let c = 0; c < 8; c++) {
            const p = boardState[r]?.[c];
            if (p && p.color === lastCheckedSide && p.type === 'king') {
              checkedKing = { r, c };
              break;
            }
          }
          if (checkedKing) break;
        }
      }
      return {
        cells: boardState.map((row) =>
          row.map((p) => (p ? { type: p.type, color: p.color } : null))
        ),
        selectedSquare: selectedSquare ? { r: selectedSquare.r, c: selectedSquare.c } : null,
        validMoves: validMoves.map((m) => ({
          r: m.r,
          c: m.c,
          castle: Boolean(m.castle),
          rookFromC: m.rookFromC
        })),
        lastMove: lastBoardMove ? { ...lastBoardMove } : null,
        checkedKing
      };
    }

    function getEngineConfigSnapshot() {
      return {
        aiElo,
        aiEloLabel: getEloPreset(aiElo).label,
        aiEloTier: getEloPreset(aiElo).tier,
        aiTrainingMode,
        aiTrainingName: getTrainingMode(aiTrainingMode).name,
        aiTrainingGoal,
        aiTrainingGoalName: getTrainingGoal(aiTrainingGoal).name,
        locale: uiLocale,
        pieceBadgeMode,
        pieceBadgesEnabled: pieceBadgeMode !== 'off',
        chronicleMode,
        moveChronicle: lastChronicleText ? { text: lastChronicleText, seq: lastChronicleSeq } : null,
        liveEval: { ...liveEval },
        materialDiff: { ...materialDiff },
        activeCameraPreset,
        lockGlobalView,
        tournamentFocusMode,
        deliberateMode,
        deliberateCandidate: deliberateCandidate ? { ...deliberateCandidate } : null,
        deliberateStats: { ...deliberateStats },
        visionDrill: visionDrillState.active
          ? {
              active: true,
              category: visionDrillState.category,
              challenge: visionDrillState.challenge,
              foundSquares: [...visionDrillState.foundSquares],
              wrongSquares: [...visionDrillState.wrongSquares],
              revealed: visionDrillState.revealed,
              solvedCount: visionDrillState.solvedCount,
              streak: visionDrillState.streak,
              attempts: visionDrillState.attempts,
              avgReactionMs: visionDrillState.avgReactionMs,
              lastFeedback: visionDrillState.lastFeedback
            }
          : { active: false },
        sparring: {
          enabled: sparringMode,
          strictness: sparringStrictness,
          intervention: sparringIntervention,
          threatRadar: sparringThreatRadar,
          threatTiming: sparringThreatTiming,
          showLiveDots: sparringShowLiveDots,
          checking: sparringChecking,
          prompt: sparringPrompt ? { ...sparringPrompt, decision: { ...sparringPrompt.decision } } : null,
          retrying: Boolean(sparringRetryHint),
          demoActive: sparringDemoActive,
          demoStepLabel: sparringDemoStepLabel,
          opponentThreat: sparringOpponentThreat ? { ...sparringOpponentThreat } : null,
          showingThreatArrow: sparringShowThreatArrow,
          manualHintSq: sparringManualHintSq,
          canPullHint: Boolean(sparringPreEval && sparringPreEval.candidates && sparringPreEval.candidates.length > 0),
          reviewPly: sparringReviewPly,
          totalPlies: sparringTimeline.length,
          timeline: sparringTimeline.map((e) => ({
            ply: e.ply,
            san: e.san,
            moverColor: e.moverColor,
            severity: e.decision?.triggered ? e.decision.severity : 'none',
            hasThreat: Boolean(e.opponentThreat?.hasThreat)
          })),
          reviewEntry:
            sparringReviewPly !== null && sparringReviewPly >= 1 && sparringTimeline[sparringReviewPly - 1]
              ? {
                  ...sparringTimeline[sparringReviewPly - 1],
                  decision: sparringTimeline[sparringReviewPly - 1].decision
                    ? { ...sparringTimeline[sparringReviewPly - 1].decision }
                    : null,
                  opponentThreat: sparringTimeline[sparringReviewPly - 1].opponentThreat
                    ? { ...sparringTimeline[sparringReviewPly - 1].opponentThreat }
                    : null
                }
              : null,
          praise: sparringPraise ? { ...sparringPraise } : null,
          stats: { ...sparringStats }
        },
        openingCourse: openingCourseState.active
          ? {
              active: true,
              courseId: openingCourseState.courseId,
              blindMode: openingCourseState.blindMode,
              stepIndex: openingCourseState.stepIndex,
              completed: openingCourseState.completed,
              mistakesTotal: openingCourseState.mistakesTotal,
              mistakesOnStep: openingCourseState.mistakesOnStep,
              hintRevealed: openingCourseState.hintRevealed,
              feedbackKind: openingCourseState.feedbackKind,
              feedbackZh: openingCourseState.feedbackZh,
              feedbackEn: openingCourseState.feedbackEn,
              expectedUci: openingCourseState.expectedUci
            }
          : { active: false },
        aiThinking,
        activePieceSetId,
        activeThemeId,
        lighting: { ...lightingConfig },
        graphicsQuality,
        isLiteGraphics: isLiteGraphicsActive(),
        cathedralLoaded,
        statuesLoaded,
        audioEnabled: wizardAudio.isEnabled(),
        audioAmbienceEnabled: wizardAudio.isAmbienceEnabled(),
        audioVolume: wizardAudio.getVolume(),
        vfxEnabled: magicVfx.isEnabled(),
        detectedOpening,
        activeDrillId,
        playerColor,
        currentTurn,
        timeControlId,
        inHomeScreen,
        viewingTrophyWall,
        gameOver,
        moveCount: uciMoveHistory.length,
        unlockedBadgeIds: loadUnlockedBadges().map((b) => b.id),
        lastRecordedMatch,
        lastNewlyUnlockedBadges,
        gameEndMeta,
        boardMinimap: buildMinimapSnapshot()
      };
    }

    function notifyConfigChange() {
      const snap = getEngineConfigSnapshot();
      for (const fn of configListeners) {
        try {
          fn(snap);
        } catch (e) {}
      }
    }

    function applyPieceTheme(themeId) {
      const theme = getPieceThemeById(themeId);
      activeThemeId = theme.id;
      try {
        localStorage.setItem('wizard_chess_theme_v2', theme.id);
        localStorage.setItem('wizard_chess_theme', theme.id);
      } catch (e) {}

      const maxAniso = renderer.capabilities.getMaxAnisotropy() || 4;
      const surfTex = getThemeSurfaceTextures(theme.surfaceKind, maxAniso);
      const isMarble = theme.surfaceKind === 'marble';
      const isWood = theme.surfaceKind === 'wood';
      const isArcane = theme.surfaceKind === 'arcane';
      const isRedCliffs = theme.surfaceKind === 'three_kingdoms';
      const isQin = theme.surfaceKind === 'qin';
      const isSanctum = theme.surfaceKind === 'sanctum';
      const isClassic = isMarble || isWood;
      const hasPieceMaps = Boolean(surfTex.whitePieceMap);
      const hasBoardMaps = Boolean(surfTex.lightSquareMap);

      whitePieceMat.color.setHex(theme.whitePiece.color);
      whitePieceMat.map = surfTex.whitePieceMap;
      whitePieceMat.bumpMap = surfTex.whitePieceBumpMap;
      whitePieceMat.bumpScale = isMarble ? 0.0085 : isWood ? 0.014 : hasPieceMaps ? 0.0105 : 0.0;
      whitePieceMat.roughnessMap = surfTex.whitePieceRoughnessMap;
      whitePieceMat.roughness = hasPieceMaps ? 1.0 : theme.whitePiece.roughness;
      whitePieceMat.metalness = theme.whitePiece.metalness;
      whitePieceMat.clearcoat = isMarble ? 0.82 : isWood ? 0.44 : isArcane ? 0.38 : hasPieceMaps ? 0.24 : 0.0;
      whitePieceMat.clearcoatRoughness = isMarble ? 0.09 : isWood ? 0.22 : isArcane ? 0.18 : hasPieceMaps ? 0.26 : 0.5;
      whitePieceMat.envMapIntensity = isMarble ? 1.15 : isWood ? 0.88 : hasPieceMaps ? 0.82 : 0.72;
      whitePieceMat.emissive.setHex(theme.whitePiece.emissive);
      whitePieceMat.emissiveIntensity = theme.whitePiece.emissiveIntensity;
      whitePieceMat.needsUpdate = true;

      blackPieceMat.color.setHex(theme.blackPiece.color);
      blackPieceMat.map = surfTex.blackPieceMap;
      blackPieceMat.bumpMap = surfTex.blackPieceBumpMap;
      blackPieceMat.bumpScale = isMarble ? 0.0095 : isWood ? 0.015 : hasPieceMaps ? 0.0115 : 0.0;
      blackPieceMat.roughnessMap = surfTex.blackPieceRoughnessMap;
      blackPieceMat.roughness = hasPieceMaps ? 1.0 : theme.blackPiece.roughness;
      blackPieceMat.metalness = theme.blackPiece.metalness;
      blackPieceMat.clearcoat = isMarble ? 0.88 : isWood ? 0.48 : isArcane ? 0.44 : hasPieceMaps ? 0.30 : 0.0;
      blackPieceMat.clearcoatRoughness = isMarble ? 0.08 : isWood ? 0.20 : isArcane ? 0.16 : hasPieceMaps ? 0.22 : 0.5;
      blackPieceMat.envMapIntensity = isMarble ? 1.35 : isWood ? 1.05 : hasPieceMaps ? 0.98 : 0.78;
      blackPieceMat.emissive.setHex(theme.blackPiece.emissive);
      blackPieceMat.emissiveIntensity = theme.blackPiece.emissiveIntensity;
      blackPieceMat.needsUpdate = true;

      // Update architectural groove inlay materials for crisp per-theme line contrast
      if (isMarble) {
        whiteGrooveMat.color.setHex(0x4a4640);
        whiteGrooveMat.roughness = 0.54;
        whiteGrooveMat.metalness = 0.24;
        blackGrooveMat.color.setHex(0xe2cfa4);
        blackGrooveMat.roughness = 0.24;
        blackGrooveMat.metalness = 0.78;
        blackGrooveMat.emissive.setHex(0x281f0e);
        blackGrooveMat.emissiveIntensity = 0.22;
      } else if (isWood) {
        whiteGrooveMat.color.setHex(0x52341b);
        whiteGrooveMat.roughness = 0.62;
        whiteGrooveMat.metalness = 0.14;
        blackGrooveMat.color.setHex(0xdcb46e);
        blackGrooveMat.roughness = 0.28;
        blackGrooveMat.metalness = 0.72;
        blackGrooveMat.emissive.setHex(0x261808);
        blackGrooveMat.emissiveIntensity = 0.20;
      } else {
        whiteGrooveMat.color.setHex(
          isQin ? 0x2f4d3f : isRedCliffs ? 0x5c412c : isArcane ? 0x455f70 : 0x3a342c
        );
        whiteGrooveMat.roughness = 0.56;
        whiteGrooveMat.metalness = 0.36;
        blackGrooveMat.color.setHex(theme.goldTrim.color);
        blackGrooveMat.roughness = 0.26;
        blackGrooveMat.metalness = 0.82;
        blackGrooveMat.emissive.setHex(theme.goldTrim.emissive);
        blackGrooveMat.emissiveIntensity = 0.18;
      }
      whiteGrooveMat.needsUpdate = true;
      blackGrooveMat.needsUpdate = true;

      // Tune live edge-relief & silhouette contour uniforms for unmistakable edge definition
      const wU = whitePieceMat.userData.reliefUniforms;
      if (wU) {
        wU.uCavityDepth.value = isMarble ? 0.50 : isWood ? 0.48 : 0.44;
        wU.uCrestHighlight.value = isMarble ? 0.22 : isWood ? 0.18 : 0.16;
        wU.uGrainStrength.value = isClassic ? 0.022 : hasPieceMaps ? 0.028 : 0.075;
        wU.uBaseAO.value = isClassic ? 0.24 : 0.20;
        wU.uRimStrength.value = isClassic ? 0.06 : 0.10;
        wU.uSilhouetteDarken.value = isMarble ? 0.34 : isWood ? 0.30 : 0.22;
        wU.uSilhouetteTint.value.setHex(
          isWood ? 0x624426 : isQin ? 0x314a3e : isRedCliffs ? 0x5d4a36 : isArcane ? 0x4b5f6e : 0x56504a
        );
        wU.uCreaseTint.value.setHex(
          isWood ? 0x5c3c1e : isQin ? 0x2c4237 : isRedCliffs ? 0x54402d : isArcane ? 0x445666 : 0x55504a
        );
      }
      const bU = blackPieceMat.userData.reliefUniforms;
      if (bU) {
        bU.uCavityDepth.value = isMarble ? 0.38 : isWood ? 0.42 : 0.40;
        bU.uCrestHighlight.value = isMarble ? 0.46 : isWood ? 0.36 : 0.28;
        bU.uGrainStrength.value = isClassic ? 0.024 : hasPieceMaps ? 0.028 : 0.075;
        bU.uBaseAO.value = isClassic ? 0.16 : 0.14;
        bU.uRimStrength.value = isMarble ? 0.56 : isWood ? 0.46 : 0.38;
        bU.uRimPower.value = isClassic ? 2.45 : 2.55;
        bU.uRimColor.value.setHex(
          isMarble
            ? 0xece0c8
            : isWood
            ? 0xf5cd92
            : isSanctum
            ? 0xdccaa4
            : isQin
            ? 0xc6a882
            : isRedCliffs
            ? 0x9bb5d1
            : isArcane
            ? 0xb0c9d9
            : 0x82b0e6
        );
        bU.uSilhouetteDarken.value = 0.0;
        bU.uCreaseTint.value.setHex(isWood ? 0x1a0b05 : isQin ? 0x1c0b09 : 0x0a0d14);
      }

      goldTrimMat.color.setHex(theme.goldTrim.color);
      goldTrimMat.roughness = theme.goldTrim.roughness;
      goldTrimMat.metalness = theme.goldTrim.metalness;
      goldTrimMat.emissive.setHex(theme.goldTrim.emissive);
      goldTrimMat.emissiveIntensity = theme.goldTrim.emissiveIntensity;
      goldTrimMat.needsUpdate = true;

      forgedSteelMat.color.setHex(theme.forgedSteel.color);
      forgedSteelMat.roughness = theme.forgedSteel.roughness;
      forgedSteelMat.metalness = theme.forgedSteel.metalness;
      forgedSteelMat.emissive.setHex(theme.forgedSteel.emissive);
      forgedSteelMat.emissiveIntensity = theme.forgedSteel.emissiveIntensity;
      forgedSteelMat.needsUpdate = true;

      if (theme.eyeGlow) {
        whiteEyeGlowMat.color.setHex(theme.eyeGlow.whiteColor);
        whiteEyeGlowMat.emissive.setHex(theme.eyeGlow.whiteEmissive);
        whiteEyeGlowMat.emissiveIntensity = theme.eyeGlow.intensity;
        whiteEyeGlowMat.needsUpdate = true;

        blackEyeGlowMat.color.setHex(theme.eyeGlow.blackColor);
        blackEyeGlowMat.emissive.setHex(theme.eyeGlow.blackEmissive);
        blackEyeGlowMat.emissiveIntensity = theme.eyeGlow.intensity;
        blackEyeGlowMat.needsUpdate = true;
      }

      // Sync dedicated solid double-sided Wizard Statue materials with the active theme
      // while preserving matte-satin sculptural readability and strong White-vs-Black contrast
      wizardWhiteStoneMat.color.setHex(
        hasPieceMaps ? (isWood ? 0xf2e4cc : isMarble ? 0xebe4d6 : 0xebe5d8) : theme.whitePiece.color
      );
      wizardWhiteStoneMat.map = surfTex.whitePieceMap;
      wizardWhiteStoneMat.bumpMap = surfTex.whitePieceBumpMap;
      wizardWhiteStoneMat.bumpScale = isWood ? 0.014 : hasPieceMaps ? 0.011 : 0.0;
      wizardWhiteStoneMat.roughnessMap = null;
      wizardWhiteStoneMat.roughness = isWood ? 0.62 : isMarble ? 0.54 : 0.58;
      wizardWhiteStoneMat.metalness = Math.min(0.08, theme.whitePiece.metalness);
      wizardWhiteStoneMat.envMapIntensity = 0.54;
      wizardWhiteStoneMat.emissive.setHex(0x0a0806);
      wizardWhiteStoneMat.emissiveIntensity = 0.02;
      wizardWhiteStoneMat.needsUpdate = true;

      wizardBlackStoneMat.color.setHex(
        hasPieceMaps
          ? isWood
            ? 0x754b32
            : isQin
            ? 0x3b3532
            : isArcane
            ? 0x3c3454
            : 0x3a404f
          : theme.blackPiece.color
      );
      wizardBlackStoneMat.map = surfTex.blackPieceMap;
      wizardBlackStoneMat.bumpMap = surfTex.blackPieceBumpMap;
      wizardBlackStoneMat.bumpScale = isWood ? 0.015 : hasPieceMaps ? 0.012 : 0.0;
      wizardBlackStoneMat.roughnessMap = null;
      wizardBlackStoneMat.roughness = isWood ? 0.56 : 0.50;
      wizardBlackStoneMat.metalness = Math.min(0.14, Math.max(0.06, theme.blackPiece.metalness));
      wizardBlackStoneMat.envMapIntensity = 0.46;
      wizardBlackStoneMat.emissive.setHex(0x06080d);
      wizardBlackStoneMat.emissiveIntensity = 0.07;
      wizardBlackStoneMat.needsUpdate = true;

      wizardWhiteTrimMat.color.setHex(theme.goldTrim.color).multiplyScalar(0.92);
      wizardWhiteTrimMat.roughness = Math.max(0.32, theme.goldTrim.roughness + 0.10);
      wizardWhiteTrimMat.metalness = Math.min(0.80, theme.goldTrim.metalness);
      wizardWhiteTrimMat.envMapIntensity = 0.78;
      wizardWhiteTrimMat.emissive.setHex(theme.goldTrim.emissive);
      wizardWhiteTrimMat.emissiveIntensity = 0.09;
      wizardWhiteTrimMat.needsUpdate = true;

      wizardBlackTrimMat.color.setHex(theme.goldTrim.color).multiplyScalar(0.54);
      wizardBlackTrimMat.roughness = 0.44;
      wizardBlackTrimMat.metalness = 0.68;
      wizardBlackTrimMat.envMapIntensity = 0.55;
      wizardBlackTrimMat.emissive.setHex(0x140c04);
      wizardBlackTrimMat.emissiveIntensity = 0.08;
      wizardBlackTrimMat.needsUpdate = true;

      wizardWhiteSteelMat.color.setHex(theme.forgedSteel.color).multiplyScalar(0.90);
      wizardWhiteSteelMat.roughness = 0.36;
      wizardWhiteSteelMat.metalness = 0.72;
      wizardWhiteSteelMat.envMapIntensity = 0.70;
      wizardWhiteSteelMat.needsUpdate = true;

      wizardBlackSteelMat.color.setHex(isWood ? 0x3b2c24 : isArcane ? 0x2c2842 : 0x29303d);
      wizardBlackSteelMat.roughness = 0.42;
      wizardBlackSteelMat.metalness = 0.72;
      wizardBlackSteelMat.envMapIntensity = 0.50;
      wizardBlackSteelMat.needsUpdate = true;

      wizardWhiteOrnamentMat.color.setHex(theme.goldTrim.color).multiplyScalar(0.86);
      wizardWhiteOrnamentMat.roughness = 0.40;
      wizardWhiteOrnamentMat.metalness = 0.56;
      wizardWhiteOrnamentMat.emissive.setHex(theme.eyeGlow ? theme.eyeGlow.whiteEmissive : 0xc99c3c);
      wizardWhiteOrnamentMat.emissiveIntensity = 0.10;
      wizardWhiteOrnamentMat.needsUpdate = true;

      wizardBlackOrnamentMat.color.setHex(theme.goldTrim.color).multiplyScalar(0.42);
      wizardBlackOrnamentMat.roughness = 0.46;
      wizardBlackOrnamentMat.metalness = 0.54;
      wizardBlackOrnamentMat.emissive.setHex(theme.eyeGlow ? theme.eyeGlow.blackEmissive : 0x7c3818);
      wizardBlackOrnamentMat.emissiveIntensity = 0.12;
      wizardBlackOrnamentMat.needsUpdate = true;

      wizardWhiteCoreMat.color.setHex(isWood ? 0xb89668 : 0xb5a892);
      wizardWhiteCoreMat.needsUpdate = true;
      wizardBlackCoreMat.color.setHex(isWood ? 0x24140c : 0x11151d);
      wizardBlackCoreMat.needsUpdate = true;

      const wwU = wizardWhiteStoneMat.userData.reliefUniforms;
      if (wwU) {
        wwU.uCavityDepth.value = 0.62;
        wwU.uCrestHighlight.value = 0.14;
        wwU.uGrainStrength.value = 0.04;
        wwU.uBaseAO.value = 0.30;
        wwU.uRimStrength.value = 0.03;
        wwU.uSilhouetteDarken.value = 0.44;
        wwU.uSilhouetteTint.value.setHex(isWood ? 0x52371d : 0x453b31);
        wwU.uCreaseTint.value.setHex(isWood ? 0x4a2f17 : 0x483f35);
      }
      const wbU = wizardBlackStoneMat.userData.reliefUniforms;
      if (wbU) {
        wbU.uCavityDepth.value = 0.50;
        wbU.uCrestHighlight.value = 0.18;
        wbU.uGrainStrength.value = 0.04;
        wbU.uBaseAO.value = 0.24;
        wbU.uRimStrength.value = 0.16;
        wbU.uRimPower.value = 3.4;
        wbU.uRimColor.value.setHex(isWood ? 0xd4a46a : 0x9c8b6d);
        wbU.uSilhouetteDarken.value = 0.0;
        wbU.uCreaseTint.value.setHex(0x07090e);
      }

      lightSqMat.color.setHex(theme.board.lightSquare);
      lightSqMat.map = surfTex.lightSquareMap;
      lightSqMat.bumpMap = surfTex.lightSquareBumpMap;
      lightSqMat.bumpScale = hasBoardMaps ? (isMarble ? 0.008 : 0.011) : 0.0;
      lightSqMat.roughness = theme.board.lightRoughness;
      lightSqMat.metalness = theme.board.lightMetalness;
      lightSqMat.needsUpdate = true;

      darkSqMat.color.setHex(theme.board.darkSquare);
      darkSqMat.map = surfTex.darkSquareMap;
      darkSqMat.bumpMap = surfTex.darkSquareBumpMap;
      darkSqMat.bumpScale = hasBoardMaps ? (isMarble ? 0.008 : 0.011) : 0.0;
      darkSqMat.roughness = theme.board.darkRoughness;
      darkSqMat.metalness = theme.board.darkMetalness;
      darkSqMat.needsUpdate = true;

      // Capture theme lighting baselines so user lighting controls compose cleanly with any piece theme
      themeLightingBase.envIntensity = isMarble ? 0.64 : isWood ? 0.52 : hasPieceMaps ? 0.44 : 0.26;
      themeLightingBase.exposure = isMarble ? 1.12 : isWood ? 1.15 : hasPieceMaps ? 1.18 : 1.24;
      themeLightingBase.rimIntensity = isMarble ? 1.48 : isWood ? 1.28 : hasPieceMaps ? 1.12 : 0.72;
      themeLightingBase.southFillIntensity = isClassic ? 0.36 : 0.46;

      magicVfx.setPalette(theme.magic);

      // Transform full cathedral atmosphere, lighting, braziers, fog & 3D Opponent to match theme
      if (theme.atmosphere) {
        const atm = theme.atmosphere;
        themeLightingBase.fogColor = atm.fogColor;
        themeLightingBase.hemiSky = atm.hemiSky;
        themeLightingBase.hemiGround = atm.hemiGround;
        themeLightingBase.hemiIntensity = atm.hemiIntensity;
        themeLightingBase.keyColor = atm.keyLight;
        themeLightingBase.keyIntensity = atm.keyIntensity;

        rimLight.color.setHex(atm.rimLight);
        southFillLight.color.setHex(atm.southFill);

        for (let i = 0; i < brazierLights.length; i++) {
          brazierLights[i].color.setHex(atm.brazierLight);
          if (brazierLights[i].userData.baseColor) {
            brazierLights[i].userData.baseColor.setHex(atm.brazierLight);
          }
        }
        for (let i = 0; i < brazierGlowSprites.length; i++) {
          const sp = brazierGlowSprites[i];
          if (sp && sp.material && sp.material.color) {
            sp.material.color.setHex(i % 2 === 0 ? atm.brazierCore : atm.brazierHalo);
          }
        }
        for (let i = 0; i < brazierFireUniforms.length; i++) {
          const u = brazierFireUniforms[i];
          if (u.uBaseColor && u.uBaseColor.value) u.uBaseColor.value.setHex(atm.brazierCore);
          if (u.uMidColor && u.uMidColor.value) u.uMidColor.value.setHex(atm.brazierLight);
          if (u.uTipColor && u.uTipColor.value) u.uTipColor.value.setHex(atm.brazierHalo);
        }
        for (let i = 0; i < sideWinLights.length; i++) {
          sideWinLights[i].color.setHex(i < 2 ? atm.northWin : atm.southWin);
        }
        northWinLight.color.setHex(atm.northWin);
        southWinLight.color.setHex(atm.southWin);
        boardFaceLightSouth.color.setHex(atm.faceLightSouth);
        boardFaceLightNorth.color.setHex(atm.faceLightNorth);
        cathedralAtmosphere.applyTheme(atm);
      }

      opponentFigure.applyTheme(theme);
      wizardAudio.setTheme(activeThemeId);
      applyLightingConfig(undefined, false);
      if (renderer.shadowMap.enabled) {
        renderer.shadowMap.needsUpdate = true;
      }
      notifyConfigChange();
    }

    function applyLightingConfig(nextPartial, shouldNotify = true) {
      if (nextPartial) {
        lightingConfig = normalizeLightingConfig(nextPartial, lightingConfig);
        saveLightingConfig(lightingConfig);
      }
      const spec = getLightingPresetSpec(lightingConfig.preset);
      const bright = lightingConfig.brightness;

      renderer.toneMappingExposure = Math.max(
        0.55,
        Math.min(2.25, themeLightingBase.exposure * spec.exposureMul * bright)
      );
      if ('environmentIntensity' in scene) {
        scene.environmentIntensity =
          themeLightingBase.envIntensity * spec.envMul * (0.72 + 0.28 * bright);
      }

      // Apply preset color tint harmoniously over the active piece theme's palette
      _lightingTmpColorA.setHex(themeLightingBase.hemiSky);
      if (spec.hemiTintHex !== null && spec.hemiTintMix > 0) {
        _lightingTmpColorB.setHex(spec.hemiTintHex);
        _lightingTmpColorA.lerp(_lightingTmpColorB, spec.hemiTintMix);
      }
      hemiLight.color.copy(_lightingTmpColorA);
      hemiLight.groundColor.setHex(themeLightingBase.hemiGround);
      hemiLight.intensity = themeLightingBase.hemiIntensity * spec.hemiMul * (0.75 + 0.25 * bright);

      _lightingTmpColorA.setHex(themeLightingBase.keyColor);
      if (spec.keyTintHex !== null && spec.keyTintMix > 0) {
        _lightingTmpColorB.setHex(spec.keyTintHex);
        _lightingTmpColorA.lerp(_lightingTmpColorB, spec.keyTintMix);
      }
      keyLight.color.copy(_lightingTmpColorA);
      keyLight.intensity = themeLightingBase.keyIntensity * spec.keyMul * bright;

      rimLight.intensity = themeLightingBase.rimIntensity * spec.rimMul * (0.78 + 0.22 * bright);
      southFillLight.intensity =
        themeLightingBase.southFillIntensity * spec.fillMul * (0.76 + 0.24 * bright);
      boardFaceLightSouth.intensity =
        themeLightingBase.boardFaceSouthIntensity * (0.74 + 0.26 * bright);
      boardFaceLightNorth.intensity =
        themeLightingBase.boardFaceNorthIntensity * (0.74 + 0.26 * bright);

      if (scene.fog && scene.fog.color) {
        _lightingTmpColorA.setHex(themeLightingBase.fogColor);
        if (spec.fogTintHex !== null && spec.fogTintMix > 0) {
          _lightingTmpColorB.setHex(spec.fogTintHex);
          _lightingTmpColorA.lerp(_lightingTmpColorB, spec.fogTintMix);
        }
        scene.fog.color.copy(_lightingTmpColorA);
      }

      if (!isSoftwareGl) {
        const allowShadows = Boolean(lightingConfig.shadowsEnabled);
        keyLight.castShadow = allowShadows;
        renderer.shadowMap.enabled = allowShadows;
        if (allowShadows) {
          renderer.shadowMap.needsUpdate = true;
        }
      }

      cathedralAtmosphere.setLightingControls({
        godRays: lightingConfig.godRays,
        torchIntensity: lightingConfig.torchIntensity,
      });

      const torchScale = lightingConfig.torchIntensity;
      for (let i = 0; i < brazierLights.length; i++) {
        const pLight = brazierLights[i];
        const baseInt = pLight.userData.baseIntensity || 3.2;
        pLight.intensity = baseInt * torchScale;
      }
      for (let i = 0; i < brazierGlowSprites.length; i++) {
        const sp = brazierGlowSprites[i];
        sp.visible = torchScale > 0.01;
      }

      if (shouldNotify) {
        notifyConfigChange();
      }
      return { ...lightingConfig };
    }

    function setLightingPreset(presetId) {
      lightingConfig = applyLightingPresetToConfig(lightingConfig, presetId);
      saveLightingConfig(lightingConfig);
      return applyLightingConfig(undefined, true);
    }

    function resetLightingConfig() {
      lightingConfig = { ...DEFAULT_LIGHTING_CONFIG };
      saveLightingConfig(lightingConfig);
      return applyLightingConfig(undefined, true);
    }

    applyPieceTheme(activeThemeId);


    // Camera Animation & Telemetry State
    const cameraTelemetry = {
      lastAttackSamples: [],
      attackCount: 0,
      maxStepDelta: 0,
      columnDeflections: 0,
      minColumnClearance: Infinity,
      lastColumnClearance: Infinity
    };
    window.__wizardChessTelemetry = cameraTelemetry;

    let activeCamTransition = null; // { startPos, endPos, startTarget, endTarget, elapsed, duration }

    function flushOrbitControlsDamping() {
      const wasDamping = orbitControls.enableDamping;
      orbitControls.enableDamping = false;
      orbitControls.update();
      enforceCathedralBoundsAndSolidColumns(null, camera.position, orbitControls.target);
      camera.lookAt(orbitControls.target);
      orbitControls.enableDamping = wasDamping;
    }

    function smoothCameraTo(targetPos, targetLookAt, duration = 0.75) {
      flushOrbitControlsDamping();
      const clampedPos = targetPos.clone();
      const clampedLook = targetLookAt.clone();
      enforceCathedralBoundsAndSolidColumns(clampedPos, clampedPos, clampedLook);
      activeCamTransition = {
        startPos: camera.position.clone(),
        endPos: clampedPos,
        startTarget: orbitControls.target.clone(),
        endTarget: clampedLook,
        elapsed: 0,
        duration: Math.max(0.05, duration)
      };
    }

    function setCameraForSide(color, immediate = false) {
      // Golden Tactical Elevation (~41 deg) with headroom so top HUD never obscures back-rank pieces or the Boss
      const zSign = color === 'b' ? -1 : 1;
      const scale = getBoardFramingScale();
      setBoardCoordinateOrientation(color);
      const desiredPos = new THREE.Vector3(0, 0.78 + 2.86 * scale, zSign * (3.36 * scale));
      const desiredTarget = new THREE.Vector3(0, 0.88, zSign * -0.32);
      if (immediate) {
        activeCamTransition = null;
        camera.position.copy(desiredPos);
        orbitControls.target.copy(desiredTarget);
        flushOrbitControlsDamping();
      } else {
        smoothCameraTo(desiredPos, desiredTarget, 0.72);
      }
    }

    function setOverheadCameraForSide(color, immediate = false) {
      // Default Tactical Overhead View — frames full 8x8 board + a-h/1-8 border with clean top clearance for clocks & eval HUD
      setBoardCoordinateOrientation(color);
      const { pos: desiredPos, target: desiredTarget } = getOverheadCameraPose(color);
      if (immediate) {
        activeCamTransition = null;
        camera.position.copy(desiredPos);
        orbitControls.target.copy(desiredTarget);
        flushOrbitControlsDamping();
      } else {
        smoothCameraTo(desiredPos, desiredTarget, 0.68);
      }
    }

    function getBroadcastCameraPose(color) {
      const zSign = color === 'b' ? -1 : 1;
      const vw = Math.max(320, window.innerWidth);
      const vh = Math.max(320, window.innerHeight);
      const isDesktop = vw > 960;

      // Open 3D board stage excluding topbar, playback bar, left eval rail, and right commentary panel
      const stageLeft = isDesktop ? 62 : 12;
      const stageRight = isDesktop ? vw - 408 : vw - 12;
      const stageW = Math.max(280, stageRight - stageLeft);
      const stageH = isDesktop ? Math.max(360, vh - 176) : Math.max(300, vh - 250);

      // Compute camera distance so the 3.11m board (+ breathing room for flanking player nameplates) fits cleanly
      const tanHalfFov = Math.tan((camera.fov * Math.PI) / 360);
      const twoTan = 2 * tanHalfFov;
      const targetWorldW = isDesktop ? 4.35 : 3.55;
      const targetWorldH = isDesktop ? 3.85 : 3.75;
      const distW = (targetWorldW * vh) / (twoTan * stageW);
      const distH = (targetWorldH * vh) / (twoTan * stageH);
      const dist = Math.max(4.75, Math.min(11.2, Math.max(distW, distH)));

      // Shift camera & target laterally toward camera-right so world x=0 centers in the open stage left of the side panel
      let panRight = 0;
      if (isDesktop) {
        const stageCenterX = (stageLeft + stageRight) * 0.5;
        const shiftPx = vw * 0.5 - stageCenterX;
        const worldPerPx = (twoTan * dist) / vh;
        panRight = Math.min(1.65, Math.max(0.25, shiftPx * worldPerPx));
      }
      const xOffset = zSign * panRight;
      const targetZ = zSign * -0.05;

      // Crisp ~64-degree broadcast tactical angle: full 3D piece readability + zero rear-rank occlusion
      return {
        pos: new THREE.Vector3(xOffset, 0.78 + dist * 0.895, targetZ + zSign * (dist * 0.445)),
        target: new THREE.Vector3(xOffset, 0.78, targetZ)
      };
    }

    function setBroadcastCameraForSide(color, immediate = false) {
      const side = color === 'b' ? 'b' : 'w';
      setBoardCoordinateOrientation(side);
      const { pos: desiredPos, target: desiredTarget } = getBroadcastCameraPose(side);
      if (immediate) {
        activeCamTransition = null;
        camera.position.copy(desiredPos);
        orbitControls.target.copy(desiredTarget);
        flushOrbitControlsDamping();
      } else {
        smoothCameraTo(desiredPos, desiredTarget, 0.65);
      }
    }

    function instantiatePiece(type, color, r, c) {
      const pieceSet = getPieceSetById(activePieceSetId);
      const tpl = pieceTemplates[`${type}_${color}`];
      const useClassicStaunton = pieceSet.id === 'classic_staunton' || !tpl || !tpl.scene;
      const primaryMat = color === 'w' ? whitePieceMat : blackPieceMat;
      const trimMat = goldTrimMat;
      const grooveMat = color === 'w' ? whiteGrooveMat : blackGrooveMat;
      let root;
      let mixer = null;
      const actions = {};

      if (useClassicStaunton) {
        const proto = getClassicStauntonTemplate(type, {
          primary: primaryMat,
          trim: trimMat,
          groove: grooveMat,
          felt: feltBaseMat,
          accent: forgedSteelMat
        });
        root = proto.clone(true);
        root.traverse((child) => {
          if (!child.isMesh) return;
          const slot = child.userData.matSlot;
          if (slot === 'shadow') {
            child.castShadow = false;
            child.receiveShadow = false;
            child.raycast = () => {};
            return;
          }
          if (slot === 'felt') {
            child.material = feltBaseMat;
            child.castShadow = false;
          } else if (slot === 'groove') {
            child.material = grooveMat;
            child.castShadow = true;
          } else if (slot === 'trim') {
            child.material = trimMat;
            child.castShadow = true;
          } else if (slot === 'accent') {
            child.material = forgedSteelMat;
            child.castShadow = true;
          } else {
            child.material = primaryMat;
            child.castShadow = true;
          }
          child.receiveShadow = true;
        });
      } else if (tpl && tpl.scene) {
        root = SkeletonUtils.clone(tpl.scene);
        const statueStoneMat = color === 'w' ? wizardWhiteStoneMat : wizardBlackStoneMat;
        const statueTrimMat = color === 'w' ? wizardWhiteTrimMat : wizardBlackTrimMat;
        const statueSteelMat = color === 'w' ? wizardWhiteSteelMat : wizardBlackSteelMat;
        const statueOrnamentMat = color === 'w' ? wizardWhiteOrnamentMat : wizardBlackOrnamentMat;
        root.traverse((child) => {
          const nm = child.name || '';
          if (nm.includes('Icosphere') || nm.includes('glTF_not_exported')) {
            child.visible = false;
            return;
          }
          if (child.isMesh) {
            const mName = child.material?.name || '';
            if (mName.includes('Glow')) {
              // Solid sculpted gilded/dark-bronze relief instead of blinding full-torso glow
              child.material = statueOrnamentMat;
            } else if (mName.includes('Gold') || mName.includes('Trim') || mName.includes('Bronze')) {
              child.material = statueTrimMat;
            } else if (mName.includes('Steel')) {
              child.material = statueSteelMat;
            } else {
              child.material = statueStoneMat;
            }
            child.castShadow = true;
            child.receiveShadow = true;
            child.renderOrder = 0;
          }
        });
        mixer = new THREE.AnimationMixer(root);
        for (const clip of tpl.animations) {
          actions[clip.name] = mixer.clipAction(clip);
        }
        activeMixers.push(mixer);
      } else {
        root = new THREE.Mesh(
          new THREE.CylinderGeometry(0.1, 0.14, 0.42, 16),
          primaryMat
        );
      }

      const { badgeSprite } = attachPieceReadability({
        root,
        type,
        color,
        goldMat: color === 'w' ? wizardWhiteTrimMat : wizardBlackTrimMat,
        steelMat: color === 'w' ? wizardWhiteSteelMat : wizardBlackSteelMat,
        glowMat: color === 'w' ? wizardWhiteOrnamentMat : wizardBlackOrnamentMat,
        coreMat: color === 'w' ? wizardWhiteCoreMat : wizardBlackCoreMat,
        badgeMode: pieceBadgeMode,
        maxAnisotropy: renderer.capabilities.getMaxAnisotropy() || 4,
        minimalClassic: useClassicStaunton || !pieceSet.usesGothicReadabilityOverlays
      });

      const worldPos = boardToWorld(r, c);
      root.position.copy(worldPos);
      const scale = BOARD_SQ_SIZE * (PIECE_SCALE_HIERARCHY[type] || 1.0);
      root.scale.set(scale, scale, scale);
      // White (at +Z, r=6,7) faces -Z (Math.PI); Black (at -Z, r=0,1) faces +Z (0)
      root.rotation.y = color === 'w' ? Math.PI : 0;
      scene.add(root);

      const pieceObj = {
        type,
        color,
        r,
        c,
        mesh: root,
        badgeSprite,
        mixer,
        actions,
        currentAction: null,
        hasMoved: false
      };

      root.traverse((child) => {
        child.userData.piece = pieceObj;
      });

      playPieceClip(pieceObj, 'Idle', true, 0);
      return pieceObj;
    }

    function applyPieceSet(pieceSetId) {
      const nextSet = getPieceSetById(pieceSetId);
      if (activePieceSetId === nextSet.id) {
        notifyConfigChange();
        return;
      }
      activePieceSetId = nextSet.id;
      setStoredPieceSetId(nextSet.id);

      // If switching to wizard_statue before the 6 GLBs are loaded, stream them concurrently now
      if (nextSet.id === 'wizard_statue' && !statuesLoaded) {
        void ensureWizardStatuesLoaded();
      }

      // Hot-swap all currently alive pieces on the board in-place without disturbing match state
      hotSwapAllBoardPiecesInPlace();
      syncFloatingBadgeVisibility();
      notifyConfigChange();
    }

    // Exact per-piece Attack keyframe synchronization (24 fps Blender clips, zero overhead suspension freeze):
    // - All 6 pieces wind up smoothly through Frame 8..10 (0.29s..0.38s), launch their weapon strike at Frame 9..10 (0.35s..0.38s),
    //   make physical weapon contact at Frame 15 (0.58s..0.60s), and drive through the opponent at Frame 19.5..20 (0.76s..0.79s) before shatter burst!
    const ATTACK_SYNC_PROFILES = {
      pawn:   { timeScale: 1.15, swingStartClip: 0.36, contactClip: 0.60, blowClip: 0.78, maxLunge: 0.095 },
      king:   { timeScale: 1.10, swingStartClip: 0.34, contactClip: 0.56, blowClip: 0.75, maxLunge: 0.080 },
      queen:  { timeScale: 1.08, swingStartClip: 0.35, contactClip: 0.58, blowClip: 0.77, maxLunge: 0.065 },
      rook:   { timeScale: 1.06, swingStartClip: 0.35, contactClip: 0.58, blowClip: 0.77, maxLunge: 0.055 },
      knight: { timeScale: 1.08, swingStartClip: 0.35, contactClip: 0.58, blowClip: 0.77, maxLunge: 0.060 },
      bishop: { timeScale: 1.08, swingStartClip: 0.35, contactClip: 0.58, blowClip: 0.77, maxLunge: 0.065 }
    };

    function playPieceClip(piece, clipKeyword, loop = true, fadeSeconds = 0.18) {
      if (!piece || !piece.actions) return;
      const lowerKw = clipKeyword.toLowerCase();
      const key = Object.keys(piece.actions).find((k) =>
        k.toLowerCase().includes(lowerKw)
      );
      if (!key) return;
      const nextAction = piece.actions[key];
      const isIdle = lowerKw.includes('idle');
      const isAttack = lowerKw.includes('attack');
      if (piece.currentAction && piece.currentAction !== nextAction) {
        piece.currentAction.fadeOut(fadeSeconds);
      }
      nextAction.reset();
      nextAction.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
      nextAction.clampWhenFinished = !loop;
      if (isAttack) {
        const prof = ATTACK_SYNC_PROFILES[piece.type] || ATTACK_SYNC_PROFILES.queen;
        nextAction.timeScale = prof.timeScale;
      } else {
        // Deliberate, weighty stone stride and idle breathing (another 10% slower than 0.90)
        nextAction.timeScale = 0.81;
      }
      if (isIdle && (!fadeSeconds || fadeSeconds <= 0.01)) {
        // Stagger initial idle phase per board square so the 32 pieces breathe organically out of lockstep
        nextAction.time = ((piece.r * 5 + piece.c * 3) % 16) * 0.11;
      }
      nextAction.fadeIn(fadeSeconds).play();
      piece.currentAction = nextAction;
      if (piece.mixer) {
        piece.mixer.update(0.016);
      }
      renderer.shadowMap.needsUpdate = true;
    }

    function clearAllPieces() {
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          if (boardState[r][c] && boardState[r][c].mesh) {
            scene.remove(boardState[r][c].mesh);
          }
          boardState[r][c] = null;
        }
      }
      activeMixers.length = 0;
    }

    // Scripted Chess Notation & Step-Through Choreography State (Features 3a, 3b, 3c)
    let scriptedGameActive = false;
    let scriptDeviated = false;
    let scriptMoves = [];
    let scriptCursor = 0;
    let moveHistory = [];
    let preMoveHighlightTask = null;
    let activeDuelSavedCam = null;
    let checkmateState = {
      active: false,
      bannerVisible: false,
      defeatedColor: null,
      winnerColor: null,
      kingFallAngleDeg: 0,
      phase: 'none'
    };

    function clearCheckmateSequence() {
      checkmateState.active = false;
      checkmateState.bannerVisible = false;
      checkmateState.defeatedColor = null;
      checkmateState.winnerColor = null;
      checkmateState.kingFallAngleDeg = 0;
      checkmateState.phase = 'none';
      const overlay = document.getElementById('checkmate-overlay');
      if (overlay) {
        overlay.classList.remove('visible');
      }
    }

    function captureBoardSnapshot() {
      return {
        currentTurn,
        gameOver,
        capturedByWhite,
        capturedByBlack,
        capturedPiecesW: [...capturedPieces.w],
        capturedPiecesB: [...capturedPieces.b],
        scriptCursor,
        scriptedGameActive,
        scriptDeviated,
        uciMoveHistory: [...uciMoveHistory],
        displayMoveHistory: [...displayMoveHistory],
        detectedOpening,
        cells: boardState.map((row) =>
          row.map((p) => (p ? { type: p.type, color: p.color, hasMoved: Boolean(p.hasMoved) } : null))
        )
      };
    }

    function restoreBoardSnapshot(snap) {
      if (!snap) return false;
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      aiSearchSeq++;
      aiThinking = false;
      stockfishAgent.cancelActiveSearch();
      preMoveHighlightTask = null;
      activeMoveTweens.length = 0;
      clearCheckmateSequence();
      for (const d of shatterDebris) {
        if (d.mesh) scene.remove(d.mesh);
      }
      shatterDebris.length = 0;
      stoneDestruction.clear();
      magicVfx.clearTransient();
      impactFlashLight.intensity = 0;
      if (activeDuelSavedCam) {
        camera.position.copy(activeDuelSavedCam.pos);
        orbitControls.target.copy(activeDuelSavedCam.target);
        activeDuelSavedCam = null;
      }
      orbitControls.enabled = true;
      orbitControls.update();

      clearAllPieces();
      clearSquareHighlights();
      selectedSquare = null;
      validMoves = [];
      lastBoardMove = null;
      isAnimatingMove = false;
      currentTurn = snap.currentTurn;
      gameOver = snap.gameOver;
      capturedByWhite = snap.capturedByWhite;
      capturedByBlack = snap.capturedByBlack;
      if (Array.isArray(snap.capturedPiecesW)) {
        capturedPieces.w.length = 0;
        capturedPieces.w.push(...snap.capturedPiecesW);
      }
      if (Array.isArray(snap.capturedPiecesB)) {
        capturedPieces.b.length = 0;
        capturedPieces.b.push(...snap.capturedPiecesB);
      }
      if (Array.isArray(snap.uciMoveHistory)) {
        uciMoveHistory = [...snap.uciMoveHistory];
      }
      if (Array.isArray(snap.displayMoveHistory)) {
        displayMoveHistory = [...snap.displayMoveHistory];
      }
      if (snap.detectedOpening !== undefined) {
        detectedOpening = snap.detectedOpening;
      }
      if (typeof snap.scriptCursor === 'number') {
        scriptCursor = snap.scriptCursor;
      }
      if (typeof snap.scriptedGameActive === 'boolean') {
        scriptedGameActive = snap.scriptedGameActive;
      }
      if (typeof snap.scriptDeviated === 'boolean') {
        scriptDeviated = snap.scriptDeviated;
      }

      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const cell = snap.cells[r][c];
          if (cell) {
            const inst = instantiatePiece(cell.type, cell.color, r, c);
            inst.hasMoved = Boolean(cell.hasMoved);
            boardState[r][c] = inst;
          }
        }
      }

      renderer.shadowMap.needsUpdate = true;
      updateTurnUI();
      notifyConfigChange();
      if (typeof updateScriptBarUI === 'function') updateScriptBarUI();
      return true;
    }

    function resetChessBoard(orientCamera = true, preserveScript = false) {
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      aiSearchSeq++;
      aiThinking = false;
      stockfishAgent.notifyNewGame(aiElo);
      preMoveHighlightTask = null;
      deliberateCandidate = null;
      visionDrillState.active = false;
      sparringChecking = false;
      sparringPrompt = null;
      sparringRetryHint = null;
      cancelSparringDemo(false);
      sparringPreEval = null;
      sparringOpponentThreat = null;
      sparringShowThreatArrow = false;
      sparringLastOppMove = null;
      sparringTimeline = [];
      sparringReviewPly = null;
      sparringReviewLiveSnap = null;
      sparringManualHintSq = null;
      sparringQuietEvalInFlight = false;
      pendingLiveEvalAfterQuiet = false;
      sparringCheckToken += 1;
      if (openingCourseState.opponentTimer) {
        clearTimeout(openingCourseState.opponentTimer);
        openingCourseState.opponentTimer = null;
      }
      if (!preserveScript) {
        openingCourseState.active = false;
        openingCourseState.courseId = null;
        openingCourseState.completed = false;
      }
      activeMoveTweens.length = 0;
      clearCheckmateSequence();
      if (activeDuelSavedCam) {
        camera.position.copy(activeDuelSavedCam.pos);
        orbitControls.target.copy(activeDuelSavedCam.target);
        activeDuelSavedCam = null;
      }
      orbitControls.enabled = true;
      clearAllPieces();
      clearSquareHighlights();
      stoneDestruction.clear();
      magicVfx.clearTransient();
      magicVfx.setCheckHalo(null);
      selectedSquare = null;
      validMoves = [];
      lastBoardMove = null;
      currentTurn = 'w';
      isAnimatingMove = false;
      gameOver = false;
      capturedByWhite = 0;
      capturedByBlack = 0;
      capturedPieces.w.length = 0;
      capturedPieces.b.length = 0;
      moveHistory = [];
      uciMoveHistory = [];
      displayMoveHistory = [];
      currentStartFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
      detectedOpening = null;
      activeDrillId = null;
      lastCheckedSide = null;
      matchRecorded = false;
      lastNewlyUnlockedBadges = [];
      gameEndMeta = null;
      viewingTrophyWall = false;
      hoveredPiece = null;
      lastChronicleText = null;
      announcedEndgame = false;
      hitStopRemaining = 0;
      slowMoRemaining = 0;
      slowMoScale = 1.0;
      cameraShakeTime = 0;
      activeVisualTweens.length = 0;
      syncClocksForTimeControl();
      scriptDeviated = false;
      if (!preserveScript) {
        scriptCursor = 0;
      }

      const backRow = ['rook', 'knight', 'bishop', 'queen', 'king', 'bishop', 'knight', 'rook'];
      for (let c = 0; c < 8; c++) {
        boardState[7][c] = instantiatePiece(backRow[c], 'w', 7, c);
        boardState[6][c] = instantiatePiece('pawn', 'w', 6, c);
        boardState[1][c] = instantiatePiece('pawn', 'b', 1, c);
        boardState[0][c] = instantiatePiece(backRow[c], 'b', 0, c);
      }

      if (orientCamera) {
        const viewSide = playerColor === 'b' ? 'b' : 'w';
        playerCamSide = viewSide;
        overheadCamSide = viewSide;
        activeCameraPreset = 'top';
        setActiveCamButton('btn-cam-top');
        setOverheadCameraForSide(viewSide, false);
      }
      opponentFigure.setPlayerSide(playerColor, false);

      syncFloatingBadgeVisibility();
      renderer.shadowMap.needsUpdate = true;
      updateTurnUI();
      triggerLiveEvalUpdate();
      notifyConfigChange();
      if (typeof updateScriptBarUI === 'function') updateScriptBarUI();
      maybeScheduleAIMove();
    }

    function loadFenPosition(fen, preferredSide = null, drillId = null) {
      if (!fen) return false;
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      aiSearchSeq++;
      aiThinking = false;
      stockfishAgent.notifyNewGame(aiElo);
      preMoveHighlightTask = null;
      activeMoveTweens.length = 0;
      clearCheckmateSequence();
      if (activeDuelSavedCam) {
        camera.position.copy(activeDuelSavedCam.pos);
        orbitControls.target.copy(activeDuelSavedCam.target);
        activeDuelSavedCam = null;
      }
      orbitControls.enabled = true;
      clearAllPieces();
      clearSquareHighlights();
      stoneDestruction.clear();
      magicVfx.clearTransient();
      magicVfx.setCheckHalo(null);

      selectedSquare = null;
      validMoves = [];
      lastBoardMove = null;
      isAnimatingMove = false;
      gameOver = false;
      capturedByWhite = 0;
      capturedByBlack = 0;
      capturedPieces.w.length = 0;
      capturedPieces.b.length = 0;
      moveHistory = [];
      uciMoveHistory = [];
      displayMoveHistory = [];
      sparringTimeline = [];
      sparringReviewPly = null;
      sparringReviewLiveSnap = null;
      sparringManualHintSq = null;
      sparringOpponentThreat = null;
      sparringShowThreatArrow = false;
      sparringLastOppMove = null;
      sparringQuietEvalInFlight = false;
      pendingLiveEvalAfterQuiet = false;
      currentStartFen = fen.trim();
      detectedOpening = null;
      activeDrillId = drillId;
      lastCheckedSide = null;
      matchRecorded = false;
      lastNewlyUnlockedBadges = [];
      gameEndMeta = null;
      viewingTrophyWall = false;
      inHomeScreen = false;
      broadcastSpectateMode = false;
      hoveredPiece = null;
      lastChronicleText = null;
      announcedEndgame = Boolean(drillId);
      hitStopRemaining = 0;
      slowMoRemaining = 0;
      slowMoScale = 1.0;
      cameraShakeTime = 0;
      activeVisualTweens.length = 0;
      syncClocksForTimeControl();
      scriptedGameActive = false;
      scriptDeviated = false;

      const parts = fen.trim().split(/\s+/);
      const rows = (parts[0] || '').split('/');
      const turnStr = parts[1] === 'b' ? 'b' : 'w';
      const castlingStr = parts[2] || '-';
      const mapChar = { p: 'pawn', r: 'rook', n: 'knight', b: 'bishop', q: 'queen', k: 'king' };

      for (let r = 0; r < 8 && r < rows.length; r++) {
        let c = 0;
        for (const ch of rows[r]) {
          if (ch >= '1' && ch <= '8') {
            c += parseInt(ch, 10);
          } else {
            const lower = ch.toLowerCase();
            const type = mapChar[lower];
            if (type && c < 8) {
              const color = ch === ch.toUpperCase() ? 'w' : 'b';
              const inst = instantiatePiece(type, color, r, c);
              if (type === 'king') {
                inst.hasMoved = color === 'w' ? !/[KQ]/.test(castlingStr) : !/[kq]/.test(castlingStr);
              } else if (type === 'rook') {
                if (color === 'w' && r === 7 && c === 7) inst.hasMoved = !castlingStr.includes('K');
                else if (color === 'w' && r === 7 && c === 0) inst.hasMoved = !castlingStr.includes('Q');
                else if (color === 'b' && r === 0 && c === 7) inst.hasMoved = !castlingStr.includes('k');
                else if (color === 'b' && r === 0 && c === 0) inst.hasMoved = !castlingStr.includes('q');
                else inst.hasMoved = true;
              }
              boardState[r][c] = inst;
              c++;
            }
          }
        }
      }

      currentTurn = turnStr;
      if (preferredSide === 'w' || preferredSide === 'b') {
        playerColor = preferredSide;
      }
      const viewSide = playerColor === 'b' ? 'b' : 'w';
      playerCamSide = viewSide;
      overheadCamSide = viewSide;
      activeCameraPreset = 'top';
      setActiveCamButton('btn-cam-top');
      setOverheadCameraForSide(viewSide, false);
      opponentFigure.setPlayerSide(playerColor, false);

      syncFloatingBadgeVisibility();
      renderer.shadowMap.needsUpdate = true;
      updateTurnUI();
      triggerLiveEvalUpdate();
      notifyConfigChange();
      maybeScheduleAIMove();
      return true;
    }

    let broadcastSpectateMode = false;
    let broadcastOrientation = null;
    let preBroadcastFen = null;

    function abandonToHome() {
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      if (openingCourseState.opponentTimer) {
        clearTimeout(openingCourseState.opponentTimer);
        openingCourseState.opponentTimer = null;
      }
      broadcastSpectateMode = false;
      broadcastOrientation = null;
      preBroadcastFen = null;
      openingCourseState.active = false;
      openingCourseState.courseId = null;
      openingCourseState.completed = false;
      sparringChecking = false;
      sparringPrompt = null;
      sparringRetryHint = null;
      cancelSparringDemo(false);
      sparringTimeline = [];
      sparringReviewPly = null;
      sparringReviewLiveSnap = null;
      sparringManualHintSq = null;
      sparringOpponentThreat = null;
      sparringShowThreatArrow = false;
      sparringQuietEvalInFlight = false;
      pendingLiveEvalAfterQuiet = false;
      sparringCheckToken += 1;
      aiSearchSeq++;
      aiThinking = false;
      stockfishAgent.notifyNewGame(aiElo);
      clearSquareHighlights();
      clearCheckmateSequence();
      selectedSquare = null;
      validMoves = [];
      inHomeScreen = true;
      viewingTrophyWall = false;
      updateClockDOM();
      smoothCameraTo(new THREE.Vector3(2.85, 2.75, 4.95), new THREE.Vector3(-1.35, 1.55, -0.35), 1.0);
      notifyConfigChange();
    }

    function setBroadcastPosition({
      fen,
      lastMoveUci = null,
      previewArrowUci = null,
      orientation = null,
      resetCamera = false,
    } = {}) {
      if (!fen) return false;
      const wasBroadcastMode = broadcastSpectateMode;
      if (!wasBroadcastMode) {
        preBroadcastFen = !inHomeScreen
          ? boardToFen(boardState, currentTurn, Math.floor(uciMoveHistory.length / 2) + 1)
          : null;
      }
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      if (openingCourseState.opponentTimer) {
        clearTimeout(openingCourseState.opponentTimer);
        openingCourseState.opponentTimer = null;
      }
      aiSearchSeq++;
      aiThinking = false;
      preMoveHighlightTask = null;
      activeMoveTweens.length = 0;
      clearCheckmateSequence();
      orbitControls.enabled = true;
      clearAllPieces();
      clearSquareHighlights();
      stoneDestruction.clear();
      magicVfx.clearTransient();
      magicVfx.setCheckHalo(null);

      selectedSquare = null;
      validMoves = [];
      lastBoardMove = null;
      isAnimatingMove = false;
      gameOver = false;
      viewingTrophyWall = false;
      inHomeScreen = false;
      openingCourseState.active = false;
      sparringPrompt = null;
      sparringRetryHint = null;
      sparringChecking = false;
      deliberateCandidate = null;
      visionDrillState.active = false;
      broadcastSpectateMode = true;

      const parts = String(fen).trim().split(/\s+/);
      const rows = (parts[0] || '').split('/');
      const turnStr = parts[1] === 'b' ? 'b' : 'w';
      const mapChar = { p: 'pawn', r: 'rook', n: 'knight', b: 'bishop', q: 'queen', k: 'king' };

      for (let r = 0; r < 8 && r < rows.length; r++) {
        let c = 0;
        for (const ch of rows[r]) {
          if (ch >= '1' && ch <= '8') {
            c += parseInt(ch, 10);
          } else {
            const type = mapChar[ch.toLowerCase()];
            if (type && c < 8) {
              const color = ch === ch.toUpperCase() ? 'w' : 'b';
              const inst = instantiatePiece(type, color, r, c);
              boardState[r][c] = inst;
              c++;
            }
          }
        }
      }

      currentTurn = turnStr;

      if (lastMoveUci && lastMoveUci.length >= 4) {
        const lm = uciToCoords(lastMoveUci);
        if (lm) {
          lastBoardMove = { fromR: lm.fromR, fromC: lm.fromC, toR: lm.toR, toC: lm.toC };
          addOtbHighlightRing(lm.fromR, lm.fromC, 0xf59e0b, 0.011, 0.095, 0.145);
          addOtbHighlightRing(lm.toR, lm.toC, 0xf59e0b, 0.013, 0.11, 0.165);
        }
      }

      if (previewArrowUci && previewArrowUci.length >= 4) {
        const pv = uciToCoords(previewArrowUci);
        if (pv) {
          addOtbHighlightRing(pv.fromR, pv.fromC, 0x10b981, 0.014, 0.105, 0.155);
          addOtbHighlightRing(pv.toR, pv.toC, 0x10b981, 0.015, 0.115, 0.17);
          addCoachArrow3D(pv.fromR, pv.fromC, pv.toR, pv.toC, 0x10b981, 0.02);
        }
      }

      const targetOrientation = orientation === 'b' ? 'b' : 'w';
      if (!wasBroadcastMode || resetCamera || broadcastOrientation !== targetOrientation) {
        broadcastOrientation = targetOrientation;
        playerColor = targetOrientation;
        playerCamSide = targetOrientation;
        overheadCamSide = targetOrientation;
        activeCameraPreset = 'top';
        setActiveCamButton('btn-cam-top');
        setBroadcastCameraForSide(targetOrientation, false);
        opponentFigure.setPlayerSide(targetOrientation, false);
      }

      syncFloatingBadgeVisibility();
      renderer.shadowMap.needsUpdate = true;
      notifyConfigChange();
      return true;
    }

    function exitBroadcastMode(returnToHome = true) {
      broadcastSpectateMode = false;
      broadcastOrientation = null;
      clearSquareHighlights();
      if (returnToHome) {
        abandonToHome();
      } else {
        const savedFen = preBroadcastFen;
        preBroadcastFen = null;
        if (savedFen) {
          loadFenPosition(savedFen, playerColor, null);
        } else {
          setOverheadCameraForSide(playerColor === 'b' ? 'b' : 'w', false);
          notifyConfigChange();
        }
      }
      return true;
    }

    function continueBroadcastIntoSparring(fen, side = null) {
      broadcastSpectateMode = false;
      sparringMode = true;
      sparringPrompt = null;
      sparringRetryHint = null;
      sparringChecking = false;
      try {
        localStorage.setItem('wizard_chess_sparring_mode', '1');
      } catch (e) {}
      const turnInFen = String(fen || '').trim().split(/\s+/)[1] === 'b' ? 'b' : 'w';
      const chosenSide = side === 'w' || side === 'b' ? side : turnInFen;
      return loadFenPosition(fen, chosenSide, null);
    }

    // =========================================================================
    // Legal Chess Move Generation (Including Check Filtering)
    // =========================================================================
    function getPseudoMovesForPiece(r, c, board = boardState) {
      const piece = board[r][c];
      if (!piece) return [];
      const moves = [];
      const { type, color } = piece;
      const dir = color === 'w' ? -1 : 1;

      const inBounds = (nr, nc) => nr >= 0 && nr < 8 && nc >= 0 && nc < 8;
      const addMove = (nr, nc) => {
        if (!inBounds(nr, nc)) return false;
        const target = board[nr][nc];
        if (!target) {
          moves.push({ r: nr, c: nc, capture: false });
          return true;
        } else if (target.color !== color) {
          moves.push({ r: nr, c: nc, capture: true });
          return false;
        }
        return false;
      };

      if (type === 'pawn') {
        if (inBounds(r + dir, c) && !board[r + dir][c]) {
          moves.push({ r: r + dir, c, capture: false });
          const startRow = color === 'w' ? 6 : 1;
          if (r === startRow && !board[r + dir * 2][c]) {
            moves.push({ r: r + dir * 2, c, capture: false });
          }
        }
        for (const dc of [-1, 1]) {
          if (inBounds(r + dir, c + dc)) {
            const target = board[r + dir][c + dc];
            if (target && target.color !== color) {
              moves.push({ r: r + dir, c: c + dc, capture: true });
            }
          }
        }
      } else if (type === 'knight') {
        const jumps = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
        for (const [dr, dc] of jumps) addMove(r + dr, c + dc);
      } else if (type === 'king') {
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dr !== 0 || dc !== 0) addMove(r + dr, c + dc);
          }
        }
      } else {
        const dirs = [];
        if (type === 'rook' || type === 'queen') dirs.push([-1,0],[1,0],[0,-1],[0,1]);
        if (type === 'bishop' || type === 'queen') dirs.push([-1,-1],[-1,1],[1,-1],[1,1]);
        for (const [dr, dc] of dirs) {
          for (let step = 1; step < 8; step++) {
            if (!addMove(r + dr * step, c + dc * step)) break;
          }
        }
      }
      return moves;
    }

    function isKingInCheck(color, board = boardState) {
      let kingR = -1;
      let kingC = -1;
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const p = board[r][c];
          if (p && p.color === color && p.type === 'king') {
            kingR = r;
            kingC = c;
            break;
          }
        }
      }
      if (kingR === -1) return true;
      const oppColor = color === 'w' ? 'b' : 'w';
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const p = board[r][c];
          if (p && p.color === oppColor) {
            const oppMoves = getPseudoMovesForPiece(r, c, board);
            if (oppMoves.some((m) => m.r === kingR && m.c === kingC)) {
              return true;
            }
          }
        }
      }
      return false;
    }

    function getLegalMovesForPiece(r, c) {
      const piece = boardState[r][c];
      if (!piece) return [];
      const pseudo = getPseudoMovesForPiece(r, c, boardState);
      const legal = [];
      for (const m of pseudo) {
        const savedTarget = boardState[m.r][m.c];
        boardState[m.r][m.c] = piece;
        boardState[r][c] = null;
        const inCheck = isKingInCheck(piece.color, boardState);
        boardState[r][c] = piece;
        boardState[m.r][m.c] = savedTarget;
        if (!inCheck) legal.push(m);
      }

      // Castling (Kingside O-O to c=6, Queenside O-O-O to c=2)
      const homeRow = piece.color === 'w' ? 7 : 0;
      if (
        piece.type === 'king' &&
        !piece.hasMoved &&
        r === homeRow &&
        c === 4 &&
        !isKingInCheck(piece.color, boardState)
      ) {
        // Kingside (O-O: King e->g [4->6], Rook h->f [7->5])
        const kRook = boardState[homeRow][7];
        if (
          kRook &&
          kRook.type === 'rook' &&
          kRook.color === piece.color &&
          !kRook.hasMoved &&
          !boardState[homeRow][5] &&
          !boardState[homeRow][6]
        ) {
          boardState[homeRow][5] = piece;
          boardState[homeRow][4] = null;
          const checkF = isKingInCheck(piece.color, boardState);
          boardState[homeRow][6] = piece;
          boardState[homeRow][5] = null;
          const checkG = isKingInCheck(piece.color, boardState);
          boardState[homeRow][4] = piece;
          boardState[homeRow][6] = null;
          if (!checkF && !checkG) {
            legal.push({ r: homeRow, c: 6, capture: false, castle: 'k', rookFromC: 7, rookToC: 5 });
          }
        }
        // Queenside (O-O-O: King e->c [4->2], Rook a->d [0->3])
        const qRook = boardState[homeRow][0];
        if (
          qRook &&
          qRook.type === 'rook' &&
          qRook.color === piece.color &&
          !qRook.hasMoved &&
          !boardState[homeRow][1] &&
          !boardState[homeRow][2] &&
          !boardState[homeRow][3]
        ) {
          boardState[homeRow][3] = piece;
          boardState[homeRow][4] = null;
          const checkD = isKingInCheck(piece.color, boardState);
          boardState[homeRow][2] = piece;
          boardState[homeRow][3] = null;
          const checkC = isKingInCheck(piece.color, boardState);
          boardState[homeRow][4] = piece;
          boardState[homeRow][2] = null;
          if (!checkD && !checkC) {
            legal.push({ r: homeRow, c: 2, capture: false, castle: 'q', rookFromC: 0, rookToC: 3 });
          }
        }
      }

      return legal;
    }

    function getAllLegalMoves(color) {
      const all = [];
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const p = boardState[r][c];
          if (p && p.color === color) {
            const moves = getLegalMovesForPiece(r, c);
            for (const m of moves) {
              all.push({ fromR: r, fromC: c, toR: m.r, toC: m.c, capture: m.capture });
            }
          }
        }
      }
      return all;
    }

    // =========================================================================
    // Square Highlights
    // =========================================================================
    function clearSquareHighlights() {
      while (squareHighlightsGroup.children.length > 0) {
        squareHighlightsGroup.remove(squareHighlightsGroup.children[0]);
      }
      magicVfx.hideSelectionRune();
    }

    function boardColToPan(col) {
      const normalized = ((Number(col) || 0) - 3.5) / 3.5;
      return (playerColor === 'b' ? -normalized : normalized) * 0.36;
    }

    function showSquareHighlights(r, c, moves) {
      clearSquareHighlights();
      const selGeo = new THREE.RingGeometry(0.115, 0.155, 32);
      selGeo.rotateX(-Math.PI / 2);
      const selMat = new THREE.MeshBasicMaterial({ color: 0xf5d76e, side: THREE.DoubleSide });
      const selMesh = new THREE.Mesh(selGeo, selMat);
      const selPos = boardToWorld(r, c);
      selMesh.position.set(selPos.x, BOARD_SURFACE_Y + 0.01, selPos.z);
      squareHighlightsGroup.add(selMesh);
      const selPiece = boardState[r]?.[c];
      magicVfx.showSelectionRune(selPos, selPiece?.color === 'b' ? 'b' : 'w');
      wizardAudio.playSelect(selPiece?.type || 'pawn', boardColToPan(c));

      // Tournament Focus Mode hides legal move dots and capture hints for authentic OTB calculation
      if (tournamentFocusMode) return;

      for (const m of moves) {
        const pos = boardToWorld(m.r, m.c);
        if (m.capture) {
          const capGeo = new THREE.RingGeometry(0.12, 0.16, 32);
          capGeo.rotateX(-Math.PI / 2);
          const capMat = new THREE.MeshBasicMaterial({ color: 0xe63946, side: THREE.DoubleSide });
          const capMesh = new THREE.Mesh(capGeo, capMat);
          capMesh.position.set(pos.x, BOARD_SURFACE_Y + 0.012, pos.z);
          squareHighlightsGroup.add(capMesh);
        } else {
          const dotGeo = new THREE.CircleGeometry(0.06, 24);
          dotGeo.rotateX(-Math.PI / 2);
          const dotMat = new THREE.MeshBasicMaterial({
            color: 0x4ea8de,
            transparent: true,
            opacity: 0.85,
            side: THREE.DoubleSide
          });
          const dotMesh = new THREE.Mesh(dotGeo, dotMat);
          dotMesh.position.set(pos.x, BOARD_SURFACE_Y + 0.01, pos.z);
          squareHighlightsGroup.add(dotMesh);
        }
      }
    }

    function addOtbHighlightRing(r, c, colorHex, yOffset = 0.012, innerR = 0.115, outerR = 0.162) {
      const geo = new THREE.RingGeometry(innerR, outerR, 32);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(geo, mat);
      const pos = boardToWorld(r, c);
      mesh.position.set(pos.x, BOARD_SURFACE_Y + yOffset, pos.z);
      squareHighlightsGroup.add(mesh);
    }

    // Phase 4A: Elevated flat 3D coaching arrow rendered cleanly inside squareHighlightsGroup
    function addCoachArrow3D(fromR, fromC, toR, toC, colorHex = 0x10b981, yOffset = 0.018) {
      const p0 = boardToWorld(fromR, fromC);
      const p1 = boardToWorld(toR, toC);
      const dx = p1.x - p0.x;
      const dz = p1.z - p0.z;
      const totalLen = Math.hypot(dx, dz);
      if (totalLen < 0.05) return;

      const headLen = Math.min(0.16, totalLen * 0.36);
      const headWidth = 0.135;
      const shaftWidth = 0.048;
      const startInset = 0.06;
      const shaftLen = Math.max(0.03, totalLen - headLen - startInset);

      const group = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide
      });

      // Shaft along +X in local group space, rotated onto XZ plane
      const shaftGeo = new THREE.PlaneGeometry(shaftLen, shaftWidth);
      shaftGeo.rotateX(-Math.PI / 2);
      const shaftMesh = new THREE.Mesh(shaftGeo, mat);
      shaftMesh.position.set(startInset + shaftLen / 2, 0, 0);
      group.add(shaftMesh);

      // Triangular arrowhead pointing along +X
      const headShape = new THREE.Shape();
      headShape.moveTo(startInset + shaftLen + headLen, 0);
      headShape.lineTo(startInset + shaftLen, headWidth / 2);
      headShape.lineTo(startInset + shaftLen, -headWidth / 2);
      headShape.closePath();
      const headGeo = new THREE.ShapeGeometry(headShape);
      headGeo.rotateX(-Math.PI / 2);
      const headMesh = new THREE.Mesh(headGeo, mat);
      group.add(headMesh);

      const angle = Math.atan2(-dz, dx);
      group.position.set(p0.x, BOARD_SURFACE_Y + yOffset, p0.z);
      group.rotation.y = angle;
      squareHighlightsGroup.add(group);
    }

    function cancelSparringDemo(restore = true) {
      for (const tid of sparringDemoTimers) {
        clearTimeout(tid);
      }
      sparringDemoTimers = [];
      if (!sparringDemoActive) return;
      sparringDemoActive = false;
      sparringDemoStepLabel = '';
      const snap = sparringDemoSnap;
      sparringDemoSnap = null;
      if (restore) {
        if (sparringReviewPly !== null) {
          renderReviewBoardAtPly(sparringReviewPly);
        } else if (snap) {
          restoreBoardSnapshot(snap);
          renderSparringHighlights();
        }
      }
      notifyConfigChange();
    }

    function renderSparringHighlights() {
      clearSquareHighlights();
      if (sparringDemoActive) return;

      if (sparringReviewPly !== null) {
        const entry = sparringReviewPly >= 1 ? sparringTimeline[sparringReviewPly - 1] : null;
        if (!entry) return;
        if (entry.decision && entry.decision.triggered) {
          const fromRc = algebraicToRc(entry.decision.bestFromSq);
          const toRc = algebraicToRc(entry.decision.bestToSq);
          const dangerRc = entry.decision.dangerSquare ? algebraicToRc(entry.decision.dangerSquare) : null;
          if (fromRc) addOtbHighlightRing(fromRc.r, fromRc.c, 0x10b981, 0.013, 0.105, 0.155);
          if (toRc) addOtbHighlightRing(toRc.r, toRc.c, 0x10b981, 0.014, 0.112, 0.168);
          if (fromRc && toRc) addCoachArrow3D(fromRc.r, fromRc.c, toRc.r, toRc.c, 0x10b981, 0.019);
          if (entry.decision.refutationFirstUci && entry.decision.refutationFirstUci.length >= 4) {
            const refCoords = uciToCoords(entry.decision.refutationFirstUci);
            if (refCoords) {
              addOtbHighlightRing(refCoords.toR, refCoords.toC, 0xf43f5e, 0.015, 0.118, 0.176);
              addCoachArrow3D(refCoords.fromR, refCoords.fromC, refCoords.toR, refCoords.toC, 0xf43f5e, 0.022);
            }
          } else if (dangerRc) {
            addOtbHighlightRing(dangerRc.r, dangerRc.c, 0xf43f5e, 0.015, 0.118, 0.176);
          }
        } else if (entry.uci && entry.uci.length >= 4) {
          const mvCoords = uciToCoords(entry.uci);
          if (mvCoords) {
            addOtbHighlightRing(mvCoords.fromR, mvCoords.fromC, 0xd4af37, 0.012, 0.102, 0.152);
            addOtbHighlightRing(mvCoords.toR, mvCoords.toC, 0xd4af37, 0.014, 0.112, 0.168);
          }
        }
        return;
      }

      if (sparringShowThreatArrow && sparringOpponentThreat && !sparringPrompt) {
        const tUci = sparringOpponentThreat.threatUci;
        if (tUci && tUci.length >= 4) {
          const tCoords = uciToCoords(tUci);
          if (tCoords) {
            addOtbHighlightRing(tCoords.fromR, tCoords.fromC, 0xf43f5e, 0.013, 0.105, 0.155);
            addOtbHighlightRing(tCoords.toR, tCoords.toC, 0xf43f5e, 0.015, 0.114, 0.172);
            addCoachArrow3D(tCoords.fromR, tCoords.fromC, tCoords.toR, tCoords.toC, 0xf43f5e, 0.02);
          }
        }
        if (sparringOpponentThreat.targetSquare) {
          const dRc = algebraicToRc(sparringOpponentThreat.targetSquare);
          if (dRc) addOtbHighlightRing(dRc.r, dRc.c, 0xef4444, 0.016, 0.12, 0.178);
        }
        return;
      }

      if (sparringManualHintSq && !sparringPrompt) {
        const hRc = algebraicToRc(sparringManualHintSq);
        if (hRc) addOtbHighlightRing(hRc.r, hRc.c, 0xf59e0b, 0.014, 0.112, 0.168);
        return;
      }

      const activeCue = sparringPrompt
        ? {
            stage: sparringPrompt.stage,
            fromSq: sparringPrompt.decision.bestFromSq,
            toSq: sparringPrompt.decision.bestToSq,
            dangerSq: sparringPrompt.decision.dangerSquare,
            refutationUci: sparringPrompt.decision.refutationFirstUci
          }
        : sparringRetryHint;
      if (!activeCue) return;
      const fromRc = algebraicToRc(activeCue.fromSq);
      const toRc = algebraicToRc(activeCue.toSq);
      const dangerRc = activeCue.dangerSq ? algebraicToRc(activeCue.dangerSq) : null;

      if (activeCue.stage === 1) {
        if (fromRc) addOtbHighlightRing(fromRc.r, fromRc.c, 0xf59e0b, 0.014, 0.112, 0.168);
        if (dangerRc && (!fromRc || dangerRc.r !== fromRc.r || dangerRc.c !== fromRc.c)) {
          addOtbHighlightRing(dangerRc.r, dangerRc.c, 0xf43f5e, 0.015, 0.115, 0.172);
        }
      } else if (activeCue.stage >= 2) {
        // Green: recommended best move
        if (fromRc) addOtbHighlightRing(fromRc.r, fromRc.c, 0x10b981, 0.013, 0.105, 0.155);
        if (toRc) addOtbHighlightRing(toRc.r, toRc.c, 0x10b981, 0.014, 0.112, 0.168);
        if (fromRc && toRc) addCoachArrow3D(fromRc.r, fromRc.c, toRc.r, toRc.c, 0x10b981, 0.019);

        // Red: opponent's punishment refutation move & danger square
        if (activeCue.refutationUci && activeCue.refutationUci.length >= 4) {
          const refCoords = uciToCoords(activeCue.refutationUci);
          if (refCoords) {
            addOtbHighlightRing(refCoords.toR, refCoords.toC, 0xf43f5e, 0.015, 0.118, 0.176);
            addCoachArrow3D(refCoords.fromR, refCoords.fromC, refCoords.toR, refCoords.toC, 0xf43f5e, 0.022);
          }
        } else if (dangerRc) {
          addOtbHighlightRing(dangerRc.r, dangerRc.c, 0xf43f5e, 0.015, 0.118, 0.176);
        }
      }
    }

    function renderOpeningCourseHighlights() {
      clearSquareHighlights();
      if (!openingCourseState.active || openingCourseState.completed || !openingCourseState.expectedUci) return;
      const coords = uciToCoords(openingCourseState.expectedUci);
      if (!coords) return;
      if (openingCourseState.hintRevealed || openingCourseState.mistakesOnStep >= 2) {
        addOtbHighlightRing(coords.fromR, coords.fromC, 0x10b981, 0.013, 0.105, 0.155);
        addOtbHighlightRing(coords.toR, coords.toC, 0x10b981, 0.014, 0.112, 0.168);
        addCoachArrow3D(coords.fromR, coords.fromC, coords.toR, coords.toC, 0x10b981, 0.019);
      } else if (openingCourseState.mistakesOnStep === 1) {
        addOtbHighlightRing(coords.fromR, coords.fromC, 0xf59e0b, 0.014, 0.112, 0.168);
      }
    }

    function recordTimelineDecision(ply, decision, verifiedDeep = false) {
      const idx = ply - 1;
      const entry = sparringTimeline[idx];
      if (!entry || entry.ply !== ply || entry.uci !== decision.playedUci) return;
      entry.decision = decision;
      entry.verifiedDeep = Boolean(verifiedDeep);
    }

    function runSparringMoveCheck({ fenBefore, uciHistoryBefore, playedUci, fenAfter, ply }) {
      const myToken = ++sparringCheckToken;
      const isQuietMode = sparringIntervention === 'quiet';
      const isBlunderOnlyMode = sparringIntervention === 'blunder_only';
      sparringOpponentThreat = null;
      sparringShowThreatArrow = false;
      sparringManualHintSq = null;

      if (isQuietMode) {
        // Quiet Pull-First mode: NEVER block AI reply or show a blocking spinner!
        // Keep evalWorker reserved for this quick check so AI's reply doesn't cancel our blunder dot.
        sparringChecking = false;
        sparringQuietEvalInFlight = true;
        pendingLiveEvalAfterQuiet = false;
        notifyConfigChange();
        maybeScheduleAIMove();
      } else {
        sparringChecking = true;
        sparringQuietEvalInFlight = false;
        notifyConfigChange();
      }

      const finishQuietEvalAndFlush = () => {
        if (!isQuietMode) return;
        sparringQuietEvalInFlight = false;
        const shouldFlush = pendingLiveEvalAfterQuiet || currentTurn === playerColor;
        pendingLiveEvalAfterQuiet = false;
        if (shouldFlush && !gameOver) {
          triggerLiveEvalUpdate();
        }
      };

      const bookExempt = isOpeningBookExempt(uciHistoryBefore, playedUci, OPENING_LINES);
      if (bookExempt) {
        sparringChecking = false;
        if (sparringRetryHint) {
          sparringRetryHint = null;
          sparringStats.selfCorrected += 1;
          sparringPraiseSeq += 1;
          sparringPraise = {
            textZh: '精准走入开局主线！',
            textEn: 'Solid book move!',
            seq: sparringPraiseSeq
          };
        }
        sparringQuietEvalInFlight = false;
        pendingLiveEvalAfterQuiet = false;
        triggerLiveEvalUpdate();
        notifyConfigChange();
        if (!isQuietMode) maybeScheduleAIMove();
        return;
      }

      const candidatesPromise =
        sparringPreEval && sparringPreEval.fen === fenBefore && sparringPreEval.candidates.length > 0
          ? Promise.resolve(sparringPreEval.candidates)
          : stockfishAgent.evaluatePositionMultiPv(fenBefore, 10, 210, 3);

      candidatesPromise
        .then(async (candidates) => {
          if (myToken !== sparringCheckToken || gameOver || !sparringMode || openingCourseState.active) {
            sparringChecking = false;
            finishQuietEvalAndFlush();
            notifyConfigChange();
            return;
          }
          if (!candidates || candidates.length === 0) {
            sparringChecking = false;
            if (isQuietMode) {
              finishQuietEvalAndFlush();
            } else {
              triggerLiveEvalUpdate();
              maybeScheduleAIMove();
            }
            notifyConfigChange();
            return;
          }

          let playedEvalAfterMoverView = null;
          const inCandidates = candidates.find((c) => c.uci === playedUci);
          const hasCandidateRefutation = Boolean(inCandidates && inCandidates.pv && inCandidates.pv.length > 1);

          if ((!inCandidates || !hasCandidateRefutation) && candidates[0].uci !== playedUci) {
            const afterEval = await stockfishAgent.evaluatePositionLive(fenAfter, 9, 145);
            if (myToken !== sparringCheckToken) {
              finishQuietEvalAndFlush();
              return;
            }
            if (afterEval) {
              playedEvalAfterMoverView = {
                cp: -afterEval.cp,
                isMate: afterEval.isMate,
                mateIn: typeof afterEval.mateIn === 'number' ? -afterEval.mateIn : undefined,
                bestMove: afterEval.bestMove,
                pv: afterEval.pv || (afterEval.bestMove ? [afterEval.bestMove] : [])
              };
            }
          }

          const decision = evaluateSparringMove({
            fenBefore,
            playedUci,
            bestCandidates: candidates,
            playedEvalAfterMoverView,
            strictness: sparringStrictness,
            bookExempt: false,
            userElo: aiElo
          });

          // Always record the evaluated decision onto the timeline so Prev/Next review has rich Grandmaster data!
          recordTimelineDecision(ply, decision, false);
          sparringChecking = false;

          const shouldInterruptLive = shouldInterruptAfterMove(sparringIntervention, decision);

          if (shouldInterruptLive) {
            sparringPrompt = {
              stage: 1,
              decision,
              fenBefore,
              fenAfter,
              ply,
              savedToVault: false,
              verifiedDeep: false
            };
            sparringStats.prompts += 1;
            renderSparringHighlights();
            wizardAudio.playSelect('bishop', 0);
            notifyConfigChange();

            // P0 Deep Verification (depth 12) in background: refines refutation PV & eliminates shallow false positives
            (async () => {
              try {
                const deepBefore = await stockfishAgent.evaluatePositionMultiPv(fenBefore, 12, 320, 3);
                if (myToken !== sparringCheckToken || !sparringPrompt || sparringDemoActive) return;
                const deepAfter = await stockfishAgent.evaluatePositionLive(fenAfter, 11, 260);
                if (myToken !== sparringCheckToken || !sparringPrompt || sparringDemoActive) return;
                if (!deepBefore || deepBefore.length === 0 || !deepAfter) return;

                const deepPlayedEval = {
                  cp: -deepAfter.cp,
                  isMate: deepAfter.isMate,
                  mateIn: typeof deepAfter.mateIn === 'number' ? -deepAfter.mateIn : undefined,
                  bestMove: deepAfter.bestMove,
                  pv: deepAfter.pv || (deepAfter.bestMove ? [deepAfter.bestMove] : [])
                };
                const deepDecision = evaluateSparringMove({
                  fenBefore,
                  playedUci,
                  bestCandidates: deepBefore,
                  playedEvalAfterMoverView: deepPlayedEval,
                  strictness: sparringStrictness,
                  bookExempt: false,
                  userElo: aiElo
                });

                recordTimelineDecision(ply, deepDecision, true);

                if (!deepDecision.triggered || (isBlunderOnlyMode && deepDecision.severity !== 'blunder')) {
                  sparringPrompt = null;
                  clearSquareHighlights();
                  triggerLiveEvalUpdate();
                  notifyConfigChange();
                  maybeScheduleAIMove();
                  return;
                }

                sparringPrompt = {
                  ...sparringPrompt,
                  decision: deepDecision,
                  verifiedDeep: true
                };
                renderSparringHighlights();
                notifyConfigChange();
              } catch {
                // Keep initial depth-10 coaching decision cleanly
              }
            })();
            return;
          }

          if (sparringRetryHint) {
            sparringRetryHint = null;
            sparringStats.selfCorrected += 1;
            sparringPraiseSeq += 1;
            sparringPraise = {
              textZh: `干得漂亮！${decision.playedSan} 比刚才强多了。`,
              textEn: `Great find! ${decision.playedSan} is much stronger.`,
              seq: sparringPraiseSeq
            };
            wizardAudio.playSelect('queen', 0);
          } else if (!isQuietMode && candidates[0].uci === playedUci) {
            sparringPraiseSeq += 1;
            sparringPraise = {
              textZh: `最佳选择 · ${decision.playedSan}`,
              textEn: `Best move · ${decision.playedSan}`,
              seq: sparringPraiseSeq
            };
          }

          if (sparringReviewPly === ply) {
            renderSparringHighlights();
          }
          notifyConfigChange();
          if (isQuietMode) {
            finishQuietEvalAndFlush();
          } else {
            triggerLiveEvalUpdate();
            maybeScheduleAIMove();
          }
        })
        .catch(() => {
          if (myToken !== sparringCheckToken) return;
          sparringChecking = false;
          notifyConfigChange();
          if (isQuietMode) {
            finishQuietEvalAndFlush();
          } else {
            triggerLiveEvalUpdate();
            maybeScheduleAIMove();
          }
        });
    }

    function applyDemoFenTo3DBoard(fen, arrowUci, arrowColorHex) {
      const sim = new Chess(fen);
      clearAllPieces();
      clearSquareHighlights();
      const b = sim.board();
      const mapType = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const cell = b[r][c];
          if (cell) {
            const inst = instantiatePiece(mapType[cell.type], cell.color, r, c);
            inst.hasMoved = true;
            boardState[r][c] = inst;
          }
        }
      }
      renderer.shadowMap.needsUpdate = true;
      if (arrowUci && arrowUci.length >= 4) {
        const coords = uciToCoords(arrowUci);
        if (coords) {
          addOtbHighlightRing(coords.fromR, coords.fromC, arrowColorHex, 0.013, 0.105, 0.155);
          addOtbHighlightRing(coords.toR, coords.toC, arrowColorHex, 0.015, 0.118, 0.176);
          addCoachArrow3D(coords.fromR, coords.fromC, coords.toR, coords.toC, arrowColorHex, 0.022);
        }
      }
    }

    function renderReviewBoardAtPly(targetPly) {
      if (targetPly === 0) {
        const startFen =
          (sparringTimeline[0] && sparringTimeline[0].fenBefore) ||
          currentStartFen ||
          'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
        applyDemoFenTo3DBoard(startFen, null, 0xd4af37);
        return;
      }
      const entry = sparringTimeline[targetPly - 1];
      if (!entry) return;
      applyDemoFenTo3DBoard(entry.fenAfter, null, 0xd4af37);
      renderSparringHighlights();
    }

    function sparringStepToPly(targetPly) {
      if (inHomeScreen || viewingTrophyWall || broadcastSpectateMode || openingCourseState.active) return false;
      if (isAnimatingMove || sparringPrompt) return false;
      const maxPly = sparringTimeline.length;
      if (maxPly === 0) return false;
      const clamped = Math.max(0, Math.min(maxPly, Math.trunc(targetPly)));

      cancelSparringDemo(false);
      if (sparringReviewPly === null) {
        if (aiTimer) {
          clearTimeout(aiTimer);
          aiTimer = null;
        }
        sparringReviewLiveSnap = captureBoardSnapshot();
      }
      sparringReviewPly = clamped;
      renderReviewBoardAtPly(clamped);
      wizardAudio.playSelect('pawn', 0);
      notifyConfigChange();
      return true;
    }

    function sparringStepBack() {
      const maxPly = sparringTimeline.length;
      if (maxPly === 0 || isAnimatingMove || sparringPrompt) return false;
      if (sparringReviewPly === null) {
        // Smart entry: if latest ply is the player's own move with a flagged mistake, inspect it first;
        // otherwise step back 1 ply from live to the previous move (typically the player's last move).
        const lastEntry = sparringTimeline[maxPly - 1];
        if (lastEntry && lastEntry.moverColor === playerColor && lastEntry.decision?.triggered) {
          return sparringStepToPly(maxPly);
        }
        return sparringStepToPly(Math.max(0, maxPly - 1));
      }
      if (sparringReviewPly <= 0) return false;
      return sparringStepToPly(sparringReviewPly - 1);
    }

    function sparringStepForward() {
      const maxPly = sparringTimeline.length;
      if (sparringReviewPly === null || isAnimatingMove || sparringPrompt) return false;
      if (sparringReviewPly >= maxPly) {
        return sparringExitReview();
      }
      const nextPly = sparringReviewPly + 1;
      if (nextPly >= maxPly) {
        const lastEntry = sparringTimeline[maxPly - 1];
        if (!lastEntry?.decision?.triggered) {
          return sparringExitReview();
        }
      }
      return sparringStepToPly(nextPly);
    }

    function sparringExitReview() {
      if (sparringReviewPly === null) return false;
      cancelSparringDemo(false);
      const snap = sparringReviewLiveSnap;
      sparringReviewPly = null;
      sparringReviewLiveSnap = null;
      if (snap) {
        restoreBoardSnapshot(snap);
      }
      renderSparringHighlights();
      notifyConfigChange();
      maybeScheduleAIMove();
      return true;
    }

    function sparringRetryFromReview() {
      if (sparringReviewPly === null || sparringReviewPly < 1 || isAnimatingMove) return false;
      const targetPly = sparringReviewPly;
      const histEntry = moveHistory[targetPly - 1];
      const tlEntry = sparringTimeline[targetPly - 1];
      if (!histEntry || !histEntry.snapshot) return false;

      cancelSparringDemo(false);
      const retryCue =
        tlEntry && tlEntry.decision && tlEntry.decision.triggered
          ? {
              stage: 1,
              fromSq: tlEntry.decision.bestFromSq,
              toSq: tlEntry.decision.bestToSq,
              dangerSq: tlEntry.decision.dangerSquare,
              refutationUci: tlEntry.decision.refutationFirstUci
            }
          : null;

      // Truncate history cleanly back to BEFORE targetPly
      moveHistory.length = targetPly - 1;
      sparringTimeline.length = targetPly - 1;
      sparringReviewPly = null;
      sparringReviewLiveSnap = null;
      sparringPrompt = null;
      sparringOpponentThreat = null;
      sparringShowThreatArrow = false;
      sparringLastOppMove = null;
      sparringManualHintSq = null;
      sparringCheckToken += 1;

      restoreBoardSnapshot(histEntry.snapshot);
      sparringRetryHint = retryCue;
      renderSparringHighlights();
      wizardAudio.playSelect('knight', 0);
      triggerLiveEvalUpdate();
      notifyConfigChange();
      maybeScheduleAIMove();
      return true;
    }

    function sparringRevealLiveHint() {
      if (sparringPrompt || sparringReviewPly !== null || isAnimatingMove) return false;
      if (!sparringPreEval || !sparringPreEval.candidates || sparringPreEval.candidates.length === 0) {
        return false;
      }
      const bestUci = sparringPreEval.candidates[0].uci;
      if (!bestUci || bestUci.length < 4) return false;
      const fromSq = bestUci.slice(0, 2);
      sparringManualHintSq = sparringManualHintSq === fromSq ? null : fromSq;
      sparringShowThreatArrow = false;
      renderSparringHighlights();
      wizardAudio.playSelect('bishop', 0);
      notifyConfigChange();
      return Boolean(sparringManualHintSq);
    }

    function sparringDemoRefutation() {
      if (isAnimatingMove) return false;
      const activeReviewEntry =
        sparringReviewPly !== null && sparringReviewPly >= 1
          ? sparringTimeline[sparringReviewPly - 1]
          : null;
      const source = sparringPrompt
        ? { fenAfter: sparringPrompt.fenAfter, decision: sparringPrompt.decision }
        : activeReviewEntry && activeReviewEntry.decision
        ? { fenAfter: activeReviewEntry.fenAfter, decision: activeReviewEntry.decision }
        : null;
      if (!source || !source.decision) return false;
      const pv = source.decision.refutationPvUci || [];
      if (pv.length === 0) return false;
      if (sparringDemoActive) {
        cancelSparringDemo(true);
        return true;
      }

      const snap = sparringReviewPly === null ? captureBoardSnapshot() : null;
      sparringDemoSnap = snap;
      sparringDemoActive = true;
      if (sparringPrompt) {
        sparringPrompt = { ...sparringPrompt, stage: 2 };
      }

      const sim = new Chess(source.fenAfter);
      const steps = [];
      for (let i = 0; i < Math.min(3, pv.length); i++) {
        const uci = pv[i];
        try {
          const mv = sim.move({
            from: uci.slice(0, 2),
            to: uci.slice(2, 4),
            promotion: uci.length >= 5 ? uci[4] : undefined
          });
          if (!mv) break;
          steps.push({
            uci,
            san: mv.san,
            fen: sim.fen(),
            isOpp: mv.color !== playerColor
          });
        } catch {
          break;
        }
      }

      if (steps.length === 0) {
        sparringDemoActive = false;
        sparringDemoSnap = null;
        return false;
      }

      notifyConfigChange();
      steps.forEach((step, idx) => {
        const tid = setTimeout(() => {
          if (!sparringDemoActive) return;
          sparringDemoStepLabel = `${idx + 1}/${steps.length} · ${step.isOpp ? (uiLocale === 'en' ? 'Opponent' : '对手') : (uiLocale === 'en' ? 'Forced reply' : '被动应对')} ${step.san}`;
          applyDemoFenTo3DBoard(step.fen, step.uci, step.isOpp ? 0xf43f5e : 0xf59e0b);
          wizardAudio.playSelect(step.isOpp ? 'rook' : 'pawn', 0);
          notifyConfigChange();
        }, idx * 950 + 80);
        sparringDemoTimers.push(tid);
      });

      const restoreTid = setTimeout(() => {
        cancelSparringDemo(true);
      }, steps.length * 950 + 1350);
      sparringDemoTimers.push(restoreTid);
      return true;
    }

    function sparringRetryMove() {
      if (!sparringPrompt || isAnimatingMove) return false;
      cancelSparringDemo(true);
      const cue = {
        stage: sparringPrompt.stage,
        fromSq: sparringPrompt.decision.bestFromSq,
        toSq: sparringPrompt.decision.bestToSq,
        dangerSq: sparringPrompt.decision.dangerSquare,
        refutationUci: sparringPrompt.decision.refutationFirstUci
      };
      const lastEntry = moveHistory.pop();
      sparringTimeline.pop();
      sparringPrompt = null;
      if (lastEntry && lastEntry.snapshot) {
        restoreBoardSnapshot(lastEntry.snapshot);
      }
      sparringRetryHint = cue;
      renderSparringHighlights();
      wizardAudio.playSelect('knight', 0);
      notifyConfigChange();
      return true;
    }

    function sparringRevealBest() {
      if (!sparringPrompt) return false;
      sparringPrompt = { ...sparringPrompt, stage: 2 };
      renderSparringHighlights();
      wizardAudio.playSelect('bishop', 0);
      notifyConfigChange();
      return true;
    }

    function sparringAcceptBest() {
      if (!sparringPrompt || isAnimatingMove) return false;
      cancelSparringDemo(true);
      const bestUci = sparringPrompt.decision.bestUci;
      const coords = uciToCoords(bestUci);
      if (!coords) return false;
      const lastEntry = moveHistory.pop();
      sparringTimeline.pop();
      sparringPrompt = null;
      sparringRetryHint = null;
      sparringStats.acceptedBest += 1;
      if (lastEntry && lastEntry.snapshot) {
        restoreBoardSnapshot(lastEntry.snapshot);
      }
      executeChessMove(coords.fromR, coords.fromC, coords.toR, coords.toC, {
        fromSparringAccept: true,
        promotion: coords.promo || 'queen'
      });
      notifyConfigChange();
      return true;
    }

    function sparringKeepMove() {
      if (!sparringPrompt) return false;
      cancelSparringDemo(true);
      sparringPrompt = null;
      sparringRetryHint = null;
      clearSquareHighlights();
      triggerLiveEvalUpdate();
      notifyConfigChange();
      maybeScheduleAIMove();
      return true;
    }

    function sparringMarkSavedToVault(plyOpt = null) {
      if (typeof plyOpt === 'number' && plyOpt >= 1 && sparringTimeline[plyOpt - 1]) {
        const entry = sparringTimeline[plyOpt - 1];
        if (!entry.savedToVault) {
          entry.savedToVault = true;
          sparringStats.savedMistakes += 1;
        }
      }
      if (sparringPrompt && !sparringPrompt.savedToVault && (plyOpt === null || sparringPrompt.ply === plyOpt)) {
        sparringPrompt = { ...sparringPrompt, savedToVault: true };
        if (typeof plyOpt !== 'number') sparringStats.savedMistakes += 1;
      }
      notifyConfigChange();
      return true;
    }

    function sparringToggleThreatArrow() {
      if (!sparringOpponentThreat || sparringPrompt || sparringReviewPly !== null) return false;
      sparringShowThreatArrow = !sparringShowThreatArrow;
      sparringManualHintSq = null;
      renderSparringHighlights();
      notifyConfigChange();
      return sparringShowThreatArrow;
    }

    function sparringDismissThreat() {
      if (!sparringOpponentThreat) return false;
      sparringOpponentThreat = null;
      sparringShowThreatArrow = false;
      clearSquareHighlights();
      notifyConfigChange();
      return true;
    }

    function scheduleOpeningCourseOpponentReply() {
      if (openingCourseState.opponentTimer) {
        clearTimeout(openingCourseState.opponentTimer);
        openingCourseState.opponentTimer = null;
      }
      const course = getOpeningCourseById(openingCourseState.courseId);
      if (!openingCourseState.active || openingCourseState.completed || !course) return;
      const step = course.steps[openingCourseState.stepIndex];
      if (!step) return;
      const stepColor = openingCourseState.stepIndex % 2 === 0 ? 'w' : 'b';
      if (stepColor === course.playerSide) {
        openingCourseState.expectedUci = step.uci;
        renderOpeningCourseHighlights();
        notifyConfigChange();
        return;
      }

      openingCourseState.expectedUci = null;
      openingCourseState.opponentTimer = setTimeout(() => {
        openingCourseState.opponentTimer = null;
        if (!openingCourseState.active || openingCourseState.completed || isAnimatingMove) return;
        const coords = uciToCoords(step.uci);
        if (!coords) return;
        executeChessMove(coords.fromR, coords.fromC, coords.toR, coords.toC, {
          fromOpeningCourse: true,
          promotion: coords.promo || 'queen'
        });
      }, 480);
    }

    function finishOpeningCourseIfDone(course) {
      if (openingCourseState.stepIndex < course.steps.length) return false;
      openingCourseState.completed = true;
      openingCourseState.expectedUci = null;
      openingCourseState.hintRevealed = false;
      openingCourseState.feedbackKind = 'completed';
      openingCourseState.feedbackZh = course.middlegamePlanZh;
      openingCourseState.feedbackEn = course.middlegamePlanEn;
      const playerMoves = course.steps.filter((_, idx) => (idx % 2 === 0 ? 'w' : 'b') === course.playerSide).length;
      recordOpeningCourseRun(course.id, playerMoves, openingCourseState.mistakesTotal);
      clearSquareHighlights();
      wizardAudio.playMatchStart();
      notifyConfigChange();
      return true;
    }

    function startOpeningCourse(courseId, blindOrOpts = false) {
      const course = getOpeningCourseById(courseId);
      if (!course) return false;
      const blindMode =
        typeof blindOrOpts === 'object' && blindOrOpts !== null
          ? Boolean(blindOrOpts.blindMode)
          : Boolean(blindOrOpts);
      wizardAudio.unlock();
      if (openingCourseState.opponentTimer) {
        clearTimeout(openingCourseState.opponentTimer);
        openingCourseState.opponentTimer = null;
      }
      broadcastSpectateMode = false;
      playerColor = course.playerSide;
      inHomeScreen = false;
      viewingTrophyWall = false;
      scriptedGameActive = false;
      deliberateCandidate = null;
      visionDrillState.active = false;
      sparringPrompt = null;
      sparringRetryHint = null;
      sparringChecking = false;

      // Preserve course state across resetChessBoard by initializing after reset
      resetChessBoard(true, false);
      openingCourseState.active = true;
      openingCourseState.courseId = course.id;
      openingCourseState.blindMode = blindMode;
      openingCourseState.stepIndex = 0;
      openingCourseState.completed = false;
      openingCourseState.mistakesTotal = 0;
      openingCourseState.mistakesOnStep = 0;
      openingCourseState.hintRevealed = false;
      openingCourseState.feedbackKind = 'info';
      openingCourseState.feedbackZh = course.taglineZh;
      openingCourseState.feedbackEn = course.taglineEn;
      openingCourseState.expectedUci = course.playerSide === 'w' ? course.steps[0]?.uci || null : null;

      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      wizardAudio.playSelect('queen', 0);
      notifyConfigChange();
      scheduleOpeningCourseOpponentReply();
      return true;
    }

    function stopOpeningCourse() {
      if (openingCourseState.opponentTimer) {
        clearTimeout(openingCourseState.opponentTimer);
        openingCourseState.opponentTimer = null;
      }
      openingCourseState.active = false;
      openingCourseState.courseId = null;
      openingCourseState.completed = false;
      openingCourseState.expectedUci = null;
      clearSquareHighlights();
      notifyConfigChange();
      return true;
    }

    function revealOpeningHint() {
      if (!openingCourseState.active || openingCourseState.completed) return false;
      openingCourseState.hintRevealed = true;
      const course = getOpeningCourseById(openingCourseState.courseId);
      const step = course?.steps[openingCourseState.stepIndex];
      if (step) {
        openingCourseState.feedbackKind = 'hint';
        openingCourseState.feedbackZh = `推荐走法：${step.san} — ${step.noteZh}`;
        openingCourseState.feedbackEn = `Recommended: ${step.san} — ${step.noteEn}`;
      }
      renderOpeningCourseHighlights();
      wizardAudio.playSelect('bishop', 0);
      notifyConfigChange();
      return true;
    }

    function toggleOpeningBlindMode(val) {
      if (!openingCourseState.active) return false;
      openingCourseState.blindMode = typeof val === 'boolean' ? val : !openingCourseState.blindMode;
      notifyConfigChange();
      return true;
    }

    function continueOpeningIntoSparring() {
      if (!openingCourseState.active) return false;
      const course = getOpeningCourseById(openingCourseState.courseId);
      if (openingCourseState.opponentTimer) {
        clearTimeout(openingCourseState.opponentTimer);
        openingCourseState.opponentTimer = null;
      }
      openingCourseState.active = false;
      openingCourseState.courseId = null;
      openingCourseState.completed = false;
      openingCourseState.expectedUci = null;
      sparringMode = true;
      try {
        localStorage.setItem('wizard_chess_sparring_mode', '1');
      } catch (e) {}
      if (course) {
        detectedOpening = `${course.nameZh} · ${course.nameEn}`;
      }
      clearSquareHighlights();
      triggerLiveEvalUpdate();
      notifyConfigChange();
      maybeScheduleAIMove();
      return true;
    }

    function analyzeCandidateOpponentThreats(fromR, fromC, toR, toC) {
      const sim = boardState.map((row) => row.map((p) => (p ? { ...p } : null)));
      const moving = sim[fromR]?.[fromC];
      if (!moving) return { attackerSquares: [], threatTargetSquares: [] };
      const moverColor = moving.color;
      const oppColor = moverColor === 'w' ? 'b' : 'w';
      sim[toR][toC] = moving;
      sim[fromR][fromC] = null;

      const attackerSquares = new Set();
      const threatTargetSquares = new Set();

      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const p = sim[r][c];
          if (!p || p.color !== oppColor) continue;
          const pseudo = getPseudoMovesForPiece(r, c, sim);
          for (const m of pseudo) {
            const target = sim[m.r]?.[m.c];
            if (target && target.color === moverColor) {
              attackerSquares.add(rcToAlgebraic(r, c));
              threatTargetSquares.add(rcToAlgebraic(m.r, m.c));
            }
          }
        }
      }

      return {
        attackerSquares: [...attackerSquares],
        threatTargetSquares: [...threatTargetSquares]
      };
    }

    function renderDeliberateHighlights() {
      clearSquareHighlights();
      if (!deliberateCandidate) return;
      addOtbHighlightRing(deliberateCandidate.fromR, deliberateCandidate.fromC, 0xf5d76e, 0.01);
      addOtbHighlightRing(deliberateCandidate.toR, deliberateCandidate.toC, 0xf59e0b, 0.013, 0.105, 0.165);
      if (deliberateCandidate.threatR !== null && deliberateCandidate.threatC !== null) {
        addOtbHighlightRing(
          deliberateCandidate.threatR,
          deliberateCandidate.threatC,
          0xef4444,
          0.015,
          0.115,
          0.172
        );
      }
    }

    function markDeliberateThreat(r, c) {
      if (!deliberateCandidate) return false;
      const sq = rcToAlgebraic(r, c);
      const isReal =
        deliberateCandidate.attackerSquares.includes(sq) ||
        deliberateCandidate.threatTargetSquares.includes(sq);
      const piece = boardState[r]?.[c];
      const dict = PIECE_LABEL[uiLocale === 'en' ? 'en' : 'zh'];
      const pieceLabel = piece
        ? uiLocale === 'en'
          ? `${dict[piece.color]} ${dict[piece.type]}`
          : `${dict[piece.color]}${dict[piece.type]}`
        : null;

      deliberateCandidate = {
        ...deliberateCandidate,
        threatR: r,
        threatC: c,
        threatSq: sq,
        threatPieceLabel: pieceLabel,
        markedIsRealThreat: isReal
      };
      if (isReal) {
        deliberateStats.threatsSpotted += 1;
        wizardAudio.playSelect('knight', boardColToPan(c));
      } else {
        wizardAudio.playSelect('pawn', boardColToPan(c));
      }
      renderDeliberateHighlights();
      notifyConfigChange();
      return true;
    }

    function confirmDeliberateMove() {
      if (!deliberateCandidate) return false;
      const { fromR, fromC, toR, toC } = deliberateCandidate;
      deliberateCandidate = null;
      deliberateStats.reviewed += 1;
      executeChessMove(fromR, fromC, toR, toC);
      syncFloatingBadgeVisibility();
      notifyConfigChange();
      return true;
    }

    function cancelDeliberateMove() {
      if (!deliberateCandidate) return false;
      deliberateCandidate = null;
      deliberateStats.reconsidered += 1;
      clearSquareHighlights();
      selectedSquare = null;
      validMoves = [];
      wizardAudio.playSelect('pawn', 0);
      syncFloatingBadgeVisibility();
      notifyConfigChange();
      return true;
    }

    function renderVisionDrillHighlights() {
      clearSquareHighlights();
      const ch = visionDrillState.challenge;
      if (!visionDrillState.active || !ch) return;

      const focal = algebraicToRc(ch.focalSquare);
      if (focal) {
        addOtbHighlightRing(focal.r, focal.c, 0xf5d76e, 0.011, 0.115, 0.162);
      }
      for (const sq of visionDrillState.foundSquares) {
        const rc = algebraicToRc(sq);
        if (rc) addOtbHighlightRing(rc.r, rc.c, 0x34d399, 0.014, 0.105, 0.165);
      }
      for (const sq of visionDrillState.wrongSquares) {
        const rc = algebraicToRc(sq);
        if (rc) addOtbHighlightRing(rc.r, rc.c, 0xef4444, 0.014, 0.115, 0.162);
      }
      if (visionDrillState.revealed) {
        for (const sq of ch.targetSquares) {
          if (visionDrillState.foundSquares.includes(sq)) continue;
          const rc = algebraicToRc(sq);
          if (rc) addOtbHighlightRing(rc.r, rc.c, 0x38bdf8, 0.015, 0.105, 0.165);
        }
      }
    }

    function loadVisionDrillChallenge(category, index) {
      const challenge = generateVisionChallenge(category, index);
      visionDrillState.active = true;
      visionDrillState.category = category;
      visionDrillState.challenge = challenge;
      visionDrillState.challengeIndex = index;
      visionDrillState.foundSquares = [];
      visionDrillState.wrongSquares = [];
      visionDrillState.revealed = false;
      visionDrillState.startedAtMs = Date.now();
      visionDrillState.lastFeedback = null;
      deliberateCandidate = null;

      loadFenPosition(challenge.fen, 'w', null);
      // Use authentic 3D over-the-board player angle so 3D perspective blind spots are genuinely exercised
      setCameraPreset('player');
      renderVisionDrillHighlights();
      notifyConfigChange();
      return challenge;
    }

    function startOtbVisionDrill(category = 'mixed') {
      const normalized =
        category === 'knight' || category === 'diagonal' ? category : 'mixed';
      wizardAudio.unlock();
      inHomeScreen = false;
      viewingTrophyWall = false;
      const nextIdx = visionDrillState.active ? visionDrillState.challengeIndex + 1 : 0;
      return loadVisionDrillChallenge(normalized, nextIdx);
    }

    function nextOtbVisionChallenge() {
      if (!visionDrillState.active) return startOtbVisionDrill('mixed');
      return loadVisionDrillChallenge(
        visionDrillState.category,
        visionDrillState.challengeIndex + 1
      );
    }

    function revealOtbVisionTargets() {
      if (!visionDrillState.active || !visionDrillState.challenge) return false;
      visionDrillState.revealed = true;
      visionDrillState.streak = 0;
      visionDrillState.lastFeedback = 'revealed';
      renderVisionDrillHighlights();
      notifyConfigChange();
      return true;
    }

    function stopOtbVisionDrill() {
      if (!visionDrillState.active) return false;
      visionDrillState.active = false;
      visionDrillState.challenge = null;
      visionDrillState.foundSquares = [];
      visionDrillState.wrongSquares = [];
      visionDrillState.revealed = false;
      visionDrillState.lastFeedback = null;
      clearSquareHighlights();
      resetChessBoard(true, false);
      notifyConfigChange();
      return true;
    }

    function handleVisionDrillSquareClick(clickedR, clickedC) {
      const ch = visionDrillState.challenge;
      if (!visionDrillState.active || !ch) return false;
      const evalRes = evaluateVisionClick(ch, visionDrillState.foundSquares, clickedR, clickedC);
      visionDrillState.attempts += 1;

      if (evalRes.status === 'hit') {
        visionDrillState.foundSquares = evalRes.foundSquares;
        visionDrillState.lastFeedback = evalRes.completed ? 'completed' : 'hit';
        if (evalRes.completed) {
          const elapsed = Math.max(150, Date.now() - visionDrillState.startedAtMs);
          visionDrillState.solvedCount += 1;
          visionDrillState.streak += 1;
          visionDrillState.reactionTimesMs = [...visionDrillState.reactionTimesMs.slice(-19), elapsed];
          visionDrillState.avgReactionMs = Math.round(
            visionDrillState.reactionTimesMs.reduce((s, v) => s + v, 0) /
              visionDrillState.reactionTimesMs.length
          );
          wizardAudio.playSelect('queen', boardColToPan(clickedC));
        } else {
          wizardAudio.playSelect('knight', boardColToPan(clickedC));
        }
      } else if (evalRes.status === 'miss') {
        if (!visionDrillState.wrongSquares.includes(evalRes.square)) {
          visionDrillState.wrongSquares = [...visionDrillState.wrongSquares, evalRes.square];
        }
        visionDrillState.streak = 0;
        visionDrillState.lastFeedback = 'miss';
        wizardAudio.playInvalidMove(boardColToPan(clickedC));
      }

      renderVisionDrillHighlights();
      notifyConfigChange();
      return true;
    }

    // =========================================================================
    // GPU-Instanced Stone Shatter Particle Destruction (Chiseled Shards + Dust + Sparks)
    // =========================================================================
    function spawnStoneShatter(worldPos, color, pieceType = 'pawn', strikeDir = null) {
      const theme = getPieceThemeById(activeThemeId);
      const sparkHex =
        color === 'w'
          ? (theme.magic?.whiteColor ?? 0xf5d76e)
          : (theme.magic?.blackColor ?? 0xe65c4f);
      const h = (typeof PIECE_HEIGHTS !== 'undefined' && PIECE_HEIGHTS[pieceType]) || 0.44;
      stoneDestruction.spawnPieceDestruction({
        origin: worldPos,
        color,
        pieceType,
        pieceHeight: h,
        strikeDir: strikeDir || undefined,
        sparkColorHex: sparkHex
      });
      impactFlashLight.position.set(worldPos.x, worldPos.y + 0.4, worldPos.z);
      impactFlashLight.intensity = 7.8;
    }

    // =========================================================================
    // Concrete 3D Piece Dimensions & Anti-Clipping Collision Constants
    // =========================================================================
    const PIECE_HEIGHTS = {
      pawn: 0.36,
      rook: 0.46,
      knight: 0.50,
      bishop: 0.51,
      queen: 0.55,
      king: 0.59
    };
    const MIN_PIECE_SEP = 0.318; // Stone pedestal diameter is ~0.29m; 0.318m enforces a solid concrete gap
    const MELEE_STANDOFF = 0.36; // Optimal melee standoff (1.06 squares) so sword blades visibly bridge the gap and cleave into defender before burst

    // =========================================================================
    // Smooth Attack Camera & Move Execution Choreography
    // =========================================================================
    function executeChessMove(fromR, fromC, toR, toC, options = {}) {
      const piece = boardState[fromR]?.[fromC];
      if (!piece || isAnimatingMove || gameOver) return false;
      if (piece.color !== currentTurn) return false;

      const targetOnDest = boardState[toR]?.[toC];
      // Strictly forbid friendly fire (a piece can never move onto or attack a piece of the same color)
      if (targetOnDest && targetOnDest.color === piece.color) {
        return false;
      }

      const legalForPiece = getLegalMovesForPiece(fromR, fromC);
      if (!legalForPiece.some((m) => m.r === toR && m.c === toC)) {
        return false;
      }

      if (preMoveHighlightTask) {
        preMoveHighlightTask = null;
      }

      // Save board state snapshot (including pre-move scriptCursor & scriptDeviated) so Left Arrow / [ can step backward & re-record
      moveHistory.push({
        snapshot: captureBoardSnapshot(),
        move: {
          color: piece.color,
          pieceType: piece.type,
          fromR,
          fromC,
          toR,
          toC,
          capture: Boolean(targetOnDest),
          promotion: options.promotion || 'queen'
        }
      });

      // Advance scriptCursor if executing a scripted move or a manual move matching the script;
      // otherwise mark scriptDeviated = true and exit scriptedGameActive so the user takes over cleanly
      if (options.fromScript) {
        scriptCursor = Math.min(scriptMoves.length, scriptCursor + 1);
      } else if (!scriptDeviated && scriptCursor < scriptMoves.length) {
        const expected = scriptMoves[scriptCursor];
        if (
          expected &&
          expected.fromR === fromR &&
          expected.fromC === fromC &&
          expected.toR === toR &&
          expected.toC === toC
        ) {
          scriptCursor = Math.min(scriptMoves.length, scriptCursor + 1);
        } else {
          scriptDeviated = true;
          scriptedGameActive = false;
        }
      } else if (scriptMoves.length > 0) {
        scriptDeviated = true;
        scriptedGameActive = false;
      }
      if (typeof updateScriptBarUI === 'function') updateScriptBarUI();

      const captured = targetOnDest;
      const isCapture = Boolean(captured);
      isAnimatingMove = true;
      activeCamTransition = null;
      if (typeof releaseSpaceOverheadPeek === 'function') {
        releaseSpaceOverheadPeek(false);
      }
      clearSquareHighlights();
      selectedSquare = null;
      validMoves = [];
      lastBoardMove = { fromR, fromC, toR, toC };

      const isPromotionMove = piece.type === 'pawn' && (toR === 0 || toR === 7);
      const fenBeforeMove = boardToFen(boardState, piece.color, Math.floor(uciMoveHistory.length / 2) + 1);
      const uciHistoryBeforeMove = [...uciMoveHistory];
      const playedUciMove = moveToUci(fromR, fromC, toR, toC, isPromotionMove ? 'q' : '');
      const openingBeforeMove = detectedOpening;
      uciMoveHistory.push(playedUciMove);
      displayMoveHistory.push(uciToFileRankLabel(fromR, fromC, toR, toC, isCapture));
      let newlyDetectedOpening = null;
      if (!activeDrillId) {
        const foundOpening = detectOpeningName(uciMoveHistory);
        if (foundOpening) {
          if (foundOpening !== openingBeforeMove) {
            newlyDetectedOpening = foundOpening;
          }
          detectedOpening = foundOpening;
        }
      }

      const startPos = boardToWorld(fromR, fromC);
      const endPos = boardToWorld(toR, toC);
      const dx = endPos.x - startPos.x;
      const dz = endPos.z - startPos.z;
      const dist = Math.hypot(dx, dz) || 1;
      const dirX = dx / dist;
      const dirZ = dz / dist;
      const moveHeading = Math.atan2(dx, dz);
      const startYaw = piece.mesh.rotation.y;
      const homeYaw = piece.color === 'w' ? Math.PI : 0;
      playPieceClip(piece, 'Move', true, 0.10);

      // Detect Castling (King moves 2 files horizontally: e1->g1/c1 or e8->g8/c8) and animate the Rook simultaneously
      const isCastling = piece.type === 'king' && fromR === toR && Math.abs(toC - fromC) === 2;
      const castleRookFromC = isCastling ? (toC > fromC ? 7 : 0) : -1;
      const castleRookToC = isCastling ? (toC > fromC ? 5 : 3) : -1;
      const castleRook = isCastling ? boardState[fromR][castleRookFromC] : null;
      const castleRookStartPos = castleRook ? boardToWorld(fromR, castleRookFromC) : null;
      const castleRookEndPos = castleRook ? boardToWorld(fromR, castleRookToC) : null;
      const castleRookStartYaw = castleRook && castleRook.mesh ? castleRook.mesh.rotation.y : 0;
      const castleRookHomeYaw = castleRook ? (castleRook.color === 'w' ? Math.PI : 0) : 0;
      const castleRookHeading =
        castleRook && castleRookStartPos && castleRookEndPos
          ? Math.atan2(castleRookEndPos.x - castleRookStartPos.x, castleRookEndPos.z - castleRookStartPos.z)
          : castleRookHomeYaw;
      if (castleRook && castleRook.mesh) {
        playPieceClip(castleRook, 'Move', true, 0.10);
      }

      // Trigger magic launch pulse & stone movement sound
      magicVfx.spawnShockwave(startPos, piece.color, 0.45, 1.45, 0.36);
      if (isCastling) {
        wizardAudio.playCastle(boardColToPan(toC));
        if (castleRookStartPos) {
          magicVfx.spawnShockwave(castleRookStartPos, piece.color, 0.45, 1.45, 0.36);
        }
      } else {
        wizardAudio.playMoveStart(piece.type, isCapture ? 0.9 : 0.72, boardColToPan(fromC));
      }

      // Defending enemy statue smoothly pivots to face the incoming attacker during approach
      const defenderStartYaw = isCapture && captured && captured.mesh ? captured.mesh.rotation.y : 0;
      const defenderFaceYaw = Math.atan2(-dx, -dz);

      // Full Concrete Standoff Distance for Melee Strike (0.36m for multi-square captures, scaled to 0.76*dist for 1-square captures so attacker always steps forward)
      const stopOffset = isCapture ? Math.min(MELEE_STANDOFF, dist * 0.76) : 0;
      const strikePos = new THREE.Vector3(
        endPos.x - dirX * stopOffset,
        BOARD_SURFACE_Y,
        endPos.z - dirZ * stopOffset
      );

      // Collect all bystander pieces (both friendly and enemy) on the board for concrete collision avoidance
      const bystanders = [];
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const other = boardState[r][c];
          if (other && other !== piece && other !== captured && other.mesh) {
            bystanders.push({
              piece: other,
              homePos: boardToWorld(r, c),
              height: PIECE_HEIGHTS[other.type] || 0.45
            });
          }
        }
      }

      // Pre-analyze Knight path vs bystanders so Knights cleanly skirt single blockers or vault high over walls
      const segDx = (isCapture ? strikePos.x : endPos.x) - startPos.x;
      const segDz = (isCapture ? strikePos.z : endPos.z) - startPos.z;
      const segLen = Math.hypot(segDx, segDz) || 0.001;
      const segUx = segDx / segLen;
      const segUz = segDz / segLen;
      const segPerpX = -segUz;
      const segPerpZ = segUx;

      let knightLateralSign = 0;
      let knightVaultPeak = 0;
      if (piece.type === 'knight') {
        let blockedPosSide = false;
        let blockedNegSide = false;
        let maxBlockerHeight = 0;
        for (const b of bystanders) {
          const relX = b.homePos.x - startPos.x;
          const relZ = b.homePos.z - startPos.z;
          const proj = relX * segUx + relZ * segUz;
          if (proj > 0.04 && proj < segLen - 0.04) {
            const signedPerp = relX * segPerpX + relZ * segPerpZ;
            if (Math.abs(signedPerp) < MIN_PIECE_SEP) {
              if (signedPerp >= 0) blockedPosSide = true;
              if (signedPerp <= 0) blockedNegSide = true;
              if (b.height > maxBlockerHeight) maxBlockerHeight = b.height;
            }
          }
        }
        if (blockedPosSide && !blockedNegSide) {
          knightLateralSign = -1; // Skirt cleanly around the open -perp channel
        } else if (blockedNegSide && !blockedPosSide) {
          knightLateralSign = 1;  // Skirt cleanly around the open +perp channel
        } else if (blockedPosSide && blockedNegSide) {
          // Solid wall of pieces across both L-channels: vault high above the tallest blocker's crown/helmet
          knightVaultPeak = maxBlockerHeight + 0.09;
        }
      }

      function resetBystandersToHome() {
        for (const b of bystanders) {
          b.piece.mesh.position.copy(b.homePos);
        }
      }

      // Concrete 3D Trajectory Solver: enforces zero mesh intersection against all friendly & enemy bystanders
      const isDiagonalSlide =
        Math.abs(toR - fromR) === Math.abs(toC - fromC) &&
        Math.abs(toR - fromR) >= 1 &&
        piece.type !== 'knight';

      function applyConcreteTrajectory(u, fromVec, toVec) {
        const ease = isCapture ? (0.28 * u + 0.72 * easeInOutCubic(u)) : easeInOutCubic(u);
        let bx = fromVec.x + (toVec.x - fromVec.x) * ease;
        let bz = fromVec.z + (toVec.z - fromVec.z) * ease;
        let by = BOARD_SURFACE_Y;

        const archSin = Math.sin(u * Math.PI);
        let pitchTilt = 0;

        if (piece.type === 'knight') {
          if (knightLateralSign !== 0) {
            // Curve horizontally through the open L-corridor with a graceful horse-vault
            bx += segPerpX * knightLateralSign * 0.165 * archSin;
            bz += segPerpZ * knightLateralSign * 0.165 * archSin;
            by = BOARD_SURFACE_Y + Math.pow(archSin, 0.78) * 0.15;
          } else if (knightVaultPeak > 0) {
            // Broad, high stone-steed vault that clears the full height of blocking pieces
            by = BOARD_SURFACE_Y + Math.pow(archSin, 0.65) * knightVaultPeak;
          } else {
            by = BOARD_SURFACE_Y + Math.pow(archSin, 0.78) * 0.145;
          }
          // Steed rears slightly nose-up on launch and pitches forward descending into landing
          pitchTilt = -Math.cos(u * Math.PI) * 0.22 * Math.sin(Math.min(1, u * 1.15) * Math.PI);
        } else if (piece.type === 'rook') {
          // Heavy fortress stone-glide micro-rumble across the marble squares
          const rumble = Math.sin(u * Math.PI * 18) * 0.0042 * archSin;
          bx += segPerpX * rumble;
          bz += segPerpZ * rumble;
          pitchTilt = archSin * 0.035;
        } else if (piece.type === 'queen' || piece.type === 'bishop') {
          // Swift arcane forward lean while gliding
          by = BOARD_SURFACE_Y + archSin * 0.022;
          pitchTilt = archSin * 0.135;
        } else {
          // Pawn & King: grounded heavy stone stride cadence
          const steps = Math.max(2, Math.round(Math.hypot(toR - fromR, toC - fromC) * 2));
          by = BOARD_SURFACE_Y + Math.abs(Math.sin(u * Math.PI * steps)) * 0.018 * archSin;
          pitchTilt = Math.sin(u * Math.PI * steps) * 0.045 * archSin;
        }

        // Check every bystander (friendly or enemy) for concrete 3D non-penetration
        const effectiveMinSep = isDiagonalSlide ? 0.262 : MIN_PIECE_SEP;
        for (const b of bystanders) {
          const hx = b.homePos.x;
          const hz = b.homePos.z;
          const dHomeX = bx - hx;
          const dHomeZ = bz - hz;
          const dHome = Math.hypot(dHomeX, dHomeZ);

          // If the moving piece is already vertically above this bystander's top + 2.5cm margin, no horizontal push needed
          if (by >= BOARD_SURFACE_Y + b.height + 0.025) {
            b.piece.mesh.position.copy(b.homePos);
            continue;
          }

          // When squeezing diagonally between adjacent pieces, bystanders subtly yield outward within their square
          if (dHome < 0.36 && dHome > 0.001 && knightVaultPeak === 0) {
            const yieldProx = Math.max(0, (0.36 - dHome) / 0.36) * archSin;
            const yieldDist = Math.min(0.068, yieldProx * 0.082);
            b.piece.mesh.position.set(
              hx - (dHomeX / dHome) * yieldDist,
              BOARD_SURFACE_Y,
              hz - (dHomeZ / dHome) * yieldDist
            );
          } else {
            b.piece.mesh.position.copy(b.homePos);
          }

          // Hard concrete cylinder separation against bystander's instantaneous position
          const curBx = b.piece.mesh.position.x;
          const curBz = b.piece.mesh.position.z;
          const sepX = bx - curBx;
          const sepZ = bz - curBz;
          const sepDist = Math.hypot(sepX, sepZ);

          if (sepDist < effectiveMinSep) {
            if (piece.type === 'knight' && knightVaultPeak > 0) {
              // Ensure Knight pedestal bottom clears the blocker's crown/helmet
              by = Math.max(by, BOARD_SURFACE_Y + b.height + 0.03);
            } else if (sepDist > 0.0001) {
              const push = effectiveMinSep - sepDist;
              bx += (sepX / sepDist) * push;
              bz += (sepZ / sepDist) * push;
            } else {
              bx += segPerpX * effectiveMinSep;
              bz += segPerpZ * effectiveMinSep;
            }
          }
        }

        piece.mesh.position.set(bx, by, bz);
        piece.mesh.rotation.x = pitchTilt;
        piece.mesh.rotation.z = 0;
      }

      // Save Player Camera State for Smooth Eased Entry & Return
      const savedCamPos = camera.position.clone();
      const savedTarget = orbitControls.target.clone();

      // Calculate Optimal Unobstructed 3/4 Duel Camera Angle
      const midPoint = new THREE.Vector3(
        (strikePos.x + endPos.x) * 0.5,
        BOARD_SURFACE_Y + 0.32,
        (strikePos.z + endPos.z) * 0.5
      );

      // Score both perpendicular sides for foreground bystander occlusion across both mid and close camera poses
      const perpA = new THREE.Vector3(-dirZ, 0, dirX);
      const perpB = new THREE.Vector3(dirZ, 0, -dirX);
      const camFromMid = new THREE.Vector3().subVectors(savedCamPos, midPoint);
      const prefPerp = camFromMid.dot(perpA) >= 0 ? perpA : perpB;
      const altPerp = prefPerp === perpA ? perpB : perpA;

      function scoreDuelPerpOcclusion(perpVec) {
        let penalty = 0;
        const probes = [
          { perpMul: 1.24, dirMul: -0.34 },
          { perpMul: 0.92, dirMul: 0.14 }
        ];
        for (const pr of probes) {
          const camX = midPoint.x + perpVec.x * pr.perpMul + dirX * pr.dirMul;
          const camZ = midPoint.z + perpVec.z * pr.perpMul + dirZ * pr.dirMul;
          const rayX = midPoint.x - camX;
          const rayZ = midPoint.z - camZ;
          const rayLenSq = Math.max(0.0001, rayX * rayX + rayZ * rayZ);
          for (const b of bystanders) {
            const bPos = b.piece && b.piece.mesh ? b.piece.mesh.position : b.homePos;
            if (!bPos) continue;
            const px = bPos.x - camX;
            const pz = bPos.z - camZ;
            const t = (px * rayX + pz * rayZ) / rayLenSq;
            if (t > 0.10 && t < 0.98) {
              const cx = camX + rayX * t;
              const cz = camZ + rayZ * t;
              const distB = Math.hypot(bPos.x - cx, bPos.z - cz);
              if (distB < 0.44) {
                penalty += (0.44 - distB) * 12.0;
              }
            }
          }
        }
        return penalty;
      }

      const chosenPerp =
        scoreDuelPerpOcclusion(prefPerp) > scoreDuelPerpOcclusion(altPerp) + 0.25 ? altPerp : prefPerp;

      // Continuous Quadratic Bezier 3/4 orbit-and-dolly arc (savedCamPos -> duelCamMid -> duelCamClose)
      // so the attack camera glides in a single unbroken C-infinity sweep across approach + strike without ever stalling at tApproach
      const duelCamMid = new THREE.Vector3(
        midPoint.x + chosenPerp.x * 1.34 - dirX * 0.44,
        BOARD_SURFACE_Y + 0.96,
        midPoint.z + chosenPerp.z * 1.34 - dirZ * 0.44
      );
      const duelCamClose = new THREE.Vector3(
        midPoint.x + chosenPerp.x * 0.92 + dirX * 0.18,
        BOARD_SURFACE_Y + 0.74,
        midPoint.z + chosenPerp.z * 0.92 + dirZ * 0.18
      );
      const duelTargetStart = new THREE.Vector3(
        strikePos.x + dirX * 0.10,
        BOARD_SURFACE_Y + 0.34,
        strikePos.z + dirZ * 0.10
      );
      const duelTargetEnd = new THREE.Vector3(
        endPos.x - dirX * 0.05,
        BOARD_SURFACE_Y + 0.30,
        endPos.z - dirZ * 0.05
      );

      function evalQuadraticBezier(outVec, p0, p1, p2, t) {
        const inv = 1 - t;
        const c0 = inv * inv;
        const c1 = 2 * inv * t;
        const c2 = t * t;
        outVec.set(
          c0 * p0.x + c1 * p1.x + c2 * p2.x,
          c0 * p0.y + c1 * p1.y + c2 * p2.y,
          c0 * p0.z + c1 * p1.z + c2 * p2.z
        );
      }

      const useDuelCam = isCapture && !lockGlobalView;

      if (useDuelCam) {
        activeDuelSavedCam = {
          pos: savedCamPos.clone(),
          target: savedTarget.clone()
        };
        orbitControls.enabled = false;
        cameraTelemetry.lastAttackSamples = [];
        cameraTelemetry.attackCount += 1;
        cameraTelemetry.maxStepDelta = 0;
        cameraTelemetry.minCombatSeparation = Infinity;
      } else {
        cameraTelemetry.lastSpaceMoveSamples = [];
      }

      // Distance-scaled piece movement duration (slowed by ~12-18% + scaled per square so 4-5 space Bishop/Rook/Queen glides feel weighty and unhurried):
      // - 1 square move: 0.64s
      // - 4-5 square move: 1.10s - 1.29s
      const squaresMoved = Math.max(1, Math.hypot(toR - fromR, toC - fromC));
      const stdMoveDuration = Number((0.64 + Math.max(0, squaresMoved - 1) * 0.14).toFixed(3));
      const atkProfile = ATTACK_SYNC_PROFILES[piece.type] || ATTACK_SYNC_PROFILES.queen;
      const SWING_START_CLIP_TIME = atkProfile.swingStartClip;
      const CONTACT_CLIP_TIME = atkProfile.contactClip; // Weapon physically strikes defender, triggering flash & flinch
      const BLOW_CLIP_TIME = atkProfile.blowClip;       // After visible weapon impact, defender explodes into stone shards
      const tApproach = isCapture
        ? Number((0.66 + Math.max(0, squaresMoved - 1) * 0.125).toFixed(3))
        : stdMoveDuration;
      const tContact = isCapture ? (tApproach + CONTACT_CLIP_TIME / atkProfile.timeScale) : stdMoveDuration;
      const tImpact = isCapture ? (tApproach + BLOW_CLIP_TIME / atkProfile.timeScale) : stdMoveDuration;
      const tStrikeDone = isCapture ? (tImpact + 0.48) : stdMoveDuration;
      // Slower, distance-aware post-attack camera return (~1.30s - 1.60s when zooming; brisk 0.38s when global view is locked)
      const camReturnDist = savedCamPos.distanceTo(duelCamClose);
      const returnDuration = isCapture
        ? useDuelCam
          ? Number((1.18 + Math.min(0.42, camReturnDist * 0.10)).toFixed(3))
          : 0.38
        : 0;
      const totalDuration = isCapture ? (tStrikeDone + returnDuration) : stdMoveDuration;

      if (!isCapture) {
        cameraTelemetry.lastSpaceMoveDuration = stdMoveDuration;
        cameraTelemetry.lastSquaresMoved = Number(squaresMoved.toFixed(3));
      } else {
        cameraTelemetry.lastCaptureTiming = {
          pieceType: piece.type,
          squaresMoved: Number(squaresMoved.toFixed(3)),
          tApproach: Number(tApproach.toFixed(3)),
          tContact: Number(tContact.toFixed(3)),
          tImpact: Number(tImpact.toFixed(3)),
          tStrikeDone: Number(tStrikeDone.toFixed(3)),
          returnDuration: Number(returnDuration.toFixed(3)),
          totalDuration: Number(totalDuration.toFixed(3))
        };
      }

      let elapsed = 0;
      let attackAnimStarted = false;
      let defenderFlinchTriggered = false;
      let shatterTriggered = false;
      let impactActualTime = tImpact;
      let trailSpawnAccum = 0;
      let slideDustAccum = 0;
      let defenderCrackActive = false;
      const postShatterPiecePos = strikePos.clone();
      const postStrikePiecePos = strikePos.clone();
      let prevCamPos = camera.position.clone();
      let prevPiecePos = piece.mesh.position.clone();

      function cleanupDefenderCrackMats() {
        defenderCrackActive = false;
      }

      function finishMove() {
        cleanupDefenderCrackMats();
        resetBystandersToHome();
        boardState[fromR][fromC] = null;
        boardState[toR][toC] = piece;
        piece.r = toR;
        piece.c = toC;
        piece.hasMoved = true;

        if (isCastling && castleRook) {
          boardState[fromR][castleRookFromC] = null;
          boardState[fromR][castleRookToC] = castleRook;
          castleRook.r = fromR;
          castleRook.c = castleRookToC;
          castleRook.hasMoved = true;
          if (castleRook.mesh) {
            castleRook.mesh.position.copy(castleRookEndPos);
            castleRook.mesh.rotation.set(0, castleRookHomeYaw, 0);
          }
          playPieceClip(castleRook, 'Idle', true, 0.18);
          spawnSettleBounce(castleRook, 0.9);
          if (castleRookEndPos) {
            magicVfx.spawnLandingBurst(castleRookEndPos, piece.color);
          }
        }

        // Pawn Promotion to Queen
        let landedPiece = piece;
        if (piece.type === 'pawn' && (toR === 0 || toR === 7)) {
          scene.remove(piece.mesh);
          const promoted = instantiatePiece('queen', piece.color, toR, toC);
          promoted.hasMoved = true;
          boardState[toR][toC] = promoted;
          landedPiece = promoted;
          wizardAudio.playPromotion(boardColToPan(toC));
          magicVfx.spawnPromotionPillar(endPos, piece.color);
          spawnSettleBounce(promoted, 1.15);
        } else {
          piece.mesh.position.copy(endPos);
          piece.mesh.rotation.set(0, homeYaw, 0);
          playPieceClip(piece, 'Idle', true, 0.18);
          spawnSettleBounce(
            piece,
            piece.type === 'knight' ? 1.25 : piece.type === 'rook' ? 0.95 : 1.0
          );
          if (!isCapture) {
            wizardAudio.playMoveLand(piece.type, boardColToPan(toC));
            magicVfx.spawnLandingBurst(endPos, piece.color);
            if (piece.type === 'knight') {
              stoneDestruction.spawnLandingDust(endPos, piece.color, 1.05);
            }
          } else {
            const settleWeight =
              piece.type === 'rook' || piece.type === 'king'
                ? 1.45
                : piece.type === 'queen'
                  ? 1.25
                  : 0.9;
            wizardAudio.playStoneImpact(settleWeight, boardColToPan(toC), 0.44);
          }
        }

        if (isCapture) {
          if (piece.color === 'w') capturedByWhite += 1;
          else capturedByBlack += 1;
          if (captured && captured.type) {
            capturedPieces[piece.color].push(PIECE_LETTER[captured.type] || captured.type);
          }
          if (useDuelCam) {
            activeDuelSavedCam = null;
            camera.position.copy(savedCamPos);
            orbitControls.target.copy(savedTarget);
            orbitControls.enabled = true;
            orbitControls.update();
          }
        }

        // Apply Fischer clock increment to the side that just completed its move
        const activeTc = getTimeControlById(timeControlId);
        if (!inHomeScreen && !scriptedGameActive && activeTc.initialSec > 0 && activeTc.incrementSec > 0) {
          if (piece.color === 'w') whiteTimeLeft += activeTc.incrementSec;
          else blackTimeLeft += activeTc.incrementSec;
        }

        currentTurn = currentTurn === 'w' ? 'b' : 'w';
        isAnimatingMove = false;
        lastLowTimeTickSec = -1;
        if (renderer.shadowMap.enabled) {
          renderer.shadowMap.needsUpdate = true;
        }
        updateClockDOM();
        updateTurnUI();
        syncFloatingBadgeVisibility();

        // Emit calm, neutral, strictly factual Move Chronicle (zero emotional tone or hints)
        if (chronicleMode !== 'off' && !inHomeScreen) {
          const filesStr = 'abcdefgh';
          const fromSq = `${filesStr[fromC] || ''}${8 - fromR}`;
          const toSq = `${filesStr[toC] || ''}${8 - toR}`;
          const oppInCheck = isKingInCheck(currentTurn, boardState);
          const matNow = computeMaterialSummary();
          let enteredEndgameNow = false;
          if (
            !announcedEndgame &&
            !activeDrillId &&
            uciMoveHistory.length >= 16 &&
            (matNow.totalMaterial <= 22 || (matNow.queensOnBoard === 0 && matNow.totalMaterial <= 26))
          ) {
            announcedEndgame = true;
            enteredEndgameNow = true;
          }
          const chronicleOut = buildNeutralMoveChronicle(
            {
              side: piece.color,
              pieceType: piece.type,
              fromSq,
              toSq,
              capturedType: captured ? captured.type : null,
              isCastleKingside: isCastling && toC > fromC,
              isCastleQueenside: isCastling && toC < fromC,
              isPromotion: isPromotionMove,
              givesCheck: oppInCheck && !gameOver,
              isCheckmate: Boolean(gameOver && gameEndMeta?.termination === 'checkmate'),
              isStalemate: Boolean(gameOver && gameEndMeta?.termination === 'stalemate'),
              newlyDetectedOpening,
              enteredEndgame: enteredEndgameNow
            },
            uiLocale
          );
          if (chronicleMode === 'all' || (chronicleMode === 'key' && chronicleOut.isKeyEvent)) {
            lastChronicleText = chronicleOut.text;
            lastChronicleSeq += 1;
          }
        }

        // Briefly slow motion on checkmate trigger for dramatic weight
        if (gameOver && gameEndMeta?.termination === 'checkmate') {
          slowMoScale = 0.4;
          slowMoRemaining = 0.52;
        }

        // Phase 4A: Opening & Trap Course step validation
        if (openingCourseState.active && !openingCourseState.completed) {
          const course = getOpeningCourseById(openingCourseState.courseId);
          if (course) {
            const expectedStep = course.steps[openingCourseState.stepIndex];
            if (options.fromOpeningCourse) {
              openingCourseState.stepIndex += 1;
              if (expectedStep) {
                openingCourseState.feedbackKind = 'info';
                openingCourseState.feedbackZh = `${expectedStep.san}：${expectedStep.noteZh}`;
                openingCourseState.feedbackEn = `${expectedStep.san}: ${expectedStep.noteEn}`;
              }
              if (!finishOpeningCourseIfDone(course)) {
                openingCourseState.mistakesOnStep = 0;
                openingCourseState.hintRevealed = false;
                const nextStep = course.steps[openingCourseState.stepIndex];
                openingCourseState.expectedUci = nextStep ? nextStep.uci : null;
                renderOpeningCourseHighlights();
                notifyConfigChange();
              }
              return landedPiece;
            }

            if (piece.color === course.playerSide && expectedStep) {
              if (playedUciMove === expectedStep.uci) {
                openingCourseState.stepIndex += 1;
                openingCourseState.mistakesOnStep = 0;
                openingCourseState.hintRevealed = false;
                openingCourseState.feedbackKind = 'correct';
                openingCourseState.feedbackZh = `走对了 ${expectedStep.san}！${expectedStep.noteZh}`;
                openingCourseState.feedbackEn = `Correct — ${expectedStep.san}! ${expectedStep.noteEn}`;
                wizardAudio.playSelect('queen', boardColToPan(toC));
                if (!finishOpeningCourseIfDone(course)) {
                  notifyConfigChange();
                  scheduleOpeningCourseOpponentReply();
                }
                return landedPiece;
              }

              // Deviation or classic trap! Restore pre-move board cleanly and show targeted coaching hint
              const lastEntry = moveHistory.pop();
              if (lastEntry && lastEntry.snapshot) {
                restoreBoardSnapshot(lastEntry.snapshot);
              }
              openingCourseState.mistakesTotal += 1;
              openingCourseState.mistakesOnStep += 1;
              openingCourseState.expectedUci = expectedStep.uci;
              const trapHit = expectedStep.traps?.find((tr) => tr.wrongUci === playedUciMove);
              if (trapHit) {
                openingCourseState.feedbackKind = 'trap';
                openingCourseState.feedbackZh = trapHit.warningZh;
                openingCourseState.feedbackEn = trapHit.warningEn;
              } else {
                openingCourseState.feedbackKind = 'hint';
                openingCourseState.feedbackZh =
                  expectedStep.hintZh || `这步偏离了本条棋路思路，观察金色光环提示的棋子。`;
                openingCourseState.feedbackEn =
                  expectedStep.hintEn || `Off the course line—look at the highlighted piece for the thematic move.`;
              }
              renderOpeningCourseHighlights();
              wizardAudio.playInvalidMove(boardColToPan(toC));
              notifyConfigChange();
              return landedPiece;
            }
          }
        }

        // Record every regular game move into sparringTimeline for instant Prev/Next in-game review
        if (
          !openingCourseState.active &&
          !scriptedGameActive &&
          !visionDrillState.active &&
          !broadcastSpectateMode
        ) {
          const fenAfterAny = boardToFen(boardState, currentTurn, Math.floor(uciMoveHistory.length / 2) + 1);
          const timelinePly = uciMoveHistory.length;
          if (timelinePly >= 1) {
            sparringTimeline[timelinePly - 1] = {
              ply: timelinePly,
              fenBefore: fenBeforeMove,
              fenAfter: fenAfterAny,
              uci: playedUciMove,
              san: displayMoveHistory[displayMoveHistory.length - 1] || playedUciMove,
              moverColor: piece.color,
              decision: null,
              verifiedDeep: false,
              savedToVault: false,
              opponentThreat: null
            };
            sparringTimeline.length = timelinePly;
          }
          sparringManualHintSq = null;
        }

        // Phase 4A: Live Guided Sparring post-move Socratic check & P1 Opponent Threat capture
        if (
          sparringMode &&
          piece.color !== playerColor &&
          !openingCourseState.active &&
          !gameOver &&
          !scriptedGameActive &&
          !visionDrillState.active
        ) {
          const fenAfterOpp = boardToFen(boardState, currentTurn, Math.floor(uciMoveHistory.length / 2) + 1);
          sparringLastOppMove = {
            fenBefore: fenBeforeMove,
            uci: playedUciMove,
            fenAfter: fenAfterOpp
          };
          sparringOpponentThreat = null;
          sparringShowThreatArrow = false;
        }

        if (
          sparringMode &&
          piece.color === playerColor &&
          !options.fromSparringAccept &&
          !options.fromOpeningCourse &&
          !openingCourseState.active &&
          !gameOver &&
          !scriptedGameActive &&
          !visionDrillState.active
        ) {
          const fenAfterMove = boardToFen(boardState, currentTurn, Math.floor(uciMoveHistory.length / 2) + 1);
          runSparringMoveCheck({
            fenBefore: fenBeforeMove,
            uciHistoryBefore: uciHistoryBeforeMove,
            playedUci: playedUciMove,
            fenAfter: fenAfterMove,
            ply: uciMoveHistory.length
          });
          return landedPiece;
        }

        if (piece.color === playerColor) {
          sparringOpponentThreat = null;
          sparringShowThreatArrow = false;
        }

        triggerLiveEvalUpdate();
        notifyConfigChange();
        maybeScheduleAIMove();
        return landedPiece;
      }

      function stepMove(dt) {
        elapsed += dt;
        trailSpawnAccum += dt;
        slideDustAccum += dt;

        if (!isCapture) {
          const u = Math.min(1, elapsed / totalDuration);
          applyConcreteTrajectory(u, startPos, endPos);

          // Smooth yaw turn-in at launch, steady travel heading, smooth turn-back to face opponent upon arrival
          if (u < 0.22) {
            piece.mesh.rotation.y = lerpAngle(startYaw, moveHeading, easeOutCubic(u / 0.22));
          } else if (u > 0.78) {
            piece.mesh.rotation.y = lerpAngle(moveHeading, homeYaw, easeInOutCubic((u - 0.78) / 0.22));
          } else {
            piece.mesh.rotation.y = moveHeading;
          }

          const trailInterval = piece.type === 'queen' || piece.type === 'bishop' ? 0.024 : 0.036;
          if (trailSpawnAccum >= trailInterval) {
            trailSpawnAccum = 0;
            magicVfx.spawnTrailSpark(
              piece.mesh.position,
              piece.type === 'knight' || piece.type === 'queen' || piece.type === 'bishop' ? 'accent' : piece.color,
              piece.type === 'queen' || piece.type === 'king' ? 0.115 : 0.088
            );
            if (isCastling && castleRook && castleRook.mesh) {
              magicVfx.spawnTrailSpark(castleRook.mesh.position, 'accent', 0.085);
            }
          }

          // Heavy Rook stone-powder sliding dust wake
          if (piece.type === 'rook' && u > 0.06 && u < 0.94 && slideDustAccum >= 0.055) {
            slideDustAccum = 0;
            stoneDestruction.spawnSlideDust(piece.mesh.position, piece.color, { x: dirX, z: dirZ });
          }

          if (isCastling && castleRook && castleRook.mesh) {
            const rEase = easeInOutCubic(u);
            castleRook.mesh.position.set(
              castleRookStartPos.x + (castleRookEndPos.x - castleRookStartPos.x) * rEase,
              BOARD_SURFACE_Y + Math.sin(u * Math.PI) * 0.035,
              castleRookStartPos.z + (castleRookEndPos.z - castleRookStartPos.z) * rEase
            );
            if (u < 0.22) {
              castleRook.mesh.rotation.y = lerpAngle(castleRookStartYaw, castleRookHeading, easeOutCubic(u / 0.22));
            } else if (u > 0.78) {
              castleRook.mesh.rotation.y = lerpAngle(castleRookHeading, castleRookHomeYaw, easeInOutCubic((u - 0.78) / 0.22));
            } else {
              castleRook.mesh.rotation.y = castleRookHeading;
            }
            if (u > 0.08 && u < 0.92 && slideDustAccum >= 0.065) {
              slideDustAccum = 0;
              stoneDestruction.spawnSlideDust(castleRook.mesh.position, castleRook.color, {
                x: Math.sign(castleRookEndPos.x - castleRookStartPos.x) || 1,
                z: 0
              });
            }
          }

          const pDelta = piece.mesh.position.distanceTo(prevPiecePos);
          prevPiecePos.copy(piece.mesh.position);
          cameraTelemetry.lastSpaceMoveSamples.push({
            t: Number(elapsed.toFixed(3)),
            u: Number(u.toFixed(3)),
            piecePos: [
              Number(piece.mesh.position.x.toFixed(3)),
              Number(piece.mesh.position.y.toFixed(3)),
              Number(piece.mesh.position.z.toFixed(3))
            ],
            pieceStep: Number(pDelta.toFixed(4))
          });
          if (u >= 1) {
            finishMove();
            return true;
          }
          return false;
        }

        // Capture Sequence with Continuous C-infinity Quadratic Bezier Camera & Upgraded Two-Stage Hit-Stop Combat
        let phaseName = 'approach';
        if (elapsed <= tStrikeDone) {
          // Single unbroken C-infinity camera arc across both approach and strike (skipped when global view is locked)
          if (useDuelCam) {
            const uActive = Math.min(1, elapsed / tStrikeDone);
            const sActive = 0.38 * uActive + 0.62 * easeInOutCubic(uActive);
            evalQuadraticBezier(camera.position, savedCamPos, duelCamMid, duelCamClose, sActive);
            evalQuadraticBezier(orbitControls.target, savedTarget, duelTargetStart, duelTargetEnd, sActive);
          }

          if (elapsed <= tApproach) {
            // Phase 1: Smooth Turn & Glide-In to Concrete Standoff Position
            phaseName = 'approach';
            const u = Math.min(1, elapsed / tApproach);
            applyConcreteTrajectory(u, startPos, strikePos);
            piece.mesh.rotation.y =
              u < 0.28 ? lerpAngle(startYaw, moveHeading, easeOutCubic(u / 0.28)) : moveHeading;
            if (captured && captured.mesh) {
              captured.mesh.rotation.y =
                u < 0.36 ? lerpAngle(defenderStartYaw, defenderFaceYaw, easeOutCubic(u / 0.36)) : defenderFaceYaw;
            }
            if (trailSpawnAccum >= 0.028) {
              trailSpawnAccum = 0;
              magicVfx.spawnTrailSpark(piece.mesh.position, piece.color, 0.105);
            }
            if (piece.type === 'rook' && u > 0.08 && u < 0.92 && slideDustAccum >= 0.055) {
              slideDustAccum = 0;
              stoneDestruction.spawnSlideDust(piece.mesh.position, piece.color, { x: dirX, z: dirZ });
            }
          } else {
            // Phase 2: Rigged Attack -> 45ms Hit-Stop -> Two-Stage Glowing Crack Recoil (~0.15s) -> Directional Shatter
            phaseName = 'strike';
            piece.mesh.rotation.x = 0;
            piece.mesh.rotation.z = 0;
            piece.mesh.rotation.y = moveHeading;
            if (!attackAnimStarted) {
              attackAnimStarted = true;
              playPieceClip(piece, 'Attack', false, 0.08);
              wizardAudio.playAttackSwing(piece.type, boardColToPan(toC));
            }

            // Keep any bystanders immediately adjacent to strikePos yielded slightly outward during the weapon swing
            for (const b of bystanders) {
              const dxB = strikePos.x - b.homePos.x;
              const dzB = strikePos.z - b.homePos.z;
              const dB = Math.hypot(dxB, dzB);
              if (dB < 0.42 && dB > 0.001) {
                const yieldDist = ((0.42 - dB) / 0.42) * 0.068;
                b.piece.mesh.position.set(
                  b.homePos.x - (dxB / dB) * yieldDist,
                  BOARD_SURFACE_Y,
                  b.homePos.z - (dzB / dB) * yieldDist
                );
              } else {
                b.piece.mesh.position.copy(b.homePos);
              }
            }

            const atkClipTime = (elapsed - tApproach) * atkProfile.timeScale;

            // Keep attacker continuously moving forward during wind-up stalk, downward strike, and post-shatter follow-through
            if (!shatterTriggered && captured && captured.mesh) {
              const stalkLead = 0.028;
              let lungeOffset = 0;
              if (atkClipTime < SWING_START_CLIP_TIME) {
                const windupProgress = Math.min(1, atkClipTime / Math.max(0.05, SWING_START_CLIP_TIME));
                lungeOffset = windupProgress * stalkLead;
              } else {
                const slashPhase = Math.min(
                  1,
                  (atkClipTime - SWING_START_CLIP_TIME) / Math.max(0.05, BLOW_CLIP_TIME - SWING_START_CLIP_TIME)
                );
                lungeOffset =
                  stalkLead + Math.sin(slashPhase * Math.PI * 0.85) * Math.max(0.018, atkProfile.maxLunge - stalkLead);
              }
              // Procedural kinetic wind-up & forward slam tilt for non-skeletal pieces (Classic Staunton / static GLB packs)
              const hasSkeletalAttack = Boolean(piece.actions && Object.keys(piece.actions).length > 0);
              let staticLiftY = 0;
              if (!hasSkeletalAttack) {
                if (atkClipTime < SWING_START_CLIP_TIME) {
                  const wu = Math.min(1, atkClipTime / Math.max(0.05, SWING_START_CLIP_TIME));
                  piece.mesh.rotation.x = -easeOutCubic(wu) * 0.22;
                  staticLiftY = easeOutCubic(wu) * 0.045;
                } else {
                  const su = Math.min(
                    1,
                    (atkClipTime - SWING_START_CLIP_TIME) / Math.max(0.05, BLOW_CLIP_TIME - SWING_START_CLIP_TIME)
                  );
                  piece.mesh.rotation.x = -0.22 + easeOutCubic(su) * 0.5;
                  staticLiftY = (1 - easeOutCubic(su)) * 0.045;
                }
              }
              piece.mesh.position.set(
                strikePos.x + dirX * lungeOffset,
                BOARD_SURFACE_Y + staticLiftY,
                strikePos.z + dirZ * lungeOffset
              );

              if (atkClipTime < CONTACT_CLIP_TIME) {
                captured.mesh.position.copy(endPos);
                captured.mesh.rotation.set(0, defenderFaceYaw, 0);
              } else {
                // Stage 1 Recoil (~0.15s): Defender pitches violently backward with glowing arcane fracture cracks!
                const crackU = Math.min(
                  1,
                  (atkClipTime - CONTACT_CLIP_TIME) / Math.max(0.04, BLOW_CLIP_TIME - CONTACT_CLIP_TIME)
                );
                const recoilDist = easeOutCubic(crackU) * 0.082;
                const tremorX = (Math.random() - 0.5) * 0.012 * (0.4 + crackU);
                const tremorZ = (Math.random() - 0.5) * 0.012 * (0.4 + crackU);
                captured.mesh.position.set(
                  endPos.x + dirX * recoilDist + tremorX,
                  BOARD_SURFACE_Y + Math.sin(crackU * Math.PI) * 0.024,
                  endPos.z + dirZ * recoilDist + tremorZ
                );
                // Pitch backward away from attacker's strike (defender faces attacker, so -X local tilts backward)
                captured.mesh.rotation.y = defenderFaceYaw;
                captured.mesh.rotation.x = -easeOutCubic(crackU) * 0.38;
                captured.mesh.rotation.z = Math.sin(crackU * Math.PI * 6) * 0.06;

                // Ramp emissive fracture crack intensity sharply right before explosion
                if (defenderCrackActive) {
                  defenderCrackMat.emissiveIntensity = 0.65 + Math.pow(crackU, 1.35) * 3.1;
                }
              }

              const curSep = piece.mesh.position.distanceTo(captured.mesh.position);
              if (curSep < (cameraTelemetry.minCombatSeparation ?? Infinity)) {
                cameraTelemetry.minCombatSeparation = Number(curSep.toFixed(3));
              }
            }

            // Stage 1 Contact: weapon strikes defender — crisp micro hit-stop, bright flash, pre-compiled crack mat & shake
            if (
              !defenderFlinchTriggered &&
              (atkClipTime >= CONTACT_CLIP_TIME || elapsed >= tContact + 0.06)
            ) {
              defenderFlinchTriggered = true;
              hitStopRemaining = captured && captured.type === 'queen' ? 0.032 : 0.014;
              cameraShakeTime = 0.24;
              cameraShakeDuration = 0.24;
              cameraShakeMag = 0.032;

              if (captured) {
                playPieceClip(captured, 'Shatter', false, 0.04);
                wizardAudio.playCaptureContact(piece.type, captured.type, boardColToPan(toC));
                const contactPt = new THREE.Vector3(
                  endPos.x - dirX * 0.08,
                  BOARD_SURFACE_Y + 0.26,
                  endPos.z - dirZ * 0.08
                );
                const theme = getPieceThemeById(activeThemeId);
                const contactSparkHex =
                  piece.color === 'w'
                    ? (theme.magic?.primary ?? 0xf5d76e)
                    : (theme.magic?.capture ?? 0xe65c4f);

                // Swap onto shared pre-compiled defenderCrackMat (zero runtime material.clone / shader compile!)
                if (captured.mesh) {
                  defenderCrackMat.color.setHex(captured.color === 'w' ? 0xd8d0c2 : 0x3b4250);
                  defenderCrackMat.emissive.setHex(contactSparkHex);
                  defenderCrackMat.emissiveIntensity = 0.85;
                  defenderCrackActive = true;
                  captured.mesh.traverse((child) => {
                    if (child.isMesh && child.userData.matSlot !== 'shadow') {
                      child.material = defenderCrackMat;
                    }
                  });
                }

                // Brief 0.4x slow-motion bullet-time when capturing a Queen!
                if (captured.type === 'queen') {
                  slowMoScale = 0.4;
                  slowMoRemaining = 0.48;
                }

                stoneDestruction.spawnContactFracture(
                  contactPt,
                  captured.color,
                  { x: dirX, z: dirZ },
                  contactSparkHex
                );
                impactFlashLight.position.copy(contactPt);
                impactFlashLight.intensity = 7.4;
              }
            }

            // Stage 2 Blow Burst (~0.15s later): defender explodes directionally into chiseled stone shards & marble dust!
            if (!shatterTriggered && (atkClipTime >= BLOW_CLIP_TIME || elapsed >= tImpact + 0.06)) {
              shatterTriggered = true;
              impactActualTime = elapsed;
              postShatterPiecePos.copy(piece.mesh.position);
              cameraShakeTime = 0.28;
              cameraShakeDuration = 0.28;
              cameraShakeMag = captured && captured.type === 'queen' ? 0.052 : 0.04;
              if (captured && captured.mesh) {
                const shatterOrigin = captured.mesh.position.clone();
                scene.remove(captured.mesh);
                cleanupDefenderCrackMats();
                spawnStoneShatter(shatterOrigin, captured.color, captured.type, { x: dirX, z: dirZ });
                wizardAudio.playCaptureImpact(captured.type, boardColToPan(toC));
                magicVfx.spawnCaptureExplosion(shatterOrigin, piece.color);
              }
            }

            // Immediately after shattering defender, attacker smoothly begins advancing toward endPos
            if (shatterTriggered) {
              const postStrikeSpan = Math.max(0.08, tStrikeDone - impactActualTime);
              const uFollow = Math.min(1, Math.max(0, (elapsed - impactActualTime) / postStrikeSpan));
              piece.mesh.position.lerpVectors(postShatterPiecePos, endPos, uFollow * 0.38);
              postStrikePiecePos.copy(piece.mesh.position);
            }
          }
        } else {
          // Phase 3: Complete Advance onto Captured Square & Smooth Turn-Back + Unhurried Camera Ease-Back
          phaseName = 'return';
          const uReturn = Math.min(1, (elapsed - tStrikeDone) / Math.max(0.1, totalDuration - tStrikeDone));
          const easeRet = easeInOutCubic(uReturn);
          const pieceAdvanceBlend = 0.35 * uReturn + 0.65 * easeRet;

          piece.mesh.position.lerpVectors(postStrikePiecePos, endPos, pieceAdvanceBlend);
          piece.mesh.rotation.y = lerpAngle(moveHeading, homeYaw, easeRet);
          if (useDuelCam) {
            camera.position.lerpVectors(duelCamClose, savedCamPos, easeRet);
            orbitControls.target.lerpVectors(duelTargetEnd, savedTarget, easeRet);
          }
        }

        if (useDuelCam) {
          camera.lookAt(orbitControls.target);
        }

        const stepDelta = camera.position.distanceTo(prevCamPos);
        const pieceStepDelta = piece.mesh.position.distanceTo(prevPiecePos);
        if (stepDelta > cameraTelemetry.maxStepDelta) {
          cameraTelemetry.maxStepDelta = stepDelta;
        }
        prevCamPos.copy(camera.position);
        prevPiecePos.copy(piece.mesh.position);

        cameraTelemetry.lastAttackSamples.push({
          t: Number(elapsed.toFixed(3)),
          phase: phaseName,
          camStep: Number(stepDelta.toFixed(4)),
          pieceStep: Number(pieceStepDelta.toFixed(4)),
          pos: [
            Number(camera.position.x.toFixed(3)),
            Number(camera.position.y.toFixed(3)),
            Number(camera.position.z.toFixed(3))
          ],
          target: [
            Number(orbitControls.target.x.toFixed(3)),
            Number(orbitControls.target.y.toFixed(3)),
            Number(orbitControls.target.z.toFixed(3))
          ],
          piecePos: [
            Number(piece.mesh.position.x.toFixed(3)),
            Number(piece.mesh.position.y.toFixed(3)),
            Number(piece.mesh.position.z.toFixed(3))
          ]
        });

        if (elapsed >= totalDuration) {
          finishMove();
          return true;
        }
        return false;
      }

      activeMoveTweens.push(stepMove);
      return true;
    }

    const activeMoveTweens = [];

    // =========================================================================
    // Single-Player Tactical AI (Auto-Plays Opponent Turn + Manual AI Button)
    // =========================================================================
    function chooseSmartAIMove(color, elo = aiElo) {
      const legalMoves = getAllLegalMoves(color);
      if (legalMoves.length === 0) return null;

      const preset = getEloPreset(elo);
      const scored = [];

      for (const m of legalMoves) {
        const piece = boardState[m.fromR][m.fromC];
        const target = boardState[m.toR][m.toC];
        let score = 0;

        // Material gain on capture
        if (target) {
          score += PIECE_VALUES[target.type] * 1.15 - PIECE_VALUES[piece.type] * 0.08;
        }

        // Center control bonus
        const centerDist = Math.abs(3.5 - m.toR) + Math.abs(3.5 - m.toC);
        score += (7 - centerDist) * 8;

        // Pawn advancement bonus
        if (piece.type === 'pawn') {
          const advance = color === 'w' ? (6 - m.toR) : (m.toR - 1);
          score += advance * 12;
        }

        // Simulate move to check if destination is hanging or gives check
        boardState[m.toR][m.toC] = piece;
        boardState[m.fromR][m.fromC] = null;
        const oppColor = color === 'w' ? 'b' : 'w';
        if (isKingInCheck(oppColor, boardState)) {
          score += 45;
        }
        // Check if opponent can recapture on destination square
        for (let rr = 0; rr < 8; rr++) {
          for (let cc = 0; cc < 8; cc++) {
            const opp = boardState[rr][cc];
            if (opp && opp.color === oppColor) {
              const oppMoves = getPseudoMovesForPiece(rr, cc, boardState);
              if (oppMoves.some((om) => om.r === m.toR && om.c === m.toC)) {
                score -= PIECE_VALUES[piece.type] * 0.75;
                break;
              }
            }
          }
        }
        boardState[m.fromR][m.fromC] = piece;
        boardState[m.toR][m.toC] = target;

        scored.push({ move: m, score });
      }

      scored.sort((a, b) => b.score - a.score);
      if (preset.elo >= 2000 || scored.length === 1) {
        return scored[0].move;
      }
      const bestScore = scored[0].score;
      const roll = Math.random();
      if (roll < preset.blunderChance) {
        const pool = scored.filter((s) => bestScore - s.score >= preset.blunderMinCp * 0.6);
        if (pool.length > 0) return pool[Math.floor(Math.random() * Math.min(4, pool.length))].move;
      }
      const pool = scored.filter((s) => bestScore - s.score <= Math.max(20, preset.maxCpDrop));
      const usePool = pool.length > 0 ? pool : [scored[0]];
      const temp = Math.max(8, preset.temperature);
      const weights = usePool.map((p) => Math.exp((p.score - bestScore) / temp));
      const sumW = weights.reduce((a, b) => a + b, 0);
      let pick = Math.random() * sumW;
      for (let i = 0; i < usePool.length; i++) {
        pick -= weights[i];
        if (pick <= 0) return usePool[i].move;
      }
      return usePool[0].move;
    }

    function doesMoveGiveCheck(move, color) {
      const p = boardState[move.fromR]?.[move.fromC];
      const tgt = boardState[move.toR]?.[move.toC];
      if (!p) return false;
      boardState[move.toR][move.toC] = p;
      boardState[move.fromR][move.fromC] = null;
      const opp = color === 'w' ? 'b' : 'w';
      const checks = isKingInCheck(opp, boardState);
      boardState[move.fromR][move.fromC] = p;
      boardState[move.toR][move.toC] = tgt;
      return checks;
    }

    async function triggerAIMoveNow() {
      if (isAnimatingMove || gameOver || aiThinking) return false;
      const turnColor = currentTurn;
      const legalMoves = getAllLegalMoves(turnColor);
      if (legalMoves.length === 0) return false;

      const mySearchSeq = ++aiSearchSeq;
      const searchElo = aiElo;
      aiThinking = true;
      updateTurnUI();
      notifyConfigChange();

      let chosen = null;
      try {
        chosen = await stockfishAgent.chooseMove({
          boardState,
          turn: turnColor,
          legalMoves,
          uciHistory: uciMoveHistory,
          elo: searchElo,
          mode: aiTrainingMode,
          trainingGoal: aiTrainingGoal,
          isInCheckAfterMove: (mv) => doesMoveGiveCheck(mv, turnColor)
        });
      } catch (e) {
        chosen = null;
      }

      // If this search was superseded/cancelled (e.g. user changed ELO mid-think, reset, or abandoned),
      // abort cleanly WITHOUT executing a fallback move or clobbering the newer search state.
      if (mySearchSeq !== aiSearchSeq) {
        return false;
      }

      aiThinking = false;
      if (isAnimatingMove || gameOver || currentTurn !== turnColor) {
        updateTurnUI();
        notifyConfigChange();
        return false;
      }

      if (!chosen) {
        chosen = chooseSmartAIMove(turnColor, searchElo);
      }
      if (!chosen) {
        updateTurnUI();
        notifyConfigChange();
        return false;
      }
      opponentFigure.pulseMoveReaction();
      return executeChessMove(chosen.fromR, chosen.fromC, chosen.toR, chosen.toC);
    }

    function maybeScheduleAIMove() {
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      if (gameOver || isAnimatingMove || preMoveHighlightTask || aiThinking) return;
      if (inHomeScreen || viewingTrophyWall || visionDrillState.active || broadcastSpectateMode) return;
      if (sparringPrompt || sparringChecking || openingCourseState.active) return;
      if (scriptedGameActive) return;
      if (!aiAutoPlay) return;

      const aiColor = playerColor === 'w' ? 'b' : 'w';
      if (currentTurn === aiColor) {
        aiTimer = setTimeout(() => {
          aiTimer = null;
          if (
            !scriptedGameActive &&
            currentTurn === aiColor &&
            !isAnimatingMove &&
            !gameOver &&
            !aiThinking
          ) {
            triggerAIMoveNow();
          }
        }, 420);
      }
    }

    // =========================================================================
    // Feature 3 (3a, 3b, 3c): Chess Notation Parser & Step-Through Choreography
    // =========================================================================
    function createInitialVirtualBoard() {
      const b = Array.from({ length: 8 }, () => Array(8).fill(null));
      const backRow = ['rook', 'knight', 'bishop', 'queen', 'king', 'bishop', 'knight', 'rook'];
      for (let c = 0; c < 8; c++) {
        b[7][c] = { type: backRow[c], color: 'w', hasMoved: false };
        b[6][c] = { type: 'pawn', color: 'w', hasMoved: false };
        b[1][c] = { type: 'pawn', color: 'b', hasMoved: false };
        b[0][c] = { type: backRow[c], color: 'b', hasMoved: false };
      }
      return b;
    }

    function getVirtualLegalMovesForSquare(r, c, vBoard) {
      const piece = vBoard[r][c];
      if (!piece) return [];
      const pseudo = getPseudoMovesForPiece(r, c, vBoard);
      const legal = [];
      for (const m of pseudo) {
        const savedTarget = vBoard[m.r][m.c];
        vBoard[m.r][m.c] = piece;
        vBoard[r][c] = null;
        const inCheck = isKingInCheck(piece.color, vBoard);
        vBoard[r][c] = piece;
        vBoard[m.r][m.c] = savedTarget;
        if (!inCheck) legal.push(m);
      }
      return legal;
    }

    function parseNotationToMoves(notationText) {
      const cleaned = String(notationText || '')
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/\{[^}]*\}/g, ' ')
        .replace(/;[^\n]*/g, ' ')
        .replace(/\([^)]*\)/g, ' ');

      const rawTokens = cleaned
        .split(/\s+/)
        .map((t) => t.replace(/^\d+\.+/g, '').trim())
        .filter((t) => t && !/^(1-0|0-1|1\/2-1\/2|\*|\d+\.?)$/.test(t));

      const vBoard = createInitialVirtualBoard();
      let turn = 'w';
      const parsedMoves = [];
      const promoMap = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' };
      const sanPieceMap = { N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king', P: 'pawn' };

      for (const rawTok of rawTokens) {
        let tok = rawTok.replace(/[+#!?]+$/g, '');
        if (!tok) continue;

        let matched = null;

        // 1. Castling (O-O / 0-0 / O-O-O / 0-0-0)
        if (/^(O-O-O|0-0-0|O-O|0-0)$/i.test(tok)) {
          const isQueenside = tok.length >= 5;
          const kr = turn === 'w' ? 7 : 0;
          const fromC = 4;
          const toC = isQueenside ? 2 : 6;
          if (vBoard[kr][fromC] && vBoard[kr][fromC].type === 'king') {
            matched = {
              fromR: kr,
              fromC,
              toR: kr,
              toC,
              pieceType: 'king',
              capture: false,
              promotion: null,
              castling: isQueenside ? 'q' : 'k'
            };
          }
        }

        // 2. Coordinate / UCI notation (e.g. e2e4, e2-e4, e4xd5, g1f3, e7e8q)
        if (!matched) {
          const uciMatch = tok.match(/^([a-h])([1-8])[-x]?([a-h])([1-8])(?:=?([qrbnQRBN]))?$/);
          if (uciMatch) {
            const fromC = uciMatch[1].charCodeAt(0) - 97;
            const fromR = 8 - parseInt(uciMatch[2], 10);
            const toC = uciMatch[3].charCodeAt(0) - 97;
            const toR = 8 - parseInt(uciMatch[4], 10);
            const promoChar = uciMatch[5] ? uciMatch[5].toLowerCase() : null;
            const p = vBoard[fromR]?.[fromC];
            if (p && p.color === turn) {
              matched = {
                fromR,
                fromC,
                toR,
                toC,
                pieceType: p.type,
                capture: Boolean(vBoard[toR]?.[toC]),
                promotion: promoChar ? promoMap[promoChar] : null
              };
            }
          }
        }

        // 3. Standard Algebraic Notation (SAN: e4, exd5, Nf3, Nc6, Bc4, Qxd5, Nbd7, R1e2, e8=Q)
        if (!matched) {
          let promotion = null;
          const promoEq = tok.match(/=([QRBNqrbn])$/);
          if (promoEq) {
            promotion = promoMap[promoEq[1].toLowerCase()] || 'queen';
            tok = tok.slice(0, -2);
          }

          let pieceType = 'pawn';
          let rest = tok;
          if (/^[NBRQK]/.test(rest)) {
            pieceType = sanPieceMap[rest[0]];
            rest = rest.slice(1);
          } else if (/^P/.test(rest)) {
            pieceType = 'pawn';
            rest = rest.slice(1);
          }

          const destMatch = rest.match(/([a-h])([1-8])$/);
          if (destMatch) {
            const toC = destMatch[1].charCodeAt(0) - 97;
            const toR = 8 - parseInt(destMatch[2], 10);
            const prefix = rest.slice(0, rest.length - 2).replace(/x/g, '');

            let disambigC = null;
            let disambigR = null;
            for (const ch of prefix) {
              if (ch >= 'a' && ch <= 'h') disambigC = ch.charCodeAt(0) - 97;
              else if (ch >= '1' && ch <= '8') disambigR = 8 - parseInt(ch, 10);
            }

            const candidates = [];
            for (let r = 0; r < 8; r++) {
              for (let c = 0; c < 8; c++) {
                const p = vBoard[r][c];
                if (!p || p.color !== turn || p.type !== pieceType) continue;
                if (disambigC !== null && c !== disambigC) continue;
                if (disambigR !== null && r !== disambigR) continue;
                const legals = getVirtualLegalMovesForSquare(r, c, vBoard);
                const hit = legals.find((m) => m.r === toR && m.c === toC);
                if (hit) {
                  candidates.push({
                    fromR: r,
                    fromC: c,
                    toR,
                    toC,
                    pieceType,
                    capture: Boolean(hit.capture || vBoard[toR][toC]),
                    promotion
                  });
                }
              }
            }
            if (candidates.length > 0) {
              matched = candidates[0];
            }
          }
        }

        if (!matched) {
          console.warn('Could not parse notation token:', rawTok);
          break;
        }

        const movingPiece = vBoard[matched.fromR][matched.fromC];
        vBoard[matched.fromR][matched.fromC] = null;
        if (matched.castling) {
          const kr = matched.fromR;
          if (matched.castling === 'k') {
            vBoard[kr][5] = vBoard[kr][7];
            vBoard[kr][7] = null;
          } else {
            vBoard[kr][3] = vBoard[kr][0];
            vBoard[kr][0] = null;
          }
        }
        const finalType =
          matched.promotion ||
          (movingPiece.type === 'pawn' && (matched.toR === 0 || matched.toR === 7)
            ? 'queen'
            : movingPiece.type);
        vBoard[matched.toR][matched.toC] = {
          type: finalType,
          color: turn,
          hasMoved: true
        };

        parsedMoves.push({
          index: parsedMoves.length,
          ply: parsedMoves.length + 1,
          moveNumber: Math.floor(parsedMoves.length / 2) + 1,
          color: turn,
          san: rawTok,
          fromR: matched.fromR,
          fromC: matched.fromC,
          toR: matched.toR,
          toC: matched.toC,
          pieceType: matched.pieceType,
          capture: matched.capture,
          promotion: matched.promotion || 'queen'
        });

        turn = turn === 'w' ? 'b' : 'w';
      }

      return parsedMoves;
    }

    function updateScriptBarUI() {
      const label = document.getElementById('script-step-label');
      const statusMsg = document.getElementById('script-status-msg');
      const prevBtn = document.getElementById('btn-script-prev');
      const nextBtn = document.getElementById('btn-script-next');

      const total = scriptMoves.length;
      if (label) {
        if (total === 0) {
          label.textContent = `Move ${moveHistory.length}`;
        } else if (scriptDeviated) {
          label.textContent = `Move ${moveHistory.length} • Custom Takeover`;
        } else if (scriptCursor < total) {
          const nextSan = scriptMoves[scriptCursor].san;
          label.textContent = `Step ${scriptCursor}/${total} • Next: ${nextSan}`;
        } else {
          label.textContent = `Step ${total}/${total} (Done)`;
        }
      }
      if (prevBtn) {
        prevBtn.disabled = moveHistory.length === 0 && !preMoveHighlightTask && !isAnimatingMove;
      }
      if (nextBtn) {
        nextBtn.disabled = gameOver || (!scriptDeviated && total > 0 && scriptCursor >= total && !preMoveHighlightTask);
      }
      if (statusMsg && total > 0) {
        if (scriptDeviated) {
          statusMsg.textContent = `Custom takeover active at Move ${moveHistory.length} (Use [ to step back or ] for AI move).`;
        } else {
          statusMsg.textContent = `Loaded ${total} half-moves. Step ${scriptCursor}/${total} ready (Use [ and ] to step, Arrow keys to rotate cam).`;
        }
      }
    }

    const DEFAULT_DIRECTOR_NOTATION =
      '1. e4 d5 2. exd5 Qxd5 3. Nc3 Qd8 4. d4 c6 5. Bc4 h6 6. Nf3 Bg4 7. Bxf7+ Kxf7 8. Ne5+ Ke8 9. Qxg4 Nf6 10. Qg6#';

    function loadNotationScript(notationStr, options = {}) {
      const parsed = parseNotationToMoves(notationStr);
      scriptMoves = parsed;
      scriptCursor = 0;
      scriptDeviated = false;
      scriptedGameActive = parsed.length > 0;
      const inputEl = document.getElementById('input-notation');
      if (inputEl && notationStr) {
        inputEl.value = notationStr;
      }
      resetChessBoard(Boolean(options.orientCamera), true);
      updateScriptBarUI();
      return {
        ok: parsed.length > 0,
        count: parsed.length,
        moves: parsed
      };
    }

    function completeCurrentMoveImmediately() {
      if (preMoveHighlightTask) {
        const mv = preMoveHighlightTask.move;
        const fromScriptFlag = Boolean(preMoveHighlightTask.fromScript);
        preMoveHighlightTask = null;
        executeChessMove(mv.fromR, mv.fromC, mv.toR, mv.toC, { fromScript: fromScriptFlag });
      }
      let safety = 0;
      while (activeMoveTweens.length > 0 && safety < 200) {
        safety++;
        for (let i = activeMoveTweens.length - 1; i >= 0; i--) {
          const done = activeMoveTweens[i](0.05);
          if (done) activeMoveTweens.splice(i, 1);
        }
      }
    }

    function isScriptMoveLegalOnCurrentBoard(mv) {
      if (!mv) return false;
      const piece = boardState[mv.fromR]?.[mv.fromC];
      if (!piece || piece.color !== currentTurn) return false;
      const destPiece = boardState[mv.toR]?.[mv.toC];
      if (destPiece && destPiece.color === piece.color) return false;
      const legals = getLegalMovesForPiece(mv.fromR, mv.fromC);
      return legals.some((m) => m.r === mv.toR && m.c === mv.toC);
    }

    function stepScriptForward() {
      if (gameOver) return false;

      // If a move animation or pre-move highlight is currently running, finish it cleanly before advancing
      if (isAnimatingMove || preMoveHighlightTask) {
        completeCurrentMoveImmediately();
        if (gameOver) return false;
        if (!scriptDeviated && scriptMoves.length > 0 && scriptCursor >= scriptMoves.length) return false;
      }

      // If no notation script has been loaded yet and no moves have been played, parse the default script in #input-notation
      if (scriptMoves.length === 0 && moveHistory.length === 0) {
        const defaultPgn =
          document.getElementById('input-notation')?.value || DEFAULT_DIRECTOR_NOTATION;
        loadNotationScript(defaultPgn, { orientCamera: false });
      }

      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }

      // Determine whether the next scripted move is still valid on the current board
      let nextMove = null;
      let isFromScript = false;
      if (!scriptDeviated && scriptCursor < scriptMoves.length) {
        const candidate = scriptMoves[scriptCursor];
        if (isScriptMoveLegalOnCurrentBoard(candidate)) {
          nextMove = candidate;
          isFromScript = true;
          scriptedGameActive = true;
        } else {
          scriptDeviated = true;
          scriptedGameActive = false;
        }
      }

      // If the user took over and deviated from the script, Next ] cleanly executes a smart legal move for currentTurn
      if (!nextMove) {
        if (!scriptDeviated && scriptMoves.length > 0 && scriptCursor >= scriptMoves.length) {
          return false;
        }
        const aiFallback = chooseSmartAIMove(currentTurn);
        if (!aiFallback) return false;
        nextMove = {
          fromR: aiFallback.fromR,
          fromC: aiFallback.fromC,
          toR: aiFallback.toR,
          toC: aiFallback.toC,
          color: currentTurn
        };
        isFromScript = false;
      }

      const chkHighlight = document.getElementById('chk-premove-highlight');
      const chkBoth = document.getElementById('chk-premove-both');
      const showPreHighlight = chkHighlight ? chkHighlight.checked : true;
      const highlightBothSides = chkBoth ? chkBoth.checked : false;

      // Feature 3c: When triggering moves for the player's side (or both sides if toggled),
      // first show selecting the piece and its legal destination squares before executing the move!
      if (showPreHighlight && (nextMove.color === playerColor || highlightBothSides)) {
        selectedSquare = { r: nextMove.fromR, c: nextMove.fromC };
        validMoves = getLegalMovesForPiece(nextMove.fromR, nextMove.fromC);
        showSquareHighlights(nextMove.fromR, nextMove.fromC, validMoves);
        preMoveHighlightTask = {
          move: nextMove,
          fromScript: isFromScript,
          elapsedSim: 0,
          startWallMs: performance.now(),
          duration: 0.62
        };
        updateScriptBarUI();
        return true;
      }

      return executeChessMove(nextMove.fromR, nextMove.fromC, nextMove.toR, nextMove.toC, {
        fromScript: isFromScript
      });
    }

    function stepScriptBackward() {
      if (preMoveHighlightTask) {
        preMoveHighlightTask = null;
        clearSquareHighlights();
        selectedSquare = null;
        validMoves = [];
        updateScriptBarUI();
        return true;
      }

      if (moveHistory.length === 0) {
        return false;
      }

      const lastEntry = moveHistory.pop();
      restoreBoardSnapshot(lastEntry.snapshot);
      return true;
    }

    // =========================================================================
    // Feature 1: Toggle All On-Screen UI Off/On for Clean Cinematic Recording
    // =========================================================================
    function toggleUI(forceHidden) {
      const shouldHide =
        typeof forceHidden === 'boolean'
          ? forceHidden
          : !document.body.classList.contains('cinematic-ui-hidden');
      document.body.classList.toggle('cinematic-ui-hidden', shouldHide);
      const btnHide = document.getElementById('btn-hide-ui');
      if (btnHide) {
        btnHide.textContent =
          uiLocale === 'en'
            ? shouldHide
              ? 'Show UI [H]'
              : 'Hide UI [H]'
            : shouldHide
            ? '显示界面 [H]'
            : '隐藏界面 [H]';
      }
      return shouldHide;
    }

    // =========================================================================
    // Feature 4: Video-Game Style WASD + R/F Translation & Arrow-Key Rotation
    // with Configurable Speed (Default 10%) & Smooth Ease-In / Ease-Out
    // =========================================================================
    const heldCameraKeys = new Set();
    const CAM_MOVE_KEY_CODES = new Set([
      'KeyW',
      'KeyA',
      'KeyS',
      'KeyD',
      'KeyR',
      'KeyF',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight'
    ]);
    let cameraKeySpeedPct = 35;
    let cameraRotSpeedPct = 35;
    const keyMoveVelocity = new THREE.Vector3(0, 0, 0);
    const keyRotVelocity = { yaw: 0, pitch: 0 };

    function setCameraKeySpeedPercent(pct) {
      const clamped = Math.max(1, Math.min(200, Math.round(Number(pct) || 10)));
      cameraKeySpeedPct = clamped;
      const sliderEl = document.getElementById('input-cam-speed');
      const valEl = document.getElementById('cam-speed-val');
      if (sliderEl && Number(sliderEl.value) !== clamped) {
        sliderEl.value = String(clamped);
      }
      if (valEl) {
        valEl.textContent = `${clamped}%`;
      }
      return cameraKeySpeedPct;
    }

    function setCameraRotSpeedPercent(pct) {
      const clamped = Math.max(1, Math.min(200, Math.round(Number(pct) || 10)));
      cameraRotSpeedPct = clamped;
      const sliderEl = document.getElementById('input-rot-speed');
      const valEl = document.getElementById('rot-speed-val');
      if (sliderEl && Number(sliderEl.value) !== clamped) {
        sliderEl.value = String(clamped);
      }
      if (valEl) {
        valEl.textContent = `${clamped}%`;
      }
      return cameraRotSpeedPct;
    }

    const camSpeedSliderEl = document.getElementById('input-cam-speed');
    if (camSpeedSliderEl) {
      camSpeedSliderEl.addEventListener('input', (e) => {
        setCameraKeySpeedPercent(e.target.value);
      });
      camSpeedSliderEl.addEventListener('change', (e) => {
        setCameraKeySpeedPercent(e.target.value);
      });
    }

    const rotSpeedSliderEl = document.getElementById('input-rot-speed');
    if (rotSpeedSliderEl) {
      rotSpeedSliderEl.addEventListener('input', (e) => {
        setCameraRotSpeedPercent(e.target.value);
      });
      rotSpeedSliderEl.addEventListener('change', (e) => {
        setCameraRotSpeedPercent(e.target.value);
      });
    }

    function isTypingInInput(el) {
      if (!el) return false;
      const tag = (el.tagName || '').toUpperCase();
      if (tag === 'TEXTAREA' || el.isContentEditable) return true;
      if (tag === 'INPUT') {
        const type = (el.type || '').toLowerCase();
        return type !== 'range' && type !== 'checkbox' && type !== 'button';
      }
      return false;
    }

    let spacePeekSavedCam = null;

    function setSpacePeekBannerVisible(show) {
      const el = document.getElementById('space-peek-indicator');
      if (el) el.classList.toggle('visible', Boolean(show));
    }

    function startSpaceOverheadPeek() {
      if (spacePeekSavedCam) return;
      if (inHomeScreen || viewingTrophyWall || activeDuelSavedCam) return;
      if (document.querySelector('.modal-backdrop.open')) return;
      flushOrbitControlsDamping();
      spacePeekSavedCam = {
        pos: camera.position.clone(),
        target: orbitControls.target.clone()
      };
      const zSign = playerColor === 'b' ? -1 : 1;
      const scale = getBoardFramingScale();
      smoothCameraTo(
        new THREE.Vector3(0, 0.78 + 3.65 * scale, zSign * (0.45 * scale)),
        new THREE.Vector3(0, 0.78, 0),
        0.24
      );
      setSpacePeekBannerVisible(true);
    }

    function releaseSpaceOverheadPeek(restoreCamera = true) {
      if (!spacePeekSavedCam) return;
      const saved = spacePeekSavedCam;
      spacePeekSavedCam = null;
      setSpacePeekBannerVisible(false);
      if (restoreCamera && !inHomeScreen && !viewingTrophyWall && !activeDuelSavedCam) {
        smoothCameraTo(saved.pos, saved.target, 0.28);
      }
    }

    orbitControls.addEventListener('start', () => {
      if (spacePeekSavedCam) {
        spacePeekSavedCam = null;
        setSpacePeekBannerVisible(false);
      }
    });

    window.addEventListener('keydown', (e) => {
      if (isTypingInInput(document.activeElement)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.code === 'Space') {
        if (!inHomeScreen && !viewingTrophyWall && !document.querySelector('.modal-backdrop.open')) {
          e.preventDefault();
          if (!e.repeat) {
            startSpaceOverheadPeek();
          }
        }
        return;
      }

      if (CAM_MOVE_KEY_CODES.has(e.code)) {
        e.preventDefault();
        heldCameraKeys.add(e.code);
        return;
      }

      if (e.code === 'KeyH' || e.code === 'KeyU') {
        e.preventDefault();
        toggleUI();
        return;
      }

      if (e.code === 'BracketLeft' && !inHomeScreen && !viewingTrophyWall && !document.querySelector('.modal-backdrop.open')) {
        if (sparringTimeline.length > 0 && !sparringPrompt && !openingCourseState.active) {
          e.preventDefault();
          sparringStepBack();
          return;
        }
      }

      if (e.code === 'BracketRight' && !inHomeScreen && !viewingTrophyWall && !document.querySelector('.modal-backdrop.open')) {
        if (sparringReviewPly !== null && !sparringPrompt && !openingCourseState.active) {
          e.preventDefault();
          sparringStepForward();
          return;
        }
      }

      if (e.code === 'Escape' && sparringReviewPly !== null && !document.querySelector('.modal-backdrop.open')) {
        e.preventDefault();
        sparringExitReview();
        return;
      }

      if (e.code === 'KeyR' && !inHomeScreen && !viewingTrophyWall && !document.querySelector('.modal-backdrop.open')) {
        e.preventDefault();
        resetCurrentCameraView();
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        releaseSpaceOverheadPeek(true);
        return;
      }
      if (CAM_MOVE_KEY_CODES.has(e.code)) {
        heldCameraKeys.delete(e.code);
      }
    });

    window.addEventListener('blur', () => {
      heldCameraKeys.clear();
      releaseSpaceOverheadPeek(true);
    });

    // =========================================================================
    // Feature 7: Checkmate Rigged King Fall-Over Animation & Cathedral Overlay
    // =========================================================================
    function spawnKingFallImpact(worldPos, color) {
      stoneDestruction.spawnKingCrownImpact(worldPos, color);
      impactFlashLight.position.set(worldPos.x, BOARD_SURFACE_Y + 0.35, worldPos.z);
      impactFlashLight.intensity = 6.2;
    }

    function showCheckmateBanner(winnerColor, defeatedColor, customTitle = null, customSub = null) {
      const overlay = document.getElementById('checkmate-overlay');
      const crownEl = document.getElementById('checkmate-crown');
      const titleEl = document.getElementById('checkmate-title');
      const subEl = document.getElementById('checkmate-subtitle');

      const isEn = uiLocale === 'en';
      const winnerName =
        winnerColor === 'w'
          ? isEn
            ? 'White'
            : '白方'
          : winnerColor === 'b'
          ? isEn
            ? 'Black'
            : '黑方'
          : isEn
          ? 'Both Sides'
          : '双方';
      const defeatedName =
        defeatedColor === 'w' ? (isEn ? 'White King' : '白王') : isEn ? 'Black King' : '黑王';

      if (crownEl) {
        crownEl.textContent = winnerColor === 'draw' ? '⚖' : winnerColor === 'w' ? '♔' : '♚';
      }
      if (titleEl) {
        titleEl.textContent = customTitle || (isEn ? 'Checkmate' : '将杀');
      }
      if (subEl) {
        subEl.textContent =
          customSub ||
          (isEn
            ? `${winnerName} Triumphs · The ${defeatedName} Has Fallen`
            : `${winnerName}获胜 · ${defeatedName}已陨落`);
      }
      if (overlay) {
        overlay.classList.add('visible');
      }
      checkmateState.bannerVisible = true;
    }

    function endGameByTimeout(flaggedColor) {
      if (gameOver) return;
      const isEn = uiLocale === 'en';
      const winnerColor = flaggedColor === 'w' ? 'b' : 'w';
      const flaggedLabel = flaggedColor === 'w' ? (isEn ? 'White' : '白方') : isEn ? 'Black' : '黑方';
      const winnerLabel = winnerColor === 'w' ? (isEn ? 'White' : '白方') : isEn ? 'Black' : '黑方';
      finalizeMatch(winnerColor, 'timeout');
      wizardAudio.playCheckmate(winnerColor === playerColor);
      updateTurnUI();
      showCheckmateBanner(
        winnerColor,
        flaggedColor,
        isEn ? 'Time Out' : '超时判负',
        isEn
          ? `${flaggedLabel} ran out of time · ${winnerLabel} Wins`
          : `${flaggedLabel}用时耗尽 · ${winnerLabel}赢得对局`
      );
    }

    function resignCurrentMatch() {
      if (gameOver || inHomeScreen) return;
      const isEn = uiLocale === 'en';
      const defeatedColor = playerColor === 'b' ? 'b' : 'w';
      const winnerColor = defeatedColor === 'w' ? 'b' : 'w';
      const loserLabel = defeatedColor === 'w' ? (isEn ? 'White' : '白方') : isEn ? 'Black' : '黑方';
      const winnerLabel = winnerColor === 'w' ? (isEn ? 'White' : '白方') : isEn ? 'Black' : '黑方';
      finalizeMatch(winnerColor, 'resign');
      wizardAudio.playCheckmate(false);
      updateTurnUI();
      showCheckmateBanner(
        winnerColor,
        defeatedColor,
        isEn ? 'Resigned' : '已认输',
        isEn
          ? `${loserLabel} resigned · ${winnerLabel} Wins`
          : `${loserLabel}投子认负 · ${winnerLabel}获胜`
      );
    }

    function triggerCheckmateSequence(defeatedColor = currentTurn, winnerColor = null) {
      const actualWinner = winnerColor || (defeatedColor === 'w' ? 'b' : 'w');

      // Find the defeated King on the board
      let kingPiece = null;
      let kingR = -1;
      let kingC = -1;
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const p = boardState[r][c];
          if (p && p.type === 'king' && p.color === defeatedColor) {
            kingPiece = p;
            kingR = r;
            kingC = c;
            break;
          }
        }
      }

      checkmateState.active = true;
      checkmateState.defeatedColor = defeatedColor;
      checkmateState.winnerColor = actualWinner;
      checkmateState.kingFallAngleDeg = 0;
      checkmateState.phase = 'stagger';

      if (!kingPiece || !kingPiece.mesh) {
        showCheckmateBanner(actualWinner, defeatedColor);
        return false;
      }

      // Find the checkmating attacker piece so the King falls away from the blow or into the clearest open square
      let attackerPos = null;
      if (moveHistory.length > 0) {
        const lastMv = moveHistory[moveHistory.length - 1].move;
        if (lastMv) {
          attackerPos = boardToWorld(lastMv.toR, lastMv.toC);
        }
      }
      if (!attackerPos) {
        for (let r = 0; r < 8; r++) {
          for (let c = 0; c < 8; c++) {
            const p = boardState[r][c];
            if (p && p.color === actualWinner) {
              const moves = getPseudoMovesForPiece(r, c, boardState);
              if (moves.some((m) => m.r === kingR && m.c === kingC)) {
                attackerPos = boardToWorld(r, c);
                break;
              }
            }
          }
        }
      }

      const homePos = boardToWorld(kingR, kingC);
      const forwardDirZ = defeatedColor === 'b' ? 1 : -1;

      // Evaluate 16 candidate fall directions around the King to pick the clearest open path on the board
      let bestDirX = 0.24;
      let bestDirZ = forwardDirZ * 0.97;
      let bestScore = -Infinity;

      const awayFromAttacker = attackerPos
        ? new THREE.Vector2(homePos.x - attackerPos.x, homePos.z - attackerPos.z).normalize()
        : new THREE.Vector2(0.25, forwardDirZ).normalize();

      for (let i = 0; i < 16; i++) {
        const ang = (i / 16) * Math.PI * 2;
        const dx = Math.cos(ang);
        const dz = Math.sin(ang);

        // Check where the King's crown (0.50m from base) lands in board coordinates
        const tipWorldX = homePos.x + dx * 0.44;
        const tipWorldZ = homePos.z + dz * 0.44;
        const tipC = Math.round(tipWorldX / BOARD_SQ_SIZE + 3.5);
        const tipR = Math.round(tipWorldZ / BOARD_SQ_SIZE + 3.5);

        let score = 0;
        // Prefer staying inside the 8x8 board surface
        if (tipR >= 0 && tipR < 8 && tipC >= 0 && tipC < 8) {
          score += 40;
          const occ = boardState[tipR]?.[tipC];
          if (!occ) {
            score += 65; // Open square for the fallen King's body & crown!
          } else if (occ !== kingPiece) {
            score -= 50;
          }
        } else {
          score -= 35;
        }

        // Prefer falling away from the attacker's blow or forward-diagonally toward the center
        score += (dx * awayFromAttacker.x + dz * awayFromAttacker.y) * 18;
        score += dz * forwardDirZ * 14;

        if (score > bestScore) {
          bestScore = score;
          bestDirX = dx;
          bestDirZ = dz;
        }
      }

      const fallLen = Math.hypot(bestDirX, bestDirZ) || 1;
      const fallDirX = bestDirX / fallLen;
      const fallDirZ = bestDirZ / fallLen;

      // Highlight the defeated King's square with a crimson-and-gold Checkmate ring
      clearSquareHighlights();
      const outerRingGeo = new THREE.RingGeometry(0.135, 0.175, 36);
      outerRingGeo.rotateX(-Math.PI / 2);
      const outerRingMat = new THREE.MeshBasicMaterial({ color: 0xe63946, side: THREE.DoubleSide });
      const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
      outerRing.position.set(homePos.x, BOARD_SURFACE_Y + 0.012, homePos.z);
      squareHighlightsGroup.add(outerRing);

      const innerRingGeo = new THREE.RingGeometry(0.10, 0.125, 36);
      innerRingGeo.rotateX(-Math.PI / 2);
      const innerRingMat = new THREE.MeshBasicMaterial({ color: 0xf5d76e, side: THREE.DoubleSide });
      const innerRing = new THREE.Mesh(innerRingGeo, innerRingMat);
      innerRing.position.set(homePos.x, BOARD_SURFACE_Y + 0.014, homePos.z);
      squareHighlightsGroup.add(innerRing);

      // Pause the King's idle mixer so its stone statue mesh pivots cleanly as a rigid monument
      if (kingPiece.currentAction) {
        kingPiece.currentAction.paused = true;
      }

      // Face the King toward the checkmating attacker (or forward) before toppling
      const baseYaw = attackerPos
        ? Math.atan2(attackerPos.x - homePos.x, attackerPos.z - homePos.z)
        : (defeatedColor === 'w' ? Math.PI : 0);
      const qBaseFacing = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), baseYaw);
      // Right-handed horizontal axis perpendicular to fallDir so +angle pitches the King's crown toward (fallDirX, 0, fallDirZ)
      const tiltAxis = new THREE.Vector3(fallDirZ, 0, -fallDirX).normalize();
      const qTilt = new THREE.Quaternion();

      // Smoothly frame the checkmate on the board if the user isn't manually flying the camera with WASD
      if (heldCameraKeys.size === 0) {
        const camSideX = homePos.x >= 0 ? -1.35 : 1.35;
        const camSideZ = homePos.z + forwardDirZ * 1.45;
        smoothCameraTo(
          new THREE.Vector3(homePos.x + camSideX, BOARD_SURFACE_Y + 1.15, camSideZ),
          new THREE.Vector3(
            homePos.x + fallDirX * 0.22,
            BOARD_SURFACE_Y + 0.18,
            homePos.z + fallDirZ * 0.22
          ),
          0.95
        );
      }

      const RIM_RADIUS = 0.135;    // Pedestal bottom rim radius so the lower edge stays grounded on the board
      const MAX_FALL_RAD = 1.50;   // 86 degrees: King lies fallen on its side across the board tiles
      const tStagger = 0.36;
      const tImpact = 1.12;
      const tTotal = 1.82;

      let elapsed = 0;
      let impactTriggered = false;
      let bannerShown = false;

      function applyKingTopplePose(thetaRad, shudderRoll = 0) {
        const clampedTheta = Math.max(-0.15, Math.min(1.55, thetaRad));
        checkmateState.kingFallAngleDeg = Number(((clampedTheta * 180) / Math.PI).toFixed(1));

        const px = homePos.x + fallDirX * RIM_RADIUS * (1 - Math.cos(clampedTheta));
        const py = BOARD_SURFACE_Y + RIM_RADIUS * Math.sin(Math.max(0, clampedTheta));
        const pz = homePos.z + fallDirZ * RIM_RADIUS * (1 - Math.cos(clampedTheta));
        kingPiece.mesh.position.set(px, py, pz);

        qTilt.setFromAxisAngle(tiltAxis, clampedTheta);
        if (Math.abs(shudderRoll) > 1e-4) {
          const qShudder = new THREE.Quaternion().setFromAxisAngle(
            new THREE.Vector3(fallDirX, 0, fallDirZ),
            shudderRoll
          );
          qTilt.multiply(qShudder);
        }
        kingPiece.mesh.quaternion.copy(qTilt).multiply(qBaseFacing);
      }

      function stepKingFall(dt) {
        if (!checkmateState.active || !kingPiece.mesh) return true;
        elapsed += dt;

        if (!bannerShown && elapsed >= 0.48) {
          bannerShown = true;
          showCheckmateBanner(actualWinner, defeatedColor);
        }

        if (elapsed <= tStagger) {
          // Phase 1: Royal Stagger & Tremor as the checkmate blow echoes through the King statue
          checkmateState.phase = 'stagger';
          const u = elapsed / tStagger;
          const shudder = Math.sin(u * Math.PI * 6) * 0.065 * (1 - u * 0.3);
          const initialLean = u * u * 0.12;
          applyKingTopplePose(initialLean, shudder);
        } else if (elapsed <= tImpact) {
          // Phase 2: Accelerating Gravity Topple around the stone pedestal rim (0.12 rad -> 1.50 rad = 86 deg)
          checkmateState.phase = 'topple';
          const u = Math.min(1, (elapsed - tStagger) / (tImpact - tStagger));
          const gravCurve = Math.pow(u, 2.25);
          const theta = 0.12 + (MAX_FALL_RAD - 0.12) * gravCurve;
          applyKingTopplePose(theta, 0);
        } else {
          // Phase 3: Heavy Stone Impact, Crown Shard Burst & Damped Restitution Bounce
          checkmateState.phase = 'impact';
          if (!impactTriggered) {
            impactTriggered = true;
            const crownImpactPos = new THREE.Vector3(
              homePos.x + fallDirX * 0.45,
              BOARD_SURFACE_Y,
              homePos.z + fallDirZ * 0.45
            );
            spawnKingFallImpact(crownImpactPos, defeatedColor);
          }

          const uBounce = Math.min(1, (elapsed - tImpact) / (tTotal - tImpact));
          const bounceAmp = 0.13 * Math.pow(1 - uBounce, 1.85);
          const theta = MAX_FALL_RAD - Math.abs(Math.sin(uBounce * Math.PI * 2.0)) * bounceAmp;
          applyKingTopplePose(theta, 0);

          // Subtle damped camera tremor when the heavy stone King crashes onto the altar board
          if (elapsed <= tImpact + 0.28) {
            const sProg = (elapsed - tImpact) / 0.28;
            const decay = (1 - sProg) * (1 - sProg);
            camera.position.y += Math.cos(sProg * Math.PI * 8) * 0.022 * decay;
          }
        }

        if (elapsed >= tTotal) {
          applyKingTopplePose(MAX_FALL_RAD, 0);
          checkmateState.phase = 'fallen';
          if (!bannerShown) {
            showCheckmateBanner(actualWinner, defeatedColor);
          }
          return true;
        }
        return false;
      }

      activeMoveTweens.push(stepKingFall);
      return true;
    }

    // =========================================================================
    // UI & Turn Status Updates
    // =========================================================================
    function updateTurnUI() {
      const turnDot = document.getElementById('turn-dot');
      const turnText = document.getElementById('turn-text');
      const modeBadge = document.getElementById('mode-badge');
      const btnAiMove = document.getElementById('btn-ai-move');
      const btnSideToggle = document.getElementById('btn-side-toggle');
      const roomPill = document.getElementById('room-pill');
      const capturedTray = document.getElementById('captured-tray');

      turnDot.className = 'turn-dot' + (currentTurn === 'b' ? ' black' : '');

      const legalMoves = getAllLegalMoves(currentTurn);
      const inCheck = isKingInCheck(currentTurn, boardState);

      // Update 3D Check Halo & sound feedback
      if (inCheck && legalMoves.length > 0) {
        let kingPos = null;
        for (let r = 0; r < 8; r++) {
          for (let c = 0; c < 8; c++) {
            const p = boardState[r][c];
            if (p && p.color === currentTurn && p.type === 'king') {
              kingPos = boardToWorld(r, c);
            }
          }
        }
        magicVfx.setCheckHalo(kingPos);
        if (lastCheckedSide !== currentTurn && moveHistory.length > 0) {
          wizardAudio.playCheck(currentTurn === playerColor);
        }
        lastCheckedSide = currentTurn;
      } else {
        magicVfx.setCheckHalo(null);
        lastCheckedSide = null;
      }

      const isEn = uiLocale === 'en';
      if (legalMoves.length === 0) {
        gameOver = true;
        if (inCheck) {
          const winnerColor = currentTurn === 'w' ? 'b' : 'w';
          const winner = winnerColor === 'w' ? (isEn ? 'White' : '白方') : isEn ? 'Black' : '黑方';
          turnText.textContent = isEn ? `Checkmate — ${winner} Wins` : `将杀 — ${winner}获胜`;
          finalizeMatch(winnerColor, 'checkmate');
          if (!checkmateState.active) {
            wizardAudio.playCheckmate(winnerColor === playerColor);
            triggerCheckmateSequence(currentTurn, winnerColor);
          }
        } else {
          turnText.textContent = isEn ? 'Stalemate — Draw' : '逼和 — 和棋';
          wizardAudio.playDraw();
          finalizeMatch('draw', 'stalemate');
          showCheckmateBanner(
            'draw',
            currentTurn,
            isEn ? 'Stalemate' : '逼和',
            isEn ? 'No legal moves remaining · Draw' : '无子可动 · 双方握手言和'
          );
        }
      } else if (gameOver && gameEndMeta) {
        const winSide =
          gameEndMeta.winnerColor === 'w' ? (isEn ? 'White' : '白方') : isEn ? 'Black' : '黑方';
        if (gameEndMeta.termination === 'timeout') {
          turnText.textContent = isEn ? `Timeout — ${winSide} Wins` : `超时判负 — ${winSide}获胜`;
        } else if (gameEndMeta.termination === 'resign') {
          turnText.textContent = isEn ? `Resigned — ${winSide} Wins` : `已认输 — ${winSide}获胜`;
        }
      } else {
        const turnLabel =
          currentTurn === 'w'
            ? isEn
              ? 'White to Move'
              : '白方走棋'
            : isEn
            ? 'Black to Move'
            : '黑方走棋';
        const aiColor = playerColor === 'w' ? 'b' : 'w';
        const isAiTurn = !scriptedGameActive && currentTurn === aiColor;
        if (inCheck) {
          turnText.textContent = aiThinking
            ? isEn
              ? `${turnLabel} (Check · AI...)`
              : `${turnLabel} (将军 · AI 思考中...)`
            : isEn
            ? `${turnLabel} (Check!)`
            : `${turnLabel} (将军!)`;
        } else if (aiThinking) {
          turnText.textContent = isEn ? `${turnLabel} (AI thinking...)` : `${turnLabel} (AI 思考中...)`;
        } else if (isAiTurn) {
          turnText.textContent = `${turnLabel} (AI)...`;
        } else {
          turnText.textContent = turnLabel;
        }
      }

      if (modeBadge) {
        const eloLabel = getEloPreset(aiElo).label;
        const modeName = isEn
          ? TRAINING_MODE_EN[aiTrainingMode]?.name || getTrainingMode(aiTrainingMode).name
          : getTrainingMode(aiTrainingMode).name;
        const goalName =
          aiTrainingGoal && aiTrainingGoal !== 'adaptive_mix'
            ? isEn
              ? TRAINING_GOAL_EN[aiTrainingGoal]?.name || getTrainingGoal(aiTrainingGoal).name
              : getTrainingGoal(aiTrainingGoal).name
            : '';
        modeBadge.textContent = `ELO ${eloLabel} · ${modeName}${goalName ? ` · ${goalName}` : ''}`;
      }
      if (btnAiMove) {
        btnAiMove.style.display = 'inline-flex';
      }
      if (btnSideToggle) {
        btnSideToggle.style.display = 'inline-flex';
        btnSideToggle.textContent =
          playerColor === 'w'
            ? isEn
              ? 'Play as Black'
              : '改执黑棋'
            : isEn
            ? 'Play as White'
            : '改执白棋';
      }
      if (roomPill) {
        roomPill.style.display = 'none';
      }

      // Only show the captured tray once at least one piece has been captured,
      // avoiding an empty banner over the top of the board at the start of a match.
      if (
        !inHomeScreen &&
        !viewingTrophyWall &&
        (capturedPieces.w.length > 0 || capturedPieces.b.length > 0)
      ) {
        const GLYPH = { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚' };
        const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
        // Tolerate either vocabulary, so a mid-game hot reload does not blank the tray.
        const key = (t) => PIECE_LETTER[t] || t;
        const total = (list) => list.reduce((sum, t) => sum + (VALUE[key(t)] || 0), 0);
        const chips = (list) =>
          list
            .slice()
            .sort((a, b) => (VALUE[key(b)] || 0) - (VALUE[key(a)] || 0))
            .map((t) => `<span class="captured-chip">${GLYPH[key(t)] || ''}</span>`)
            .join('');
        const diff = total(capturedPieces.w) - total(capturedPieces.b);
        const sides = [
          { color: 'w', label: isEn ? 'W' : '白', adv: diff > 0 ? diff : 0 },
          { color: 'b', label: isEn ? 'B' : '黑', adv: diff < 0 ? -diff : 0 },
        ].filter((s) => capturedPieces[s.color].length > 0);
        capturedTray.innerHTML = sides
          .map(
            (s) => `
            <span class="captured-side">
              <span class="captured-side-label">${s.label}</span>
              <span class="captured-chips ${s.color}">${chips(capturedPieces[s.color])}</span>
              ${s.adv > 0 ? `<span class="captured-adv">+${s.adv}</span>` : ''}
            </span>`,
          )
          .join('');
      } else {
        capturedTray.innerHTML = '';
      }
      if (typeof updateScriptBarUI === 'function') updateScriptBarUI();
    }

    // =========================================================================
    // Raycasting, Hover Piece Identifier & Shared Board Click Interaction
    // =========================================================================
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const hoverPointer = new THREE.Vector2();
    const hoverPieceMeshes = [];
    let pointerDownPos = { x: 0, y: 0 };
    let lastHoverRaycastAt = 0;

    function updateHoverTooltip(piece) {
      if (hoveredPiece !== (piece || null)) {
        hoveredPiece = piece || null;
        syncFloatingBadgeVisibility();
      }
      const tip = document.getElementById('piece-hover-tip');
      if (!tip) return;
      if (!piece || inHomeScreen || viewingTrophyWall) {
        tip.classList.remove('visible');
        return;
      }
      const files = 'abcdefgh';
      const sq = `${files[piece.c] || ''}${8 - piece.r}`;
      const dict = PIECE_LABEL[uiLocale === 'en' ? 'en' : 'zh'];
      const sideLabel = dict[piece.color];
      const typeLabel = dict[piece.type];
      const text = uiLocale === 'en' ? `${sideLabel} ${typeLabel} · ${sq}` : `${sideLabel}${typeLabel} · ${sq}`;
      if (tip.textContent !== text) {
        tip.textContent = text;
      }
      tip.classList.add('visible');
    }

    function handleBoardSquareClick(clickedR, clickedC) {
      if (clickedR < 0 || clickedR > 7 || clickedC < 0 || clickedC > 7) return false;
      if (inHomeScreen || viewingTrophyWall || broadcastSpectateMode) return false;
      if (visionDrillState.active) {
        return handleVisionDrillSquareClick(clickedR, clickedC);
      }
      if (isAnimatingMove || gameOver || aiThinking || sparringChecking) return false;
      if (sparringPrompt || sparringReviewPly !== null) return false;
      if (openingCourseState.active && openingCourseState.completed) return false;
      if (!scriptedGameActive && currentTurn !== playerColor && (aiTimer !== null || aiThinking)) {
        return false;
      }

      if (preMoveHighlightTask) {
        preMoveHighlightTask = null;
      }

      // Deliberate Mode: allow player to mark opponent threat square before committing candidate move
      if (deliberateCandidate) {
        if (clickedR === deliberateCandidate.toR && clickedC === deliberateCandidate.toC) {
          return confirmDeliberateMove();
        }
        if (clickedR === deliberateCandidate.fromR && clickedC === deliberateCandidate.fromC) {
          return cancelDeliberateMove();
        }
        return markDeliberateThreat(clickedR, clickedC);
      }

      if (selectedSquare) {
        const move = validMoves.find(
          (m) =>
            (m.r === clickedR && m.c === clickedC) ||
            (m.castle && m.r === clickedR && m.rookFromC === clickedC)
        );
        if (move) {
          if (deliberateMode && !scriptedGameActive && currentTurn === playerColor) {
            const movingPiece = boardState[selectedSquare.r]?.[selectedSquare.c];
            const threats = analyzeCandidateOpponentThreats(
              selectedSquare.r,
              selectedSquare.c,
              move.r,
              move.c
            );
            deliberateCandidate = {
              fromR: selectedSquare.r,
              fromC: selectedSquare.c,
              toR: move.r,
              toC: move.c,
              fromSq: rcToAlgebraic(selectedSquare.r, selectedSquare.c),
              toSq: rcToAlgebraic(move.r, move.c),
              pieceType: movingPiece?.type || 'pawn',
              isCapture: Boolean(move.capture),
              threatR: null,
              threatC: null,
              threatSq: null,
              threatPieceLabel: null,
              attackerSquares: threats.attackerSquares,
              threatTargetSquares: threats.threatTargetSquares,
              opponentThreatCount: threats.attackerSquares.length,
              markedIsRealThreat: false
            };
            renderDeliberateHighlights();
            wizardAudio.playSelect(movingPiece?.type || 'pawn', boardColToPan(move.c));
            notifyConfigChange();
            return true;
          }
          executeChessMove(selectedSquare.r, selectedSquare.c, move.r, move.c);
          syncFloatingBadgeVisibility();
          notifyConfigChange();
          return true;
        }
      }

      const clickedPiece = boardState[clickedR]?.[clickedC];
      if (clickedPiece && clickedPiece.color === currentTurn) {
        selectedSquare = { r: clickedR, c: clickedC };
        validMoves = getLegalMovesForPiece(clickedR, clickedC);
        showSquareHighlights(clickedR, clickedC, validMoves);
        syncFloatingBadgeVisibility();
        notifyConfigChange();
        return true;
      } else {
        const hadSelection = Boolean(
          selectedSquare && (selectedSquare.r !== clickedR || selectedSquare.c !== clickedC)
        );
        clearSquareHighlights();
        selectedSquare = null;
        validMoves = [];
        if (hadSelection) {
          wizardAudio.playInvalidMove(boardColToPan(clickedC));
        }
        syncFloatingBadgeVisibility();
        notifyConfigChange();
        return false;
      }
    }

    // Unlock audio on the very first gesture anywhere, not only on the board.
    wizardAudio.unlockOnFirstGesture();

    renderer.domElement.addEventListener('pointerdown', (e) => {
      wizardAudio.unlock();
      pointerDownPos = { x: e.clientX, y: e.clientY };
    });

    renderer.domElement.addEventListener('pointermove', (e) => {
      if (e.buttons !== 0 || inHomeScreen || viewingTrophyWall || isAnimatingMove) {
        updateHoverTooltip(null);
        return;
      }
      const now = performance.now();
      if (now - lastHoverRaycastAt < 50) return;
      lastHoverRaycastAt = now;

      const rect = getCachedCanvasRect();
      hoverPointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      hoverPointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(hoverPointer, camera);

      hoverPieceMeshes.length = 0;
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const p = boardState[r][c];
          if (p && p.mesh) hoverPieceMeshes.push(p.mesh);
        }
      }
      const hits = raycaster.intersectObjects(hoverPieceMeshes, true);
      if (hits.length === 0) {
        updateHoverTooltip(null);
        return;
      }
      let obj = hits[0].object;
      while (obj) {
        if (obj.userData && obj.userData.piece) {
          updateHoverTooltip(obj.userData.piece);
          return;
        }
        obj = obj.parent;
      }
      updateHoverTooltip(null);
    });

    renderer.domElement.addEventListener('pointerleave', () => {
      updateHoverTooltip(null);
    });

    renderer.domElement.addEventListener('pointerup', (e) => {
      const moveDist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (moveDist > 6) return;
      if (inHomeScreen || viewingTrophyWall) return;
      if (isAnimatingMove || gameOver || aiThinking) return;

      // Block input only while the AI auto-move timer is still pending for the other side
      if (!scriptedGameActive && currentTurn !== playerColor && (aiTimer !== null || aiThinking)) return;

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointer, camera);

      const pieceMeshes = [];
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          if (boardState[r][c] && boardState[r][c].mesh) {
            pieceMeshes.push(boardState[r][c].mesh);
          }
        }
      }

      const hits = raycaster.intersectObjects([...pieceMeshes, ...boardSquareMeshes], true);
      if (hits.length === 0) {
        if (preMoveHighlightTask) preMoveHighlightTask = null;
        clearSquareHighlights();
        selectedSquare = null;
        validMoves = [];
        syncFloatingBadgeVisibility();
        notifyConfigChange();
        return;
      }

      let clickedR = -1;
      let clickedC = -1;
      let obj = hits[0].object;
      while (obj) {
        if (obj.userData && obj.userData.piece) {
          clickedR = obj.userData.piece.r;
          clickedC = obj.userData.piece.c;
          break;
        }
        if (obj.userData && obj.userData.isSquare) {
          clickedR = obj.userData.r;
          clickedC = obj.userData.c;
          break;
        }
        obj = obj.parent;
      }

      if (clickedR === -1) return;
      handleBoardSquareClick(clickedR, clickedC);
    });

    // =========================================================================
    // Camera Presets & HUD Controls
    // =========================================================================
    const camButtons = [
      'btn-cam-player',
      'btn-cam-top',
      'btn-cam-side',
      'btn-cam-wide'
    ];

    function setActiveCamButton(activeId) {
      for (const id of camButtons) {
        const el = document.getElementById(id);
        if (el) el.classList.toggle('active', id === activeId);
      }
    }

    let playerCamSide = 'w';     // toggles 'w' (White) <-> 'b' (Black) on repeat click of Player Cam
    let overheadCamSide = 'w';   // toggles 'w' (White) <-> 'b' (Black) on repeat click of Overhead
    let sideCamSide = 'east';    // toggles 'east' (+X) <-> 'west' (-X) on repeat click of Side
    let cathedralWideSide = 'north'; // toggles 'north' (Rose Window) <-> 'south' (Narthex Triptych) on repeat click of Cathedral

    function setCameraPose(posArr, targetArr) {
      activeCamTransition = null;
      if (Array.isArray(posArr) && posArr.length === 3) {
        camera.position.set(posArr[0], posArr[1], posArr[2]);
      }
      if (Array.isArray(targetArr) && targetArr.length === 3) {
        orbitControls.target.set(targetArr[0], targetArr[1], targetArr[2]);
      }
      enforceCathedralBoundsAndSolidColumns(null, camera.position, orbitControls.target);
      flushOrbitControlsDamping();
    }

    function setCameraPreset(preset) {
      const prevPreset = activeCameraPreset;
      if (preset !== 'trophy_wall' && viewingTrophyWall) {
        viewingTrophyWall = false;
        updateClockDOM();
      }
      if (preset === 'trophy_wall') {
        viewingTrophyWall = true;
        activeCameraPreset = 'trophy_wall';
        document
          .querySelectorAll('#btn-cam-player, #btn-cam-wide, #btn-cam-top, #btn-cam-side')
          .forEach((b) => b.classList.remove('active'));
        // Positioned above the west brazier height (1.95m) facing the castle wall-mounted heraldic banners & crests head-on
        smoothCameraTo(new THREE.Vector3(-1.72, 2.86, 0.0), new THREE.Vector3(-6.50, 2.74, 0.0), 0.92);
        updateClockDOM();
        notifyConfigChange();
      } else if (preset === 'player') {
        const wasPlayerActive =
          prevPreset === 'player' || document.getElementById('btn-cam-player')?.classList.contains('active');
        if (wasPlayerActive) {
          playerCamSide = playerCamSide === 'w' ? 'b' : 'w';
        } else {
          playerCamSide = playerColor === 'b' ? 'b' : 'w';
        }
        activeCameraPreset = 'player';
        setActiveCamButton('btn-cam-player');
        setCameraForSide(playerCamSide, false);
        notifyConfigChange();
      } else if (preset === 'top') {
        const wasTopActive =
          prevPreset === 'top' || document.getElementById('btn-cam-top')?.classList.contains('active');
        if (wasTopActive) {
          overheadCamSide = overheadCamSide === 'w' ? 'b' : 'w';
        } else {
          overheadCamSide = playerColor === 'b' ? 'b' : 'w';
        }
        activeCameraPreset = 'top';
        setActiveCamButton('btn-cam-top');
        setOverheadCameraForSide(overheadCamSide, false);
        notifyConfigChange();
      } else if (preset === 'side') {
        const wasSideActive =
          prevPreset === 'side' || document.getElementById('btn-cam-side')?.classList.contains('active');
        if (wasSideActive) {
          sideCamSide = sideCamSide === 'east' ? 'west' : 'east';
        } else {
          sideCamSide = 'east';
        }
        activeCameraPreset = 'side';
        setActiveCamButton('btn-cam-side');
        const xSign = sideCamSide === 'west' ? -1 : 1;
        const scale = getBoardFramingScale();
        smoothCameraTo(
          new THREE.Vector3(xSign * (3.15 * scale), 0.78 + 1.85 * scale, 0),
          new THREE.Vector3(0, 0.80, 0),
          0.72
        );
        notifyConfigChange();
      } else if (preset === 'wide') {
        const wasWideActive =
          prevPreset === 'wide' || document.getElementById('btn-cam-wide')?.classList.contains('active');
        if (wasWideActive) {
          cathedralWideSide = cathedralWideSide === 'north' ? 'south' : 'north';
        } else {
          cathedralWideSide = playerColor === 'b' ? 'south' : 'north';
        }
        activeCameraPreset = 'wide';
        setActiveCamButton('btn-cam-wide');
        if (cathedralWideSide === 'south') {
          smoothCameraTo(new THREE.Vector3(0, 2.55, -6.65), new THREE.Vector3(0, 1.95, 2.50), 0.85);
        } else {
          smoothCameraTo(new THREE.Vector3(0, 2.55, 6.65), new THREE.Vector3(0, 1.95, -2.50), 0.85);
        }
        notifyConfigChange();
      } else if (preset === 'white_backdrop') {
        smoothCameraTo(new THREE.Vector3(0, 2.35, -3.10), new THREE.Vector3(0, 2.20, 8.50), 0.85);
      } else if (preset === 'vaults') {
        smoothCameraTo(new THREE.Vector3(-1.60, 2.65, 3.20), new THREE.Vector3(2.20, 7.60, -9.50), 0.85);
      } else if (preset === 'side_windows') {
        smoothCameraTo(new THREE.Vector3(-1.40, 2.30, 0.60), new THREE.Vector3(5.20, 4.10, -5.80), 0.85);
      } else if (preset === 'back_windows') {
        smoothCameraTo(new THREE.Vector3(0, 3.40, -7.80), new THREE.Vector3(0, 4.60, -18.10), 0.85);
      } else if (preset === 'rear_windows') {
        smoothCameraTo(new THREE.Vector3(0, 3.40, 7.80), new THREE.Vector3(0, 4.60, 18.10), 0.85);
      }
    }

    function resetCurrentCameraView() {
      if (viewingTrophyWall) return;
      if (broadcastSpectateMode) {
        setBroadcastCameraForSide(broadcastOrientation || 'w', false);
        return;
      }
      const scale = getBoardFramingScale();
      if (activeCameraPreset === 'top') {
        const { pos, target } = getOverheadCameraPose(overheadCamSide);
        setBoardCoordinateOrientation(overheadCamSide);
        smoothCameraTo(pos, target, 0.55);
      } else if (activeCameraPreset === 'side') {
        const xSign = sideCamSide === 'west' ? -1 : 1;
        smoothCameraTo(
          new THREE.Vector3(xSign * (3.15 * scale), 0.78 + 1.85 * scale, 0),
          new THREE.Vector3(0, 0.80, 0),
          0.55
        );
      } else if (activeCameraPreset === 'wide') {
        if (cathedralWideSide === 'south') {
          smoothCameraTo(new THREE.Vector3(0, 2.55, -6.65), new THREE.Vector3(0, 1.95, 2.50), 0.65);
        } else {
          smoothCameraTo(new THREE.Vector3(0, 2.55, 6.65), new THREE.Vector3(0, 1.95, -2.50), 0.65);
        }
      } else {
        activeCameraPreset = 'player';
        playerCamSide = playerColor === 'b' ? 'b' : 'w';
        setActiveCamButton('btn-cam-player');
        setCameraForSide(playerCamSide, false);
      }
    }

    document.getElementById('btn-checkmate-replay')?.addEventListener('click', () => {
      const defCol = checkmateState.defeatedColor || currentTurn;
      const winCol = checkmateState.winnerColor || (defCol === 'w' ? 'b' : 'w');
      triggerCheckmateSequence(defCol, winCol);
    });
    document.getElementById('btn-checkmate-newgame')?.addEventListener('click', () => {
      resetChessBoard(true, false);
    });
    document.getElementById('btn-checkmate-dismiss')?.addEventListener('click', () => {
      const overlay = document.getElementById('checkmate-overlay');
      if (overlay) overlay.classList.remove('visible');
      checkmateState.bannerVisible = false;
    });

    // =========================================================================
    // Programmatic API for Automated Verification & Camera Inspection
    // =========================================================================
    window.wizardChess = {
      setCameraPreset,
      setCameraPose,
      setCameraLook: setCameraPose,
      setCameraKeySpeedPercent,
      setCameraRotSpeedPercent,
      setWallStoneLook,
      nextWallStoneLook,
      prevWallStoneLook,
      setFloorStoneLook,
      nextFloorStoneLook,
      prevFloorStoneLook,
      WALL_STONE_LOOKS,
      FLOOR_STONE_LOOKS,
      holdCameraKey: (code, down = true) => {
        if (down) heldCameraKeys.add(code);
        else heldCameraKeys.delete(code);
      },
      executeChessMove,
      triggerAIMoveNow,
      resetChessBoard,
      loadFenPosition,
      loadEndgameDrill: (drillId) => {
        const drill = ENDGAME_DRILLS.find((d) => d.id === drillId);
        if (!drill) return false;
        aiTrainingMode = 'endgame';
        try {
          localStorage.setItem('wizard_chess_ai_mode', 'endgame');
        } catch (e) {}
        return loadFenPosition(drill.fen, drill.playerSide, drill.id);
      },
      setPieceSet: (pieceSetId) => applyPieceSet(pieceSetId),
      setPieceTheme: (themeId) => applyPieceTheme(themeId),
      setLightingConfig: (partial) => applyLightingConfig(partial, true),
      setLightingPreset: (presetId) => setLightingPreset(presetId),
      resetLightingConfig: () => resetLightingConfig(),
      getLightingDiagnostics: () => ({
        config: { ...lightingConfig },
        exposure: Number(renderer.toneMappingExposure.toFixed(3)),
        keyIntensity: Number(keyLight.intensity.toFixed(3)),
        hemiIntensity: Number(hemiLight.intensity.toFixed(3)),
        shadowsEnabled: Boolean(renderer.shadowMap.enabled),
        atmosphere: cathedralAtmosphere.getDiagnostics(),
      }),
      saveCurrentGameReplay: (label) => saveCurrentGameReplay(label),
      setGraphicsQuality: (mode) => applyGraphicsQualityProfile(mode),
      setAiElo: (elo) => {
        const nextElo = getEloPreset(Number(elo) || 1200).elo;
        const changed = nextElo !== aiElo;
        aiElo = nextElo;
        try {
          localStorage.setItem('wizard_chess_ai_elo', String(aiElo));
        } catch (e) {}
        if (changed) {
          stockfishAgent.notifyEloChanged(aiElo);
          if (aiThinking) {
            aiSearchSeq++;
            aiThinking = false;
            maybeScheduleAIMove();
          }
        }
        updateTurnUI();
        notifyConfigChange();
      },
      setTrainingMode: (modeId) => {
        aiTrainingMode = getTrainingMode(modeId).id;
        try {
          localStorage.setItem('wizard_chess_ai_mode', aiTrainingMode);
        } catch (e) {}
        updateTurnUI();
        notifyConfigChange();
      },
      setTrainingGoal: (goalId) => {
        aiTrainingGoal = getTrainingGoal(goalId).id;
        try {
          localStorage.setItem('wizard_chess_ai_goal', aiTrainingGoal);
        } catch (e) {}
        updateTurnUI();
        notifyConfigChange();
      },
      setLocale: (nextLocale) => {
        uiLocale = nextLocale === 'en' ? 'en' : 'zh';
        setStoredLocale(uiLocale);
        const btnHide = document.getElementById('btn-hide-ui');
        if (btnHide) {
          const isHidden = document.body.classList.contains('cinematic-ui-hidden');
          btnHide.textContent =
            uiLocale === 'en'
              ? isHidden
                ? 'Show UI [H]'
                : 'Hide UI [H]'
              : isHidden
              ? '显示界面 [H]'
              : '隐藏界面 [H]';
        }
        updateTurnUI();
        notifyConfigChange();
      },
      setAudioEnabled: (val) => {
        wizardAudio.setEnabled(Boolean(val));
        // Turning sound on plays a short chime: it confirms the setting worked and
        // doubles as the gesture that resumes a suspended AudioContext.
        if (val) {
          wizardAudio.unlock();
          wizardAudio.playSelect('queen', 0);
        }
        notifyConfigChange();
      },
      setAudioAmbienceEnabled: (val) => {
        wizardAudio.setAmbienceEnabled(Boolean(val));
        notifyConfigChange();
      },
      setAudioVolume: (val) => {
        wizardAudio.setVolume(Number(val));
        notifyConfigChange();
      },
      playStoneImpact: (weight = 1.0, pan = 0, gainScale = 1.0) => {
        wizardAudio.unlock();
        wizardAudio.playStoneImpact(Number(weight), Number(pan), Number(gainScale));
      },
      playCrystalChime: (pieceType = 'bishop', pan = 0, gainScale = 0.72) => {
        wizardAudio.unlock();
        wizardAudio.playCrystalChime(String(pieceType), Number(pan), Number(gainScale));
      },
      setVfxEnabled: (val) => {
        magicVfx.setEnabled(Boolean(val));
        notifyConfigChange();
      },
      setLockGlobalView: (val) => {
        lockGlobalView = Boolean(val);
        try {
          localStorage.setItem('wizard_chess_lock_global_view', lockGlobalView ? '1' : '0');
        } catch (e) {}
        notifyConfigChange();
      },
      setTournamentFocusMode: (val) => {
        tournamentFocusMode = Boolean(val);
        try {
          localStorage.setItem('wizard_chess_otb_focus', tournamentFocusMode ? '1' : '0');
        } catch (e) {}
        if (selectedSquare && !deliberateCandidate && !visionDrillState.active) {
          showSquareHighlights(selectedSquare.r, selectedSquare.c, validMoves);
        }
        syncFloatingBadgeVisibility();
        notifyConfigChange();
      },
      setDeliberateMode: (val) => {
        deliberateMode = Boolean(val);
        try {
          localStorage.setItem('wizard_chess_otb_deliberate', deliberateMode ? '1' : '0');
        } catch (e) {}
        if (!deliberateMode && deliberateCandidate) {
          deliberateCandidate = null;
          clearSquareHighlights();
        }
        notifyConfigChange();
      },
      confirmDeliberateMove: () => confirmDeliberateMove(),
      cancelDeliberateMove: () => cancelDeliberateMove(),
      markDeliberateThreat: (r, c) => markDeliberateThreat(r, c),
      startOtbVisionDrill: (category = 'mixed') => startOtbVisionDrill(category),
      nextOtbVisionChallenge: () => nextOtbVisionChallenge(),
      revealOtbVisionTargets: () => revealOtbVisionTargets(),
      stopOtbVisionDrill: () => stopOtbVisionDrill(),
      setSparringMode: (val) => {
        sparringMode = Boolean(val);
        try {
          localStorage.setItem('wizard_chess_sparring_mode', sparringMode ? '1' : '0');
        } catch (e) {}
        if (!sparringMode) {
          cancelSparringDemo(true);
          sparringChecking = false;
          sparringRetryHint = null;
          sparringOpponentThreat = null;
          sparringShowThreatArrow = false;
          if (sparringPrompt) {
            sparringPrompt = null;
            clearSquareHighlights();
            maybeScheduleAIMove();
          }
        } else if (!inHomeScreen && !gameOver && currentTurn === playerColor) {
          triggerLiveEvalUpdate();
        }
        notifyConfigChange();
      },
      setSparringStrictness: (level) => {
        sparringStrictness = level === 'strict' ? 'strict' : 'gentle';
        try {
          localStorage.setItem('wizard_chess_sparring_strictness', sparringStrictness);
        } catch (e) {}
        notifyConfigChange();
      },
      setSparringIntervention: (mode) => {
        sparringIntervention =
          mode === 'active' || mode === 'blunder_only' || mode === 'quiet' ? mode : 'quiet';
        try {
          localStorage.setItem('wizard_chess_sparring_intervention', sparringIntervention);
        } catch (e) {}
        notifyConfigChange();
        return sparringIntervention;
      },
      setSparringThreatRadar: (val) => {
        const nextTiming = val ? (sparringThreatTiming === 'off' ? 'on_demand' : sparringThreatTiming) : 'off';
        sparringThreatTiming = nextTiming;
        sparringThreatRadar = nextTiming !== 'off';
        try {
          localStorage.setItem('wizard_chess_sparring_threat_radar', sparringThreatRadar ? '1' : '0');
          localStorage.setItem('wizard_chess_sparring_threat_timing', sparringThreatTiming);
        } catch (e) {}
        if (!sparringThreatRadar) {
          sparringOpponentThreat = null;
          sparringShowThreatArrow = false;
          if (!sparringPrompt) clearSquareHighlights();
        }
        notifyConfigChange();
        return sparringThreatRadar;
      },
      setSparringThreatTiming: (timing) => {
        sparringThreatTiming = normalizeSparringThreatTiming(timing, true, sparringIntervention);
        sparringThreatRadar = sparringThreatTiming !== 'off';
        try {
          localStorage.setItem('wizard_chess_sparring_threat_timing', sparringThreatTiming);
          localStorage.setItem('wizard_chess_sparring_threat_radar', sparringThreatRadar ? '1' : '0');
        } catch (e) {}
        if (!sparringThreatRadar) {
          sparringOpponentThreat = null;
          sparringShowThreatArrow = false;
          if (!sparringPrompt) clearSquareHighlights();
        } else if (
          sparringMode &&
          !sparringOpponentThreat &&
          !inHomeScreen &&
          !gameOver &&
          currentTurn === playerColor
        ) {
          triggerLiveEvalUpdate();
        }
        notifyConfigChange();
        return sparringThreatTiming;
      },
      setSparringShowLiveDots: (val) => {
        sparringShowLiveDots = Boolean(val);
        try {
          localStorage.setItem('wizard_chess_sparring_live_dots', sparringShowLiveDots ? '1' : '0');
        } catch (e) {}
        notifyConfigChange();
        return sparringShowLiveDots;
      },
      sparringRetryMove: () => sparringRetryMove(),
      sparringRevealBest: () => sparringRevealBest(),
      sparringAcceptBest: () => sparringAcceptBest(),
      sparringKeepMove: () => sparringKeepMove(),
      sparringDemoRefutation: () => sparringDemoRefutation(),
      sparringToggleThreatArrow: () => sparringToggleThreatArrow(),
      sparringDismissThreat: () => sparringDismissThreat(),
      sparringMarkSavedToVault: (plyOpt = null) => sparringMarkSavedToVault(plyOpt),
      sparringStepBack: () => sparringStepBack(),
      sparringStepForward: () => sparringStepForward(),
      sparringStepToPly: (ply) => sparringStepToPly(ply),
      sparringExitReview: () => sparringExitReview(),
      sparringRetryFromReview: () => sparringRetryFromReview(),
      sparringRevealLiveHint: () => sparringRevealLiveHint(),
      startOpeningCourse: (courseId, blindOrOpts = false) => startOpeningCourse(courseId, blindOrOpts),
      stopOpeningCourse: () => stopOpeningCourse(),
      revealOpeningHint: () => revealOpeningHint(),
      toggleOpeningBlindMode: (val) => toggleOpeningBlindMode(val),
      continueOpeningIntoSparring: () => continueOpeningIntoSparring(),
      setBroadcastPosition: (opts) => setBroadcastPosition(opts),
      exitBroadcastMode: (returnToHome = true) => exitBroadcastMode(returnToHome),
      continueBroadcastIntoSparring: (fen, side = null) => continueBroadcastIntoSparring(fen, side),
      resetCameraView: () => resetCurrentCameraView(),
      setPieceBadgeMode: (mode) => {
        const nextMode = mode === 'off' || mode === 'hover' || mode === 'always' ? mode : 'hover';
        pieceBadgeMode = nextMode;
        setStoredBadgeMode(nextMode);
        syncFloatingBadgeVisibility();
        notifyConfigChange();
      },
      setPieceBadgesEnabled: (val) => {
        const nextMode = val ? 'always' : 'off';
        pieceBadgeMode = nextMode;
        setStoredBadgeMode(nextMode);
        syncFloatingBadgeVisibility();
        notifyConfigChange();
      },
      setChronicleMode: (mode) => {
        const nextMode = mode === 'off' || mode === 'key' || mode === 'all' ? mode : 'key';
        chronicleMode = nextMode;
        setStoredChronicleMode(nextMode);
        if (nextMode === 'off') {
          lastChronicleText = null;
        }
        notifyConfigChange();
      },
      toggleSide: () => {
        playerColor = playerColor === 'w' ? 'b' : 'w';
        resetChessBoard(true, scriptedGameActive);
      },
      handleBoardSquareClick: (r, c) => handleBoardSquareClick(r, c),
      setTimeControl: (tcId) => {
        const tc = getTimeControlById(tcId);
        timeControlId = tc.id;
        try {
          localStorage.setItem('wizard_chess_time_control', tc.id);
        } catch (e) {}
        if (uciMoveHistory.length === 0 || inHomeScreen) {
          syncClocksForTimeControl();
        }
        notifyConfigChange();
      },
      startMatch: (opts = {}) => {
        wizardAudio.unlock();
        if (opts.side === 'w' || opts.side === 'b') {
          playerColor = opts.side;
        }
        if (opts.elo) {
          aiElo = getEloPreset(Number(opts.elo)).elo;
          try {
            localStorage.setItem('wizard_chess_ai_elo', String(aiElo));
          } catch (e) {}
        }
        if (opts.mode) {
          aiTrainingMode = getTrainingMode(opts.mode).id;
          try {
            localStorage.setItem('wizard_chess_ai_mode', aiTrainingMode);
          } catch (e) {}
        }
        if (opts.trainingGoal) {
          aiTrainingGoal = getTrainingGoal(opts.trainingGoal).id;
          try {
            localStorage.setItem('wizard_chess_ai_goal', aiTrainingGoal);
          } catch (e) {}
        }
        if (opts.timeControlId) {
          timeControlId = getTimeControlById(opts.timeControlId).id;
          try {
            localStorage.setItem('wizard_chess_time_control', timeControlId);
          } catch (e) {}
        }
        if (opts.pieceSetId) {
          applyPieceSet(opts.pieceSetId);
        }
        if (opts.themeId) {
          applyPieceTheme(opts.themeId);
        }
        if (typeof opts.sparringMode === 'boolean') {
          sparringMode = opts.sparringMode;
          try {
            localStorage.setItem('wizard_chess_sparring_mode', sparringMode ? '1' : '0');
          } catch (e) {}
        }
        inHomeScreen = false;
        viewingTrophyWall = false;
        scriptedGameActive = false;
        resetChessBoard(true, false);
        wizardAudio.playMatchStart();
        updateClockDOM();
        notifyConfigChange();
      },
      resignCurrentMatch: () => resignCurrentMatch(),
      abandonToHome: () => abandonToHome(),
      enterTrophyWallView: () => {
        inHomeScreen = false;
        const overlay = document.getElementById('checkmate-overlay');
        if (overlay) overlay.classList.remove('visible');
        checkmateState.bannerVisible = false;
        setCameraPreset('trophy_wall');
      },
      exitTrophyWallView: (returnToHome = false) => {
        viewingTrophyWall = false;
        if (returnToHome) {
          inHomeScreen = true;
          smoothCameraTo(new THREE.Vector3(2.85, 2.75, 4.95), new THREE.Vector3(-1.35, 1.55, -0.35), 0.9);
        } else {
          setCameraPreset('top');
        }
        updateClockDOM();
        notifyConfigChange();
      },
      dismissEndBanner: () => {
        const overlay = document.getElementById('checkmate-overlay');
        if (overlay) overlay.classList.remove('visible');
        checkmateState.bannerVisible = false;
      },
      getMatchHistory: () => loadMatchHistory(),
      clearAllMatchHistory: () => {
        clearMatchHistory();
        notifyConfigChange();
      },
      refreshExternalProgress: (opts) => {
        if (opts && opts.resetLastMatch) {
          lastRecordedMatch = null;
          lastNewlyUnlockedBadges = [];
        }
        trophyWall.syncUnlockedBadges(loadUnlockedBadges().map((b) => b.id));
        notifyConfigChange();
      },
      getUnlockedBadges: () => loadUnlockedBadges(),
      setRenderPaused: (paused) => {
        const next = Boolean(paused);
        if (renderPaused === next) return;
        renderPaused = next;
        if (!renderPaused) {
          clock.getDelta();
        }
      },
      getConfig: () => getEngineConfigSnapshot(),
      subscribeConfig: (fn) => {
        if (typeof fn === 'function') {
          configListeners.add(fn);
          fn(getEngineConfigSnapshot());
          return () => configListeners.delete(fn);
        }
        return () => {};
      },
      toggleUI,
      loadNotation: (pgn, opts) => loadNotationScript(pgn, opts),
      stepScriptForward,
      stepScriptBackward,
      triggerCheckmateSequence,
      testColumnCollisionSlide: (startArr, endArr, steps = 20) => {
        activeCamTransition = null;
        camera.position.set(startArr[0], startArr[1], startArr[2]);
        const path = [];
        for (let i = 1; i <= steps; i++) {
          const u = i / steps;
          const prev = camera.position.clone();
          camera.position.set(
            startArr[0] + (endArr[0] - startArr[0]) * u,
            startArr[1] + (endArr[1] - startArr[1]) * u,
            startArr[2] + (endArr[2] - startArr[2]) * u
          );
          enforceCathedralBoundsAndSolidColumns(prev, camera.position, orbitControls.target);
          path.push(camera.position.toArray().map((v) => Number(v.toFixed(3))));
        }
        renderer.render(scene, camera);
        return path;
      },
      setSinglePlayerSide: (color) => {
        scriptedGameActive = false;
        playerColor = color === 'b' ? 'b' : 'w';
        resetChessBoard(true);
      },
      setupCustomScenario: (pieces, turn = 'w') => {
        if (aiTimer) {
          clearTimeout(aiTimer);
          aiTimer = null;
        }
        activeMoveTweens.length = 0;
        isAnimatingMove = false;
        gameOver = false;
        scriptedGameActive = false;
        scriptDeviated = false;
        preMoveHighlightTask = null;
        clearCheckmateSequence();
        clearSquareHighlights();
        clearAllPieces();
        for (const p of pieces) {
          const inst = instantiatePiece(p.type, p.color, p.r, p.c);
          inst.hasMoved = Boolean(p.hasMoved);
          boardState[p.r][p.c] = inst;
        }
        currentTurn = turn;
        updateTurnUI();
        renderer.render(scene, camera);
      },
      triggerDemoCapture: () => {
        // Set up an immediate pawn capture (e4 x d5) and execute it
        resetChessBoard(true);
        // Move White e2->e4 and Black d7->d5 immediately on boardState, then animate White e4xd5
        const wp = boardState[6][4];
        boardState[6][4] = null;
        boardState[4][4] = wp;
        wp.r = 4; wp.c = 4;
        wp.mesh.position.copy(boardToWorld(4, 4));

        const bp = boardState[1][3];
        boardState[1][3] = null;
        boardState[3][3] = bp;
        bp.r = 3; bp.c = 3;
        bp.mesh.position.copy(boardToWorld(3, 3));

        currentTurn = 'w';
        return executeChessMove(4, 4, 3, 3);
      },
      getState: () => ({
        scriptedGameActive,
        scriptDeviated,
        scriptMovesCount: scriptMoves.length,
        scriptCursor,
        moveHistoryCount: moveHistory.length,
        preMoveHighlightActive: Boolean(preMoveHighlightTask),
        selectedSquare,
        validMovesCount: validMoves.length,
        highlightMeshCount: squareHighlightsGroup.children.length,
        uiHidden: document.body.classList.contains('cinematic-ui-hidden'),
        playerColor,
        currentTurn,
        isAnimatingMove,
        gameOver,
        checkmateState: { ...checkmateState },
        capturedByWhite,
        capturedByBlack,
        destructionStats: stoneDestruction.getStats(),
        cameraPos: camera.position.toArray(),
        cameraTarget: orbitControls.target.toArray(),
        playerCamSide,
        overheadCamSide,
        sideCamSide,
        cathedralWideSide,
        cameraKeySpeedPct,
        atmosphere: cathedralAtmosphere.getDiagnostics(),
        cameraRotSpeedPct,
        wallStoneLookIndex: currentWallStoneLookIdx,
        wallStoneLookName: WALL_STONE_LOOKS[currentWallStoneLookIdx]?.name || '',
        floorStoneLookIndex: currentFloorStoneLookIdx,
        floorStoneLookName: FLOOR_STONE_LOOKS[currentFloorStoneLookIdx]?.name || '',
        floorMaterialRoughness: cathedralFloorMats[0]?.roughness ?? null,
        floorMaterialMetalness: cathedralFloorMats[0]?.metalness ?? null,
        keyMoveVelocity: keyMoveVelocity.toArray().map((v) => Number(v.toFixed(4))),
        keyRotVelocity: {
          yaw: Number(keyRotVelocity.yaw.toFixed(4)),
          pitch: Number(keyRotVelocity.pitch.toFixed(4))
        },
        cathedralBounds: CATHEDRAL_BOUNDS,
        solidColumnsCount: CATHEDRAL_SOLID_PILLARS.filter((p) => p.isColumn).length,
        brazierPillars: CATHEDRAL_SOLID_PILLARS.filter((p) => !p.isColumn),
        telemetry: cameraTelemetry
      }),
    };

    window.wizardChess.stepBy = (seconds, steps = 24) => {
      const subDt = seconds / steps;
      for (let i = 0; i < steps; i++) {
        stepScene(subDt, false);
      }
      renderer.render(scene, camera);
    };

    // =========================================================================
    // Main Animation Loop (Zero Per-Frame Vector Allocations & Paced Shadows)
    // =========================================================================
    let elapsedTotal = 0;
    let shadowThrottleTick = 0;
    let lastOppStateKey = '';
    const _stepPrevCamPos = new THREE.Vector3();
    const _stepCamForward = new THREE.Vector3();
    const _stepCamRight = new THREE.Vector3();
    const _stepCamHorizDir = new THREE.Vector3();
    const _stepDesiredMoveVel = new THREE.Vector3();
    const _stepMoveDelta = new THREE.Vector3();
    const _stepBeforeMovePos = new THREE.Vector3();
    const _stepActualMoveDelta = new THREE.Vector3();
    const _stepLookOffset = new THREE.Vector3();
    const _stepNewOffset = new THREE.Vector3();

    function stepScene(dt, doRender = true) {
      elapsedTotal += dt;
      _stepPrevCamPos.copy(camera.position);

      // Hit-Stop (crisp micro-impact freeze) & Slow-Motion Bullet-Time (0.4x on Queen capture / Checkmate)
      let simDt = dt;
      if (hitStopRemaining > 0) {
        hitStopRemaining = Math.max(0, hitStopRemaining - dt);
        simDt = 0;
      } else if (slowMoRemaining > 0) {
        slowMoRemaining = Math.max(0, slowMoRemaining - dt);
        simDt = dt * slowMoScale;
        if (slowMoRemaining <= 0) {
          slowMoScale = 1.0;
        }
      }

      if (simDt > 0) {
        for (let i = 0; i < activeMixers.length; i++) {
          activeMixers[i].update(simDt);
        }
      }

      // Feature 3c: Advance pre-move piece selection & valid-squares highlight beat before executing scripted move
      if (preMoveHighlightTask && !isAnimatingMove) {
        preMoveHighlightTask.elapsedSim += simDt;
        const wallElapsed = (performance.now() - preMoveHighlightTask.startWallMs) / 1000;
        if (
          preMoveHighlightTask.elapsedSim >= preMoveHighlightTask.duration ||
          wallElapsed >= preMoveHighlightTask.duration
        ) {
          const mv = preMoveHighlightTask.move;
          const fromScriptFlag = Boolean(preMoveHighlightTask.fromScript);
          preMoveHighlightTask = null;
          executeChessMove(mv.fromR, mv.fromC, mv.toR, mv.toC, { fromScript: fromScriptFlag });
        }
      }

      if (simDt > 0) {
        for (let i = activeMoveTweens.length - 1; i >= 0; i--) {
          const done = activeMoveTweens[i](simDt);
          if (done) activeMoveTweens.splice(i, 1);
        }
        for (let i = activeVisualTweens.length - 1; i >= 0; i--) {
          const done = activeVisualTweens[i](simDt);
          if (done) activeVisualTweens.splice(i, 1);
        }
      }

      // Feature 4: Video-game style WASD + R/F camera translation AND Arrow-key camera rotation
      // Skipped completely when idle (zero vector math or allocations when no keys/momentum active)
      if (
        !isAnimatingMove &&
        (heldCameraKeys.size > 0 ||
          keyMoveVelocity.lengthSq() > 0 ||
          keyRotVelocity.yaw !== 0 ||
          keyRotVelocity.pitch !== 0)
      ) {
        const moveSpeedScale = cameraKeySpeedPct / 100;
        const rotSpeedScale = cameraRotSpeedPct / 100;
        const maxMoveSpeed = 3.2 * moveSpeedScale;
        const maxVertSpeed = 2.6 * moveSpeedScale;
        const maxRotSpeed = 1.2 * rotSpeedScale;

        _stepCamForward.subVectors(orbitControls.target, camera.position);
        _stepCamForward.y = 0;
        if (_stepCamForward.lengthSq() < 1e-6) {
          camera.getWorldDirection(_stepCamForward);
          _stepCamForward.y = 0;
        }
        _stepCamForward.normalize();
        _stepCamRight.set(-_stepCamForward.z, 0, _stepCamForward.x).normalize();

        _stepCamHorizDir.set(0, 0, 0);
        if (heldCameraKeys.has('KeyW')) _stepCamHorizDir.add(_stepCamForward);
        if (heldCameraKeys.has('KeyS')) _stepCamHorizDir.sub(_stepCamForward);
        if (heldCameraKeys.has('KeyD')) _stepCamHorizDir.add(_stepCamRight);
        if (heldCameraKeys.has('KeyA')) _stepCamHorizDir.sub(_stepCamRight);
        if (_stepCamHorizDir.lengthSq() > 1e-6) _stepCamHorizDir.normalize();

        _stepDesiredMoveVel.copy(_stepCamHorizDir).multiplyScalar(maxMoveSpeed);
        if (heldCameraKeys.has('KeyR')) _stepDesiredMoveVel.y += maxVertSpeed;
        if (heldCameraKeys.has('KeyF')) _stepDesiredMoveVel.y -= maxVertSpeed;

        let desiredYawVel = 0;
        let desiredPitchVel = 0;
        if (heldCameraKeys.has('ArrowLeft')) desiredYawVel += maxRotSpeed;
        if (heldCameraKeys.has('ArrowRight')) desiredYawVel -= maxRotSpeed;
        if (heldCameraKeys.has('ArrowUp')) desiredPitchVel += maxRotSpeed;
        if (heldCameraKeys.has('ArrowDown')) desiredPitchVel -= maxRotSpeed;

        const easeAlpha = 1 - Math.exp(-Math.max(0.001, dt) * 7.5);
        keyMoveVelocity.lerp(_stepDesiredMoveVel, easeAlpha);
        keyRotVelocity.yaw += (desiredYawVel - keyRotVelocity.yaw) * easeAlpha;
        keyRotVelocity.pitch += (desiredPitchVel - keyRotVelocity.pitch) * easeAlpha;

        if (keyMoveVelocity.lengthSq() < 1e-8 && _stepDesiredMoveVel.lengthSq() === 0) {
          keyMoveVelocity.set(0, 0, 0);
        }
        if (Math.abs(keyRotVelocity.yaw) < 1e-5 && desiredYawVel === 0) keyRotVelocity.yaw = 0;
        if (Math.abs(keyRotVelocity.pitch) < 1e-5 && desiredPitchVel === 0) keyRotVelocity.pitch = 0;

        const hasActiveMove = keyMoveVelocity.lengthSq() > 0;
        const hasActiveRot = keyRotVelocity.yaw !== 0 || keyRotVelocity.pitch !== 0;

        if (hasActiveMove || hasActiveRot) {
          activeCamTransition = null;

          if (hasActiveMove) {
            _stepMoveDelta.copy(keyMoveVelocity).multiplyScalar(dt);
            _stepBeforeMovePos.copy(camera.position);
            camera.position.add(_stepMoveDelta);
            enforceCathedralBoundsAndSolidColumns(_stepBeforeMovePos, camera.position, orbitControls.target);
            _stepActualMoveDelta.copy(camera.position).sub(_stepBeforeMovePos);
            orbitControls.target.add(_stepActualMoveDelta);
          }

          if (hasActiveRot) {
            _stepLookOffset.subVectors(orbitControls.target, camera.position);
            const dist = Math.max(0.5, _stepLookOffset.length());
            const dir = _stepLookOffset.normalize();
            let yaw = Math.atan2(dir.x, dir.z);
            let pitch = Math.asin(Math.max(-0.98, Math.min(0.98, dir.y)));

            yaw += keyRotVelocity.yaw * dt;
            pitch = Math.max(-1.35, Math.min(1.35, pitch + keyRotVelocity.pitch * dt));

            const cosP = Math.cos(pitch);
            _stepNewOffset.set(
              Math.sin(yaw) * cosP * dist,
              Math.sin(pitch) * dist,
              Math.cos(yaw) * cosP * dist
            );
            orbitControls.target.copy(camera.position).add(_stepNewOffset);
          }

          if (heldCameraKeys.size > 0) {
            document
              .querySelectorAll('#btn-cam-player, #btn-cam-wide, #btn-cam-top, #btn-cam-side')
              .forEach((b) => b.classList.remove('active'));
          }
        }
      }

      if (activeCamTransition && !isAnimatingMove) {
        activeCamTransition.elapsed += dt;
        const u = Math.min(1, activeCamTransition.elapsed / activeCamTransition.duration);
        const ease = easeInOutCubic(u);
        camera.position.lerpVectors(activeCamTransition.startPos, activeCamTransition.endPos, ease);
        orbitControls.target.lerpVectors(activeCamTransition.startTarget, activeCamTransition.endTarget, ease);
        enforceCathedralBoundsAndSolidColumns(_stepPrevCamPos, camera.position, orbitControls.target);
        camera.lookAt(orbitControls.target);
        if (u >= 1) {
          activeCamTransition = null;
          flushOrbitControlsDamping();
        }
      } else if (orbitControls.enabled && !isAnimatingMove) {
        orbitControls.update();
        enforceCathedralBoundsAndSolidColumns(_stepPrevCamPos, camera.position, orbitControls.target);
        camera.lookAt(orbitControls.target);
      } else if (isAnimatingMove) {
        enforceCathedralBoundsAndSolidColumns(_stepPrevCamPos, camera.position, orbitControls.target);
        camera.lookAt(orbitControls.target);
      }

      if (impactFlashLight.intensity > 0) {
        impactFlashLight.intensity = Math.max(0, impactFlashLight.intensity - dt * 28);
      }

      for (let i = shatterDebris.length - 1; i >= 0; i--) {
        const d = shatterDebris[i];
        d.life -= dt;
        if (d.life <= 0) {
          scene.remove(d.mesh);
          shatterDebris.splice(i, 1);
          continue;
        }
        d.vel.y -= 9.8 * dt;
        d.mesh.position.addScaledVector(d.vel, dt);
        if (d.mesh.position.y < BOARD_SURFACE_Y + 0.03) {
          d.mesh.position.y = BOARD_SURFACE_Y + 0.03;
          d.vel.y *= -0.35;
          d.vel.x *= 0.72;
          d.vel.z *= 0.72;
        }
        if (d.mesh.position.y < BOARD_SURFACE_Y + 0.48) {
          for (let r = 0; r < 8; r++) {
            for (let c = 0; c < 8; c++) {
              const p = boardState[r][c];
              if (p && p.mesh) {
                const rx = d.mesh.position.x - p.mesh.position.x;
                const rz = d.mesh.position.z - p.mesh.position.z;
                const rDist = Math.hypot(rx, rz);
                if (rDist < 0.165 && rDist > 0.0001) {
                  const nx = rx / rDist;
                  const nz = rz / rDist;
                  d.mesh.position.x = p.mesh.position.x + nx * 0.165;
                  d.mesh.position.z = p.mesh.position.z + nz * 0.165;
                  const vn = d.vel.x * nx + d.vel.z * nz;
                  if (vn < 0) {
                    d.vel.x -= 1.55 * vn * nx;
                    d.vel.z -= 1.55 * vn * nz;
                  }
                }
              }
            }
          }
        }
        d.mesh.rotation.x += d.rotVel.x * dt;
        d.mesh.rotation.y += d.rotVel.y * dt;
        d.mesh.rotation.z += d.rotVel.z * dt;
        if (d.life < 0.5) {
          const s = Math.max(0.01, d.life * 2);
          d.mesh.scale.setScalar((d.baseScale || 0.036) * s);
        }
      }

      // Advance volumetric GLSL god-rays, Gothic column torches, dust motes & synchronized brazier firelight
      // On lite/mobile profiles, tick decorative cathedral uniforms at half rate (30Hz) while camera & piece motion stay 60Hz
      atmosThrottleTick = (atmosThrottleTick + 1) & 1;
      const runAtmosTick = !isLiteGraphicsActive() || atmosThrottleTick === 0;
      if (runAtmosTick) {
        const { brazierFlickerL, brazierFlickerR } = cathedralAtmosphere.update(elapsedTotal);
        const torchScale = lightingConfig.torchIntensity;
        for (let i = 0; i < brazierFireUniforms.length; i++) {
          brazierFireUniforms[i].uTime.value = elapsedTotal;
        }
        const glowVis = torchScale > 0.01;
        const glowMul = Math.min(1.35, torchScale);
        for (let i = 0; i < brazierGlowSprites.length; i++) {
          const sp = brazierGlowSprites[i];
          sp.visible = glowVis;
          if (!glowVis) continue;
          const baseOp = sp.userData.baseOpacity || 0.4;
          const fl = i < 2 ? brazierFlickerL : brazierFlickerR;
          sp.material.opacity = baseOp * (0.78 + 0.30 * fl) * glowMul;
        }
        for (let i = 0; i < brazierLights.length; i++) {
          const pLight = brazierLights[i];
          const baseInt = pLight.userData.baseIntensity || 3.2;
          const fl = i === 0 ? brazierFlickerL : brazierFlickerR;
          pLight.intensity = baseInt * fl * torchScale;
          if (torchScale <= 0.01) continue;
          // Subtle organic flame-center position sway so stone shadows softly breathe
          const bp = pLight.userData.basePos;
          if (bp) {
            pLight.position.set(
              bp[0] + Math.sin(elapsedTotal * 6.3 + i * 2.1) * 0.032,
              bp[1] + (fl - 1.0) * 0.085,
              bp[2] + Math.cos(elapsedTotal * 5.7 + i * 1.4) * 0.032
            );
          }
          // Subtle blackbody color-temperature shift: brighter gusts shift slightly warmer gold
          const bc = pLight.userData.baseColor;
          if (bc) {
            const tempShift = Math.max(-0.08, Math.min(0.10, (fl - 1.0) * 0.45));
            pLight.color.setRGB(
              Math.min(1.0, bc.r + tempShift * 0.25),
              Math.max(0.05, Math.min(1.0, bc.g + tempShift * 0.48)),
              Math.max(0.02, Math.min(1.0, bc.b + tempShift * 0.35))
            );
          }
        }
      }

      // Smooth async fade-in for the Gothic cathedral & atmospheric god-rays once streamed in
      if (cathedralFadeState.active) {
        cathedralFadeState.elapsed += dt;
        const tFade = Math.min(1, cathedralFadeState.elapsed / cathedralFadeState.duration);
        const eased = 1 - Math.pow(1 - tFade, 3);
        cathedralAtmosphere.setFadeOpacity(eased);
        for (let i = 0; i < cathedralFadeState.entries.length; i++) {
          const item = cathedralFadeState.entries[i];
          if (tFade >= 1) {
            item.mat.opacity = item.origOpacity;
            item.mat.transparent = item.origTransparent;
            item.mat.needsUpdate = true;
          } else {
            item.mat.opacity = Math.max(0.01, item.origOpacity * eased);
          }
        }
        if (tFade >= 1) {
          cathedralFadeState.active = false;
          cathedralFadeState.entries = [];
        }
      }

      if (pendingStatueHotSwap && !isAnimatingMove && statuesLoaded && activePieceSetId === 'wizard_statue') {
        hotSwapAllBoardPiecesInPlace();
      }

      magicVfx.update(simDt > 0 ? simDt : dt * 0.25, elapsedTotal);
      stoneDestruction.update(simDt > 0 ? simDt : 0, boardState);
      trophyWall.update(dt, elapsedTotal);

      const aiSideColor = playerColor === 'b' ? 'w' : 'b';
      const oppAiWon = Boolean(gameOver && gameEndMeta && gameEndMeta.winnerColor === aiSideColor);
      const oppInCheck = lastCheckedSide === aiSideColor;
      const oppKey = `${playerColor}|${aiThinking ? 1 : 0}|${aiElo}|${oppInCheck ? 1 : 0}|${gameOver ? 1 : 0}|${oppAiWon ? 1 : 0}`;
      if (oppKey !== lastOppStateKey) {
        lastOppStateKey = oppKey;
        opponentFigure.setPlayerSide(playerColor, false);
        opponentFigure.setState({
          aiThinking,
          elo: aiElo,
          inCheck: oppInCheck,
          gameOver,
          aiWon: oppAiWon,
        });
      }
      opponentFigure.update(dt, elapsedTotal);

      // Tick Fischer chess clocks during live single-player matches (paused during cinematic animations)
      const activeTc = getTimeControlById(timeControlId);
      if (
        !inHomeScreen &&
        !viewingTrophyWall &&
        !broadcastSpectateMode &&
        !gameOver &&
        !scriptedGameActive &&
        !isAnimatingMove &&
        activeTc.initialSec > 0
      ) {
        if (currentTurn === 'w') {
          whiteTimeLeft = Math.max(0, whiteTimeLeft - dt);
          if (whiteTimeLeft <= 10 && whiteTimeLeft > 0) {
            const sec = Math.ceil(whiteTimeLeft);
            if (sec !== lastLowTimeTickSec && playerColor === 'w') {
              lastLowTimeTickSec = sec;
              wizardAudio.playLowTimeTick(sec);
            }
          }
          if (whiteTimeLeft <= 0) {
            endGameByTimeout('w');
          }
        } else {
          blackTimeLeft = Math.max(0, blackTimeLeft - dt);
          if (blackTimeLeft <= 10 && blackTimeLeft > 0) {
            const sec = Math.ceil(blackTimeLeft);
            if (sec !== lastLowTimeTickSec && playerColor === 'b') {
              lastLowTimeTickSec = sec;
              wizardAudio.playLowTimeTick(sec);
            }
          }
          if (blackTimeLeft <= 0) {
            endGameByTimeout('b');
          }
        }
        clockUiAccum += dt;
        if (clockUiAccum >= 0.1) {
          clockUiAccum = 0;
          updateClockDOM();
        }
      }

      // Refresh shadow map at ~30Hz only when shadow-casting pieces are actively moving (never for dust particles)
      if (
        renderer.shadowMap.enabled &&
        (isAnimatingMove || activeMoveTweens.length > 0 || checkmateState.active)
      ) {
        shadowThrottleTick = (shadowThrottleTick + 1) & 1;
        if (shadowThrottleTick === 0) {
          renderer.shadowMap.needsUpdate = true;
        }
      }

      if (doRender) {
        let appliedShake = false;
        if (cameraShakeTime > 0) {
          cameraShakeTime = Math.max(0, cameraShakeTime - dt);
          const uShake = cameraShakeTime / Math.max(0.01, cameraShakeDuration);
          const amp = cameraShakeMag * uShake * uShake;
          _shakeOffset.set(
            (Math.random() - 0.5) * 2 * amp,
            (Math.random() - 0.5) * 2 * amp,
            (Math.random() - 0.5) * 1.4 * amp
          );
          camera.position.add(_shakeOffset);
          appliedShake = true;
        }
        renderer.render(scene, camera);
        if (appliedShake) {
          camera.position.sub(_shakeOffset);
        }
      }
    }

    let manualStepMode = false;
    window.wizardChess.setManualStepMode = (v) => {
      manualStepMode = Boolean(v);
    };

    function afterSoftwareDraw(cb) {
      const gl = renderer.getContext();
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            window.setTimeout(cb, 80);
          }
        };
        window.setTimeout(poll, 5);
      } else {
        window.setTimeout(cb, 80);
      }
    }

    function animate() {
      if (manualStepMode) return;
      if (renderPaused || webglContextLost || document.hidden) {
        clock.getDelta();
        window.setTimeout(() => {
          if (!manualStepMode) requestAnimationFrame(animate);
        }, 120);
        return;
      }
      const dt = Math.min(clock.getDelta(), 0.05);
      stepScene(dt || 0.016, true);
      if (!navigator.webdriver && !manualStepMode) {
        if (isSoftwareGl) {
          afterSoftwareDraw(animate);
        } else {
          requestAnimationFrame(animate);
        }
      }
    }

    window.addEventListener('resize', () => {
      cachedCanvasRect = null;
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
      if (
        !activeDuelSavedCam &&
        !spacePeekSavedCam &&
        !viewingTrophyWall &&
        (activeCameraPreset === 'player' || activeCameraPreset === 'top')
      ) {
        resetCurrentCameraView();
      }
    });


    // Startup sequence (Standalone Single-Player AI Studio Applet)
    (async () => {
      await loadAllAssets();
      const params = new URLSearchParams(window.location.search);
      const urlSide = params.get('side');
      if (urlSide === 'b' || urlSide === 'black') {
        playerColor = 'b';
      }
      resetChessBoard(!inHomeScreen, true);
      if (inHomeScreen) {
        // Atmospheric grand cathedral view framing both the Obsidian Altar and the West Trophy Wall
        camera.position.set(2.85, 2.75, 4.95);
        orbitControls.target.set(-1.35, 1.55, -0.35);
        flushOrbitControlsDamping();
      }
      if (!isSoftwareGl) {
        // Pre-compile all piece, board, crack, and VFX shaders once so first moves & captures never stutter
        renderer.compile(scene, camera);
      }
      updateClockDOM();
      notifyConfigChange();
      if (navigator.webdriver) {
        window.wizardChess.stepBy(0.9, 15);
      } else {
        animate();
      }
    })();
}
