// Personal Blunder Vault — Account-scoped storage, Cloud Sync, Match Harvester & External PGN Scanner
import { Chess } from 'chess.js';
import type { MatchRecord } from './matchRecords';
import {
  deleteCloudMistake,
  fetchCloudMistakes,
  getActiveUserId,
  isCloudAuthenticated,
  pushMistakesToCloud,
  reviewCloudMistake,
  type CloudExternalGame,
} from './cloudAccount';
import { stockfishAgent } from '../ai/stockfishAgent';
import {
  sanitizeMistakeCardInput,
  scheduleNextReview,
  summarizeMistakeCards,
  type MistakeCard,
  type MistakeCardInput,
  type MistakePhase,
  type MistakeVaultStats,
  type ReviewGrade,
} from '../../shared/srs';

const GUEST_MISTAKES_KEY = 'wizard_chess_guest_mistakes_v1';

function getMistakesStorageKey(userId: string | null = getActiveUserId()): string {
  return userId ? `wizard_chess_u_${userId}_mistakes_v1` : GUEST_MISTAKES_KEY;
}

function dedupeKey(c: Pick<MistakeCardInput, 'source' | 'sourceGameId' | 'ply'>): string {
  return `${c.source}:${c.sourceGameId}:${c.ply}`;
}

function sortCards(cards: MistakeCard[]): MistakeCard[] {
  return [...cards].sort((a, b) => {
    if (a.nextReviewAt !== b.nextReviewAt) return a.nextReviewAt - b.nextReviewAt;
    return b.createdAt - a.createdAt;
  });
}

export function loadMistakeVault(): MistakeCard[] {
  const uid = getActiveUserId();
  try {
    const raw = localStorage.getItem(getMistakesStorageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return sortCards(parsed.filter((c) => c && typeof c.id === 'string' && typeof c.fen === 'string'));
  } catch {
    return [];
  }
}

export function replaceLocalMistakeVault(cards: MistakeCard[]): MistakeCard[] {
  const uid = getActiveUserId();
  const sorted = sortCards(Array.isArray(cards) ? cards.slice(0, 200) : []);
  try {
    localStorage.setItem(getMistakesStorageKey(uid), JSON.stringify(sorted));
  } catch {
    // ignore quota errors
  }
  return sorted;
}

export async function hydrateMistakeVaultFromCloud(): Promise<{
  cards: MistakeCard[];
  stats: MistakeVaultStats;
}> {
  if (!isCloudAuthenticated()) {
    const local = loadMistakeVault();
    return { cards: local, stats: summarizeMistakeCards(local) };
  }
  try {
    const res = await fetchCloudMistakes();
    const cards = replaceLocalMistakeVault(res.cards);
    return { cards, stats: summarizeMistakeCards(cards) };
  } catch {
    const local = loadMistakeVault();
    return { cards: local, stats: summarizeMistakeCards(local) };
  }
}

export async function addMistakeCards(
  inputs: MistakeCardInput[]
): Promise<{ saved: number; cards: MistakeCard[]; stats: MistakeVaultStats }> {
  const clean: MistakeCardInput[] = [];
  const seenInBatch = new Set<string>();
  for (const item of inputs) {
    const valid = sanitizeMistakeCardInput(item);
    if (!valid) continue;
    const key = dedupeKey(valid);
    if (seenInBatch.has(key)) continue;
    seenInBatch.add(key);
    clean.push(valid);
  }

  if (clean.length === 0) {
    const existing = loadMistakeVault();
    return { saved: 0, cards: existing, stats: summarizeMistakeCards(existing) };
  }

  if (isCloudAuthenticated()) {
    try {
      const res = await pushMistakesToCloud(clean);
      if (res) {
        const cards = replaceLocalMistakeVault(res.cards);
        return { saved: res.saved, cards, stats: summarizeMistakeCards(cards) };
      }
    } catch {
      // fall through to local save so the user never loses harvested blunders
    }
  }

  const existing = loadMistakeVault();
  const existingKeys = new Set(existing.map(dedupeKey));
  const now = Date.now();
  const created: MistakeCard[] = [];

  for (const c of clean) {
    const key = dedupeKey(c);
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    created.push({
      id: `local_${now}_${Math.random().toString(36).slice(2, 8)}`,
      source: c.source,
      sourceGameId: c.sourceGameId,
      ply: c.ply,
      fen: c.fen,
      playerColor: c.playerColor,
      playedUci: c.playedUci,
      bestUci: c.bestUci,
      playedSan: c.playedSan || '',
      bestSan: c.bestSan || '',
      evalBeforeCp: c.evalBeforeCp ?? null,
      evalAfterCp: c.evalAfterCp ?? null,
      winLossPct: c.winLossPct,
      phase: c.phase,
      openingName: c.openingName || '',
      aiElo: c.aiElo ?? 1400,
      note: c.note || '',
      easeFactor: 2.5,
      intervalDays: 0,
      repetitions: 0,
      lapses: 0,
      nextReviewAt: now,
      lastReviewedAt: null,
      createdAt: now,
    });
  }

  const merged = replaceLocalMistakeVault([...created, ...existing]);
  return { saved: created.length, cards: merged, stats: summarizeMistakeCards(merged) };
}

export async function gradeMistakeCard(
  cardId: string,
  grade: ReviewGrade
): Promise<{ card: MistakeCard | null; cards: MistakeCard[]; stats: MistakeVaultStats }> {
  const existing = loadMistakeVault();
  const target = existing.find((c) => c.id === cardId);
  if (!target) {
    return { card: null, cards: existing, stats: summarizeMistakeCards(existing) };
  }

  let updatedCard: MistakeCard = {
    ...target,
    ...scheduleNextReview(target, grade, Date.now()),
  };

  if (isCloudAuthenticated() && !cardId.startsWith('local_')) {
    try {
      const res = await reviewCloudMistake(cardId, grade);
      if (res?.card) updatedCard = res.card;
    } catch {
      // keep optimistic local SRS update
    }
  }

  const next = replaceLocalMistakeVault(
    existing.map((c) => (c.id === cardId ? updatedCard : c))
  );
  return { card: updatedCard, cards: next, stats: summarizeMistakeCards(next) };
}

export async function removeMistakeCard(
  cardId: string
): Promise<{ cards: MistakeCard[]; stats: MistakeVaultStats }> {
  if (isCloudAuthenticated() && !cardId.startsWith('local_')) {
    try {
      await deleteCloudMistake(cardId);
    } catch {
      // proceed with local deletion
    }
  }
  const existing = loadMistakeVault();
  const next = replaceLocalMistakeVault(existing.filter((c) => c.id !== cardId));
  return { cards: next, stats: summarizeMistakeCards(next) };
}

function uciToSanOnFen(fen: string, uci: string): string {
  if (!uci || uci.length < 4) return '';
  try {
    const chess = new Chess(fen);
    const mv = chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length >= 5 ? (uci[4] as 'q' | 'r' | 'b' | 'n') : undefined,
    });
    return mv ? mv.san : '';
  } catch {
    return '';
  }
}

function detectPhaseFromChess(chess: Chess, plyOneBased: number): MistakePhase {
  let nonKing = 0;
  let queens = 0;
  for (const row of chess.board()) {
    for (const cell of row) {
      if (!cell || cell.type === 'k') continue;
      nonKing += 1;
      if (cell.type === 'q') queens += 1;
    }
  }
  if (nonKing <= 10 || (queens === 0 && nonKing <= 14)) return 'endgame';
  if (plyOneBased <= 16) return 'opening';
  return 'middlegame';
}

function cpToWinPct(cp: number): number {
  const clamped = Math.max(-1500, Math.min(1500, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

function extractOpeningHeader(pgn: string): string {
  const openingMatch = pgn.match(/\[Opening\s+"([^"]+)"\]/);
  if (openingMatch?.[1]) return openingMatch[1].trim().slice(0, 90);
  const ecoUrlMatch = pgn.match(/\[ECOUrl\s+"https?:\/\/[^"]+\/openings\/([^"]+)"\]/);
  if (ecoUrlMatch?.[1]) {
    return decodeURIComponent(ecoUrlMatch[1])
      .replace(/[-_]+/g, ' ')
      .trim()
      .slice(0, 90);
  }
  const ecoMatch = pgn.match(/\[ECO\s+"([^"]+)"\]/);
  return ecoMatch?.[1] ? `ECO ${ecoMatch[1]}` : '';
}

/**
 * Extracts up to 3 impactful player mistakes/blunders from an already-analyzed
 * site MatchRecord so they enter the user's Personal Blunder Vault automatically.
 */
export function extractMistakeCardsFromMatch(match: MatchRecord): MistakeCardInput[] {
  if (!match.analysis || !Array.isArray(match.analysis.moves) || match.analysis.moves.length === 0) {
    return [];
  }

  const chess = new Chess(
    match.startFen || 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
  );

  // Build pre-move FEN + SAN for every ply
  const fenBeforePly = new Map<number, string>();
  const sanAtPly = new Map<number, string>();
  for (let i = 0; i < match.uciMoves.length; i++) {
    const ply = i + 1;
    const uci = match.uciMoves[i];
    fenBeforePly.set(ply, chess.fen());
    try {
      const mv = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length >= 5 ? (uci[4] as 'q' | 'r' | 'b' | 'n') : undefined,
      });
      if (mv) sanAtPly.set(ply, mv.san);
    } catch {
      break;
    }
  }

  const moves = match.analysis.moves;
  const candidates = moves
    .filter(
      (m) =>
        m.side === match.playerColor &&
        m.winLossPct >= 14 &&
        (m.quality === 'blunder' || m.quality === 'mistake' || m.quality === 'miss') &&
        Boolean(m.bestUci) &&
        m.bestUci!.slice(0, 4) !== m.uci.slice(0, 4)
    )
    .sort((a, b) => b.winLossPct - a.winLossPct)
    .slice(0, 3);

  const cards: MistakeCardInput[] = [];
  for (const mv of candidates) {
    const fen = fenBeforePly.get(mv.ply);
    if (!fen || !mv.bestUci) continue;
    const bestSan = uciToSanOnFen(fen, mv.bestUci);
    if (!bestSan) continue; // Ensure bestUci is strictly legal in this FEN
    const playedSan = sanAtPly.get(mv.ply) || mv.displayMove || mv.uci;
    const prevMove = moves.find((x) => x.ply === mv.ply - 1);
    const evalBeforeWhite = prevMove ? prevMove.evalAfterWhiteCp : 0;
    const evalBeforeMover = match.playerColor === 'w' ? evalBeforeWhite : -evalBeforeWhite;
    const evalAfterMover = match.playerColor === 'w' ? mv.evalAfterWhiteCp : -mv.evalAfterWhiteCp;

    cards.push({
      source: 'site',
      sourceGameId: match.id,
      ply: mv.ply,
      fen,
      playerColor: match.playerColor,
      playedUci: mv.uci.toLowerCase(),
      bestUci: mv.bestUci.toLowerCase(),
      playedSan,
      bestSan,
      evalBeforeCp: evalBeforeMover,
      evalAfterCp: evalAfterMover,
      winLossPct: mv.winLossPct,
      phase: mv.phase || (mv.ply <= 16 ? 'opening' : 'middlegame'),
      openingName: match.openingName || '',
      aiElo: match.aiElo || 1400,
      note: mv.coachNote || '',
    });
  }

  return cards;
}

export interface ExternalScanProgress {
  gameIndex: number;
  totalGames: number;
  ply: number;
  totalPlies: number;
  harvested: number;
  currentSource: 'chesscom' | 'lichess';
}

/**
 * Scans synced Chess.com / Lichess games locally in the browser using Stockfish
 * WASM and harvests real turning-point blunders (`winLossPct >= 16`) as SRS drill cards.
 */
export async function scanExternalGamesForMistakes(
  games: CloudExternalGame[],
  options: {
    existingCards?: MistakeCard[];
    maxGames?: number;
    onProgress?: (progress: ExternalScanProgress) => void;
    signal?: AbortSignal;
  } = {}
): Promise<MistakeCardInput[]> {
  const maxGames = Math.max(1, Math.min(8, options.maxGames ?? 4));
  const existingGameIds = new Set(
    (options.existingCards || []).map((c) => `${c.source}:${c.sourceGameId}`)
  );

  // Prioritize games we haven't harvested yet, losses/draws first
  const candidates = [...games]
    .filter((g) => Boolean(g.pgn) && !existingGameIds.has(`${g.source}:${g.externalId}`))
    .sort((a, b) => {
      const weight = (r: string) => (r === 'loss' ? 0 : r === 'draw' ? 1 : 2);
      const dw = weight(a.result) - weight(b.result);
      return dw !== 0 ? dw : b.endTime - a.endTime;
    })
    .slice(0, maxGames);

  const harvested: MistakeCardInput[] = [];
  if (candidates.length === 0) return harvested;

  for (let gIdx = 0; gIdx < candidates.length; gIdx++) {
    if (options.signal?.aborted) break;
    const game = candidates[gIdx];
    const pgnReader = new Chess();
    try {
      pgnReader.loadPgn(game.pgn);
    } catch {
      continue;
    }

    const verboseMoves = pgnReader.history({ verbose: true });
    if (verboseMoves.length < 10) continue;

    const replay = new Chess();
    const playerColor: 'w' | 'b' = game.playerColor === 'black' ? 'b' : 'w';
    const openingName = extractOpeningHeader(game.pgn);
    const maxPlies = Math.min(verboseMoves.length, 64);
    const targetElo = game.opponentRating || game.playerRating || 1400;

    let prevEval = await stockfishAgent.evaluatePosition(replay.fen(), 8, 80);
    let prevWhiteCp = replay.turn() === 'w' ? prevEval.cp : -prevEval.cp;
    const gameMistakes: MistakeCardInput[] = [];

    for (let i = 0; i < maxPlies; i++) {
      if (options.signal?.aborted) break;
      const move = verboseMoves[i];
      const side = replay.turn();
      const fenBefore = replay.fen();
      const bestBefore = prevEval.bestMove;
      const phase = detectPhaseFromChess(replay, i + 1);

      const applied = replay.move(move);
      if (!applied) break;

      const playedUci = `${applied.from}${applied.to}${applied.promotion || ''}`.toLowerCase();
      const nextEval = await stockfishAgent.evaluatePosition(replay.fen(), 8, 80);
      const nextWhiteCp = replay.turn() === 'w' ? nextEval.cp : -nextEval.cp;

      if (side === playerColor && bestBefore && bestBefore.slice(0, 4) !== playedUci.slice(0, 4)) {
        const moverCpBefore = side === 'w' ? prevWhiteCp : -prevWhiteCp;
        const moverCpAfter = side === 'w' ? nextWhiteCp : -nextWhiteCp;
        const winLossPct = Math.max(0, cpToWinPct(moverCpBefore) - cpToWinPct(moverCpAfter));

        // Skip already completely lost positions (< 10% win chance before move)
        if (winLossPct >= 16 && cpToWinPct(moverCpBefore) >= 12) {
          const bestSan = uciToSanOnFen(fenBefore, bestBefore);
          if (bestSan) {
            gameMistakes.push({
              source: game.source,
              sourceGameId: game.externalId,
              ply: i + 1,
              fen: fenBefore,
              playerColor,
              playedUci,
              bestUci: bestBefore.toLowerCase(),
              playedSan: applied.san,
              bestSan,
              evalBeforeCp: moverCpBefore,
              evalAfterCp: moverCpAfter,
              winLossPct: Number(winLossPct.toFixed(1)),
              phase,
              openingName,
              aiElo: Math.max(400, Math.min(3200, Math.round(targetElo / 100) * 100)),
              note: `${game.source === 'lichess' ? 'Lichess' : 'Chess.com'} ${game.timeClass} · ${applied.san} (-${winLossPct.toFixed(0)}%) → ${bestSan}`,
            });
          }
        }
      }

      prevEval = nextEval;
      prevWhiteCp = nextWhiteCp;
      options.onProgress?.({
        gameIndex: gIdx + 1,
        totalGames: candidates.length,
        ply: i + 1,
        totalPlies: maxPlies,
        harvested: harvested.length + Math.min(2, gameMistakes.length),
        currentSource: game.source,
      });
    }

    // Keep the top 2 worst turning points from each external game
    gameMistakes.sort((a, b) => b.winLossPct - a.winLossPct);
    harvested.push(...gameMistakes.slice(0, 2));
  }

  return harvested;
}
