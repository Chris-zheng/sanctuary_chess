export type LightingPresetId = 'cathedral' | 'daylight' | 'torchlight' | 'moonlight';

export interface LightingConfig {
  preset: LightingPresetId;
  /** Master exposure & light balance multiplier [0.65 .. 1.65] */
  brightness: number;
  /** Brazier & column torch flame + warm bounce light multiplier [0.0 .. 1.6] */
  torchIntensity: number;
  /** Volumetric stained-glass god-rays & floor caustics multiplier [0.0 .. 1.5] */
  godRays: number;
  /** Real-time directional shadow casting (ignored on software WebGL) */
  shadowsEnabled: boolean;
}

export interface LightingPresetSpec {
  id: LightingPresetId;
  labelZh: string;
  labelEn: string;
  descZh: string;
  descEn: string;
  defaults: Omit<LightingConfig, 'preset' | 'shadowsEnabled'>;
  exposureMul: number;
  envMul: number;
  hemiMul: number;
  keyMul: number;
  rimMul: number;
  fillMul: number;
  keyTintHex: number | null;
  keyTintMix: number;
  hemiTintHex: number | null;
  hemiTintMix: number;
  fogTintHex: number | null;
  fogTintMix: number;
}

export const LIGHTING_STORAGE_KEY = 'wizard_chess_lighting_v1';

export const LIGHTING_PRESETS: readonly LightingPresetSpec[] = [
  {
    id: 'cathedral',
    labelZh: '大教堂经典',
    labelEn: 'Cathedral',
    descZh: '经典明暗对比与圣光',
    descEn: 'Balanced Gothic chiaroscuro',
    defaults: { brightness: 1.0, torchIntensity: 1.0, godRays: 1.0 },
    exposureMul: 1.0,
    envMul: 1.0,
    hemiMul: 1.0,
    keyMul: 1.0,
    rimMul: 1.0,
    fillMul: 1.0,
    keyTintHex: null,
    keyTintMix: 0,
    hemiTintHex: null,
    hemiTintMix: 0,
    fogTintHex: null,
    fogTintMix: 0,
  },
  {
    id: 'daylight',
    labelZh: '明亮赛场',
    labelEn: 'Bright Hall',
    descZh: '高清晰度棋盘照明',
    descEn: 'High-clarity sunlit tournament',
    defaults: { brightness: 1.18, torchIntensity: 0.45, godRays: 1.2 },
    exposureMul: 1.14,
    envMul: 1.25,
    hemiMul: 1.38,
    keyMul: 1.2,
    rimMul: 1.16,
    fillMul: 1.36,
    keyTintHex: 0xfff8ec,
    keyTintMix: 0.48,
    hemiTintHex: 0xdbeafe,
    hemiTintMix: 0.42,
    fogTintHex: 0x1a2638,
    fogTintMix: 0.45,
  },
  {
    id: 'torchlight',
    labelZh: '炽焰烛光',
    labelEn: 'Torchlight',
    descZh: '温暖火盆与戏剧暗影',
    descEn: 'Warm flickering hearth drama',
    defaults: { brightness: 0.94, torchIntensity: 1.48, godRays: 0.6 },
    exposureMul: 0.95,
    envMul: 0.78,
    hemiMul: 0.68,
    keyMul: 0.86,
    rimMul: 0.95,
    fillMul: 0.82,
    keyTintHex: 0xffc882,
    keyTintMix: 0.55,
    hemiTintHex: 0x8a5b32,
    hemiTintMix: 0.48,
    fogTintHex: 0x18100b,
    fogTintMix: 0.52,
  },
  {
    id: 'moonlight',
    labelZh: '幽蓝月影',
    labelEn: 'Moonlight',
    descZh: '冷银月辉与通透体积光',
    descEn: 'Cool silver nocturnal sanctum',
    defaults: { brightness: 0.96, torchIntensity: 0.6, godRays: 1.35 },
    exposureMul: 0.98,
    envMul: 0.92,
    hemiMul: 0.88,
    keyMul: 0.92,
    rimMul: 1.28,
    fillMul: 0.95,
    keyTintHex: 0xc9e0ff,
    keyTintMix: 0.52,
    hemiTintHex: 0x7ba4dc,
    hemiTintMix: 0.5,
    fogTintHex: 0x0a1324,
    fogTintMix: 0.55,
  },
] as const;

export const DEFAULT_LIGHTING_CONFIG: LightingConfig = {
  preset: 'cathedral',
  brightness: 1.0,
  torchIntensity: 1.0,
  godRays: 1.0,
  shadowsEnabled: true,
};

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n * 100) / 100));
}

export function getLightingPresetSpec(id: string | null | undefined): LightingPresetSpec {
  return LIGHTING_PRESETS.find((p) => p.id === id) || LIGHTING_PRESETS[0];
}

export function normalizeLightingConfig(
  raw: Partial<LightingConfig> | null | undefined,
  base: LightingConfig = DEFAULT_LIGHTING_CONFIG
): LightingConfig {
  const presetSpec = getLightingPresetSpec(raw?.preset ?? base.preset);
  return {
    preset: presetSpec.id,
    brightness: clampNum(raw?.brightness, 0.65, 1.65, base.brightness),
    torchIntensity: clampNum(raw?.torchIntensity, 0, 1.6, base.torchIntensity),
    godRays: clampNum(raw?.godRays, 0, 1.5, base.godRays),
    shadowsEnabled:
      typeof raw?.shadowsEnabled === 'boolean' ? raw.shadowsEnabled : base.shadowsEnabled,
  };
}

export function applyLightingPresetToConfig(
  current: LightingConfig,
  presetId: LightingPresetId
): LightingConfig {
  const spec = getLightingPresetSpec(presetId);
  return {
    preset: spec.id,
    brightness: spec.defaults.brightness,
    torchIntensity: spec.defaults.torchIntensity,
    godRays: spec.defaults.godRays,
    shadowsEnabled: current.shadowsEnabled,
  };
}

export function loadStoredLightingConfig(): LightingConfig {
  try {
    const raw = localStorage.getItem(LIGHTING_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LIGHTING_CONFIG };
    const parsed = JSON.parse(raw);
    return normalizeLightingConfig(parsed, DEFAULT_LIGHTING_CONFIG);
  } catch {
    return { ...DEFAULT_LIGHTING_CONFIG };
  }
}

export function saveLightingConfig(config: LightingConfig): void {
  try {
    localStorage.setItem(LIGHTING_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors in restricted iframe environments
  }
}
