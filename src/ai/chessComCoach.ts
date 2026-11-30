import { Chess } from 'chess.js';
import { stockfishAgent } from './stockfishAgent';
import { ENDGAME_DRILLS, type TrainingGoalId, type TrainingModeId, normalizeElo } from './trainingData';
import type { GamePhase } from '../data/matchRecords';
import type { Locale } from '../i18n/locale';
import {
  deleteCloudCoachReport,
  getActiveUserId,
  pushCoachReportToCloud,
} from '../data/cloudAccount';

export type ChessComTimeClass = 'all' | 'rapid' | 'blitz' | 'bullet' | 'daily';

export interface ChessComGameSummary {
  id: string;
  url: string;
  endTimeMs: number;
  timeClass: string;
  timeControl: string;
  playerColor: 'w' | 'b';
  playerRating: number;
  opponentName: string;
  opponentRating: number;
  result: 'win' | 'draw' | 'loss';
  termination: 'checkmate' | 'resign' | 'timeout' | 'draw' | 'other';
  openingName: string;
  ecoCode: string;
  uciMoves: string[];
  movesCount: number;
}

export interface OpeningStatEntry {
  name: string;
  eco: string;
  color: 'w' | 'b';
  games: number;
  wins: number;
  draws: number;
  losses: number;
  winRate: number;
}

export interface ChessComMonthlyStats {
  username: string;
  fetchedAt: number;
  timeClassFilter: ChessComTimeClass;
  totalGames: number;
  wins: number;
  draws: number;
  losses: number;
  winRate: number;
  whiteGames: number;
  whiteWinRate: number;
  blackGames: number;
  blackWinRate: number;
  latestRating: number;
  ratingDelta: number;
  timeoutLosses: number;
  timeoutLossRate: number;
  timeClassCounts: Record<string, number>;
  weakestOpenings: OpeningStatEntry[];
  topOpenings: OpeningStatEntry[];
}

export interface StockfishBatchAudit {
  auditedGamesCount: number;
  totalPlayerPlies: number;
  overallAccuracy: number;
  phaseAccuracy: Record<GamePhase, { accuracy: number; moves: number; mistakes: number; blunders: number }>;
  blundersPerGame: number;
  mistakesPerGame: number;
  inaccuraciesPerGame: number;
  weakestPhase: GamePhase;
}

export interface CoachRecommendationItem {
  id: string;
  severity: 'high' | 'medium' | 'info';
  titleZh: string;
  titleEn: string;
  detailZh: string;
  detailEn: string;
}

export interface TrainingScheduleDay {
  day: number;
  titleZh: string;
  titleEn: string;
  focusZh: string;
  focusEn: string;
  goalDetailZh: string;
  goalDetailEn: string;
  durationMin: number;
  completed: boolean;
  launchConfig:
    | {
        kind: 'match';
        side: 'w' | 'b';
        elo: number;
        mode: TrainingModeId;
        trainingGoal: TrainingGoalId;
        timeControlId: string;
      }
    | {
        kind: 'drill';
        drillId: string;
        elo: number;
      };
}

export interface ChessComCoachReport {
  ownerUserId?: string | null;
  username: string;
  generatedAt: number;
  timeClassFilter: ChessComTimeClass;
  stats: ChessComMonthlyStats;
  audit: StockfishBatchAudit | null;
  recommendations: CoachRecommendationItem[];
  schedule: TrainingScheduleDay[];
  recentGames: ChessComGameSummary[];
}

const GUEST_COACH_STORAGE_KEY = 'wizard_chess_com_coach_report_v1';

function getCoachStorageKey(userId: string | null = getActiveUserId()): string {
  return userId ? `wizard_chess_u_${userId}_coach_report_v1` : GUEST_COACH_STORAGE_KEY;
}

function readCoachReportByKey(
  key: string,
  expectedUserId: string | null
): ChessComCoachReport | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.username === 'string' && parsed.stats && Array.isArray(parsed.schedule)) {
      if (expectedUserId) {
        if (parsed.ownerUserId && parsed.ownerUserId !== expectedUserId) {
          return null;
        }
      } else if (parsed.ownerUserId) {
        // Guest scope must never display reports stamped to a logged-in account
        return null;
      }
      return parsed as ChessComCoachReport;
    }
  } catch {
    // ignore corrupted storage
  }
  return null;
}

export function loadSavedCoachReport(): ChessComCoachReport | null {
  const uid = getActiveUserId();
  return readCoachReportByKey(getCoachStorageKey(uid), uid);
}

export function loadGuestCoachReport(): ChessComCoachReport | null {
  return readCoachReportByKey(GUEST_COACH_STORAGE_KEY, null);
}

export function clearGuestCoachReport(): void {
  try {
    localStorage.removeItem(GUEST_COACH_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function saveCoachReport(report: ChessComCoachReport | null, skipCloud = false): void {
  const uid = getActiveUserId();
  const key = getCoachStorageKey(uid);
  try {
    if (!report) {
      localStorage.removeItem(key);
      if (!skipCloud && uid) {
        void deleteCloudCoachReport();
      }
    } else {
      // Limit stored recentGames to 25 lightweight entries to keep localStorage fast
      const slim: ChessComCoachReport = {
        ...report,
        username: report.username.trim().toLowerCase(),
        ownerUserId: uid ?? undefined,
        recentGames: report.recentGames.slice(0, 25),
      };
      if (!uid) {
        delete slim.ownerUserId;
      }
      localStorage.setItem(key, JSON.stringify(slim));
      if (!skipCloud && uid) {
        void pushCoachReportToCloud(slim);
      }
    }
  } catch {
    // ignore quota errors
  }
}

export function validateChessComUsername(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase();
  if (!/^[a-z0-9_-]{3,25}$/.test(cleaned)) return null;
  return cleaned;
}

function snapToAppElo(rating: number): number {
  return normalizeElo(rating || 1200);
}

function parseOpeningFromGame(rawGame: any): { eco: string; name: string } {
  const pgn: string = typeof rawGame.pgn === 'string' ? rawGame.pgn : '';
  let eco = '';
  let name = '';

  const ecoHeader = pgn.match(/\[ECO\s+"([^"]+)"\]/);
  if (ecoHeader) eco = ecoHeader[1];

  const ecoUrl =
    typeof rawGame.eco === 'string' && rawGame.eco.includes('/openings/')
      ? rawGame.eco
      : (pgn.match(/\[ECOUrl\s+"([^"]+)"\]/)?.[1] ?? '');

  if (ecoUrl && ecoUrl.includes('/openings/')) {
    const slug = ecoUrl.split('/openings/')[1].split('?')[0];
    // Trim trailing move sequences like -1.e4-e5-2.Nf3
    const cleanSlug = slug.replace(/-\d+\..*$/, '');
    name = decodeURIComponent(cleanSlug).replace(/-/g, ' ').trim();
  }

  if (!name) {
    const openingHeader = pgn.match(/\[Opening\s+"([^"]+)"\]/);
    if (openingHeader) name = openingHeader[1].trim();
  }

  return {
    eco: eco || '—',
    name: name || (eco ? `ECO ${eco}` : 'Standard Opening'),
  };
}

function mapChessComResult(rawResult: string): {
  result: 'win' | 'draw' | 'loss';
  termination: ChessComGameSummary['termination'];
} {
  const r = (rawResult || '').toLowerCase();
  if (r === 'win') {
    return { result: 'win', termination: 'checkmate' };
  }
  if (
    r === 'agreed' ||
    r === 'repetition' ||
    r === 'stalemate' ||
    r === 'insufficient' ||
    r === '50move' ||
    r === 'timevsinsufficient'
  ) {
    return { result: 'draw', termination: 'draw' };
  }
  if (r === 'timeout') {
    return { result: 'loss', termination: 'timeout' };
  }
  if (r === 'resigned' || r === 'abandoned') {
    return { result: 'loss', termination: 'resign' };
  }
  if (r === 'checkmated') {
    return { result: 'loss', termination: 'checkmate' };
  }
  return { result: 'loss', termination: 'other' };
}

function parsePgnToUciMoves(pgn: string): string[] {
  if (!pgn || pgn.length < 8) return [];
  try {
    const chess = new Chess();
    // Strip clock/eval comments that occasionally break strict PGN parsers
    const sanitized = pgn.replace(/\{[^}]*\}/g, ' ');
    chess.loadPgn(sanitized);
    const verbose = chess.history({ verbose: true });
    return verbose.map((m) => `${m.from}${m.to}${m.promotion ? m.promotion : ''}`);
  } catch {
    return [];
  }
}

const CHESSCOM_CACHE_TTL_MS = 10 * 60 * 1000; // 10 min polite client cache per username
const chessComRawCache = new Map<string, { fetchedAt: number; rawGames: any[] }>();

export function clearChessComSessionCache(): void {
  chessComRawCache.clear();
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Fetch the player's last 30 days of public standard chess games from Chess.com's official
 * read-only Published-Data API (PubAPI).
 * Compliance safeguards:
 *  - Strictly serial requests (never parallel/concurrent) with polite 260ms spacing.
 *  - 10-minute client-side cache per username to avoid redundant repeat pulls.
 *  - Immediate stop on HTTP 429 (never retries aggressively).
 *  - Unauthenticated public read-only data only (never touches user credentials or private endpoints).
 */
export async function fetchChessComLast30Days(
  rawUsername: string,
  timeClassFilter: ChessComTimeClass = 'all',
  onStatus?: (msg: string) => void
): Promise<{ games: ChessComGameSummary[]; stats: ChessComMonthlyStats }> {
  const username = validateChessComUsername(rawUsername);
  if (!username) {
    throw new Error('INVALID_USERNAME');
  }

  let rawGames: any[] = [];
  const cached = chessComRawCache.get(username);
  if (cached && Date.now() - cached.fetchedAt < CHESSCOM_CACHE_TTL_MS) {
    rawGames = cached.rawGames;
  } else {
    onStatus?.('fetching_archives');
    const archivesRes = await fetch(
      `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/archives`,
      { headers: { Accept: 'application/json' } }
    );

    if (archivesRes.status === 404) {
      throw new Error('USER_NOT_FOUND');
    }
    if (archivesRes.status === 429) {
      throw new Error('RATE_LIMITED');
    }
    if (!archivesRes.ok) {
      throw new Error(`HTTP_${archivesRes.status}`);
    }

    const archivesJson = await archivesRes.json();
    const archiveUrls: string[] = Array.isArray(archivesJson?.archives) ? archivesJson.archives : [];
    if (archiveUrls.length === 0) {
      throw new Error('NO_GAMES_30D');
    }

    // Only inspect the most recent 2 monthly archives (covers rolling 30 days across month boundaries)
    const targetArchives = archiveUrls.slice(-2).reverse();
    const cutoffMs = Date.now() - 30 * 24 * 60 * 60 * 1000;

    for (let i = 0; i < targetArchives.length; i++) {
      // Polite serial pacing per Chess.com PubAPI rate-limit guidelines
      await sleepMs(260);
      onStatus?.(`fetching_month_${i + 1}_${targetArchives.length}`);
      const res = await fetch(targetArchives[i], { headers: { Accept: 'application/json' } });
      if (res.status === 429) {
        throw new Error('RATE_LIMITED');
      }
      if (!res.ok) continue;
      const data = await res.json();
      if (Array.isArray(data?.games)) {
        for (const g of data.games) {
          const endMs = Number(g.end_time || 0) * 1000;
          if (endMs >= cutoffMs && g.rules === 'chess' && typeof g.pgn === 'string' && g.pgn.length > 0) {
            rawGames.push(g);
          }
        }
      }
    }

    // Sort newest first
    rawGames.sort((a, b) => Number(b.end_time || 0) - Number(a.end_time || 0));
    chessComRawCache.set(username, { fetchedAt: Date.now(), rawGames });
  }

  const parsedGames: ChessComGameSummary[] = [];
  for (const g of rawGames) {
    const tc = String(g.time_class || 'other').toLowerCase();
    if (timeClassFilter !== 'all' && tc !== timeClassFilter) continue;

    const whiteUser = String(g.white?.username || '').toLowerCase();
    const blackUser = String(g.black?.username || '').toLowerCase();
    const playerColor: 'w' | 'b' = whiteUser === username ? 'w' : blackUser === username ? 'b' : 'w';
    const me = playerColor === 'w' ? g.white : g.black;
    const opp = playerColor === 'w' ? g.black : g.white;

    const { result, termination } = mapChessComResult(me?.result || '');
    const opening = parseOpeningFromGame(g);
    const uciMoves = parsePgnToUciMoves(g.pgn);

    // Filter out aborted 0-1 move games
    if (uciMoves.length < 4) continue;

    parsedGames.push({
      id: String(g.uuid || g.url || `${g.end_time}_${parsedGames.length}`),
      url: String(g.url || ''),
      endTimeMs: Number(g.end_time || 0) * 1000,
      timeClass: tc,
      timeControl: String(g.time_control || ''),
      playerColor,
      playerRating: Number(me?.rating || 1200),
      opponentName: String(opp?.username || 'Opponent'),
      opponentRating: Number(opp?.rating || 1200),
      result,
      termination,
      openingName: opening.name,
      ecoCode: opening.eco,
      uciMoves,
      movesCount: uciMoves.length,
    });
  }

  if (parsedGames.length === 0) {
    throw new Error('NO_GAMES_30D');
  }

  const stats = buildMonthlyStats(username, timeClassFilter, parsedGames);
  return { games: parsedGames, stats };
}

function buildMonthlyStats(
  username: string,
  timeClassFilter: ChessComTimeClass,
  games: ChessComGameSummary[]
): ChessComMonthlyStats {
  let wins = 0;
  let draws = 0;
  let losses = 0;
  let whiteGames = 0;
  let whiteWins = 0;
  let blackGames = 0;
  let blackWins = 0;
  let timeoutLosses = 0;
  const timeClassCounts: Record<string, number> = {};
  const openingMap = new Map<string, OpeningStatEntry>();

  for (const g of games) {
    if (g.result === 'win') wins++;
    else if (g.result === 'draw') draws++;
    else losses++;

    if (g.playerColor === 'w') {
      whiteGames++;
      if (g.result === 'win') whiteWins++;
    } else {
      blackGames++;
      if (g.result === 'win') blackWins++;
    }

    if (g.result === 'loss' && g.termination === 'timeout') {
      timeoutLosses++;
    }

    timeClassCounts[g.timeClass] = (timeClassCounts[g.timeClass] || 0) + 1;

    const opKey = `${g.playerColor}|${g.openingName}`;
    let entry = openingMap.get(opKey);
    if (!entry) {
      entry = {
        name: g.openingName,
        eco: g.ecoCode,
        color: g.playerColor,
        games: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        winRate: 0,
      };
      openingMap.set(opKey, entry);
    }
    entry.games++;
    if (g.result === 'win') entry.wins++;
    else if (g.result === 'draw') entry.draws++;
    else entry.losses++;
  }

  const allOpenings = Array.from(openingMap.values()).map((o) => ({
    ...o,
    winRate: o.games > 0 ? Math.round(((o.wins + o.draws * 0.5) / o.games) * 100) : 0,
  }));

  const topOpenings = [...allOpenings].sort((a, b) => b.games - a.games).slice(0, 5);
  const recurring = allOpenings.filter((o) => o.games >= 2);
  const weakestOpenings = [...(recurring.length > 0 ? recurring : allOpenings)]
    .sort((a, b) => a.winRate - b.winRate || b.games - a.games)
    .slice(0, 4);

  const latestRating = games[0]?.playerRating || 1200;
  const oldestRating = games[games.length - 1]?.playerRating || latestRating;

  return {
    username,
    fetchedAt: Date.now(),
    timeClassFilter,
    totalGames: games.length,
    wins,
    draws,
    losses,
    winRate: Math.round(((wins + draws * 0.5) / Math.max(1, games.length)) * 100),
    whiteGames,
    whiteWinRate: whiteGames > 0 ? Math.round((whiteWins / whiteGames) * 100) : 0,
    blackGames,
    blackWinRate: blackGames > 0 ? Math.round((blackWins / blackGames) * 100) : 0,
    latestRating,
    ratingDelta: latestRating - oldestRating,
    timeoutLosses,
    timeoutLossRate: losses > 0 ? Math.round((timeoutLosses / losses) * 100) : 0,
    timeClassCounts,
    weakestOpenings,
    topOpenings,
  };
}

function cpToWinPct(cp: number): number {
  const clamped = Math.max(-1500, Math.min(1500, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

function accFromLoss(lossPct: number): number {
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * lossPct) - 3.1669));
}

function detectPhaseFromChess(chess: Chess, plyOneBased: number): GamePhase {
  const board = chess.board();
  let nonKing = 0;
  let queens = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = board[r][c];
      if (!sq || sq.type === 'k') continue;
      nonKing++;
      if (sq.type === 'q') queens++;
    }
  }
  if (nonKing <= 10 || (queens === 0 && nonKing <= 14)) return 'endgame';
  if (plyOneBased <= 16) return 'opening';
  return 'middlegame';
}

/**
 * Select up to maxGames representative games (prioritizing recent losses & full games)
 * and run a fast offline Stockfish batch audit across opening/middlegame/endgame.
 */
export async function runStockfishBatchAudit(
  games: ChessComGameSummary[],
  maxGames = 6,
  onProgress?: (curGame: number, totalGames: number, curPly: number, totalPlies: number) => void,
  signal?: { cancelled: boolean }
): Promise<StockfishBatchAudit> {
  // Prioritize recent losses with substantial move length, then recent draws/wins
  const candidates = games.filter((g) => g.uciMoves.length >= 14);
  const pool = candidates.length >= 2 ? candidates : games;
  const losses = pool.filter((g) => g.result === 'loss');
  const others = pool.filter((g) => g.result !== 'loss');

  const selected: ChessComGameSummary[] = [];
  for (const g of losses) {
    if (selected.length >= Math.ceil(maxGames * 0.7)) break;
    selected.push(g);
  }
  for (const g of others) {
    if (selected.length >= maxGames) break;
    selected.push(g);
  }
  if (selected.length < maxGames) {
    for (const g of losses) {
      if (selected.length >= maxGames) break;
      if (!selected.includes(g)) selected.push(g);
    }
  }

  const phaseAccSums: Record<GamePhase, number> = { opening: 0, middlegame: 0, endgame: 0 };
  const phaseCounts: Record<GamePhase, number> = { opening: 0, middlegame: 0, endgame: 0 };
  const phaseMistakes: Record<GamePhase, number> = { opening: 0, middlegame: 0, endgame: 0 };
  const phaseBlunders: Record<GamePhase, number> = { opening: 0, middlegame: 0, endgame: 0 };

  let totalAccSum = 0;
  let totalPlayerPlies = 0;
  let totalBlunders = 0;
  let totalMistakes = 0;
  let totalInaccuracies = 0;
  let auditedCount = 0;

  for (let gi = 0; gi < selected.length; gi++) {
    if (signal?.cancelled) break;
    const game = selected[gi];
    const chess = new Chess();

    // Cap evaluation to first 72 plies (36 full moves) for snappy browser responsiveness
    const maxPlies = Math.min(game.uciMoves.length, 72);
    let prevEvalWhite = 18; // Starting slight White advantage

    for (let pi = 0; pi < maxPlies; pi++) {
      if (signal?.cancelled) break;
      const uci = game.uciMoves[pi];
      const side: 'w' | 'b' = pi % 2 === 0 ? 'w' : 'b';
      const phase = detectPhaseFromChess(chess, pi + 1);

      // Apply move
      try {
        chess.move({
          from: uci.slice(0, 2),
          to: uci.slice(2, 4),
          promotion: uci.length >= 5 ? uci[4] : undefined,
        });
      } catch {
        break;
      }

      const fenAfter = chess.fen();
      const evalRes = await stockfishAgent.evaluatePosition(fenAfter, 7);
      // Stockfish reports score from side-to-move's perspective (now the opponent of `side`)
      const sideToMoveNow: 'w' | 'b' = side === 'w' ? 'b' : 'w';
      const evalWhiteAfter = sideToMoveNow === 'w' ? evalRes.cp : -evalRes.cp;

      if (side === game.playerColor) {
        const moverBefore = side === 'w' ? prevEvalWhite : -prevEvalWhite;
        const moverAfter = side === 'w' ? evalWhiteAfter : -evalWhiteAfter;
        const lossPct = Math.max(0, cpToWinPct(moverBefore) - cpToWinPct(moverAfter));
        const acc = accFromLoss(lossPct);

        totalAccSum += acc;
        totalPlayerPlies++;
        phaseAccSums[phase] += acc;
        phaseCounts[phase]++;

        if (lossPct > 24.5) {
          totalBlunders++;
          phaseBlunders[phase]++;
        } else if (lossPct > 13.5) {
          totalMistakes++;
          phaseMistakes[phase]++;
        } else if (lossPct > 6.5) {
          totalInaccuracies++;
        }
      }

      prevEvalWhite = evalWhiteAfter;
      onProgress?.(gi + 1, selected.length, pi + 1, maxPlies);
    }

    auditedCount++;
  }

  const phaseAccuracy: StockfishBatchAudit['phaseAccuracy'] = {
    opening: {
      accuracy: phaseCounts.opening > 0 ? Math.round(phaseAccSums.opening / phaseCounts.opening) : 0,
      moves: phaseCounts.opening,
      mistakes: phaseMistakes.opening,
      blunders: phaseBlunders.opening,
    },
    middlegame: {
      accuracy:
        phaseCounts.middlegame > 0 ? Math.round(phaseAccSums.middlegame / phaseCounts.middlegame) : 0,
      moves: phaseCounts.middlegame,
      mistakes: phaseMistakes.middlegame,
      blunders: phaseBlunders.middlegame,
    },
    endgame: {
      accuracy: phaseCounts.endgame > 0 ? Math.round(phaseAccSums.endgame / phaseCounts.endgame) : 0,
      moves: phaseCounts.endgame,
      mistakes: phaseMistakes.endgame,
      blunders: phaseBlunders.endgame,
    },
  };

  // Determine weakest phase among phases with at least 4 moves sampled
  const scoredPhases: Array<{ phase: GamePhase; acc: number }> = (
    ['opening', 'middlegame', 'endgame'] as GamePhase[]
  )
    .filter((p) => phaseAccuracy[p].moves >= 4)
    .map((p) => ({ phase: p, acc: phaseAccuracy[p].accuracy }));

  const weakestPhase: GamePhase =
    scoredPhases.length > 0
      ? scoredPhases.sort((a, b) => a.acc - b.acc)[0].phase
      : 'middlegame';

  const denom = Math.max(1, auditedCount);
  return {
    auditedGamesCount: auditedCount,
    totalPlayerPlies,
    overallAccuracy: totalPlayerPlies > 0 ? Math.round(totalAccSum / totalPlayerPlies) : 0,
    phaseAccuracy,
    blundersPerGame: Number((totalBlunders / denom).toFixed(1)),
    mistakesPerGame: Number((totalMistakes / denom).toFixed(1)),
    inaccuraciesPerGame: Number((totalInaccuracies / denom).toFixed(1)),
    weakestPhase,
  };
}

function inferGoalFromOpeningName(openingName: string): TrainingGoalId {
  const lower = openingName.toLowerCase();
  if (lower.includes('gambit') && !lower.includes('queen')) return 'aggressive_gambit';
  if (lower.includes('sicilian') || lower.includes('ruy lopez') || lower.includes('scotch') || lower.includes('indian')) {
    return 'sharp_tactical';
  }
  if (lower.includes('english') || lower.includes('reti') || lower.includes('pirc') || lower.includes('modern')) {
    return 'hypermodern_flank';
  }
  if (lower.includes('caro') || lower.includes('slav') || lower.includes('london') || lower.includes('french') || lower.includes('queen')) {
    return 'solid_positional';
  }
  return 'adaptive_mix';
}

/**
 * Generate concrete, non-generic coaching recommendations & a playable 7-day customized schedule.
 */
export function buildCoachPlan(
  stats: ChessComMonthlyStats,
  audit: StockfishBatchAudit | null
): { recommendations: CoachRecommendationItem[]; schedule: TrainingScheduleDay[] } {
  const recs: CoachRecommendationItem[] = [];
  const baseElo = snapToAppElo(stats.latestRating);
  const stepUpElo = snapToAppElo(stats.latestRating + 150);
  const weakSide: 'w' | 'b' =
    stats.whiteGames >= 3 && stats.blackGames >= 3
      ? stats.whiteWinRate < stats.blackWinRate
        ? 'w'
        : 'b'
      : 'b';
  const weakOpening = stats.weakestOpenings[0] || null;

  // 1. Phase-based Stockfish finding
  if (audit && audit.totalPlayerPlies > 0) {
    const wp = audit.weakestPhase;
    const wpStat = audit.phaseAccuracy[wp];
    if (wp === 'opening') {
      recs.push({
        id: 'weak_opening_phase',
        severity: 'high',
        titleZh: `开局阶段失分偏高（准确度 ${wpStat.accuracy}%）`,
        titleEn: `Opening Precision Drop (${wpStat.accuracy}% Accuracy)`,
        detailZh: `抽样复盘显示你在前 8 回合平均出现 ${wpStat.mistakes + wpStat.blunders} 次关键失误。建议先固定 1 套白方和 1 套黑方主线体系，减少开局即兴走子。`,
        detailEn: `Engine audit shows ${wpStat.mistakes + wpStat.blunders} key opening errors across sampled games. Focus on one reliable White and Black repertoire instead of improvising early.`,
      });
    } else if (wp === 'middlegame') {
      recs.push({
        id: 'weak_middlegame_phase',
        severity: 'high',
        titleZh: `中局战术与漏招是主要失分点（准确度 ${wpStat.accuracy}%）`,
        titleEn: `Middlegame Tactics Need Attention (${wpStat.accuracy}% Accuracy)`,
        detailZh: `抽样对局场均出现 ${audit.blundersPerGame} 次大漏着、${audit.mistakesPerGame} 次失误。每步落子前先花 5 秒检查「将军、吃子、威胁」清单。`,
        detailEn: `Averaging ${audit.blundersPerGame} blunders and ${audit.mistakesPerGame} mistakes per game. Run a 5-second checks/captures/threats scan before every middlegame move.`,
      });
    } else {
      recs.push({
        id: 'weak_endgame_phase',
        severity: 'high',
        titleZh: `残局转化率偏低（准确度 ${wpStat.accuracy}%）`,
        titleEn: `Endgame Conversion Leak (${wpStat.accuracy}% Accuracy)`,
        detailZh: `你在进入残局后胜率滑坡明显。建议重点巩固王的活跃度、对王规则与车兵残局基本功。`,
        detailEn: `Accuracy drops once queens leave the board. Drill king activity, opposition, and fundamental rook endgame structures.`,
      });
    }
  }

  // 2. Weakest recurring opening
  if (weakOpening && weakOpening.games >= 2 && weakOpening.winRate < 48) {
    const sideZh = weakOpening.color === 'w' ? '执白' : '执黑';
    const sideEn = weakOpening.color === 'w' ? 'as White' : 'as Black';
    recs.push({
      id: 'weak_opening_line',
      severity: 'high',
      titleZh: `高频失分谱：${weakOpening.name}（${sideZh} 胜率 ${weakOpening.winRate}%）`,
      titleEn: `Recurring Opening Leak: ${weakOpening.name} (${weakOpening.winRate}% ${sideEn})`,
      detailZh: `近 30 天该体系对局 ${weakOpening.games} 盘仅获 ${weakOpening.wins} 胜 ${weakOpening.draws} 和 ${weakOpening.losses} 负，已为你排入日程第 1 天重点修补。`,
      detailEn: `Scored ${weakOpening.wins}W-${weakOpening.draws}D-${weakOpening.losses}L in ${weakOpening.games} games over 30 days. Scheduled for Day 1 targeted repair.`,
    });
  }

  // 3. White vs Black imbalance
  if (stats.whiteGames >= 3 && stats.blackGames >= 3 && Math.abs(stats.whiteWinRate - stats.blackWinRate) >= 12) {
    const weakerZh = weakSide === 'w' ? '执白' : '执黑';
    const weakerEn = weakSide === 'w' ? 'White' : 'Black';
    const rate = weakSide === 'w' ? stats.whiteWinRate : stats.blackWinRate;
    recs.push({
      id: 'color_imbalance',
      severity: 'medium',
      titleZh: `${weakerZh}胜率明显落后（仅 ${rate}%）`,
      titleEn: `${weakerEn} Win Rate Lagging (${rate}%)`,
      detailZh: `近 30 天执白胜率 ${stats.whiteWinRate}% vs 执黑胜率 ${stats.blackWinRate}%。本周训练将侧重${weakerZh}视角，提升弱侧反击与先手把控。`,
      detailEn: `White ${stats.whiteWinRate}% vs Black ${stats.blackWinRate}% over 30 days. Your weekly plan adds dedicated ${weakerEn} sessions.`,
    });
  }

  // 4. Time trouble diagnosis
  if (stats.timeoutLosses >= 2 && stats.timeoutLossRate >= 22) {
    recs.push({
      id: 'time_trouble',
      severity: 'medium',
      titleZh: `时间恐慌偏高（败局中 ${stats.timeoutLossRate}% 因超时告负）`,
      titleEn: `High Time-Trouble Rate (${stats.timeoutLossRate}% of Losses by Timeout)`,
      detailZh: `近 30 天超时输掉 ${stats.timeoutLosses} 盘。建议在慢棋阶段训练「固定时间预算」，再通过 5+3 加秒快棋提升决策果断度。`,
      detailEn: `Lost ${stats.timeoutLosses} games on time in the last 30 days. Practice disciplined decision speed with 5+3 increment sparring.`,
    });
  } else {
    recs.push({
      id: 'steady_pace',
      severity: 'info',
      titleZh: `近 30 天整体战绩：${stats.wins} 胜 ${stats.draws} 和 ${stats.losses} 负（当前 ${stats.latestRating} 分）`,
      titleEn: `30-Day Form: ${stats.wins}W-${stats.draws}D-${stats.losses}L (Rating ${stats.latestRating})`,
      detailZh: `已按你的真实分段自动将训练对手校准至 ELO ${baseElo}，并在第 7 天设置 ELO ${stepUpElo} 进阶挑战赛。`,
      detailEn: `AI sparring strength is calibrated to ELO ${baseElo} with a Day-7 benchmark challenge at ELO ${stepUpElo}.`,
    });
  }

  // Build customized 7-day playable schedule
  const day1Goal: TrainingGoalId = weakOpening
    ? inferGoalFromOpeningName(weakOpening.name)
    : 'solid_positional';
  const day1Side: 'w' | 'b' = weakOpening ? weakOpening.color : weakSide;
  const primaryDrill =
    ENDGAME_DRILLS.find((d) => d.id === (baseElo >= 1400 ? 'lucena' : 'kp_opposition')) ||
    ENDGAME_DRILLS[0];
  const secondaryDrill =
    ENDGAME_DRILLS.find((d) => d.id === (baseElo >= 1400 ? 'philidor' : 'rook_activity')) ||
    ENDGAME_DRILLS[1];

  const schedule: TrainingScheduleDay[] = [
    {
      day: 1,
      titleZh: '开局弱点修补日',
      titleEn: 'Opening Leak Repair',
      focusZh: weakOpening ? `针对 ${weakOpening.name}` : '稳固前 10 回合出子',
      focusEn: weakOpening ? `Fix ${weakOpening.name}` : 'First 10 Moves Discipline',
      goalDetailZh: `使用${day1Side === 'w' ? '白棋' : '黑棋'}对阵 ELO ${baseElo}（开局谱着模式 · 15+10），专注抢占中心与及时易位。`,
      goalDetailEn: `Play as ${day1Side === 'w' ? 'White' : 'Black'} vs ELO ${baseElo} (Opening Book · 15+10), focusing on development and castling.`,
      durationMin: 20,
      completed: false,
      launchConfig: {
        kind: 'match',
        side: day1Side,
        elo: baseElo,
        mode: 'opening',
        trainingGoal: day1Goal,
        timeControlId: '15+10',
      },
    },
    {
      day: 2,
      titleZh: '中局防漏与反陷阱训练',
      titleEn: 'Blunder Prevention & Anti-Trap',
      focusZh: audit ? `降低场均 ${audit.blundersPerGame} 次漏着` : '消除无保护浮子',
      focusEn: audit ? `Cut ${audit.blundersPerGame} blunders/game` : 'Eliminate Hanging Pieces',
      goalDetailZh: `迎战「诡谲陷阱」AI（ELO ${baseElo} · 15+10），每步走前先扫描对手战术威胁再落子。`,
      goalDetailEn: `Face Tricky Traps AI (ELO ${baseElo} · 15+10). Check opponent forcing moves before every reply.`,
      durationMin: 25,
      completed: false,
      launchConfig: {
        kind: 'match',
        side: 'w',
        elo: baseElo,
        mode: 'tricky',
        trainingGoal: 'sharp_tactical',
        timeControlId: '15+10',
      },
    },
    {
      day: 3,
      titleZh: '经典残局基本功专练',
      titleEn: 'Core Endgame Technique',
      focusZh: `实战攻克：${primaryDrill.name}`,
      focusEn: `Master Drill: ${primaryDrill.id.replace('_', ' ').toUpperCase()}`,
      goalDetailZh: `直接进入内置残局课题，训练精准的王兵推进与车残局转化，减少残局煮熟鸭子飞走。`,
      goalDetailEn: `Jump straight into a curated endgame drill to sharpen winning conversion without time pressure.`,
      durationMin: 15,
      completed: false,
      launchConfig: {
        kind: 'drill',
        drillId: primaryDrill.id,
        elo: baseElo,
      },
    },
    {
      day: 4,
      titleZh: weakSide === 'b' ? '执黑后手反击日' : '执白先手施压日',
      titleEn: weakSide === 'b' ? 'Black Counterplay Session' : 'White Initiative Session',
      focusZh: `拉升弱侧胜率（当前 ${weakSide === 'w' ? stats.whiteWinRate : stats.blackWinRate}%）`,
      focusEn: `Boost weaker side (${weakSide === 'w' ? stats.whiteWinRate : stats.blackWinRate}% WR)`,
      goalDetailZh: `强制执${weakSide === 'w' ? '白' : '黑'}对阵「王翼攻杀」AI（10+0），训练顶住压力后的反击时机。`,
      goalDetailEn: `Play ${weakSide === 'w' ? 'White' : 'Black'} vs King Attack AI (10+0) to sharpen defense and counter-punches.`,
      durationMin: 20,
      completed: false,
      launchConfig: {
        kind: 'match',
        side: weakSide,
        elo: baseElo,
        mode: 'attack',
        trainingGoal: 'aggressive_gambit',
        timeControlId: '10+0',
      },
    },
    {
      day: 5,
      titleZh: stats.timeoutLossRate >= 20 ? '快棋节奏与防超时训练' : '铁壁破防阵地战',
      titleEn: stats.timeoutLossRate >= 20 ? 'Clock Control & Blitz Speed' : 'Positional Breakthrough',
      focusZh: stats.timeoutLossRate >= 20 ? '5+3 费舍尔加秒实战' : '耐心寻找弱格与通道',
      focusEn: stats.timeoutLossRate >= 20 ? '5+3 Increment Discipline' : 'Breaking Solid Structures',
      goalDetailZh:
        stats.timeoutLossRate >= 20
          ? `进行 2 盘 5+3 快棋对局，训练在读秒前果断走实用着法而非过度长考。`
          : `对阵「铁壁防御」AI（15+10），练习通过兵型突破和重子叠线瓦解稳固防线。`,
      goalDetailEn:
        stats.timeoutLossRate >= 20
          ? `Play 5+3 increment matches to practice practical, decisive moves without flagging.`
          : `Play Iron Fortress AI (15+10) to practice pawn breaks and maneuvering against solid setups.`,
      durationMin: 20,
      completed: false,
      launchConfig: {
        kind: 'match',
        side: 'w',
        elo: baseElo,
        mode: stats.timeoutLossRate >= 20 ? 'balanced' : 'defense',
        trainingGoal: 'solid_positional',
        timeControlId: stats.timeoutLossRate >= 20 ? '5+3' : '15+10',
      },
    },
    {
      day: 6,
      titleZh: '残局防守与子力协同',
      titleEn: 'Endgame Defense & Activity',
      focusZh: `实战课题：${secondaryDrill.name}`,
      focusEn: `Second Drill: ${secondaryDrill.id.replace('_', ' ').toUpperCase()}`,
      goalDetailZh: `练习残局劣势顶和或活跃车抢占七线技巧，巩固关键残局定式。`,
      goalDetailEn: `Train active rook defense and key square control to save tough endgames.`,
      durationMin: 15,
      completed: false,
      launchConfig: {
        kind: 'drill',
        drillId: secondaryDrill.id,
        elo: baseElo,
      },
    },
    {
      day: 7,
      titleZh: `周度进阶验收赛（ELO ${stepUpElo}）`,
      titleEn: `Weekly Benchmark Match (ELO ${stepUpElo})`,
      focusZh: '高一档棋力综合检验 + 赛后复盘',
      focusEn: 'Full Sparring + Post-Game Review',
      goalDetailZh: `挑战比你当前分段高一档的 ELO ${stepUpElo} 综合对手（15+10），赛后点击「复盘与建议」检验本周提升。`,
      goalDetailEn: `Challenge an ELO ${stepUpElo} Balanced opponent (15+10), then inspect your post-game accuracy report.`,
      durationMin: 30,
      completed: false,
      launchConfig: {
        kind: 'match',
        side: weakSide,
        elo: stepUpElo,
        mode: 'balanced',
        trainingGoal: 'adaptive_mix',
        timeControlId: '15+10',
      },
    },
  ];

  return { recommendations: recs, schedule };
}

export function formatChessComError(errCode: string, locale: Locale): string {
  const isEn = locale === 'en';
  switch (errCode) {
    case 'INVALID_USERNAME':
      return isEn
        ? 'Please enter a valid Chess.com username (3–25 letters, numbers, _ or -).'
        : '请输入有效的 Chess.com 用户名（3–25 位字母、数字、下划线或连字符）。';
    case 'USER_NOT_FOUND':
      return isEn
        ? 'Chess.com player not found. Please check the spelling of the username.'
        : '未找到该 Chess.com 用户，请检查用户名拼写是否正确。';
    case 'RATE_LIMITED':
      return isEn
        ? 'Chess.com API is temporarily rate-limiting requests. Please wait a few seconds and retry.'
        : 'Chess.com 接口暂时限流，请稍等几秒后重试。';
    case 'NO_GAMES_30D':
      return isEn
        ? 'No public standard chess games found for this player in the last 30 days under the selected filter.'
        : '该账号在近 30 天内未找到符合筛选条件的公开标准象棋对局。';
    default:
      return isEn
        ? `Unable to reach Chess.com (${errCode}). Check your network and try again.`
        : `暂时无法拉取 Chess.com 数据（${errCode}），请检查网络后重试。`;
  }
}
