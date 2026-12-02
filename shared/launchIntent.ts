// Deep-Link Launch Intent Builder & Parser (Phase 2A)
// Connects Weekly AI Report plan items directly into targeted 3D Sanctum drills,
// Blunder Vault review sessions, or calibrated Stockfish training matches.

export const VALID_DRILL_IDS = [
  'lucena',
  'philidor',
  'kp_opposition',
  'q_vs_r',
  'knight_fork',
  'rook_activity',
] as const;

export type ValidDrillId = (typeof VALID_DRILL_IDS)[number];

export const VALID_TRAINING_MODES = [
  'balanced',
  'attack',
  'defense',
  'tricky',
  'opening',
  'endgame',
] as const;

export type ValidTrainingMode = (typeof VALID_TRAINING_MODES)[number];

export const VALID_TRAINING_GOALS = [
  'aggressive_gambit',
  'solid_positional',
  'sharp_tactical',
  'hypermodern_flank',
  'adaptive_mix',
] as const;

export type ValidTrainingGoal = (typeof VALID_TRAINING_GOALS)[number];

export type LaunchKind = 'drill' | 'mistakes' | 'match' | 'profile' | 'history' | 'vision';

export interface LaunchIntent {
  kind: LaunchKind;
  drillId?: ValidDrillId;
  mode?: ValidTrainingMode;
  goal?: ValidTrainingGoal;
  elo: number;
  planItemId?: string;
  title?: string;
}

export interface WeeklyPlanItemLike {
  id: string;
  kind: string;
  title: string;
  detail?: string | null;
  targetRef?: string | null;
  targetValue?: number | null;
}

export interface PlanLaunchLink {
  url: string;
  labelZh: string;
  labelEn: string;
}

function clampElo(raw: unknown, fallback = 1400): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 400 || n > 3500) return fallback;
  return Math.max(400, Math.min(3500, Math.round(n / 100) * 100));
}

function resolveDrillId(text: string): ValidDrillId {
  const lower = text.toLowerCase();
  for (const id of VALID_DRILL_IDS) {
    if (lower.includes(id)) return id;
  }
  if (lower.includes('philidor') || lower.includes('菲利多')) return 'philidor';
  if (lower.includes('opposition') || lower.includes('对王') || lower.includes('王兵')) {
    return 'kp_opposition';
  }
  if (lower.includes('queen') || lower.includes('后对车') || lower.includes('q_vs_r')) {
    return 'q_vs_r';
  }
  if (lower.includes('knight') || lower.includes('马') || lower.includes('fork')) {
    return 'knight_fork';
  }
  if (lower.includes('rook') || lower.includes('七横线') || lower.includes('车')) {
    return 'rook_activity';
  }
  return 'lucena';
}

function resolveOpeningGoal(text: string): ValidTrainingGoal {
  const lower = text.toLowerCase();
  if (lower.includes('gambit') || lower.includes('弃兵')) return 'aggressive_gambit';
  if (
    lower.includes('sicilian') ||
    lower.includes('西西里') ||
    lower.includes('indian') ||
    lower.includes('印度') ||
    lower.includes('scotch') ||
    lower.includes('苏格兰') ||
    lower.includes('sharp')
  ) {
    return 'sharp_tactical';
  }
  if (
    lower.includes('london') ||
    lower.includes('伦敦') ||
    lower.includes('caro') ||
    lower.includes('卡罗') ||
    lower.includes('slav') ||
    lower.includes('斯拉夫') ||
    lower.includes('queen') ||
    lower.includes('后翼') ||
    lower.includes('solid')
  ) {
    return 'solid_positional';
  }
  if (
    lower.includes('reti') ||
    lower.includes('列蒂') ||
    lower.includes('english') ||
    lower.includes('英国') ||
    lower.includes('pirc') ||
    lower.includes('超现代')
  ) {
    return 'hypermodern_flank';
  }
  return 'adaptive_mix';
}

/**
 * Generates a deep-link URL from a weekly report plan item into the 3D Sanctum app.
 */
export function buildPlanItemLaunchUrl(item: WeeklyPlanItemLike): PlanLaunchLink {
  const params = new URLSearchParams();
  const kind = String(item.kind || '').trim().toLowerCase();
  const combinedText = `${item.targetRef ?? ''} ${item.title ?? ''} ${item.detail ?? ''}`;
  const elo =
    item.targetValue && item.targetValue >= 400 && item.targetValue <= 3500
      ? clampElo(item.targetValue)
      : 1400;

  let labelZh = '去 3D 开练';
  let labelEn = 'Train in 3D';

  if (kind === 'puzzle') {
    params.set('launch', 'mistakes');
    labelZh = '去错题本复训';
    labelEn = 'Open Blunder Vault';
  } else if (kind === 'drill') {
    params.set('launch', 'drill');
    params.set('ref', resolveDrillId(combinedText));
    params.set('elo', String(elo));
    labelZh = '进入残局 3D 课';
    labelEn = 'Launch 3D Drill';
  } else if (kind === 'opening') {
    params.set('launch', 'match');
    params.set('mode', 'opening');
    params.set('goal', resolveOpeningGoal(combinedText));
    params.set('elo', String(elo));
    labelZh = '开局 3D 陪练';
    labelEn = 'Practice Opening';
  } else if (
    kind === 'study' &&
    /复盘|review|错题|blunder|分析/i.test(combinedText)
  ) {
    params.set('launch', /错题|blunder/i.test(combinedText) ? 'mistakes' : 'history');
    labelZh = /错题|blunder/i.test(combinedText) ? '打开错题本' : '前往复盘记录';
    labelEn = /错题|blunder/i.test(combinedText) ? 'Open Blunder Vault' : 'Open Review';
  } else {
    params.set('launch', 'match');
    const mode: ValidTrainingMode = /防守|defense|抗压|超时|clock/i.test(combinedText)
      ? 'defense'
      : /战术|陷阱|tactic|trap/i.test(combinedText)
      ? 'tricky'
      : /攻王|attack/i.test(combinedText)
      ? 'attack'
      : /残局|endgame/i.test(combinedText)
      ? 'endgame'
      : 'balanced';
    params.set('mode', mode);
    params.set('elo', String(elo));
    labelZh = '去 3D 开练';
    labelEn = 'Start 3D Match';
  }

  if (item.id && item.id.trim().length > 0) {
    params.set('planItemId', item.id.trim().slice(0, 80));
  }
  if (item.title && item.title.trim().length > 0) {
    params.set('title', item.title.trim().slice(0, 80));
  }

  return {
    url: `/?${params.toString()}`,
    labelZh,
    labelEn,
  };
}

/**
 * Safely parses and validates launch parameters from a URL query string.
 */
export function parseLaunchIntent(search: string): LaunchIntent | null {
  if (!search || typeof search !== 'string') return null;
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const rawLaunch = (params.get('launch') || '').trim().toLowerCase();
  if (
    rawLaunch !== 'drill' &&
    rawLaunch !== 'mistakes' &&
    rawLaunch !== 'match' &&
    rawLaunch !== 'profile' &&
    rawLaunch !== 'history' &&
    rawLaunch !== 'vision'
  ) {
    return null;
  }

  const elo = clampElo(params.get('elo'), 1400);
  const planItemIdRaw = (params.get('planItemId') || '').trim().slice(0, 80);
  const titleRaw = (params.get('title') || '').trim().slice(0, 80);

  const intent: LaunchIntent = {
    kind: rawLaunch,
    elo,
    ...(planItemIdRaw ? { planItemId: planItemIdRaw } : {}),
    ...(titleRaw ? { title: titleRaw } : {}),
  };

  if (rawLaunch === 'drill') {
    const rawRef = (params.get('ref') || '').trim().toLowerCase();
    intent.drillId = (VALID_DRILL_IDS as readonly string[]).includes(rawRef)
      ? (rawRef as ValidDrillId)
      : 'lucena';
  } else if (rawLaunch === 'match') {
    const rawMode = (params.get('mode') || '').trim().toLowerCase();
    const rawGoal = (params.get('goal') || '').trim().toLowerCase();
    intent.mode = (VALID_TRAINING_MODES as readonly string[]).includes(rawMode)
      ? (rawMode as ValidTrainingMode)
      : 'balanced';
    intent.goal = (VALID_TRAINING_GOALS as readonly string[]).includes(rawGoal)
      ? (rawGoal as ValidTrainingGoal)
      : 'adaptive_mix';
  }

  return intent;
}
