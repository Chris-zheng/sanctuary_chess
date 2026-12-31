// Time Control Presets, Persistent Match History, and Cathedral Trophy Wall Badges
import {
  deleteAllCloudMatches,
  getActiveUserId,
  pushBadgesToCloud,
  pushMatchesToCloud,
} from './cloudAccount.ts';

export interface TimeControlPreset {
  id: string;
  label: string;
  category: string;
  initialSec: number; // 0 = unlimited
  incrementSec: number;
}

export const TIME_CONTROLS: TimeControlPreset[] = [
  { id: 'none',  label: '无计时', category: '休闲',   initialSec: 0,    incrementSec: 0 },
  { id: '1+0',   label: '1+0',    category: '子弹',   initialSec: 60,   incrementSec: 0 },
  { id: '3+2',   label: '3+2',    category: '超快',   initialSec: 180,  incrementSec: 2 },
  { id: '5+3',   label: '5+3',    category: '快棋',   initialSec: 300,  incrementSec: 3 },
  { id: '10+0',  label: '10+0',   category: '标准快', initialSec: 600,  incrementSec: 0 },
  { id: '15+10', label: '15+10',  category: '慢快棋', initialSec: 900,  incrementSec: 10 },
  { id: '30+0',  label: '30+0',   category: '古典',   initialSec: 1800, incrementSec: 0 },
];

export function getTimeControlById(id: string): TimeControlPreset {
  return TIME_CONTROLS.find((t) => t.id === id) || TIME_CONTROLS[5]; // default 15+10
}

export function formatClock(seconds: number): string {
  const clamped = Math.max(0, seconds);
  if (clamped < 10 && clamped > 0) {
    return `0:${clamped.toFixed(1).padStart(4, '0')}`;
  }
  const totalSec = Math.ceil(clamped);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export type MoveQuality = 'book' | 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder' | 'miss';

export type GamePhase = 'opening' | 'middlegame' | 'endgame';

export interface AnalyzedMoveItem {
  ply: number;
  moveNumber: number;
  side: 'w' | 'b';
  uci: string;
  displayMove: string;
  evalAfterWhiteCp: number; // from White perspective
  /** Win probability for White after this move; lets phase accuracy use the same
   *  aggregation as the whole game. Absent on analyses stored before it existed. */
  whiteWinPct?: number;
  mateAfterWhite?: number;
  winLossPct: number;
  quality: MoveQuality;
  bestUci?: string;
  phase?: GamePhase;
  coachNote?: string;
}

export interface PhaseAccuracyStats {
  moves: number;
  accuracy: number | null;
  mistakes: number;
  blunders: number;
}

export interface ImprovementSuggestion {
  id: string;
  category: 'opening' | 'tactics' | 'king_safety' | 'endgame' | 'time' | 'next_level';
  title: string;
  detail: string;
  actionLabel?: string;
  actionType?: 'set_goal' | 'set_mode' | 'step_elo';
  actionPayload?: string;
}

export interface KeyMomentReview {
  ply: number;
  moveNumber: number;
  playedMove: string;
  bestMove?: string;
  quality: MoveQuality;
  winLossPct: number;
  headline: string;
  explanation: string;
}

export interface PlayerCoachingReport {
  playerSide: 'w' | 'b';
  playerAccuracy: number;
  opponentAccuracy: number;
  playerMoveCount: number;
  headlineVerdict: string;
  phases: {
    opening: PhaseAccuracyStats;
    middlegame: PhaseAccuracyStats;
    endgame: PhaseAccuracyStats;
  };
  keyMoments: KeyMomentReview[];
  suggestions: ImprovementSuggestion[];
}

export interface MatchAnalysisResult {
  analyzedAt: number;
  whiteAccuracy: number;
  blackAccuracy: number;
  summary: {
    w: Record<MoveQuality, number>;
    b: Record<MoveQuality, number>;
  };
  moves: AnalyzedMoveItem[];
  coaching?: PlayerCoachingReport;
}

export interface MatchRecord {
  id: string;
  ownerUserId?: string;
  timestamp: number;
  playerColor: 'w' | 'b';
  aiElo: number;
  aiEloLabel: string;
  trainingMode: string;
  trainingModeName: string;
  trainingGoal?: string;
  trainingGoalName?: string;
  timeControlId: string;
  timeControlLabel: string;
  result: 'win' | 'loss' | 'draw';
  winnerColor: 'w' | 'b' | null;
  termination: 'checkmate' | 'timeout' | 'resign' | 'stalemate' | 'saved';
  movesCount: number;
  uciMoves: string[];
  displayMoves: string[];
  startFen: string;
  openingName: string | null;
  themeId: string;
  newBadges: string[];
  savedLabel?: string;
  analysis?: MatchAnalysisResult;
}

export interface TrophyBadgeDef {
  id: string;
  title: string;
  subtitle: string;
  conditionText: string;
  symbol: 'sword' | 'knight' | 'tower' | 'star' | 'crown' | 'dragon' | 'dagger' | 'hourglass';
  primaryHex: string;
  rimHex: string;
  emissiveHex: number;
  ribbonText: string;
}

export const TROPHY_BADGES: TrophyBadgeDef[] = [
  {
    id: 'first_victory',
    title: '初阵告捷',
    subtitle: 'FIRST VICTORY',
    conditionText: '首次击败任意 AI 对手',
    symbol: 'sword',
    primaryHex: '#28384e',
    rimHex: '#d4af37',
    emissiveHex: 0xd4af37,
    ribbonText: 'VICTOR',
  },
  {
    id: 'elo_800',
    title: '见习骑士',
    subtitle: 'KNIGHT CREST',
    conditionText: '击败 ELO 800+ 对手',
    symbol: 'knight',
    primaryHex: '#2e3f32',
    rimHex: '#c8d4e0',
    emissiveHex: 0x7bdcb5,
    ribbonText: 'ELO 800+',
  },
  {
    id: 'elo_1200',
    title: '圣殿卫士',
    subtitle: 'SANCTUM GUARD',
    conditionText: '击败 ELO 1200+ 对手',
    symbol: 'tower',
    primaryHex: '#1f3654',
    rimHex: '#60b8ff',
    emissiveHex: 0x4ea8de,
    ribbonText: 'ELO 1200+',
  },
  {
    id: 'elo_1600',
    title: '大法师印',
    subtitle: 'ARCHMAGE SEAL',
    conditionText: '击败 ELO 1600+ 对手',
    symbol: 'star',
    primaryHex: '#3c2154',
    rimHex: '#c084fc',
    emissiveHex: 0xa855f7,
    ribbonText: 'ELO 1600+',
  },
  {
    id: 'elo_2000',
    title: '候选大师',
    subtitle: 'CANDIDATE CROWN',
    conditionText: '击败 ELO 2000+ 对手',
    symbol: 'crown',
    primaryHex: '#592020',
    rimHex: '#f5b841',
    emissiveHex: 0xf59e0b,
    ribbonText: 'ELO 2000+',
  },
  {
    id: 'elo_2500',
    title: '圣殿宗师',
    subtitle: 'GRANDMASTER',
    conditionText: '击败 ELO 2500+ 特级大师',
    symbol: 'dragon',
    primaryHex: '#181424',
    rimHex: '#ffe27a',
    emissiveHex: 0xffd166,
    ribbonText: 'GM 2500+',
  },
  {
    id: 'tactic_breaker',
    title: '破诡破阵',
    subtitle: 'TRAP BREAKER',
    conditionText: '击败「诡术陷阱」或「猛攻压迫」AI',
    symbol: 'dagger',
    primaryHex: '#4f1b24',
    rimHex: '#f06449',
    emissiveHex: 0xe63946,
    ribbonText: 'TACTICIAN',
  },
  {
    id: 'blitz_victor',
    title: '疾风快棋',
    subtitle: 'BLITZ MASTER',
    conditionText: '在 5+3 或更快计时规则下取胜',
    symbol: 'hourglass',
    primaryHex: '#1c3a44',
    rimHex: '#5ce1e6',
    emissiveHex: 0x38bdf8,
    ribbonText: 'BLITZ',
  },
];

export interface UnlockedBadgeEntry {
  id: string;
  unlockedAt: number;
  elo: number;
}

const GUEST_HISTORY_KEY = 'wizard_chess_match_history_v1';
const GUEST_BADGES_KEY = 'wizard_chess_badges_v1';

function getHistoryStorageKey(userId: string | null = getActiveUserId()): string {
  return userId ? `wizard_chess_u_${userId}_match_history_v1` : GUEST_HISTORY_KEY;
}

function getBadgesStorageKey(userId: string | null = getActiveUserId()): string {
  return userId ? `wizard_chess_u_${userId}_badges_v1` : GUEST_BADGES_KEY;
}

function readMatchListByKey(key: string, expectedUserId: string | null): MatchRecord[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    if (expectedUserId) {
      return parsed.filter(
        (m) => m && (!m.ownerUserId || m.ownerUserId === expectedUserId)
      );
    }
    // Guest scope must never display records stamped to a logged-in account
    return parsed.filter((m) => m && !m.ownerUserId);
  } catch {
    return [];
  }
}

export function loadMatchHistory(): MatchRecord[] {
  const uid = getActiveUserId();
  return readMatchListByKey(getHistoryStorageKey(uid), uid);
}

export function loadGuestMatchHistory(): MatchRecord[] {
  return readMatchListByKey(GUEST_HISTORY_KEY, null);
}

export interface StreakStats {
  currentType: 'win' | 'loss' | 'none';
  currentCount: number;
  bestWinStreak: number;
  worstLossStreak: number;
  recentForm: MatchRecord['result'][];
}

export function computeStreakStats(records: MatchRecord[]): StreakStats {
  const completed = (records || []).filter((m) => m && m.termination !== 'saved');
  if (completed.length === 0) {
    return {
      currentType: 'none',
      currentCount: 0,
      bestWinStreak: 0,
      worstLossStreak: 0,
      recentForm: [],
    };
  }

  let currentType: 'win' | 'loss' | 'none' = 'none';
  let currentCount = 0;
  const firstResult = completed[0].result;
  if (firstResult === 'win' || firstResult === 'loss') {
    currentType = firstResult;
    for (let i = 0; i < completed.length; i++) {
      if (completed[i].result === firstResult) {
        currentCount++;
      } else {
        break;
      }
    }
  }

  let bestWinStreak = 0;
  let worstLossStreak = 0;
  let runWin = 0;
  let runLoss = 0;
  for (let i = completed.length - 1; i >= 0; i--) {
    const r = completed[i].result;
    if (r === 'win') {
      runWin++;
      runLoss = 0;
      if (runWin > bestWinStreak) bestWinStreak = runWin;
    } else if (r === 'loss') {
      runLoss++;
      runWin = 0;
      if (runLoss > worstLossStreak) worstLossStreak = runLoss;
    } else {
      runWin = 0;
      runLoss = 0;
    }
  }

  const recentForm = completed
    .slice(0, 5)
    .map((m) => m.result)
    .reverse();

  return {
    currentType,
    currentCount,
    bestWinStreak,
    worstLossStreak,
    recentForm,
  };
}

export function replaceLocalMatchHistory(records: MatchRecord[]): MatchRecord[] {
  const uid = getActiveUserId();
  const next = (Array.isArray(records) ? records.slice(0, 50) : []).map((r) =>
    uid ? { ...r, ownerUserId: uid } : r
  );
  try {
    localStorage.setItem(getHistoryStorageKey(uid), JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function replaceLocalUnlockedBadges(badges: UnlockedBadgeEntry[]): UnlockedBadgeEntry[] {
  const uid = getActiveUserId();
  const next = Array.isArray(badges) ? badges : [];
  try {
    localStorage.setItem(getBadgesStorageKey(uid), JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function saveMatchRecord(record: MatchRecord): MatchRecord[] {
  const uid = getActiveUserId();
  const stamped: MatchRecord = uid ? { ...record, ownerUserId: uid } : { ...record };
  if (!uid) delete stamped.ownerUserId;
  const list = loadMatchHistory();
  const next = [stamped, ...list.filter((r) => r.id !== stamped.id)].slice(0, 50);
  try {
    localStorage.setItem(getHistoryStorageKey(uid), JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  void pushMatchesToCloud([stamped]);
  return next;
}

export function updateMatchAnalysis(matchId: string, analysis: MatchAnalysisResult): MatchRecord[] {
  const uid = getActiveUserId();
  const list = loadMatchHistory();
  let updatedMatch: MatchRecord | null = null;
  const next = list.map((r) => {
    if (r.id === matchId) {
      updatedMatch = uid ? { ...r, ownerUserId: uid, analysis } : { ...r, analysis };
      return updatedMatch;
    }
    return r;
  });
  try {
    localStorage.setItem(getHistoryStorageKey(uid), JSON.stringify(next));
  } catch {
    // ignore
  }
  if (updatedMatch) {
    void pushMatchesToCloud([updatedMatch]);
  }
  return next;
}

export function clearMatchHistory(): MatchRecord[] {
  const uid = getActiveUserId();
  try {
    localStorage.removeItem(getHistoryStorageKey(uid));
  } catch {
    // ignore
  }
  void deleteAllCloudMatches();
  return [];
}

function readBadgesByKey(key: string): UnlockedBadgeEntry[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function loadUnlockedBadges(): UnlockedBadgeEntry[] {
  return readBadgesByKey(getBadgesStorageKey());
}

export function loadGuestUnlockedBadges(): UnlockedBadgeEntry[] {
  return readBadgesByKey(GUEST_BADGES_KEY);
}

export function clearGuestProgress(): void {
  try {
    localStorage.removeItem(GUEST_HISTORY_KEY);
    localStorage.removeItem(GUEST_BADGES_KEY);
  } catch {
    // ignore
  }
}

export function evaluateAndUnlockBadges(record: MatchRecord): {
  unlockedAll: UnlockedBadgeEntry[];
  newlyUnlocked: string[];
} {
  const uid = getActiveUserId();
  const existing = loadUnlockedBadges();
  if (record.result !== 'win') {
    return { unlockedAll: existing, newlyUnlocked: [] };
  }

  const owned = new Set(existing.map((b) => b.id));
  const earnedNow: string[] = [];

  const grant = (id: string) => {
    if (!owned.has(id)) {
      owned.add(id);
      earnedNow.push(id);
    }
  };

  grant('first_victory');
  if (record.aiElo >= 800) grant('elo_800');
  if (record.aiElo >= 1200) grant('elo_1200');
  if (record.aiElo >= 1600) grant('elo_1600');
  if (record.aiElo >= 2000) grant('elo_2000');
  if (record.aiElo >= 2500) grant('elo_2500');
  if (record.trainingMode === 'tricky' || record.trainingMode === 'attack') {
    grant('tactic_breaker');
  }
  if (
    record.timeControlId === '1+0' ||
    record.timeControlId === '3+2' ||
    record.timeControlId === '5+3'
  ) {
    grant('blitz_victor');
  }

  if (earnedNow.length > 0) {
    const now = Date.now();
    const newlyCreated = earnedNow.map((id) => ({ id, unlockedAt: now, elo: record.aiElo }));
    const updated = [...existing, ...newlyCreated];
    try {
      localStorage.setItem(getBadgesStorageKey(uid), JSON.stringify(updated));
    } catch {
      // ignore
    }
    void pushBadgesToCloud(newlyCreated);
    return { unlockedAll: updated, newlyUnlocked: earnedNow };
  }

  return { unlockedAll: existing, newlyUnlocked: [] };
}
