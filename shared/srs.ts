// Personal Blunder Vault — SM-2 Spaced Repetition Scheduler & Mistake Card Validator.
// Pure module shared across Node/Express, Cloudflare Worker, and React browser client.

export type MistakeSource = 'site' | 'chesscom' | 'lichess';
export type MistakePhase = 'opening' | 'middlegame' | 'endgame';
export type ReviewGrade = 'again' | 'hard' | 'good' | 'easy';

export interface SrsState {
  easeFactor: number;
  intervalDays: number;
  repetitions: number;
  lapses: number;
  nextReviewAt: number;
  lastReviewedAt: number | null;
}

export interface MistakeCardInput {
  source: MistakeSource;
  sourceGameId: string;
  ply: number;
  fen: string;
  playerColor: 'w' | 'b';
  playedUci: string;
  bestUci: string;
  playedSan?: string;
  bestSan?: string;
  evalBeforeCp?: number | null;
  evalAfterCp?: number | null;
  winLossPct: number;
  phase: MistakePhase;
  openingName?: string;
  aiElo?: number;
  note?: string;
}

export interface MistakeCard extends SrsState {
  id: string;
  source: MistakeSource;
  sourceGameId: string;
  ply: number;
  fen: string;
  playerColor: 'w' | 'b';
  playedUci: string;
  bestUci: string;
  playedSan: string;
  bestSan: string;
  evalBeforeCp: number | null;
  evalAfterCp: number | null;
  winLossPct: number;
  phase: MistakePhase;
  openingName: string;
  aiElo: number;
  note: string;
  createdAt: number;
}

export const DAY_MS = 86_400_000;
const UCI_PATTERN = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const VALID_SOURCES: MistakeSource[] = ['site', 'chesscom', 'lichess'];
const VALID_PHASES: MistakePhase[] = ['opening', 'middlegame', 'endgame'];
const VALID_GRADES: ReviewGrade[] = ['again', 'hard', 'good', 'easy'];

const GRADE_TO_QUALITY: Record<ReviewGrade, number> = {
  again: 1,
  hard: 3,
  good: 4,
  easy: 5,
};

export function isValidReviewGrade(value: unknown): value is ReviewGrade {
  return typeof value === 'string' && (VALID_GRADES as string[]).includes(value);
}

/**
 * Standard SM-2 spaced repetition calculation tuned for chess blunder mastery:
 * - 'again' resets repetitions to 0, increments lapses, schedules a 10-minute retry.
 * - 'hard' keeps progress moving conservatively (minimum 1 day, slight EF penalty).
 * - 'good' follows 1d -> 6d -> interval * EF progression.
 * - 'easy' boosts EF and graduates faster (4d on first review, 1.3x bonus thereafter).
 */
export function scheduleNextReview(
  current: Pick<SrsState, 'easeFactor' | 'intervalDays' | 'repetitions' | 'lapses'>,
  grade: ReviewGrade,
  nowMs: number = Date.now(),
): SrsState {
  const q = GRADE_TO_QUALITY[grade];
  const prevEf = Number.isFinite(current.easeFactor) ? current.easeFactor : 2.5;
  const prevInterval = Math.max(0, Math.trunc(current.intervalDays || 0));
  const prevReps = Math.max(0, Math.trunc(current.repetitions || 0));
  const prevLapses = Math.max(0, Math.trunc(current.lapses || 0));

  // Classic SM-2 ease factor delta
  const nextEfRaw = prevEf + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  const easeFactor = Number(Math.max(1.3, Math.min(3.0, nextEfRaw)).toFixed(2));

  if (grade === 'again') {
    return {
      easeFactor,
      intervalDays: 0,
      repetitions: 0,
      lapses: prevLapses + 1,
      nextReviewAt: nowMs + 10 * 60_000, // Retry in 10 minutes
      lastReviewedAt: nowMs,
    };
  }

  let intervalDays: number;
  const repetitions = prevReps + 1;

  if (prevReps === 0) {
    intervalDays = grade === 'easy' ? 4 : 1;
  } else if (prevReps === 1) {
    intervalDays = grade === 'hard' ? 3 : grade === 'easy' ? 8 : 6;
  } else {
    const base = Math.max(1, prevInterval);
    if (grade === 'hard') {
      intervalDays = Math.max(base + 1, Math.round(base * 1.2));
    } else if (grade === 'easy') {
      intervalDays = Math.max(base + 2, Math.round(base * easeFactor * 1.3));
    } else {
      intervalDays = Math.max(base + 1, Math.round(base * easeFactor));
    }
  }

  intervalDays = Math.min(180, intervalDays);

  return {
    easeFactor,
    intervalDays,
    repetitions,
    lapses: prevLapses,
    nextReviewAt: nowMs + intervalDays * DAY_MS,
    lastReviewedAt: nowMs,
  };
}

/** Basic structural FEN validation (6 fields, 8 ranks, valid side to move). */
export function isPlausibleFen(fen: string): boolean {
  if (typeof fen !== 'string' || fen.length < 15 || fen.length > 120) return false;
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4 || parts.length > 6) return false;
  const ranks = parts[0].split('/');
  if (ranks.length !== 8) return false;
  for (const rank of ranks) {
    let count = 0;
    for (const ch of rank) {
      if (ch >= '1' && ch <= '8') count += Number(ch);
      else if ('pnbrqkPNBRQK'.includes(ch)) count += 1;
      else return false;
    }
    if (count !== 8) return false;
  }
  return parts[1] === 'w' || parts[1] === 'b';
}

/** Validates and normalizes an untrusted mistake card payload before DB insertion. */
export function sanitizeMistakeCardInput(raw: unknown): MistakeCardInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const source = String(obj.source ?? '').trim().toLowerCase() as MistakeSource;
  if (!VALID_SOURCES.includes(source)) return null;

  const sourceGameId = String(obj.sourceGameId ?? '').trim().slice(0, 120);
  if (!sourceGameId) return null;

  const ply = Math.trunc(Number(obj.ply));
  if (!Number.isFinite(ply) || ply < 1 || ply > 500) return null;

  const fen = String(obj.fen ?? '').trim();
  if (!isPlausibleFen(fen)) return null;

  const playerColor = obj.playerColor === 'b' ? 'b' : obj.playerColor === 'w' ? 'w' : null;
  if (!playerColor) return null;

  const playedUci = String(obj.playedUci ?? '').trim().toLowerCase();
  const bestUci = String(obj.bestUci ?? '').trim().toLowerCase();
  if (!UCI_PATTERN.test(playedUci) || !UCI_PATTERN.test(bestUci)) return null;
  if (playedUci === bestUci) return null;

  const winLossPct = Number(obj.winLossPct);
  if (!Number.isFinite(winLossPct) || winLossPct < 0 || winLossPct > 100) return null;

  const phase = String(obj.phase ?? '').trim().toLowerCase() as MistakePhase;
  if (!VALID_PHASES.includes(phase)) return null;

  const evalBeforeRaw = obj.evalBeforeCp === null || obj.evalBeforeCp === undefined ? null : Number(obj.evalBeforeCp);
  const evalAfterRaw = obj.evalAfterCp === null || obj.evalAfterCp === undefined ? null : Number(obj.evalAfterCp);

  const rawElo = Number(obj.aiElo);
  const aiElo = Number.isFinite(rawElo)
    ? Math.max(400, Math.min(3500, Math.round(rawElo / 100) * 100))
    : 1400;

  return {
    source,
    sourceGameId,
    ply,
    fen,
    playerColor,
    playedUci,
    bestUci,
    playedSan: typeof obj.playedSan === 'string' ? obj.playedSan.trim().slice(0, 24) : '',
    bestSan: typeof obj.bestSan === 'string' ? obj.bestSan.trim().slice(0, 24) : '',
    evalBeforeCp:
      evalBeforeRaw !== null && Number.isFinite(evalBeforeRaw)
        ? Math.max(-30000, Math.min(30000, Math.trunc(evalBeforeRaw)))
        : null,
    evalAfterCp:
      evalAfterRaw !== null && Number.isFinite(evalAfterRaw)
        ? Math.max(-30000, Math.min(30000, Math.trunc(evalAfterRaw)))
        : null,
    winLossPct: Number(winLossPct.toFixed(1)),
    phase,
    openingName: typeof obj.openingName === 'string' ? obj.openingName.trim().slice(0, 100) : '',
    aiElo,
    note: typeof obj.note === 'string' ? obj.note.trim().slice(0, 320) : '',
  };
}

export interface MistakeVaultStats {
  total: number;
  dueNow: number;
  mastered: number;
  byPhase: Record<MistakePhase, number>;
  bySource: Record<MistakeSource, number>;
}

export function summarizeMistakeCards(cards: MistakeCard[], nowMs: number = Date.now()): MistakeVaultStats {
  const stats: MistakeVaultStats = {
    total: cards.length,
    dueNow: 0,
    mastered: 0,
    byPhase: { opening: 0, middlegame: 0, endgame: 0 },
    bySource: { site: 0, chesscom: 0, lichess: 0 },
  };
  for (const c of cards) {
    if (c.nextReviewAt <= nowMs) stats.dueNow += 1;
    if (c.repetitions >= 3 && c.intervalDays >= 14) stats.mastered += 1;
    if (c.phase in stats.byPhase) stats.byPhase[c.phase] += 1;
    if (c.source in stats.bySource) stats.bySource[c.source] += 1;
  }
  return stats;
}
