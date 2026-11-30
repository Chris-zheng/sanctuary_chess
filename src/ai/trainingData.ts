// ELO Calibration Levels, Training Modes, Specialized Opening Book Training Goals, and Curated Endgame Drills

export type TrainingModeId = 'balanced' | 'attack' | 'defense' | 'tricky' | 'opening' | 'endgame';

export type TrainingGoalId =
  | 'adaptive_mix'
  | 'aggressive_gambit'
  | 'solid_positional'
  | 'sharp_tactical'
  | 'hypermodern_flank';

export type OpeningCategory = 'gambit' | 'positional' | 'tactical' | 'hypermodern';

export interface EloPreset {
  elo: number;
  label: string;
  tier: string;
  skillLevel: number; // Stockfish Skill Level 0..20
  depth: number;
  movetimeMs: number;
  multiPv: number;
  bookChance: number;
  maxBookPly: number;
  // Calibrated error-distribution parameters (centipawn loss bands & softmax temperature)
  maxCpDrop: number;
  temperature: number;
  mistakeChance: number;
  mistakeMinCp: number;
  mistakeMaxCp: number;
  blunderChance: number;
  blunderMinCp: number;
  blunderMaxCp: number;
}

export const ELO_MIN = 400;
export const ELO_MAX = 3500;
export const ELO_STEP = 100;

export function normalizeElo(raw: number): number {
  const num = Number.isFinite(raw) ? raw : 1200;
  const clamped = Math.max(ELO_MIN, Math.min(ELO_MAX, num));
  return Math.round(clamped / ELO_STEP) * ELO_STEP;
}

export function formatEloLabel(elo: number): string {
  const norm = normalizeElo(elo);
  return norm >= ELO_MAX ? `${ELO_MAX}+` : String(norm);
}

export function getEloTierZh(elo: number): string {
  const e = normalizeElo(elo);
  if (e >= 3500) return '满血引擎';
  if (e >= 3300) return '巅峰算力';
  if (e >= 3000) return '引擎宗师';
  if (e >= 2800) return '超级特大';
  if (e >= 2600) return '特级大师';
  if (e >= 2400) return '国际大师';
  if (e >= 2200) return '国家大师';
  if (e >= 2000) return '候选大师';
  if (e >= 1800) return '强力棋手';
  if (e >= 1600) return '进阶棋手';
  if (e >= 1400) return '业余好手';
  if (e >= 1200) return '俱乐部级';
  if (e >= 1000) return '业余进阶';
  if (e >= 800) return '业余初级';
  if (e >= 600) return '新手起步';
  return '初学入门';
}

export const ELO_PRESETS: EloPreset[] = [
  { elo: 400,  label: '400',   tier: '初学入门', skillLevel: 0,  depth: 2,  movetimeMs: 140,  multiPv: 38, bookChance: 0.00, maxBookPly: 0,  maxCpDrop: 140, temperature: 105, mistakeChance: 0.36, mistakeMinCp: 75, mistakeMaxCp: 210, blunderChance: 0.36, blunderMinCp: 210, blunderMaxCp: 540 },
  { elo: 600,  label: '600',   tier: '新手起步', skillLevel: 0,  depth: 3,  movetimeMs: 160,  multiPv: 36, bookChance: 0.08, maxBookPly: 2,  maxCpDrop: 110, temperature: 76,  mistakeChance: 0.34, mistakeMinCp: 60, mistakeMaxCp: 170, blunderChance: 0.26, blunderMinCp: 175, blunderMaxCp: 420 },
  { elo: 800,  label: '800',   tier: '业余初级', skillLevel: 1,  depth: 4,  movetimeMs: 190,  multiPv: 34, bookChance: 0.20, maxBookPly: 3,  maxCpDrop: 85,  temperature: 52,  mistakeChance: 0.32, mistakeMinCp: 50, mistakeMaxCp: 145, blunderChance: 0.18, blunderMinCp: 150, blunderMaxCp: 340 },
  { elo: 1000, label: '1000',  tier: '业余进阶', skillLevel: 2,  depth: 5,  movetimeMs: 230,  multiPv: 32, bookChance: 0.38, maxBookPly: 4,  maxCpDrop: 66,  temperature: 36,  mistakeChance: 0.28, mistakeMinCp: 42, mistakeMaxCp: 120, blunderChance: 0.12, blunderMinCp: 125, blunderMaxCp: 270 },
  { elo: 1200, label: '1200',  tier: '俱乐部级', skillLevel: 4,  depth: 6,  movetimeMs: 280,  multiPv: 30, bookChance: 0.56, maxBookPly: 6,  maxCpDrop: 50,  temperature: 25,  mistakeChance: 0.24, mistakeMinCp: 35, mistakeMaxCp: 95,  blunderChance: 0.07, blunderMinCp: 105, blunderMaxCp: 220 },
  { elo: 1400, label: '1400',  tier: '业余好手', skillLevel: 6,  depth: 7,  movetimeMs: 360,  multiPv: 26, bookChance: 0.72, maxBookPly: 8,  maxCpDrop: 38,  temperature: 17,  mistakeChance: 0.19, mistakeMinCp: 28, mistakeMaxCp: 75,  blunderChance: 0.04, blunderMinCp: 90,  blunderMaxCp: 180 },
  { elo: 1600, label: '1600',  tier: '进阶棋手', skillLevel: 9,  depth: 8,  movetimeMs: 460,  multiPv: 20, bookChance: 0.84, maxBookPly: 10, maxCpDrop: 28,  temperature: 12,  mistakeChance: 0.14, mistakeMinCp: 22, mistakeMaxCp: 60,  blunderChance: 0.02, blunderMinCp: 75,  blunderMaxCp: 145 },
  { elo: 1800, label: '1800',  tier: '强力棋手', skillLevel: 12, depth: 10, movetimeMs: 600,  multiPv: 14, bookChance: 0.90, maxBookPly: 12, maxCpDrop: 20,  temperature: 7.5, mistakeChance: 0.09, mistakeMinCp: 16, mistakeMaxCp: 44,  blunderChance: 0.008, blunderMinCp: 65, blunderMaxCp: 120 },
  { elo: 2000, label: '2000',  tier: '候选大师', skillLevel: 15, depth: 12, movetimeMs: 780,  multiPv: 8,  bookChance: 0.94, maxBookPly: 14, maxCpDrop: 14,  temperature: 4.0, mistakeChance: 0.05, mistakeMinCp: 12, mistakeMaxCp: 32,  blunderChance: 0.002, blunderMinCp: 55, blunderMaxCp: 95 },
  { elo: 2200, label: '2200',  tier: '国家大师', skillLevel: 17, depth: 14, movetimeMs: 980,  multiPv: 5,  bookChance: 0.96, maxBookPly: 16, maxCpDrop: 8,   temperature: 2.0, mistakeChance: 0.02, mistakeMinCp: 8,  mistakeMaxCp: 20,  blunderChance: 0,     blunderMinCp: 0,   blunderMaxCp: 0 },
  { elo: 2400, label: '2400',  tier: '国际大师', skillLevel: 19, depth: 16, movetimeMs: 1250, multiPv: 3,  bookChance: 0.97, maxBookPly: 18, maxCpDrop: 4,   temperature: 0.8, mistakeChance: 0.01, mistakeMinCp: 6,  mistakeMaxCp: 14,  blunderChance: 0,     blunderMinCp: 0,   blunderMaxCp: 0 },
  { elo: 2600, label: '2600',  tier: '特级大师', skillLevel: 20, depth: 17, movetimeMs: 1500, multiPv: 1,  bookChance: 0.98, maxBookPly: 20, maxCpDrop: 2,   temperature: 0,   mistakeChance: 0,    mistakeMinCp: 0,  mistakeMaxCp: 0,   blunderChance: 0,     blunderMinCp: 0,   blunderMaxCp: 0 },
  { elo: 2800, label: '2800',  tier: '超级特大', skillLevel: 20, depth: 19, movetimeMs: 1950, multiPv: 1,  bookChance: 0.98, maxBookPly: 20, maxCpDrop: 0,   temperature: 0,   mistakeChance: 0,    mistakeMinCp: 0,  mistakeMaxCp: 0,   blunderChance: 0,     blunderMinCp: 0,   blunderMaxCp: 0 },
  { elo: 3100, label: '3100',  tier: '引擎宗师', skillLevel: 20, depth: 22, movetimeMs: 2600, multiPv: 1,  bookChance: 0.98, maxBookPly: 20, maxCpDrop: 0,   temperature: 0,   mistakeChance: 0,    mistakeMinCp: 0,  mistakeMaxCp: 0,   blunderChance: 0,     blunderMinCp: 0,   blunderMaxCp: 0 },
  { elo: 3500, label: '3500+', tier: '满血引擎', skillLevel: 20, depth: 26, movetimeMs: 4200, multiPv: 1,  bookChance: 0.98, maxBookPly: 20, maxCpDrop: 0,   temperature: 0,   mistakeChance: 0,    mistakeMinCp: 0,  mistakeMaxCp: 0,   blunderChance: 0,     blunderMinCp: 0,   blunderMaxCp: 0 },
];

export function getEloPreset(rawElo: number): EloPreset {
  const elo = normalizeElo(rawElo);
  const label = formatEloLabel(elo);
  const tier = getEloTierZh(elo);

  const exact = ELO_PRESETS.find((p) => p.elo === elo);
  if (exact) {
    return { ...exact, elo, label, tier };
  }

  let lo = ELO_PRESETS[0];
  let hi = ELO_PRESETS[ELO_PRESETS.length - 1];
  for (let i = 0; i < ELO_PRESETS.length - 1; i++) {
    if (elo >= ELO_PRESETS[i].elo && elo <= ELO_PRESETS[i + 1].elo) {
      lo = ELO_PRESETS[i];
      hi = ELO_PRESETS[i + 1];
      break;
    }
  }

  const span = Math.max(1, hi.elo - lo.elo);
  const t = Math.max(0, Math.min(1, (elo - lo.elo) / span));
  const lerp = (a: number, b: number) => a + (b - a) * t;

  return {
    elo,
    label,
    tier,
    skillLevel: Math.round(lerp(lo.skillLevel, hi.skillLevel)),
    depth: Math.round(lerp(lo.depth, hi.depth)),
    movetimeMs: Math.round(lerp(lo.movetimeMs, hi.movetimeMs)),
    multiPv: Math.max(1, Math.round(lerp(lo.multiPv, hi.multiPv))),
    bookChance: Number(lerp(lo.bookChance, hi.bookChance).toFixed(3)),
    maxBookPly: Math.round(lerp(lo.maxBookPly, hi.maxBookPly)),
    maxCpDrop: Math.round(lerp(lo.maxCpDrop, hi.maxCpDrop)),
    temperature: Number(lerp(lo.temperature, hi.temperature).toFixed(1)),
    mistakeChance: Number(lerp(lo.mistakeChance, hi.mistakeChance).toFixed(3)),
    mistakeMinCp: Math.round(lerp(lo.mistakeMinCp, hi.mistakeMinCp)),
    mistakeMaxCp: Math.round(lerp(lo.mistakeMaxCp, hi.mistakeMaxCp)),
    blunderChance: Number(lerp(lo.blunderChance, hi.blunderChance).toFixed(3)),
    blunderMinCp: Math.round(lerp(lo.blunderMinCp, hi.blunderMinCp)),
    blunderMaxCp: Math.round(lerp(lo.blunderMaxCp, hi.blunderMaxCp)),
  };
}

export interface TrainingGoalConfig {
  id: TrainingGoalId;
  name: string;
  englishName: string;
  bookCategory: OpeningCategory | 'mixed';
  contemptBias: number;
  repertoirePreview: string;
  description: string;
}

export const TRAINING_GOALS: TrainingGoalConfig[] = [
  {
    id: 'aggressive_gambit',
    name: '激进弃兵',
    englishName: 'Aggressive Gambit',
    bookCategory: 'gambit',
    contemptBias: 24,
    repertoirePreview: '王翼弃兵 · 埃文斯弃兵 · 丹麦弃兵 · 布达佩斯弃兵',
    description: 'AI 优先调用经典弃兵飞刀库，以子换势、迅猛攻王，专练你在高压战术风暴中的精准防守与反击。',
  },
  {
    id: 'solid_positional',
    name: '稳健阵地',
    englishName: 'Solid Positional',
    bookCategory: 'positional',
    contemptBias: -18,
    repertoirePreview: '后翼弃兵拒受 · 卡罗-康 · 伦敦体系 · 斯拉夫防御',
    description: 'AI 严格采用坚实经典的阵地开局，注重兵型与中心稳固，专练你的局面运营、计划制定与破防耐心。',
  },
  {
    id: 'sharp_tactical',
    name: '尖锐对攻',
    englishName: 'Sharp Tactical',
    bookCategory: 'tactical',
    contemptBias: 16,
    repertoirePreview: '西西里纳道夫 · 古印度防御 · 西班牙开放 · 苏格兰对攻',
    description: 'AI 偏好非对称高复杂度战斗主谱，双方互搏算度，专练你的中局战术计算与动态子力协调。',
  },
  {
    id: 'hypermodern_flank',
    name: '超现代侧翼',
    englishName: 'Hypermodern Flank',
    bookCategory: 'hypermodern',
    contemptBias: 6,
    repertoirePreview: '雷蒂开局 · 英格兰开局 · 彼尔茨防御 · 现代侧翼堡垒',
    description: 'AI 通过侧翼堡垒象与边缘兵间接控制中心，专练你破解非传统阵型与把握空间优势的能力。',
  },
  {
    id: 'adaptive_mix',
    name: '自由混合',
    englishName: 'Adaptive Mix',
    bookCategory: 'mixed',
    contemptBias: 0,
    repertoirePreview: '全谱系随机应对（随训练模式自动切换）',
    description: '不限定单一开局谱系，AI 根据所选训练模式在古典主谱与尖锐变例间自由切换。',
  },
];

export function getTrainingGoal(id: string): TrainingGoalConfig {
  return TRAINING_GOALS.find((g) => g.id === id) || TRAINING_GOALS[4];
}

export interface TrainingModeConfig {
  id: TrainingModeId;
  name: string;
  shortLabel: string;
  targetSkill: string;
  description: string;
  contempt: number; // Stockfish UCI Contempt (-100..100)
}

export const TRAINING_MODES: TrainingModeConfig[] = [
  {
    id: 'balanced',
    name: '均衡实战',
    shortLabel: '均衡实战',
    targetSkill: '综合对弈能力',
    description: '标准全能对手，按所选 ELO 真实还原综合实战手感。',
    contempt: 12,
  },
  {
    id: 'attack',
    name: '猛攻压迫',
    shortLabel: '练防守抗压',
    targetSkill: '训练你的防守与反击',
    description: 'AI 积极攻王、保留皇后、推兵施压，逼你练就铁壁王城防御。',
    contempt: 55,
  },
  {
    id: 'defense',
    name: '铁壁防线',
    shortLabel: '练攻坚破防',
    targetSkill: '训练你的进攻与破防',
    description: 'AI 尽早易位、兵型紧凑严密，专门考验你撕开防线的攻坚技巧。',
    contempt: -25,
  },
  {
    id: 'tricky',
    name: '诡术陷阱',
    shortLabel: '练防飞刀陷阱',
    targetSkill: '训练你的战术警觉与防陷阱',
    description: 'AI 偏爱弃兵飞刀与高复杂度尖锐变例，专抓松懈步。',
    contempt: 45,
  },
  {
    id: 'opening',
    name: '主流开局',
    shortLabel: '练开局定式',
    targetSkill: '训练你的经典开局谱',
    description: 'AI 前期严格应对主流名谱（西班牙/西西里/后翼弃兵等）并显示开局名。',
    contempt: 10,
  },
  {
    id: 'endgame',
    name: '残局专训',
    shortLabel: '练残局转化',
    targetSkill: '训练你的残局与杀王基本功',
    description: '对局中 AI 主动简化兑子进残局，且支持一键直达经典残局练习题。',
    contempt: 0,
  },
];

export function getTrainingMode(id: string): TrainingModeConfig {
  return TRAINING_MODES.find((m) => m.id === id) || TRAINING_MODES[0];
}

export interface EndgameDrill {
  id: string;
  name: string;
  subtitle: string;
  fen: string;
  playerSide: 'w' | 'b';
}

export const ENDGAME_DRILLS: EndgameDrill[] = [
  {
    id: 'kp_opposition',
    name: '单兵升变 · 对王抢格',
    subtitle: '白先 · 掌握关键格与对王技巧护送小兵升后',
    fen: '4k3/8/8/8/4P3/8/8/4K3 w - - 0 1',
    playerSide: 'w',
  },
  {
    id: 'two_rooks_mate',
    name: '双车阶梯杀王',
    subtitle: '白先 · 用双车交替封线压缩黑王至底线将杀',
    fen: '6k1/8/8/8/8/8/R7/1R4K1 w - - 0 1',
    playerSide: 'w',
  },
  {
    id: 'lucena_rook',
    name: '卢塞纳车兵胜势',
    subtitle: '白先 · 经典搭桥（Build a Bridge）车兵残局',
    fen: '1K1k4/1P6/8/8/8/8/r7/4R3 w - - 0 1',
    playerSide: 'w',
  },
  {
    id: 'queen_vs_rook',
    name: '后对车残局攻坚',
    subtitle: '白先 · 利用双王逼近与牵制/捉双夺车或将杀',
    fen: '4k3/8/8/8/8/4r3/8/3QK3 w - - 0 1',
    playerSide: 'w',
  },
  {
    id: 'bishop_vs_knight',
    name: '好象对马轻子残局',
    subtitle: '白先 · 利用长斜线象力优势与中心通路兵取胜',
    fen: '4k3/pp3p2/2p5/4n3/4P3/2P2B2/PP3P2/4K3 w - - 0 1',
    playerSide: 'w',
  },
  {
    id: 'pawn_race',
    name: '双侧通路兵竞速',
    subtitle: '白先 · 精确计算升变步数并封堵对手通路兵',
    fen: '8/pp4k1/8/2P5/8/6p1/PP4P1/6K1 w - - 0 1',
    playerSide: 'w',
  },
];

// Opening recognition & book replies (keyed by UCI moves, categorized by Training Goal)
export interface OpeningLine {
  moves: string[];
  name: string;
  category: OpeningCategory;
}

export const OPENING_LINES: OpeningLine[] = [
  // =========================================================================
  // 1. AGGRESSIVE GAMBIT ('gambit') — White & Black sharp gambit repertoires
  // =========================================================================
  { moves: ['e2e4', 'e7e5', 'f2f4', 'e5f4', 'g1f3', 'g7g5', 'f1c4', 'g5g4'], name: '王翼弃兵 · King\'s Gambit', category: 'gambit' },
  { moves: ['e2e4', 'e7e5', 'd2d4', 'e5d4', 'c2c3', 'd4c3', 'f1c4', 'c3b2', 'c1b2'], name: '丹麦弃兵 · Danish Gambit', category: 'gambit' },
  { moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'b2b4', 'c5b4', 'c2c3', 'b4a5'], name: '埃文斯弃兵 · Evans Gambit', category: 'gambit' },
  { moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'g8f6', 'f3g5', 'd7d5', 'e4d5', 'c6a5'], name: '双马煎肝攻击 · Fried Liver / Two Knights', category: 'gambit' },
  { moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'd2d4', 'e5d4', 'f1c4', 'f8c5', 'c2c3'], name: '苏格兰弃兵 · Scotch Gambit', category: 'gambit' },
  { moves: ['e2e4', 'e7e5', 'g1f3', 'g8f6', 'f3e5', 'b8c6', 'e5c6', 'd7c6'], name: '斯塔福德弃兵 · Stafford Gambit', category: 'gambit' },
  { moves: ['e2e4', 'e7e5', 'b1c3', 'g8f6', 'f2f4', 'd7d5', 'f4e5', 'f6e4'], name: '维也纳弃兵 · Vienna Gambit', category: 'gambit' },
  { moves: ['e2e4', 'c7c5', 'd2d4', 'c5d4', 'c2c3', 'd4c3', 'b1c3', 'b8c6'], name: '史密斯-莫拉弃兵 · Smith-Morra Gambit', category: 'gambit' },
  { moves: ['e2e4', 'e7e5', 'g1f3', 'f7f5', 'f3e5', 'd8f6', 'd2d4'], name: '拉脱维亚弃兵 · Latvian Gambit', category: 'gambit' },
  { moves: ['d2d4', 'g8f6', 'c2c4', 'e7e5', 'd4e5', 'f6g4', 'c1f4'], name: '布达佩斯弃兵 · Budapest Gambit', category: 'gambit' },
  { moves: ['d2d4', 'd7d5', 'c2c4', 'e7e5', 'd4e5', 'd5d4', 'g1f3'], name: '阿尔宾反弃兵 · Albin Countergambit', category: 'gambit' },
  { moves: ['d2d4', 'e7e5', 'd4e5', 'b8c6', 'g1f3', 'd8e7', 'c1f4'], name: '英格兰德弃兵 · Englund Gambit', category: 'gambit' },
  { moves: ['d2d4', 'g8f6', 'c2c4', 'c7c5', 'd4d5', 'b7b5', 'c4b5', 'a7a6'], name: '本科弃兵 · Benko Gambit', category: 'gambit' },
  { moves: ['e2e4', 'c7c6', 'd2d4', 'd7d5', 'f2f3', 'd5e4', 'f3e4'], name: '卡罗-康幻想弃兵 · Caro-Kann Fantasy', category: 'gambit' },
  { moves: ['e2e4', 'e7e6', 'd2d4', 'd7d5', 'b1c3', 'd5e4', 'f2f3'], name: '法兰西黑马弃兵 · French Milner-Barry', category: 'gambit' },

  // =========================================================================
  // 2. SOLID POSITIONAL ('positional') — Classical rock-solid structures
  // =========================================================================
  { moves: ['d2d4', 'd7d5', 'c2c4', 'e7e6', 'b1c3', 'g8f6', 'c1g5', 'f8e7', 'e2e3'], name: '后翼弃兵拒受 · Queen\'s Gambit Declined', category: 'positional' },
  { moves: ['d2d4', 'd7d5', 'c2c4', 'c7c6', 'g1f3', 'g8f6', 'b1c3', 'd5c4', 'a2a4'], name: '斯拉夫防御 · Slav Defense', category: 'positional' },
  { moves: ['d2d4', 'd7d5', 'c1f4', 'g8f6', 'e2e3', 'c7c5', 'c2c3', 'b8c6', 'b1d2'], name: '伦敦体系 · London System', category: 'positional' },
  { moves: ['d2d4', 'g8f6', 'c2c4', 'e7e6', 'g2g3', 'd7d5', 'f1g2', 'f8e7'], name: '卡塔兰开局 · Catalan Opening', category: 'positional' },
  { moves: ['d2d4', 'g8f6', 'c2c4', 'e7e6', 'b1c3', 'f8b4', 'e2e3', 'e8g8'], name: '尼姆佐-印度防御 · Nimzo-Indian Defense', category: 'positional' },
  { moves: ['e2e4', 'c7c6', 'd2d4', 'd7d5', 'b1c3', 'd5e4', 'c3e4', 'c8f5'], name: '卡罗-康防御 · Caro-Kann Classical', category: 'positional' },
  { moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'd2d3', 'g8f6', 'c2c3'], name: '意大利慢速阵地 · Giuoco Pianissimo', category: 'positional' },
  { moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'b5a4', 'g8f6', 'e1g1', 'f8e7'], name: '西班牙封闭阵地 · Closed Ruy Lopez', category: 'positional' },
  { moves: ['e2e4', 'e7e5', 'g1f3', 'g8f6', 'f3e5', 'd7d6', 'e5f3', 'f6e4'], name: '俄罗斯防御 · Petrov\'s Defense', category: 'positional' },
  { moves: ['e2e4', 'e7e6', 'd2d4', 'd7d5', 'e4d5', 'e6d5', 'g1f3', 'g8f6'], name: '法兰西兑换变例 · French Exchange', category: 'positional' },
  { moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'b1c3', 'g8f6', 'f1b5', 'f8b4'], name: '四马稳健开局 · Four Knights', category: 'positional' },

  // =========================================================================
  // 3. SHARP TACTICAL ('tactical') — Dynamic, double-edged fighting mainlines
  // =========================================================================
  { moves: ['e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4', 'c5d4', 'f3d4', 'g8f6', 'b1c3', 'a7a6'], name: '西西里纳道夫 · Sicilian Najdorf', category: 'tactical' },
  { moves: ['e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4', 'c5d4', 'f3d4', 'g8f6', 'b1c3', 'g7g6'], name: '西西里龙式 · Sicilian Dragon', category: 'tactical' },
  { moves: ['e2e4', 'c7c5', 'g1f3', 'b8c6', 'd2d4', 'c5d4', 'f3d4', 'g8f6', 'b1c3', 'e7e5'], name: '西西里舍维宁根/斯维什尼科夫 · Sicilian Sveshnikov', category: 'tactical' },
  { moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'd2d4', 'e5d4', 'f3d4', 'g8f6', 'b1c3', 'f8b4'], name: '苏格兰对攻 · Scotch Tactical', category: 'tactical' },
  { moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'c2c3', 'g8f6', 'd2d4', 'e5d4'], name: '意大利中心突破 · Italian Center Attack', category: 'tactical' },
  { moves: ['e2e4', 'e7e6', 'd2d4', 'd7d5', 'b1c3', 'f8b4', 'e4e5', 'c7c5'], name: '法兰西温纳维尔 · French Winawer', category: 'tactical' },
  { moves: ['d2d4', 'g8f6', 'c2c4', 'g7g6', 'b1c3', 'f8g7', 'e2e4', 'd7d6', 'g1f3', 'e8g8'], name: '古印度对攻 · King\'s Indian Classical', category: 'tactical' },
  { moves: ['d2d4', 'g8f6', 'c2c4', 'g7g6', 'b1c3', 'd7d5', 'c4d5', 'f6d5', 'e2e4'], name: '格林菲尔德防御 · Grünfeld Defense', category: 'tactical' },
  { moves: ['e2e4', 'd7d5', 'e4d5', 'd8d5', 'b1c3', 'd5a5', 'd2d4', 'g8f6'], name: '斯堪的纳维亚防御 · Scandinavian', category: 'tactical' },

  // =========================================================================
  // 4. HYPERMODERN FLANK ('hypermodern') — Indirect center control from flanks
  // =========================================================================
  { moves: ['g1f3', 'd7d5', 'c2c4', 'd5c4', 'e2e3', 'g8f6', 'f1c4'], name: '雷蒂开局 · Réti Opening', category: 'hypermodern' },
  { moves: ['g1f3', 'g8f6', 'g2g3', 'd7d5', 'f1g2', 'c7c6', 'e1g1'], name: '王翼印度攻击 · King\'s Indian Attack', category: 'hypermodern' },
  { moves: ['c2c4', 'e7e5', 'b1c3', 'g8f6', 'g2g3', 'd7d5', 'c4d5'], name: '英格兰侧翼开局 · English Opening', category: 'hypermodern' },
  { moves: ['c2c4', 'c7c5', 'b1c3', 'b8c6', 'g2g3', 'g7g6', 'f1g2', 'f8g7'], name: '英格兰对称堡垒 · Symmetrical English', category: 'hypermodern' },
  { moves: ['b2b3', 'e7e5', 'c1b2', 'b8c6', 'e2e3', 'g8f6', 'f1b5'], name: '尼姆佐-拉尔森侧翼 · Nimzo-Larsen Attack', category: 'hypermodern' },
  { moves: ['e2e4', 'd7d6', 'd2d4', 'g8f6', 'b1c3', 'g7g6', 'g1f3', 'f8g7'], name: '彼尔茨超现代防御 · Pirc Defense', category: 'hypermodern' },
  { moves: ['e2e4', 'g7g6', 'd2d4', 'f8g7', 'b1c3', 'd7d6', 'g1f3'], name: '现代防御 · Modern Defense', category: 'hypermodern' },
  { moves: ['e2e4', 'g8f6', 'e4e5', 'f6d5', 'd2d4', 'd7d6', 'g1f3'], name: '阿廖欣超现代防御 · Alekhine\'s Defense', category: 'hypermodern' },
  { moves: ['d2d4', 'f7f5', 'g2g3', 'g8f6', 'f1g2', 'e7e6', 'g1f3'], name: '荷兰防御 · Dutch Defense', category: 'hypermodern' },
];

export function detectOpeningName(uciHistory: string[]): string | null {
  if (!uciHistory || uciHistory.length === 0) return null;
  let bestName: string | null = null;
  let bestLen = 0;

  for (const line of OPENING_LINES) {
    const maxCheck = Math.min(uciHistory.length, line.moves.length);
    let matched = 0;
    for (let i = 0; i < maxCheck; i++) {
      if (uciHistory[i] === line.moves[i]) matched++;
      else break;
    }
    if (matched >= 2 && matched === uciHistory.length && matched > bestLen) {
      bestLen = matched;
      bestName = line.name;
    } else if (matched >= 4 && matched === line.moves.length && matched > bestLen) {
      bestLen = matched;
      bestName = line.name;
    }
  }
  return bestName;
}

export function pickBookMove(
  uciHistory: string[],
  mode: TrainingModeId,
  trainingGoal: TrainingGoalId = 'adaptive_mix'
): string | null {
  const goalCfg = getTrainingGoal(trainingGoal);

  // Determine allowed opening categories based on explicit Training Goal first,
  // falling back to Training Mode when set to 'adaptive_mix'.
  let preferredCats: OpeningCategory[] = [];
  if (goalCfg.bookCategory !== 'mixed') {
    preferredCats = [goalCfg.bookCategory];
  } else {
    if (mode === 'tricky' || mode === 'attack') {
      preferredCats = ['gambit', 'tactical'];
    } else if (mode === 'defense') {
      preferredCats = ['positional'];
    } else if (mode === 'opening') {
      preferredCats = ['positional', 'tactical'];
    } else if (mode === 'balanced') {
      preferredCats = ['positional', 'tactical', 'gambit', 'hypermodern'];
    } else {
      return null; // endgame drills skip opening book
    }
  }

  const ply = uciHistory.length;
  const candidates: string[] = [];

  for (const line of OPENING_LINES) {
    if (!preferredCats.includes(line.category)) continue;
    if (ply >= line.moves.length) continue;
    let matchesPrefix = true;
    for (let i = 0; i < ply; i++) {
      if (uciHistory[i] !== line.moves[i]) {
        matchesPrefix = false;
        break;
      }
    }
    if (matchesPrefix) {
      candidates.push(line.moves[ply]);
    }
  }

  if (candidates.length === 0) return null;
  return candidates[Math.floor(Math.random() * candidates.length)];
}
